"use client";

import { useEffect, useState } from "react";

import type { EntityEditPlan, WorldEntityGeo } from "@openflipbook/config";

interface Props {
  entities: WorldEntityGeo[];
  // Resolve an instruction to a plan. dryRun=true previews (no write); dryRun=false
  // applies. Wired to POST /api/world/:id/edit-entities by the container.
  onSubmit: (instruction: string, dryRun: boolean) => Promise<EntityEditPlan>;
  // Seed the instruction box from outside (the context menu's "move/resize
  // this…"); the nonce makes repeat prefills with identical text still land.
  prefill?: { text: string; nonce: number } | null | undefined;
  // E4 apply-to-image: offered after a successful apply — the coordinates
  // moved, this lets the PIXELS follow (parent turns the plan into a page
  // edit). `entitiesAtApply` is the pre-apply snapshot, so a removed
  // entity's label is still resolvable after the map refetches. Omitted →
  // no affordance (the panel stays usable standalone).
  onApplyToImage?:
    | ((plan: EntityEditPlan, entitiesAtApply: WorldEntityGeo[]) => void)
    | undefined;
}

type Phase = "idle" | "busy" | "confirm";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Order each place immediately before its sub-entities so the nesting reads
// top-down; a child's (x,y) is LOCAL to its place (that's the whole point).
function sortGeoEntities(entities: WorldEntityGeo[]): WorldEntityGeo[] {
  return [...entities].sort((a, b) => {
    const ka = a.parent_id ?? a.id;
    const kb = b.parent_id ?? b.id;
    if (ka !== kb) return ka < kb ? -1 : 1;
    // within a group: the parent first, then children by id
    if (a.id === ka) return -1;
    if (b.id === kb) return 1;
    return a.id < b.id ? -1 : 1;
  });
}

function GeoEntityChip({
  entity,
  parent,
}: {
  entity: WorldEntityGeo;
  parent: WorldEntityGeo | null;
}) {
  return (
    <li className={"flex items-center gap-1.5" + (parent ? " pl-3" : "")}>
      {parent && <span className="text-stone-300">↳</span>}
      <span className="font-medium">{entity.label || entity.id}</span>
      <span className="text-stone-400">
        ({Math.round(entity.pos.x)},{Math.round(entity.pos.y)}) · h
        {Math.round(entity.height)}
        {entity.elevation ? ` ↑${Math.round(entity.elevation)}` : ""}
      </span>
      {parent && (
        <span className="text-[10px] text-stone-400">in {parent.label}</span>
      )}
      <span className="rounded bg-stone-200 px-1 text-[10px] text-stone-500">
        {entity.source}
      </span>
    </li>
  );
}

function GeoEntityList({ entities }: { entities: WorldEntityGeo[] }) {
  if (entities.length === 0) {
    return (
      <ul className="space-y-0.5 text-xs text-stone-600" data-testid="geo-chips">
        <li className="italic text-stone-400">no map entities yet</li>
      </ul>
    );
  }
  const byId = new Map(entities.map((e) => [e.id, e]));
  const ordered = sortGeoEntities(entities);
  return (
    <ul className="space-y-0.5 text-xs text-stone-600" data-testid="geo-chips">
      {ordered.map((entity) => (
        <GeoEntityChip
          key={entity.id}
          entity={entity}
          parent={entity.parent_id ? byId.get(entity.parent_id) ?? null : null}
        />
      ))}
    </ul>
  );
}

function ConfirmEditCard({
  plan,
  onApply,
  onCancel,
}: {
  plan: EntityEditPlan;
  onApply: () => void;
  onCancel: () => void;
}) {
  const blastCount = plan.blast_radius.length;
  const editSummary = `${plan.edits.length} edit${plan.edits.length === 1 ? "" : "s"}. `;
  const blastSummary =
    blastCount > 0
      ? `Restages ${blastCount} saved scene${blastCount === 1 ? "" : "s"}.`
      : "No saved scenes affected.";
  return (
    <div
      className="flex flex-col gap-1 rounded border border-blue-200 bg-blue-50 p-2"
      data-testid="confirm"
    >
      <p className="text-xs text-stone-700">
        {editSummary}
        {blastSummary}
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onApply}
          className="rounded bg-blue-600 px-2 py-1 text-xs text-white"
        >
          Apply{blastCount > 0 ? " & flag for restage" : ""}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded px-2 py-1 text-xs text-stone-500"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function ApplyToImageBanner({
  onApply,
  onSkip,
}: {
  onApply: () => void;
  onSkip: () => void;
}) {
  return (
    <div
      className="flex items-center gap-2 rounded border border-emerald-200 bg-emerald-50 p-2 text-xs text-stone-700"
      data-testid="apply-to-image"
    >
      <span>✓ map updated — the page&apos;s pixels haven&apos;t moved yet.</span>
      <button
        type="button"
        className="rounded bg-emerald-600 px-2 py-1 text-white"
        onClick={onApply}
      >
        Apply to image
      </button>
      <button
        type="button"
        className="rounded px-1.5 py-1 text-stone-500"
        onClick={onSkip}
      >
        Skip
      </button>
    </div>
  );
}

// The living, NL-editable entity list. Shows each map entity's geometry as a
// chip, takes a natural-language edit, previews the structured plan + its
// blast-radius ("restages N scenes"), then applies on confirm. Presentational —
// the network lives in onSubmit. Rendered only behind the world-override flag.
export default function GeoEditPanel({
  entities,
  onSubmit,
  prefill,
  onApplyToImage,
}: Props) {
  const [instruction, setInstruction] = useState("");
  const [plan, setPlan] = useState<EntityEditPlan | null>(null);
  // The last plan that LANDED on the map + the entity snapshot it applied
  // against — the apply-to-image offer's subject.
  const [appliedPlan, setAppliedPlan] = useState<{
    plan: EntityEditPlan;
    entities: WorldEntityGeo[];
  } | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!prefill) return;
    setInstruction(prefill.text);
    setPlan(null);
    setAppliedPlan(null);
    setError(null);
    setPhase("idle");
  }, [prefill]);

  const preview = async () => {
    const instr = instruction.trim();
    if (!instr) return;
    setPhase("busy");
    setError(null);
    try {
      const p = await onSubmit(instr, true);
      setPlan(p);
      if (p.edits.length === 0) {
        setError("No change understood from that instruction.");
        setPhase("idle");
      } else {
        setPhase("confirm");
      }
    } catch (e) {
      setError(errorMessage(e));
      setPhase("idle");
    }
  };

  const apply = async () => {
    setPhase("busy");
    setError(null);
    try {
      await onSubmit(instruction.trim(), false);
      setAppliedPlan(plan ? { plan, entities: [...entities] } : null);
      setPlan(null);
      setInstruction("");
      setPhase("idle");
    } catch (e) {
      setError(errorMessage(e));
      setPhase("confirm");
    }
  };

  const cancel = () => {
    setPlan(null);
    setPhase("idle");
  };

  const handleApplyToImage = () => {
    if (!appliedPlan || !onApplyToImage) return;
    const p = appliedPlan;
    setAppliedPlan(null);
    onApplyToImage(p.plan, p.entities);
  };

  const showApplyBanner = Boolean(appliedPlan && onApplyToImage && phase === "idle" && !plan);

  return (
    <div className="flex flex-col gap-2" data-testid="geo-edit">
      <GeoEntityList entities={entities} />

      <textarea
        value={instruction}
        onChange={(ev) => setInstruction(ev.target.value)}
        placeholder="e.g. move the lighthouse north a bit, make the clock tower taller"
        rows={2}
        className="rounded border border-stone-300 p-1.5 text-xs"
        disabled={phase === "busy"}
        aria-label="natural-language map edit"
      />

      {phase !== "confirm" ? (
        <button
          type="button"
          onClick={preview}
          disabled={phase === "busy" || instruction.trim().length === 0}
          className="self-start rounded bg-blue-600 px-2 py-1 text-xs text-white disabled:opacity-40"
        >
          {phase === "busy" ? "Thinking…" : "Preview edit"}
        </button>
      ) : (
        plan && <ConfirmEditCard plan={plan} onApply={apply} onCancel={cancel} />
      )}

      {showApplyBanner && (
        <ApplyToImageBanner
          onApply={handleApplyToImage}
          onSkip={() => setAppliedPlan(null)}
        />
      )}

      {error && (
        <p className="text-xs text-red-600" data-testid="geo-error">
          {error}
        </p>
      )}
    </div>
  );
}
