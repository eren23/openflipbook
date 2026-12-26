"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { UnifiedCitySpec, UnifiedLandmark } from "@/lib/unified-world";
import type { WorldPaintPlate } from "@/lib/paint-plate-store";
import {
  base64ToUint16,
  createPaintPlateSystem,
  createPaintUniforms,
  encodeHalfDepth,
  uint16ToBase64,
  type PaintPlateSystem,
  type PaintUniforms,
} from "@/lib/walkable-city/coat-shader";
import { buildUnifiedCityScene, type BuiltCityScene } from "@/lib/walkable-city/city-scene-builder";
import {
  applyCameraPose,
  applyLightPreset,
  poseForLandmark,
  stepWalkPose,
  toggleAerialPose,
  type TimePreset,
  type WalkPose,
} from "@/lib/walkable-city/walk-controller";
import { exploreUrl, playNodeUrl } from "@/lib/play-url";

const PLATE_W = 512;
const PLATE_H = 288;

interface WalkableCityViewProps {
  spec: UnifiedCitySpec;
  initialPlates: WorldPaintPlate[];
  focusLandmarkId?: string | null;
}

interface EngineHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  built: BuiltCityScene;
  uniforms: PaintUniforms;
  plates: PaintPlateSystem;
}

function initialPoseFor(spec: UnifiedCitySpec, focusId?: string | null): WalkPose {
  const lm = focusId ? spec.landmarks.find((l) => l.id === focusId || l.entityId === focusId) : undefined;
  if (lm) return poseForLandmark(lm);
  return { x: spec.start.x, y: spec.start.y, z: spec.start.z, yaw: spec.start.yaw, pitch: 0.06, aerial: false };
}

async function decodeImageRgba(dataUrl: string, width: number, height: number): Promise<Uint8Array> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return new Uint8Array(width * height * 4);
  ctx.drawImage(img, 0, 0, width, height);
  const data = ctx.getImageData(0, 0, width, height).data;
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function captureCurrentPlate(engine: EngineHandle, pose: WalkPose, label: string) {
  const { renderer, scene, camera, uniforms } = engine;
  const prevSize = renderer.getSize(new THREE.Vector2());
  const prevRatio = renderer.getPixelRatio();
  const prevPainted = uniforms.uPainted.value;

  const cam = new THREE.PerspectiveCamera(62, PLATE_W / PLATE_H, 0.15, 2200);
  applyCameraPose(cam, pose);
  const focal = PLATE_H / 2 / Math.tan((62 * Math.PI) / 360);
  const matrix = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray();

  renderer.setPixelRatio(1);
  renderer.setSize(PLATE_W, PLATE_H, false);
  uniforms.uMode.value = 0;
  uniforms.uPainted.value = 1;
  renderer.render(scene, cam);
  const imageDataUrl = renderer.domElement.toDataURL("image/jpeg", 0.9);
  const readCanvas = document.createElement("canvas");
  readCanvas.width = PLATE_W;
  readCanvas.height = PLATE_H;
  const rctx = readCanvas.getContext("2d");
  rctx?.drawImage(renderer.domElement, 0, 0, PLATE_W, PLATE_H);
  const rgbaRaw = rctx ? rctx.getImageData(0, 0, PLATE_W, PLATE_H).data : new Uint8ClampedArray(PLATE_W * PLATE_H * 4);
  const rgba = new Uint8Array(rgbaRaw.buffer, rgbaRaw.byteOffset, rgbaRaw.byteLength);

  const rt = new THREE.WebGLRenderTarget(PLATE_W, PLATE_H, {
    type: THREE.FloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  uniforms.uMode.value = 1;
  uniforms.uFocal.value.y = focal;
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  const raw = new Float32Array(PLATE_W * PLATE_H * 4);
  renderer.readRenderTargetPixels(rt, 0, 0, PLATE_W, PLATE_H, raw);
  renderer.setRenderTarget(null);
  rt.dispose();

  const flipped = new Float32Array(PLATE_W * PLATE_H * 4);
  for (let y = 0; y < PLATE_H; y++) {
    flipped.set(raw.subarray((PLATE_H - 1 - y) * PLATE_W * 4, (PLATE_H - y) * PLATE_W * 4), y * PLATE_W * 4);
  }
  const halfDepth = encodeHalfDepth(flipped);
  uniforms.uMode.value = 0;
  uniforms.uPainted.value = prevPainted;
  renderer.setPixelRatio(prevRatio);
  renderer.setSize(prevSize.x, prevSize.y, false);
  renderer.render(scene, camera);

  return {
    label,
    camera: { at: [pose.x, pose.y, pose.z] as [number, number, number], yaw: pose.yaw, pitch: pose.pitch, fov: 62, focal, matrix },
    width: PLATE_W,
    height: PLATE_H,
    image_data_url: imageDataUrl,
    depth_b64: uint16ToBase64(halfDepth),
    rgba,
    halfDepth,
  };
}

export default function WalkableCityView({ spec, initialPlates, focusLandmarkId }: WalkableCityViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const poseRef = useRef<WalkPose>(initialPoseFor(spec, focusLandmarkId));
  const keysRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  const [started, setStarted] = useState(false);
  const [loadPct, setLoadPct] = useState(15);
  const [aerial, setAerial] = useState(false);
  const [timePreset, setTimePreset] = useState<TimePreset>("golden");
  const [rain, setRain] = useState(false);
  const [paintedOn, setPaintedOn] = useState(true);
  const [plateCount, setPlateCount] = useState(initialPlates.length);
  const [status, setStatus] = useState("Ready — click anywhere or press any key to walk");
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    } catch {
      setWebglError("WebGL is unavailable in this browser context.");
      setLoadPct(100);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(canvas.clientWidth || 960, canvas.clientHeight || 540, false);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(62, (canvas.clientWidth || 960) / (canvas.clientHeight || 540), 0.15, 2200);
    const uniforms = createPaintUniforms();
    const built = buildUnifiedCityScene(spec, uniforms);
    scene.add(built.root);
    applyLightPreset(built.solidMaterial, scene, "golden", false);
    const plates = createPaintPlateSystem(uniforms);
    const handle: EngineHandle = { renderer, scene, camera, built, uniforms, plates };
    engineRef.current = handle;
    setLoadPct(75);

    void (async () => {
      for (const p of initialPlates) {
        try {
          const rgba = await decodeImageRgba(p.image_data_url, p.width, p.height);
          plates.addPlate({
            id: p.id,
            at: p.camera.at,
            focal: p.camera.focal,
            matrix: p.camera.matrix,
            width: p.width,
            height: p.height,
            rgba,
            halfDepth: base64ToUint16(p.depth_b64),
          });
        } catch {
          // Skip unreadable legacy plate without blocking the walk.
        }
      }
      setPlateCount(plates.count);
      setLoadPct(100);
    })();

    let rafId = 0;
    let prev = performance.now();
    const frame = (now: number) => {
      const dt = (now - prev) / 1000;
      prev = now;
      poseRef.current = stepWalkPose(poseRef.current, keysRef.current, dt, built.colliders);
      applyCameraPose(camera, poseRef.current);
      uniforms.uFocal.value.y = (canvas.height || 540) / 2 / Math.tan((62 * Math.PI) / 360);
      plates.selectNearest(poseRef.current.x, poseRef.current.z);
      renderer.render(scene, camera);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);

    const onResize = () => {
      const w = canvas.clientWidth || 960;
      const h = canvas.clientHeight || 540;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
      plates.dispose();
      built.dispose();
      renderer.dispose();
      engineRef.current = null;
    };
  }, [spec, initialPlates]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    applyLightPreset(engine.built.solidMaterial, engine.scene, timePreset, rain);
  }, [timePreset, rain]);

  useEffect(() => {
    const engine = engineRef.current;
    if (engine) engine.uniforms.uPainted.value = paintedOn ? 1 : 0;
  }, [paintedOn]);

  const flipAerial = useCallback(() => {
    poseRef.current = toggleAerialPose(poseRef.current, spec.wallRadiusM);
    setAerial(poseRef.current.aerial);
  }, [spec.wallRadiusM]);

  const jumpToLandmark = useCallback((lm: UnifiedLandmark) => {
    setStarted(true);
    poseRef.current = poseForLandmark(lm);
    setAerial(false);
    setStatus(`Standing at 1.7 m eye level facing ${lm.name}`);
  }, []);

  const coatCurrentView = useCallback(async () => {
    const engine = engineRef.current;
    if (!engine) return;
    setStatus("Capturing depth and projecting lasting paint plate…");
    const cap = captureCurrentPlate(engine, poseRef.current, `View ${engine.plates.count + 1}`);
    engine.plates.addPlate({
      id: `local_${Date.now()}`,
      at: cap.camera.at,
      focal: cap.camera.focal,
      matrix: cap.camera.matrix,
      width: cap.width,
      height: cap.height,
      rgba: cap.rgba,
      halfDepth: cap.halfDepth,
    });
    setPlateCount(engine.plates.count);
    setPaintedOn(true);
    try {
      const res = await fetch(`/api/world/${encodeURIComponent(spec.sessionId)}/paint-plates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: cap.label,
          camera: cap.camera,
          width: cap.width,
          height: cap.height,
          image_data_url: cap.image_data_url,
          depth_b64: cap.depth_b64,
          source: "painted",
        }),
      });
      setStatus(res.ok ? `Plate #${engine.plates.count} saved to world walls.` : `Plate #${engine.plates.count} active on walls (local session).`);
    } catch {
      setStatus(`Plate #${engine.plates.count} active on walls (offline).`);
    }
  }, [spec.sessionId]);

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      setStarted(true);
      keysRef.current.add(e.code);
      if (e.code === "KeyV") flipAerial();
    };
    const onUp = (e: KeyboardEvent) => keysRef.current.delete(e.code);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [flipAerial]);

  return (
    <main className="relative flex h-dvh w-full flex-col bg-neutral-950 text-neutral-100">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2 text-xs">
        <div className="flex items-center gap-3">
          <a href={playNodeUrl(spec.sessionId, null)} className="rounded border border-white/20 px-2 py-1 hover:bg-white/10">
            ← Play
          </a>
          <a href={exploreUrl(spec.sessionId, null)} className="rounded border border-white/20 px-2 py-1 hover:bg-white/10">
            Explorer
          </a>
          <h1 className="text-sm font-semibold">{spec.title} — 3D Walkable City</h1>
          <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-200">Unified 3D · {plateCount} paint plates</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={flipAerial} className="rounded bg-white/10 px-2.5 py-1 hover:bg-white/20">
            {aerial ? "Drop to 1.7 m Eye Level (V)" : "Fly City Overview (V)"}
          </button>
          <button type="button" onClick={() => setPaintedOn((v) => !v)} className="rounded bg-white/10 px-2.5 py-1 hover:bg-white/20">
            Painted walls: {paintedOn ? "ON" : "OFF"}
          </button>
          <button type="button" onClick={() => void coatCurrentView()} className="rounded bg-emerald-600 px-2.5 py-1 font-medium hover:bg-emerald-500">
            Coat Paint Plate
          </button>
          <select aria-label="Time of day" value={timePreset} onChange={(e) => setTimePreset(e.target.value as TimePreset)} className="rounded bg-neutral-900 px-2 py-1">
            <option value="morning">Morning</option>
            <option value="golden">Golden hour</option>
            <option value="twilight">Twilight</option>
            <option value="night">Night</option>
          </select>
          <button type="button" onClick={() => setRain((r) => !r)} className="rounded bg-white/10 px-2 py-1 hover:bg-white/20">
            {rain ? "Rain: ON" : "Rain: OFF"}
          </button>
        </div>
      </header>

      <div className="relative flex flex-1 overflow-hidden">
        <canvas
          ref={canvasRef}
          aria-label={`Walkable 3D view of ${spec.title}`}
          className="h-full flex-1 cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            setStarted(true);
            dragRef.current = { x: e.clientX, y: e.clientY, yaw: poseRef.current.yaw, pitch: poseRef.current.pitch };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            poseRef.current.yaw = d.yaw - (e.clientX - d.x) * 0.004;
            poseRef.current.pitch = Math.max(-1.4, Math.min(1.1, d.pitch - (e.clientY - d.y) * 0.004));
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
        />

        <aside className="w-64 overflow-y-auto border-l border-white/10 bg-neutral-900/90 p-3 text-xs">
          <h2 className="mb-2 font-semibold uppercase tracking-wide text-neutral-400">Landmarks ({spec.landmarks.length})</h2>
          <div className="flex flex-col gap-1.5">
            {spec.landmarks.map((lm) => (
              <button
                key={lm.id}
                type="button"
                onClick={() => jumpToLandmark(lm)}
                className="rounded border border-white/10 bg-white/5 px-2.5 py-2 text-left hover:bg-white/15"
              >
                <div className="font-medium text-white">{lm.name}</div>
                <div className="text-[11px] text-neutral-400">
                  {lm.archetype} · {lm.height} m tall
                </div>
              </button>
            ))}
          </div>
          <p className="mt-4 text-[11px] text-neutral-400" role="status">
            {status}
          </p>
        </aside>

        {webglError && (
          <div role="alert" className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-sm text-amber-200">
            {webglError}
          </div>
        )}

        {!started && !webglError && (
          <button
            type="button"
            onClick={() => setStarted(true)}
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/55 backdrop-blur-xs"
          >
            <span className="text-lg font-semibold">{spec.title}</span>
            <div className="h-1.5 w-48 overflow-hidden rounded-full bg-white/20">
              <div className="h-full bg-emerald-400 transition-all" style={{ width: `${loadPct}%` }} />
            </div>
            <span className="text-xs text-neutral-300">Click anywhere or press any key to start walking (WASD + drag · V to fly)</span>
          </button>
        )}
      </div>
    </main>
  );
}
