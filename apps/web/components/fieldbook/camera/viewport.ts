import { useEffect, useRef, useState, type RefObject } from "react";
import * as T from "three";
import { makeGarden } from "./garden";
import { makeLayout } from "./layout";
import { makeRelief } from "./relief";
import { makePanorama, pixelRatio, type Detail } from "./panorama";
import { DEG, type CameraTrack, type Pose, type SceneKind } from "./track";
type Edits = CameraTrack["edits"];

type Source = { scene: SceneKind; image: string; depth?: string | undefined };
type Status = "loading" | "ready" | "error";
type Draw = (pose: Pose, edits: Edits) => void;

function disposeScene(scene: T.Scene) {
  const materials = new Set<T.Material>();
  scene.traverse(child => {
    if (child instanceof T.DirectionalLight) child.shadow.dispose();
    if (!(child instanceof T.Mesh)) return;
    if (child instanceof T.InstancedMesh) child.dispose();
    child.geometry.dispose();
    materials.add(child.material);
  });
  for (const material of materials) {
    if ("map" in material && material.map instanceof T.Texture) material.map.dispose();
    material.dispose();
  }
}

function resize(renderer: T.WebGLRenderer, fixedAspect: number | undefined) {
  const canvas = renderer.domElement;
  const { clientWidth: w, clientHeight: h } = canvas.parentElement!;
  const aspect = fixedAspect ?? w / Math.max(h, 1);
  const width = Math.max(1, Math.min(w, aspect * h));
  renderer.setSize(width, fixedAspect ? width / fixedAspect : Math.max(1, h));
  return aspect;
}

function view(canvas: HTMLCanvasElement, source: Source, status: (s: Status) => void, current: { pose: Pose; edits: Edits }, mapAspect:(value:number)=>void, report:(detail:Detail)=>void) {
  const context = canvas.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
  if (!context) throw new Error("WebGL 2 is unavailable.");
  const renderer = new T.WebGLRenderer({ canvas, context });
  const lifetime = new AbortController();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.setClearColor(0x133e36);
  renderer.shadowMap.enabled = source.scene === "layout" || source.scene === "garden";
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(50, 1, 0.025, 145);
  let fixedAspect: number | undefined;
  let garden: ReturnType<typeof makeGarden> | undefined;
  let layout: Awaited<ReturnType<typeof makeLayout>> | undefined;
  let last: Edits | undefined;
  let closed = false, running = false, frame = 0;
  function paint() {
    renderer.render(scene, camera);
  }
  function draw(pose: Pose, edits: Edits) {
    current = { pose, edits };
    if (!running) return;
    if (last !== edits) {
      if ("buildings" in edits) layout?.edit(edits);
      else garden?.(edits);
      renderer.shadowMap.needsUpdate = true;
      last = edits;
    }
    camera.position.set(pose.x, pose.height, pose.z);
    camera.rotation.set(pose.tilt * DEG, -pose.yaw * DEG, 0, "YXZ");
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    paint();
  }
  function fit() {
    if (source.scene === "panorama") {
      const box = canvas.parentElement!;
      const ratio = pixelRatio(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1);
      if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
    }
    camera.aspect = resize(renderer, fixedAspect);
    draw(current.pose, current.edits);
  }
  function record() {
    if (!canvas.dataset.recording || closed) return;
    paint();
    frame = requestAnimationFrame(record);
  }
  function failed() {
    running = false;
    if (!closed) status("error");
  }
  const size = new ResizeObserver(fit);
  const capture = new MutationObserver(record);
  async function load() {
    if (source.scene === "depth") fixedAspect = await makeRelief(scene, source.image, source.depth ?? "");
    else if (source.scene === "layout") layout = await makeLayout(scene, source.image);
    else if (source.scene === "panorama") await makePanorama(scene,source.image,{
      maxTexture: renderer.capabilities.maxTextureSize,
      signal: lifetime.signal, report, repaint: paint,
    });
    else garden = makeGarden(scene);
    if (closed) return disposeScene(scene);
    if (layout) mapAspect(layout.aspect);
    running = true;
    fit();
    size.observe(canvas.parentElement!);
    capture.observe(canvas, { attributes: true, attributeFilter: ["data-recording"] });
    status("ready");
  }
  canvas.addEventListener("webglcontextlost", failed);
  void load().catch(failed);
  return {
    draw,
    dispose() {
      closed = true;
      lifetime.abort();
      running = false;
      canvas.removeEventListener("webglcontextlost", failed);
      size.disconnect();
      capture.disconnect();
      cancelAnimationFrame(frame);
      disposeScene(scene);
      renderer.dispose();
    },
  };
}

export function useViewport(canvas: RefObject<HTMLCanvasElement | null>, { scene, image, depth }: Source, pose: Pose, edits: Edits) {
  const [status, setStatus] = useState<Status>("loading");
  const [aspect, setAspect] = useState(1);
  const [detail, report] = useState<Detail>();
  const frame = useRef({ pose, edits });
  const draw = useRef<Draw | null>(null);
  useEffect(() => {
    frame.current = { pose, edits };
    draw.current?.(pose, edits);
  }, [pose, edits]);
  useEffect(() => {
    if (!canvas.current) return;
    setStatus("loading");
    try {
      const viewport = view(canvas.current, { scene, image, depth }, setStatus, frame.current, setAspect, report);
      draw.current = viewport.draw;
      return () => {
        draw.current = null;
        viewport.dispose();
      };
    } catch { setStatus("error"); }
  }, [canvas, scene, image, depth]);
  return { status,aspect,detail };
}
