import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

vi.mock("@/components/creator-notebook", () => ({
  default: ({ title, onClose }: { title: string; onClose: () => void }) => <button type="button" onClick={onClose}>notebook of {title}</button>,
}));

import { PageNotices } from "./PageNotices";

const page: Page = { nodeId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: "data:image/png;base64,AA" };

function props(change: Partial<ComponentProps<typeof PageNotices>> = {}): ComponentProps<typeof PageNotices> {
  return {
    isDraggingFile: false, resuming: false, resumeError: null, setResumeAttempt: vi.fn(), page, uploadRequested: false,
    fileInputRef: { current: null }, notebookOpen: false, sessionId: "s", setNotebookOpen: vi.fn(), spatialError: null,
    spatialRetry: vi.fn(async () => true), spatialCancel: vi.fn(), phase: "ready", error: null, lastGenerateRef: { current: null },
    retryLast: vi.fn(), setFailedCandidate: vi.fn(), setError: vi.fn(), setPhase: vi.fn(), failedCandidate: null,
    ascendCandidate: null, ascendError: null, handleAscend: vi.fn(async () => {}), ascendPending: false, dismissAscend: vi.fn(), ...change,
  };
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });

beforeEach(() => vi.clearAllMocks());

it("shows no notice when all is well", () => {
  const { container } = render(<PageNotices {...props()} />);
  expect(container.innerHTML).toBe("");
});

it("invites the reader to drop a picture, and says that a saved world opens", () => {
  render(<PageNotices {...props({ isDraggingFile: true, resuming: true })} />);
  expect(screen.getByText("Drop an image to start from it")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Opening saved world...");
});

it("tries again to open a saved world", () => {
  const p = props({ resumeError: "World not found" });
  render(<PageNotices {...p} />);
  fireEvent.click(button("Retry saved world"));
  expect((vi.mocked(p.setResumeAttempt).mock.lastCall![0] as (v: number) => number)(1)).toBe(2);
});

it("opens the file picker for a map, and not while a world opens", () => {
  const input = document.createElement("input");
  const click = vi.spyOn(input, "click").mockImplementation(() => {});
  const p = props({ page: null, uploadRequested: true, fileInputRef: { current: input } });
  const { rerender } = render(<PageNotices {...p} />);
  fireEvent.click(button("Choose map image"));
  expect(click).toHaveBeenCalledTimes(1);
  rerender(<PageNotices {...p} resuming />);
  expect(button("Choose map image").disabled).toBe(true);
  rerender(<PageNotices {...p} page={page} />);
  expect(screen.queryByRole("button", { name: "Choose map image" })).toBeNull();
});

it("opens the notebook of this page and closes it", () => {
  const p = props({ notebookOpen: true });
  const { rerender } = render(<PageNotices {...p} />);
  fireEvent.click(button("notebook of Harbor"));
  expect(p.setNotebookOpen).toHaveBeenCalledWith(false);
  rerender(<PageNotices {...p} page={null} />);
  expect(button("notebook of World notes")).toBeTruthy();
});

it("tries the travel picture again or lets it go", () => {
  const p = props({ spatialError: "Picture did not load" });
  render(<PageNotices {...p} />);
  fireEvent.click(button("Retry transition image"));
  fireEvent.click(button("Dismiss transition error"));
  expect(p.spatialRetry).toHaveBeenCalledTimes(1);
  expect(p.spatialCancel).toHaveBeenCalledTimes(1);
});

it("says why a page was not made, tries again and can be closed", () => {
  const p = props({ phase: "error", lastGenerateRef: { current: {} as never } });
  const { rerender } = render(<PageNotices {...p} />);
  expect(screen.getByRole("alert").textContent).toContain("Generation failed.");
  fireEvent.click(button("↻ Try again"));
  expect(p.retryLast).toHaveBeenCalledTimes(1);
  fireEvent.click(button("Dismiss generation error"));
  expect(p.setFailedCandidate).toHaveBeenCalledWith(null);
  expect(p.setError).toHaveBeenCalledWith(null);
  expect(p.setPhase).toHaveBeenCalledWith("ready");
  rerender(<PageNotices {...p} phase="ready" error="The painter is busy" />);
  expect(screen.getByRole("alert").textContent).toContain("The painter is busy");
  expect(screen.queryByRole("button", { name: "↻ Try again" })).toBeNull();
  rerender(<PageNotices {...p} phase="ready" error="No paint" page={{ ...page, unpainted: true }} />);
  expect(button("↻ Try again")).toBeTruthy();
});

it("shows a picture that was not added to the world", () => {
  render(<PageNotices {...props({ failedCandidate: "data:image/png;base64,BB" })} />);
  expect(screen.getByRole("img", { name: "Unpublished candidate" }).getAttribute("src")).toBe("data:image/png;base64,BB");
});

it("shows a wider view that was not added, with a retry and a way to drop it", () => {
  const p = props({ ascendCandidate: "data:image/png;base64,CC", ascendError: "The quay moved" });
  const { rerender } = render(<PageNotices {...p} />);
  expect(screen.getByText("The quay moved")).toBeTruthy();
  fireEvent.click(button("Retry"));
  fireEvent.click(button("Dismiss wider view"));
  expect(p.handleAscend).toHaveBeenCalledTimes(1);
  expect(p.dismissAscend).toHaveBeenCalledTimes(1);
  rerender(<PageNotices {...p} ascendPending />);
  expect(button("Retry").disabled).toBe(true);
});
