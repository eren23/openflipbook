"use client";

import { useEffect, useRef, useState } from "react";

type EngineMessage = { type?: string; what?: string; why?: string; name?: string };

const fromEngine = (event: MessageEvent, frame: HTMLIFrameElement | null) =>
  event.origin === window.location.origin && event.source === frame?.contentWindow;

/** Without this the walk keys do nothing until the first click into the picture. */
const giveKeys = (frame: HTMLIFrameElement | null) => {
  if (document.activeElement === document.body) frame?.focus();
};

/** The engine in a full window. It shows only what its own frame says. */
export function WalkFrame({ src, title }: { src: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState("");
  const [visit, setVisit] = useState("");
  useEffect(() => {
    const hear = (event: MessageEvent<EngineMessage | null>) => {
      if (!fromEngine(event, frame.current) || event.data?.type !== "city") return;
      const { what, why, name } = event.data;
      if (what === "ready") {
        setReady(true);
        giveKeys(frame.current);
      }
      if (what === "failed") setFailed(String(why ?? ""));
      if (what === "visit") setVisit(String(name ?? ""));
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);
  return (
    <>
      <iframe ref={frame} src={src} title={title} allow="fullscreen" className="h-full w-full border-0" />
      {/* The engine shows all this on its own page. These lines are for screen readers. */}
      {!failed && <p role="status" className="sr-only">{ready ? visit : "Opening the place..."}</p>}
      {failed && <p role="alert" className="sr-only">This place could not open: {failed}</p>}
    </>
  );
}
