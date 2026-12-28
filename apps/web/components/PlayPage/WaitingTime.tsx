"use client";

import { useEffect, useState } from "react";

const QUIET = 10; // seconds. A short wait needs no clock

/** How long you wait already, so that you see that the work goes on. */
export function WaitingTime() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const clock = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(clock);
  }, []);
  if (seconds < QUIET) return null;
  return (
    <span data-testid="waiting-time" aria-hidden className="tabular-nums opacity-70">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
