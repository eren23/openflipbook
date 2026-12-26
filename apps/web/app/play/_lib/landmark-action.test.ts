import { expect, it } from "vitest";
import { chooseLandmarkAction, resetLandmarkAction } from "./landmark-action";

it("remembers a choice only for the selected world and clears it on reset", async () => {
  const result = chooseLandmarkAction("w", "Lighthouse", "$0.20");
  const dialog = document.querySelector("dialog")!;
  expect(dialog.textContent).toContain("$0.20");
  dialog.querySelector("input")!.checked = true;
  dialog.querySelector("button")!.click();
  expect(await result).toBe("walk");
  expect(await chooseLandmarkAction("w", "House", "$0.20")).toBe("walk");
  resetLandmarkAction("w");
  const again = chooseLandmarkAction("w", "House", "$0.20");
  document.querySelector("dialog")!.close();
  expect(await again).toBe("cancel");
});
