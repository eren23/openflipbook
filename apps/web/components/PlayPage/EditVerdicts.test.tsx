import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";

import type { Page } from "@/lib/session-pages";

import { EditVerdicts } from "./EditVerdicts";

const page: Page = { nodeId: "n2", parentId: "n1", sessionId: "s", query: "harbor", title: "Harbor", imageDataUrl: "data:image/png;base64,AA" };
const failed: Page = { ...page, viewVerdict: { accepted: false } as never };

function props(change: Partial<ComponentProps<typeof EditVerdicts>> = {}): ComponentProps<typeof EditVerdicts> {
  return { editVerdictChip: null, setEditVerdictChip: vi.fn(), selectFromMap: vi.fn(), page, setPage: vi.fn(), setHistory: vi.fn(), setError: vi.fn(), ...change };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true })));
});
afterEach(() => vi.unstubAllGlobals());

it("shows nothing for a good page that was not edited", () => {
  const { container } = render(<EditVerdicts {...props()} />);
  expect(container.textContent).toBe("");
});

it("goes back to the page before the edit, and can be closed", () => {
  const p = props({ editVerdictChip: { text: "The crane moved.", revertTo: "n1" } });
  render(<EditVerdicts {...p} />);
  expect(screen.getByText("The crane moved.")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Use it anyway" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "↩ revert" }));
  expect(p.setEditVerdictChip).toHaveBeenCalledWith(null);
  expect(p.selectFromMap).toHaveBeenCalledWith("n1");
  fireEvent.click(screen.getByRole("button", { name: "Dismiss edit verdict" }));
  expect(p.setEditVerdictChip).toHaveBeenCalledTimes(2);
});

it("offers no way back when there is no page before the edit", () => {
  render(<EditVerdicts {...props({ editVerdictChip: { text: "Done.", revertTo: null } })} />);
  expect(screen.queryByRole("button", { name: "↩ revert" })).toBeNull();
});

it("retries a failed view from the page before it", () => {
  const p = props({ page: failed });
  const { rerender } = render(<EditVerdicts {...p} />);
  fireEvent.click(screen.getByRole("button", { name: "↩ Retry from previous view" }));
  expect(p.selectFromMap).toHaveBeenCalledWith("n1");
  rerender(<EditVerdicts {...p} page={{ ...failed, parentId: null }} />);
  expect(screen.queryByRole("button", { name: "↩ Retry from previous view" })).toBeNull();
});

it("lets the owner use a failed picture and saves that choice", async () => {
  const p = props({ page: failed, editVerdictChip: { text: "Check failed.", revertTo: null } });
  render(<EditVerdicts {...p} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use it anyway" })));
  expect(p.setEditVerdictChip).toHaveBeenCalledWith(null);
  expect(fetch).toHaveBeenCalledWith("/api/nodes/n2", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ check_waived: true }) }));
  const onPage = vi.mocked(p.setPage).mock.lastCall![0] as (v: Page | null) => Page | null;
  expect(onPage(failed)?.checkWaived).toBe(true);
  expect(onPage(null)).toBeNull();
  const onHistory = vi.mocked(p.setHistory).mock.lastCall![0] as (v: { items: Page[]; trail: string[]; trailIdx: number }) => { items: Page[] };
  expect(onHistory({ items: [failed, { ...page, nodeId: "n3" }], trail: [], trailIdx: -1 }).items.map((i) => i.checkWaived)).toEqual([true, undefined]);
  expect(p.setError).not.toHaveBeenCalled();
});

it("says when the choice could not be saved", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
  const p = props({ page: failed });
  render(<EditVerdicts {...p} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Use it anyway" })));
  expect(p.setError).toHaveBeenCalledWith("Could not save that choice. It holds only until you reload.");
});
