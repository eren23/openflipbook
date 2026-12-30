import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { MovingPicture } from "./MovingPicture";

function open({ still = false } = {}) {
  vi.stubGlobal("matchMedia", () => ({ matches: still }));
  const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue();
  const tap = vi.fn();
  const { container } = render(<div onClick={tap}><MovingPicture nodeId="one" /></div>);
  return { play, pause, tap, clip: container.querySelector("video")! };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("plays over the picture without a sound, and a tap goes to the drawing", () => {
  const { play, pause, tap, clip } = open();
  expect(clip.getAttribute("src")).toBe("/api/nodes/one/loop");
  expect([clip.loop, clip.muted]).toEqual([true, true]);
  expect(play).toHaveBeenCalledOnce();
  expect(clip.parentElement!.className).toContain("pointer-events-none");

  const sound = screen.getByRole("button", { name: "Sound" });
  fireEvent.click(sound);
  expect(clip.muted).toBe(false);
  expect(sound.getAttribute("aria-pressed")).toBe("true");

  fireEvent.play(clip);
  fireEvent.click(screen.getByRole("button", { name: "Pause" }));
  expect(pause).toHaveBeenCalledOnce();
  expect(tap).not.toHaveBeenCalled(); // the two buttons open no page
});

it("rests for people who switched off motion, until they start it", () => {
  const { play } = open({ still: true });
  expect(play).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Play" }));
  expect(play).toHaveBeenCalledOnce();
});
