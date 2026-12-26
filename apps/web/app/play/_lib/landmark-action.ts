import type { ImageTier, WorldEntityGeo } from "@openflipbook/config";
import { projectCost, formatCostRange } from "@/lib/cost-estimate";
import { walkUrl } from "@/lib/play-url";

export type LandmarkAction = "walk" | "illustrate" | "cancel";
const preference = (world: string) => "landmark-action:" + world;

export function resetLandmarkAction(world: string) {
  try { localStorage.removeItem(preference(world)); } catch { /* Storage is optional. */ }
}

function remembered(world: string) {
  try { return localStorage.getItem(preference(world)); } catch { return null; }
}

export function chooseLandmarkAction(world: string, label: string, estimate: string): Promise<LandmarkAction> {
  const prior = remembered(world);
  if (prior === "walk" || prior === "illustrate") return Promise.resolve(prior);
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "m-auto max-w-sm rounded-2xl bg-stone-50 p-6 text-stone-900 shadow-xl backdrop:bg-black/50";
    const title = document.createElement("h2");
    title.textContent = label;
    title.className = "mb-4 text-xl font-semibold";
    dialog.setAttribute("aria-label", label);
    const remember = document.createElement("input");
    remember.type = "checkbox";
    const option = document.createElement("label");
    option.append(remember, " Remember for this world");
    dialog.append(title);
    function button(action: LandmarkAction, text: string) {
      const el = document.createElement("button");
      el.textContent = text;
      el.className = "my-2 block w-full rounded-lg border border-stone-400 py-3 hover:bg-stone-200";
      el.onclick = () => dialog.close(action);
      dialog.append(el);
    }
    button("walk", "Walk here · free");
    button("illustrate", "Generate illustration · about " + estimate);
    dialog.append(option);
    button("cancel", "Cancel");
    dialog.onclose = () => {
      const result = dialog.returnValue;
      dialog.remove();
      if (result !== "walk" && result !== "illustrate") return resolve("cancel");
      if (remember.checked) {
        try { localStorage.setItem(preference(world), result); } catch { /* Use the choice once. */ }
      }
      resolve(result);
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function handleSavedPlace(world: string, place: WorldEntityGeo | undefined, tier: ImageTier,
  settings: { max_attempts?: number | null; verify?: boolean | null }) {
  if (!place?.scene_id || place.parent_id) return false;
  const estimate = formatCostRange(projectCost({
    tier, maxAttempts: settings.max_attempts ?? 2, verify: settings.verify !== false,
  }, "tap"));
  const choice = await chooseLandmarkAction(world, place.label, estimate);
  if (choice === "walk") window.location.assign(walkUrl(world, place.id));
  return choice !== "illustrate";
}
