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

import { cityLife, rainSound } from "@/lib/walkable-city/life";
import { resetLandmarkAction } from "@/app/play/_lib/landmark-action";
import { computePaintStrengthMask } from "@/lib/walkable-city/paint-mask";

const PLATE_W = 1008;
const PLATE_H = 576;

interface WalkableCityViewProps {
  spec: UnifiedCitySpec;
  canPaint?: boolean;
  initialPlates: WorldPaintPlate[];
  focusLandmarkId?: string | null;
}

interface EngineHandle {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  built: BuiltCityScene;
  life: ReturnType<typeof cityLife>;
  uniforms: PaintUniforms;
  plates: PaintPlateSystem;
}

function initialPoseFor(spec: UnifiedCitySpec, focusId?: string | null): WalkPose {
  const lm = focusId ? spec.landmarks.find((l) => l.id === focusId || l.entityId === focusId) : undefined;
  if (lm) return poseForLandmark(lm);
  if (spec.landmarks[0]) return poseForLandmark(spec.landmarks[0]);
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

function readGeometry(engine: EngineHandle, cam: THREE.PerspectiveCamera, focal: number) {
  const { renderer, scene, uniforms } = engine;
  const target = new THREE.WebGLRenderTarget(PLATE_W, PLATE_H, {
    type: THREE.FloatType, format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  });
  const raw = new Float32Array(PLATE_W * PLATE_H * 4);
  const background = scene.background;
  const alpha = renderer.getClearAlpha();
  try {
    scene.background = null;
    renderer.setClearAlpha(0);
    renderer.setRenderTarget(target);
    uniforms.uMode.value = 1;
    uniforms.uFocal.value.y = focal;
    renderer.render(scene, cam);
    renderer.readRenderTargetPixels(target, 0, 0, PLATE_W, PLATE_H, raw);
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    scene.background = background;
    renderer.setClearAlpha(alpha);
    uniforms.uMode.value = 0;
  }
  const flipped = new Float32Array(raw.length);
  const stride = PLATE_W * 4;
  for (let y = 0; y < PLATE_H; y++) {
    flipped.set(raw.subarray((PLATE_H - 1 - y) * stride, (PLATE_H - y) * stride), y * stride);
  }
  return flipped;
}

function captureCurrentPlate(engine: EngineHandle, pose: WalkPose, revision: string) {
  const { renderer, scene, camera, uniforms } = engine;
  const size = renderer.getSize(new THREE.Vector2());
  const ratio = renderer.getPixelRatio();
  const painted = uniforms.uPainted.value;
  const cam = new THREE.PerspectiveCamera(62, PLATE_W / PLATE_H, 0.15, 2200);
  applyCameraPose(cam, pose);
  const focal = PLATE_H / 2 / Math.tan((62 * Math.PI) / 360);
  const matrix = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).toArray();
  try {
    engine.life.root.visible = false;
    renderer.setPixelRatio(1);
    renderer.setSize(PLATE_W, PLATE_H, false);
    uniforms.uPainted.value = 0;
    renderer.render(scene, cam);
    const geometry = renderer.domElement.toDataURL("image/png");
    uniforms.uPainted.value = 1;
    renderer.render(scene, cam);
    const view = renderer.domElement.toDataURL("image/png");
    const buffer = readGeometry(engine, cam, focal);
    const strength = computePaintStrengthMask(buffer, PLATE_W * PLATE_H);
    if (!strength.some(Boolean)) throw new Error("Move closer to a wall or face an unpainted surface.");
    const mask = Uint8Array.from(strength, n => Math.round(n * 10));
    return { view, geometry, mask: uint16ToBase64(new Uint16Array(mask.buffer)), plate: {
      revision, label: "View " + (engine.plates.count + 1),
      camera: { at: [pose.x, pose.y, pose.z], yaw: pose.yaw, pitch: pose.pitch, fov: 62, focal, matrix },
      width: PLATE_W, height: PLATE_H, depth_b64: uint16ToBase64(encodeHalfDepth(buffer)),
    }};
  } finally {
    engine.life.root.visible = true;
    uniforms.uPainted.value = painted;
    renderer.setPixelRatio(ratio);
    renderer.setSize(size.x, size.y, false);
    renderer.render(scene, camera);
  }
}

async function requestPaint(spec: UnifiedCitySpec, engine: EngineHandle, pose: WalkPose) {
  const request = captureCurrentPlate(engine, pose, spec.revision ?? "");
  const url = "/api/world/" + encodeURIComponent(spec.sessionId) + "/paint";
  const res = await fetch(url, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  });
  if (!res.ok) throw new Error((await res.json()).error || "Painting failed.");
  const { plate, proof } = await res.json() as { plate: WorldPaintPlate; proof: string };
  const rgba = await decodeImageRgba(plate.image_data_url, plate.width, plate.height);
  return { plate, proof, rgba, url };
}

type PaintResult = Awaited<ReturnType<typeof requestPaint>>;

async function keepPlate(engine: EngineHandle, result: PaintResult, demo: boolean) {
  const { plate, rgba, proof, url } = result;
  if (!demo) {
    const saved = await fetch(url + "-plates", {
      method: "POST", headers: { "Content-Type": "application/json", "x-plate-proof": proof },
      body: JSON.stringify(plate),
    });
    if (!saved.ok) throw new Error("The plate was not saved. Check access and reload the walk.");
  }
  engine.plates.addPlate({
    id: crypto.randomUUID(), at: plate.camera.at, focal: plate.camera.focal, matrix: plate.camera.matrix,
    width: plate.width, height: plate.height, rgba, halfDepth: base64ToUint16(plate.depth_b64),
  });
}

function PaintButton({ enabled: canPaint, busy, ready, plateCount, pending, onClick }: {
  enabled: boolean; busy: boolean; ready: boolean; plateCount: number; pending: boolean; onClick: () => Promise<void>;
}) {
  return (
          <button type="button" disabled={!canPaint || busy || !ready || plateCount >= 24} title={canPaint ? "Use the local painter" : "Set up the local painter on the world owner’s Mac."} onClick={() => void onClick()} className="rounded bg-emerald-600 px-2.5 py-1 font-medium hover:bg-emerald-500">
            {busy ? "Working…" : pending ? "Keep paint" : "Coat Paint Plate"}
          </button>
  );
}

export default function WalkableCityView({ spec, initialPlates, focusLandmarkId, canPaint }: WalkableCityViewProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<EngineHandle | null>(null);
  const poseRef = useRef<WalkPose>(initialPoseFor(spec, focusLandmarkId));
  const keysRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ x: number; y: number; yaw: number; pitch: number } | null>(null);

  useEffect(() => {
    const key = "walk-position:" + spec.sessionId + ":" + spec.revision;
    const pose = poseRef.current;
    try {
      const prior = JSON.parse(localStorage.getItem(key) ?? "null");
      if (!focusLandmarkId && prior && [prior.x, prior.z, prior.yaw, prior.pitch].every(Number.isFinite)) {
        pose.x = prior.x; pose.z = prior.z; pose.yaw = prior.yaw; pose.pitch = prior.pitch;
      }
    } catch { /* Start at the entrance. */ }
    const save = () => {
      try { localStorage.setItem(key, JSON.stringify(poseRef.current)); } catch { /* Storage is optional. */ }
    };
    window.addEventListener("pagehide", save);
    return () => { save(); window.removeEventListener("pagehide", save); };
  }, [spec, focusLandmarkId]);

  const [started, setStarted] = useState(false);
  const [loadPct, setLoadPct] = useState(15);
  const [aerial, setAerial] = useState(false);
  const [timePreset, setTimePreset] = useState<TimePreset>("golden");
  const [rain, setRain] = useState(false);
  useEffect(() => { if (rain && typeof AudioContext === "function") return rainSound(); }, [rain]);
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
    const life = cityLife(spec);
    scene.add(built.root, life.root);
    applyLightPreset(built.solidMaterial, scene, "golden", false);
    const plates = createPaintPlateSystem(uniforms);
    const handle: EngineHandle = { renderer, scene, camera, built, life, uniforms, plates };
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
      life.frame(now / 1000, poseRef.current, built.solidMaterial.uniforms.uRain!.value > 0);
      for (const door of built.doors) {
        const near = Math.hypot(door.x - poseRef.current.x, door.z - poseRef.current.z) < 3.2;
        door.open = near && !poseRef.current.aerial;
        door.mesh.position.x = THREE.MathUtils.damp(door.mesh.position.x, door.open ? 2.45 : 0, 7, dt);
      }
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
      life.dispose();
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

  const [pending, setPending] = useState<PaintResult | null>(null);
  const [busy, setBusy] = useState(false);

  async function paintOrKeep() {
    const engine = engineRef.current;
    if (!engine || busy) return;
    setBusy(true);
    try {
      if (!pending) {
        setStatus("Painting on this Mac…");
        setPending(await requestPaint(spec, engine, poseRef.current));
        setStatus("Check the architecture before you keep the paint.");
        return;
      }
      const demo = spec.sessionId === "demo";
      await keepPlate(engine, pending, demo);
      setPending(null);
      setPlateCount(engine.plates.count);
      setPaintedOn(true);
      setStatus(demo ? "Paint applied for this demo session." : "Paint saved to this world.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Painting failed.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      setStarted(true);
      keysRef.current.add(e.code);
      if (!e.repeat && e.code === "KeyV") flipAerial();
    };
    const onUp = (e: KeyboardEvent) => keysRef.current.delete(e.code);
    const clear = () => keysRef.current.clear();
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("blur", clear);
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
          <PaintButton enabled={!!canPaint} busy={busy} ready={loadPct === 100} plateCount={plateCount} pending={!!pending} onClick={paintOrKeep} />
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
          className="h-full min-w-0 flex-1 touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            setStarted(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = { x: e.clientX, y: e.clientY, yaw: poseRef.current.yaw, pitch: poseRef.current.pitch };
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            poseRef.current.yaw = d.yaw - (e.clientX - d.x) * 0.004;
            poseRef.current.pitch = Math.max(-1.4, Math.min(1.1, d.pitch - (e.clientY - d.y) * 0.004));
          }}
          onPointerCancel={() => { dragRef.current = null; }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
        />

        <nav className="absolute bottom-4 left-4 grid grid-cols-3 gap-1 md:hidden" aria-label="Move">
          {["KeyA", "KeyW", "KeyD", "KeyS"].map((code, index) => (
            <button type="button" key={code} aria-label={["Left", "Forward", "Right", "Back"][index]}
              className="h-12 w-12 touch-none rounded-xl bg-black/70 text-white last:col-start-2"
              onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); keysRef.current.add(code); }}
              onLostPointerCapture={() => keysRef.current.delete(code)}>
              {["←", "↑", "→", "↓"][index]}
            </button>
          ))}
        </nav>
        <aside className="w-32 md:w-64 overflow-y-auto border-l border-white/10 bg-neutral-900/90 p-3 text-xs">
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
          <button type="button" className="mt-3 underline" onClick={() => {
            resetLandmarkAction(spec.sessionId);
            setStatus("The next landmark tap in Play will ask again.");
          }}>Reset tap choice</button>
          <p className="mt-4 text-[11px] text-neutral-400" role="status">
            {status}
          </p>
        </aside>

        {pending && (
          <section aria-label="Review paint" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/90">
            {/* The local painter returns an in-memory PNG. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="max-h-[72%] max-w-full" alt="Proposed wall paint" src={pending.plate.image_data_url} />
            <div className="flex gap-4">
              <button disabled={busy} onClick={() => void paintOrKeep()}>Keep this plate</button>
              <button disabled={busy} onClick={() => { setPending(null); setStatus("Paint discarded."); }}>Discard</button>
            </div>
          </section>
        )}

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
