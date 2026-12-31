"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type {
  Entity,
  EntityEditPlan,
  EntityKind,
  WorldEntityGeo,
  WorldEntityMutation,
} from "@openflipbook/config";

import GeoEditSection from "./GeoEditSection";
import { ScanSearch } from "lucide-react";

type MutateFn = (
  mutation: WorldEntityMutation
) => Promise<{ ok: boolean; error?: string }>;

interface Props {
  onInspectPlace?: (entityId: string) => void;
  open: boolean;
  onClose: () => void;
  entities: Entity[];
  loading: boolean;
  error: string | null;
  // In-image hover chip overlay toggle. Optional so this component
  // remains usable in isolation (tests pass when omitted).
  chipsEnabled?: boolean;
  onToggleChips?: () => void;
  // User-override CRUD. When true, each card exposes pin / rename / delete
  // affordances; when false (the default), the codex stays read-only. Driven
  // by the WORLD_OVERRIDE_ENABLED env flag the server surfaces on the snapshot.
  overrideEnabled?: boolean;
  onMutate?: MutateFn;
  // Geometric world (GEOMETRIC_WORLD): pass the session id to surface the
  // NL-editable map section. Omitted → the section is absent (no behaviour
  // change), so this stays additive + opt-in.
  geoEditSessionId?: string;
  // Seed the geo editor's instruction box (the context menu's "move/resize
  // this…" routes here). Forwarded verbatim to GeoEditSection.
  geoEditPrefill?: { text: string; nonce: number } | null | undefined;
  // E4 apply-to-image: after a geo plan lands, let the pixels follow.
  onGeoApplyToImage?:
    | ((plan: EntityEditPlan, entitiesAtApply: WorldEntityGeo[]) => void)
    | undefined;
  onGeoChanged?: (() => void) | undefined;
}

interface UndoToastState {
  id: string;
  name: string;
  expiresAt: number;
}

const KIND_ORDER: EntityKind[] = ["person", "place", "item", "creature"];
const KIND_LABEL: Record<EntityKind, string> = {
  person: "People",
  place: "Places",
  item: "Items",
  creature: "Creatures",
};
// Single uppercase letter shown in the colored kind badge. Letters chosen
// for visual distinctness without overlap.
const KIND_INITIAL: Record<EntityKind, string> = {
  person: "P",
  place: "L",
  item: "I",
  creature: "C",
};
const KIND_TINT: Record<EntityKind, string> = {
  // Slightly varied tints help skim a long codex by silhouette alone.
  // All sit comfortably on the light + dark canvas without restyling.
  person: "bg-sky-500/15 text-sky-700 dark:text-sky-300 ring-sky-500/30",
  place: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-emerald-500/30",
  item: "bg-amber-500/15 text-amber-700 dark:text-amber-300 ring-amber-500/30",
  creature: "bg-violet-500/15 text-violet-700 dark:text-violet-300 ring-violet-500/30",
};

type TabKind = EntityKind | "all";
type BusyOp = null | "pin" | "rename" | "delete";

function compareEntities(a: Entity, b: Entity): number {
  if (a.pinned_by_user !== b.pinned_by_user) {
    return a.pinned_by_user ? -1 : 1;
  }
  return b.updated_at.localeCompare(a.updated_at);
}

function groupEntities(entities: Entity[]): Record<EntityKind, Entity[]> {
  const byKind: Record<EntityKind, Entity[]> = {
    person: [],
    place: [],
    item: [],
    creature: [],
  };
  for (const entity of entities) {
    byKind[entity.kind]?.push(entity);
  }
  for (const kind of KIND_ORDER) {
    byKind[kind].sort(compareEntities);
  }
  return byKind;
}

function formatEntitySubtitle(count: number, loading: boolean): string {
  if (count > 0) {
    return `${count} entit${count === 1 ? "y" : "ies"}`;
  }
  return loading ? "loading…" : "no entities yet";
}

function restoreElementFocus(element: Element | null) {
  if (element && "focus" in element && typeof (element as HTMLElement).focus === "function") {
    (element as HTMLElement).focus();
  }
}

/**
 * Codex sidebar. Renders the current world-state registry grouped by kind.
 * User-override controls (rename, pin, delete) appear per card only when
 * `overrideEnabled`; otherwise the view is read-only.
 */
export function CodexPanel({
  open,
  onClose,
  entities,
  loading,
  error,
  chipsEnabled,
  onToggleChips,
  overrideEnabled,
  onMutate,
  geoEditSessionId,
  geoEditPrefill,
  onGeoApplyToImage,
  onGeoChanged,
  onInspectPlace,
}: Props) {
  const [tab, setTab] = useState<TabKind>("all");
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const openerRef = useRef<Element | null>(null);
  // Undo toast surfaces for ~5s after a delete; the entity stays reachable via
  // undo_delete during that window.
  const [undoToast, setUndoToast] = useState<UndoToastState | null>(null);
  // Tick the toast at 4Hz so the countdown stays visible.
  const [, setUndoTick] = useState(0);

  useEffect(() => {
    if (!undoToast) return;
    const interval = setInterval(() => setUndoTick((t) => t + 1), 250);
    const timeout = setTimeout(
      () => setUndoToast(null),
      Math.max(0, undoToast.expiresAt - Date.now())
    );
    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [undoToast]);

  // Move focus into the panel on open + return it to the prior focus on close.
  // No full focus trap — keyboard users can still Tab back out and `K` / Escape
  // both close cleanly.
  useEffect(() => {
    if (typeof document === "undefined") return;
    if (open) {
      openerRef.current = document.activeElement;
      const id = requestAnimationFrame(() => {
        closeButtonRef.current?.focus();
      });
      return () => cancelAnimationFrame(id);
    }
    restoreElementFocus(openerRef.current);
    openerRef.current = null;
  }, [open]);

  const grouped = useMemo(() => groupEntities(entities), [entities]);
  const visible = useMemo<Entity[]>(() => {
    if (tab === "all") return KIND_ORDER.flatMap((k) => grouped[k]);
    return grouped[tab];
  }, [tab, grouped]);

  const handleDeleted = (id: string, name: string) => {
    setUndoToast({ id, name, expiresAt: Date.now() + 5000 });
  };

  // Tailwind's class scanner only emits classes it sees as full string
  // literals — `pointer-events-${expr}` never gets compiled. Use the two
  // literal classes via a static toggle so the closed panel can't intercept
  // clicks on the right edge of the page surface.
  const panelClasses = open
    ? "pointer-events-auto translate-x-0"
    : "pointer-events-none translate-x-full";

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="codex-panel-title"
      aria-hidden={!open}
      inert={!open}
      className={`${panelClasses} fixed right-0 top-0 z-[55] h-full w-full max-w-sm transform transition-transform duration-200`}
    >
      <div className="flex h-full flex-col border-l border-[var(--color-edge)] bg-[var(--color-canvas)] shadow-xl">
        <CodexHeader
          entityCount={entities.length}
          loading={loading}
          chipsEnabled={chipsEnabled}
          onToggleChips={onToggleChips}
          onClose={onClose}
          closeButtonRef={closeButtonRef}
        />
        <nav className="flex shrink-0 gap-1 border-b border-[var(--color-edge)] px-3 py-2 text-xs">
          <TabButton
            label={`All (${entities.length})`}
            active={tab === "all"}
            onClick={() => setTab("all")}
          />
          {KIND_ORDER.map((k) => (
            <TabButton
              key={k}
              label={`${KIND_LABEL[k]} (${grouped[k].length})`}
              active={tab === k}
              onClick={() => setTab(k)}
            />
          ))}
        </nav>
        <CodexBody
          tab={tab}
          visible={visible}
          loading={loading}
          error={error}
          overrideEnabled={overrideEnabled}
          onMutate={onMutate}
          onDeleted={handleDeleted}
          onInspectPlace={onInspectPlace}
          geoEditSessionId={geoEditSessionId}
          geoEditPrefill={geoEditPrefill}
          onGeoApplyToImage={onGeoApplyToImage}
          onGeoChanged={onGeoChanged}
        />
        {undoToast && onMutate && (
          <UndoDeleteToast
            toast={undoToast}
            onMutate={onMutate}
            onDismiss={() => setUndoToast(null)}
          />
        )}
      </div>
    </aside>
  );
}

function CodexHeader({
  entityCount,
  loading,
  chipsEnabled,
  onToggleChips,
  onClose,
  closeButtonRef,
}: {
  entityCount: number;
  loading: boolean;
  chipsEnabled?: boolean | undefined;
  onToggleChips?: (() => void) | undefined;
  onClose: () => void;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
}) {
  return (
    <header className="flex items-center justify-between border-b border-[var(--color-edge)] px-4 py-3">
      <div>
        <h2 id="codex-panel-title" className="font-display text-base">
          Codex
        </h2>
        <p className="text-[11px] opacity-70">
          {formatEntitySubtitle(entityCount, loading)}
        </p>
      </div>
      <div className="flex items-center gap-1.5">
        {onToggleChips && (
          <button
            type="button"
            onClick={onToggleChips}
            aria-pressed={Boolean(chipsEnabled)}
            title="Toggle in-image entity chips"
            className={
              "rounded-md border px-2 py-0.5 text-[11px] transition-colors " +
              (chipsEnabled
                ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-canvas)]"
                : "border-[var(--color-edge)] hover:bg-[var(--color-ink)]/10")
            }
          >
            Chips {chipsEnabled ? "on" : "off"}
          </button>
        )}
        <button
          ref={closeButtonRef}
          type="button"
          className="rounded-md border border-[var(--color-edge)] px-2 py-0.5 text-xs hover:bg-[var(--color-ink)]/10"
          onClick={onClose}
          aria-label="Close codex"
        >
          Close
        </button>
      </div>
    </header>
  );
}

function CodexBody({
  tab,
  visible,
  loading,
  error,
  overrideEnabled,
  onMutate,
  onDeleted,
  onInspectPlace,
  geoEditSessionId,
  geoEditPrefill,
  onGeoApplyToImage,
  onGeoChanged,
}: {
  tab: TabKind;
  visible: Entity[];
  loading: boolean;
  error: string | null;
  overrideEnabled?: boolean | undefined;
  onMutate?: MutateFn | undefined;
  onDeleted: (id: string, name: string) => void;
  onInspectPlace?: ((entityId: string) => void) | undefined;
  geoEditSessionId?: string | undefined;
  geoEditPrefill?: { text: string; nonce: number } | null | undefined;
  onGeoApplyToImage?:
    | ((plan: EntityEditPlan, entitiesAtApply: WorldEntityGeo[]) => void)
    | undefined;
  onGeoChanged?: (() => void) | undefined;
}) {
  const showEmpty = !error && visible.length === 0 && !loading;
  const editable = Boolean(overrideEnabled && onMutate);
  return (
    <div className="flex-1 overflow-y-auto px-3 py-2">
      {error && (
        <div className="rounded border border-red-400/40 bg-red-400/10 p-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {showEmpty && (
        <p className="px-1 py-6 text-center text-xs opacity-60">
          {tab === "all"
            ? "Generate a few pages with named characters or places — they'll appear here automatically."
            : `No ${KIND_LABEL[tab].toLowerCase()} cataloged yet.`}
        </p>
      )}
      <ul className="space-y-2">
        {visible.map((e) => (
          <EntityCard
            onInspectPlace={onInspectPlace}
            key={e.id}
            entity={e}
            editable={editable}
            onMutate={onMutate}
            onDeleted={onDeleted}
          />
        ))}
      </ul>
      {overrideEnabled && geoEditSessionId && (
        <section className="mt-4 border-t border-[var(--color-edge)] pt-3">
          <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide opacity-60">
            Map · geometry
          </h3>
          <GeoEditSection
            sessionId={geoEditSessionId}
            prefill={geoEditPrefill}
            onApplyToImage={onGeoApplyToImage}
            onChanged={onGeoChanged}
          />
        </section>
      )}
    </div>
  );
}

function UndoDeleteToast({
  toast,
  onMutate,
  onDismiss,
}: {
  toast: UndoToastState;
  onMutate: MutateFn;
  onDismiss: () => void;
}) {
  const secondsLeft = Math.max(
    0,
    Math.ceil((toast.expiresAt - Date.now()) / 1000)
  );
  return (
    <div className="border-t border-[var(--color-edge)] bg-[var(--color-canvas)] px-3 py-2 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate">
          Deleted <span className="font-medium">{toast.name}</span>
        </span>
        <button
          type="button"
          onClick={() => {
            void onMutate({ op: "undo_delete", id: toast.id }).then((out) => {
              if (out.ok) onDismiss();
            });
          }}
          className="rounded-md border border-[var(--color-edge)] px-2 py-0.5 hover:bg-[var(--color-ink)]/10"
        >
          Undo ({secondsLeft}s)
        </button>
      </div>
    </div>
  );
}

function TabButton({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`rounded-md border px-2 py-1 transition-colors ${
        active
          ? "border-[var(--color-edge)] bg-[var(--color-ink)]/10"
          : "border-transparent hover:border-[var(--color-edge)]/60"
      }`}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function EntityCard({
  entity,
  editable,
  onMutate,
  onDeleted,
  onInspectPlace,
}: {
  entity: Entity;
  editable: boolean;
  onMutate?: MutateFn | undefined;
  onDeleted?: ((id: string, name: string) => void) | undefined;
  onInspectPlace?: ((entityId: string) => void) | undefined;
}) {
  const resolving = !entity.appearance;
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState(entity.name);
  const [busyOp, setBusyOp] = useState<BusyOp>(null);
  const [opError, setOpError] = useState<string | null>(null);

  // Reset rename buffer when the canonical name changes from elsewhere
  // (e.g. extractor presence-ping updates a value, or another tab edits).
  useEffect(() => {
    setRenameValue(entity.name);
  }, [entity.name]);

  const run = async (
    op: "pin" | "rename" | "delete",
    mutation: WorldEntityMutation
  ): Promise<boolean> => {
    if (!onMutate) return false;
    setBusyOp(op);
    setOpError(null);
    const out = await onMutate(mutation);
    setBusyOp(null);
    if (!out.ok) {
      setOpError(out.error ?? "mutation failed");
      return false;
    }
    if (op === "rename") setRenameOpen(false);
    return true;
  };

  const commitRename = () => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed === entity.name) {
      setRenameOpen(false);
      return;
    }
    void run("rename", { op: "rename", id: entity.id, name: trimmed });
  };

  const cancelRename = () => {
    setRenameOpen(false);
    setRenameValue(entity.name);
  };

  return (
    <li
      className={`group rounded-lg border border-[var(--color-edge)] bg-[var(--color-canvas)] p-3 transition-shadow hover:shadow-sm ${
        resolving ? "opacity-60" : ""
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-md font-mono text-sm ring-1 ${
            KIND_TINT[entity.kind]
          }`}
          title={KIND_LABEL[entity.kind]}
          aria-label={KIND_LABEL[entity.kind]}
        >
          {KIND_INITIAL[entity.kind]}
        </span>
        <div className="min-w-0 flex-1">
          <EntityTitleRow
            entity={entity}
            renameOpen={renameOpen}
            renameValue={renameValue}
            onRenameChange={setRenameValue}
            onCommitRename={commitRename}
            onCancelRename={cancelRename}
          />
          {entity.aliases.length > 0 && (
            <p className="mt-0.5 truncate text-[11px] opacity-60">
              aka {entity.aliases.join(", ")}
            </p>
          )}
          <p
            className={`mt-1.5 text-xs leading-snug ${
              resolving ? "italic opacity-50" : "opacity-80"
            }`}
          >
            {resolving ? "resolving…" : entity.appearance}
          </p>
        </div>
      </div>
      <EntityDetails entity={entity} onInspectPlace={onInspectPlace} />
      {editable && (
        <EntityCardActions
          entity={entity}
          renameOpen={renameOpen}
          busyOp={busyOp}
          onRun={run}
          onToggleRename={() => (renameOpen ? cancelRename() : setRenameOpen(true))}
          onDeleted={onDeleted}
        />
      )}
      {opError && (
        <p className="mt-1 pl-11 text-[11px] text-red-700 dark:text-red-300">
          {opError}
        </p>
      )}
    </li>
  );
}

function EntityTitleRow({
  entity,
  renameOpen,
  renameValue,
  onRenameChange,
  onCommitRename,
  onCancelRename,
}: {
  entity: Entity;
  renameOpen: boolean;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
}) {
  const showLowBadge =
    entity.confidence > 0 && entity.confidence < 0.5 && !entity.pinned_by_user;
  return (
    <div className="flex items-center gap-1.5">
      {renameOpen ? (
        <input
          autoFocus
          value={renameValue}
          onChange={(e) => onRenameChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onCommitRename();
            else if (e.key === "Escape") onCancelRename();
          }}
          className="min-w-0 flex-1 rounded border border-[var(--color-edge)] bg-transparent px-1.5 py-0.5 text-sm outline-none focus:border-[var(--color-ink)]"
          aria-label="Rename entity"
        />
      ) : (
        <h3 className="truncate font-medium text-sm">{entity.name}</h3>
      )}
      {entity.pinned_by_user && (
        <span
          className="rounded-full bg-[var(--color-ink)]/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider opacity-70"
          title="Pinned by you"
        >
          pinned
        </span>
      )}
      {showLowBadge && (
        <span
          className="rounded-full border border-yellow-500/40 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-yellow-700 dark:text-yellow-300"
          title="Low confidence — may be noise"
        >
          low
        </span>
      )}
    </div>
  );
}

function EntityDetails({
  entity,
  onInspectPlace,
}: {
  entity: Entity;
  onInspectPlace?: ((entityId: string) => void) | undefined;
}) {
  const stateEntries = Object.entries(entity.state);
  const appearances = entity.appears_on_node_ids.length;
  return (
    <>
      {entity.facts.length > 0 && (
        <ul className="mt-2 space-y-0.5 pl-11 text-[11px] opacity-75">
          {entity.facts.slice(0, 4).map((f, i) => (
            <li key={i} className="flex gap-1">
              <span className="opacity-50">·</span>
              <span>{f}</span>
            </li>
          ))}
          {entity.facts.length > 4 && (
            <li className="opacity-50">+{entity.facts.length - 4} more</li>
          )}
        </ul>
      )}
      {stateEntries.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1 pl-11">
          {stateEntries.map(([k, v]) => (
            <span
              key={k}
              className="rounded bg-[var(--color-ink)]/8 px-1.5 py-0.5 font-mono text-[10px]"
            >
              {k}: {String(v)}
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center justify-between pl-11 text-[10px] opacity-60">
        <span>
          {appearances} appearance{appearances === 1 ? "" : "s"}
        </span>
        {entity.confidence > 0 && (
          <span>conf {Math.round(entity.confidence * 100)}</span>
        )}
      </div>
      {entity.kind === "place" && onInspectPlace && (
        <button
          aria-label={`Inspect ${entity.name}`}
          title="Inspect place"
          onClick={() => onInspectPlace(entity.id)}
          className="mt-2 flex items-center gap-2 rounded border border-[var(--color-edge)] px-2 py-1 text-xs"
        >
          <ScanSearch size={14} />
          Inspect
        </button>
      )}
    </>
  );
}

function EntityCardActions({
  entity,
  renameOpen,
  busyOp,
  onRun,
  onToggleRename,
  onDeleted,
}: {
  entity: Entity;
  renameOpen: boolean;
  busyOp: BusyOp;
  onRun: (
    op: "pin" | "rename" | "delete",
    mutation: WorldEntityMutation
  ) => Promise<boolean>;
  onToggleRename: () => void;
  onDeleted?: ((id: string, name: string) => void) | undefined;
}) {
  const handleDelete = () => {
    if (entity.pinned_by_user) return;
    const confirmed =
      typeof window !== "undefined"
        ? window.confirm(
            `Delete entity "${entity.name}"? Soft-deleted — the extractor won't re-add it, and you can undo for ~5s.`
          )
        : true;
    if (!confirmed) return;
    void onRun("delete", { op: "delete", id: entity.id }).then((ok) => {
      if (ok && onDeleted) onDeleted(entity.id, entity.name);
    });
  };

  return (
    <div className="mt-2 flex flex-wrap items-center justify-end gap-1 pl-11 text-[11px]">
      <CardActionButton
        label={entity.pinned_by_user ? "Unpin" : "Pin"}
        busy={busyOp === "pin"}
        onClick={() =>
          void onRun("pin", {
            op: "pin",
            id: entity.id,
            pinned: !entity.pinned_by_user,
          })
        }
      />
      <CardActionButton
        label={renameOpen ? "Cancel" : "Rename"}
        busy={busyOp === "rename"}
        onClick={onToggleRename}
      />
      <CardActionButton
        label="Delete"
        destructive
        busy={busyOp === "delete"}
        disabled={entity.pinned_by_user}
        title={
          entity.pinned_by_user
            ? "Unpin first — pinned entities cannot be deleted"
            : undefined
        }
        onClick={handleDelete}
      />
    </div>
  );
}

function CardActionButton({
  label,
  busy,
  destructive,
  disabled,
  title,
  onClick,
}: {
  label: string;
  busy: boolean;
  destructive?: boolean;
  disabled?: boolean;
  title?: string | undefined;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      title={title}
      className={
        "rounded-md border px-1.5 py-0.5 transition-colors disabled:opacity-40 " +
        (destructive
          ? "border-red-500/40 text-red-700 hover:bg-red-500/10 dark:text-red-300"
          : "border-[var(--color-edge)] hover:bg-[var(--color-ink)]/10")
      }
    >
      {busy ? "…" : label}
    </button>
  );
}
