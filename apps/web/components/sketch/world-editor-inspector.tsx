"use client";

import {
  Check,
  Copy,
  Map,
  Plus,
  RectangleHorizontal,
  Trash2,
} from "lucide-react";
import type {
  PlaceComponent,
  PlaceNetwork,
  PlaceSceneDefinition,
  PlaceSceneObject,
  WorldEditProposal,
} from "@openflipbook/config";
import { COMPONENTS, parsePlaceScene } from "@/lib/place-scene";
import {
  FURNISHINGS,
  validateFloorPlacements,
  type FloorPlacement,
} from "@/lib/floor-placement";
import type { MeshJob } from "@/lib/mesh-asset";
import type { MeshOrientation } from "@/lib/mesh-orientation";
import type {
  CapturePlaceView,
  RefreshPlaceView,
  SavedPlaceView,
} from "@/lib/place-view";
import type { WorldEditorView } from "@/lib/world-editor-selection";
import type { WalkWaypoint } from "@/lib/walk-route";
import AdjacentPlaceEditor from "./adjacent-place-editor";
import BuildingInspector from "./building-inspector";
import MaterialEditor, { GroundMaterialEditor } from "./material-editor";
import MeshGenerator from "./mesh-generator";
import MeshOrientationEditor from "./mesh-orientation-editor";
import { WalkVideo } from "./path-video";
import PlaceBuilder from "./place-builder";
import type { CaptureMotion } from "./place-camera-motion";
import PlaceSceneEdits from "./place-scene-edits";
import PlaceViewLibrary from "./place-view-library";
import WorldPublication from "./world-publication";
import s from "./world-editor.module.css";
import {
  buildTemplateDefinition,
  listProposalChanges,
  type Context,
  type DrawingElement,
  type FloorEntry,
} from "./world-editor-helpers";

const DIMENSION_KEYS = ["x", "z", "width", "depth", "height"] as const;

function dimensionLabel(
  key: (typeof DIMENSION_KEYS)[number],
  hasPlacement: boolean
): string {
  if (key === "x") return hasPlacement ? "Local east" : "East";
  if (key === "z") return hasPlacement ? "Local south" : "South";
  if (key === "width") return "Width";
  if (key === "depth") return "Depth";
  return "Height";
}

function dimensionMin(
  key: (typeof DIMENSION_KEYS)[number],
  hasPlacement: boolean
): number {
  if (key === "x" || key === "z") return hasPlacement ? -100 : 0;
  return 0.01;
}

function ObjectDimensionsFields({
  object,
  onUpdate,
}: {
  object: PlaceSceneObject;
  onUpdate: (patch: Partial<PlaceSceneObject>) => void;
}) {
  const hasPlacement = Boolean(object.placement);
  return (
    <div className={s.fields}>
      {DIMENSION_KEYS.map((key) => (
        <label key={key}>
          {dimensionLabel(key, hasPlacement)} (m)
          <input
            aria-label={`Object ${key}`}
            type="number"
            min={dimensionMin(key, hasPlacement)}
            max={100}
            step={0.1}
            value={Number(object[key].toFixed(3))}
            onChange={(e) => onUpdate({ [key]: Number(e.target.value) })}
          />
        </label>
      ))}
      <label>
        Rotation
        <input
          aria-label="Object rotation"
          type="number"
          min={-360}
          max={360}
          step={5}
          value={Math.round((object.heading * 180) / Math.PI)}
          onChange={(e) =>
            onUpdate({ heading: (Number(e.target.value) * Math.PI) / 180 })
          }
        />
      </label>
    </div>
  );
}

function formatMeshMeta(object: PlaceSceneObject): string {
  const roleLabel =
    object.kind === "building"
      ? "Mesh + authored shell / structural collision"
      : `${object.mesh_role === "exterior" ? "Solid exterior / no interior" : "Mesh asset"} / box collision`;
  const scaleLabel =
    object.mesh_scale === "uniform"
      ? "proportions locked"
      : "independent axis sizes";
  return `${roleLabel} / ${scaleLabel}`;
}

function ObjectMeshControls({
  object,
  busy,
  dirty,
  hasProposal,
  onSetMeshStretch,
  onSetMeshOrientation,
  onToggleMeshShell,
}: {
  object: PlaceSceneObject;
  busy: boolean;
  dirty: boolean;
  hasProposal: boolean;
  onSetMeshStretch: (stretch: boolean) => void;
  onSetMeshOrientation: (orientation: MeshOrientation) => void;
  onToggleMeshShell: () => void;
}) {
  if (!object.asset_id) return null;
  const shellStatus = !dirty
    ? "Mesh shell / saved geometry"
    : hasProposal
      ? "Mesh shell / preview validated"
      : "Mesh shell / validation pending";
  return (
    <>
      <label className={s.checkbox}>
        <input
          type="checkbox"
          aria-label="Stretch mesh"
          disabled={busy}
          checked={object.mesh_scale !== "uniform"}
          onChange={(e) => onSetMeshStretch(e.target.checked)}
        />
        Stretch mesh
      </label>
      <span className={s.meshMeta}>{formatMeshMeta(object)}</span>
      <MeshOrientationEditor
        value={object.mesh_orientation}
        disabled={busy}
        onChange={onSetMeshOrientation}
      />
      {!object.placement && (
        <button disabled={busy} onClick={onToggleMeshShell}>
          <RectangleHorizontal size={16} />
          {object.kind === "mesh"
            ? "Add structural shell"
            : "Remove structural shell"}
        </button>
      )}
      {object.kind === "building" && (
        <p role="status" className={s.meshMeta}>
          {shellStatus}
        </p>
      )}
    </>
  );
}

function ObjectRoofControls({
  object,
  onUpdate,
}: {
  object: PlaceSceneObject;
  onUpdate: (patch: Partial<PlaceSceneObject>) => void;
}) {
  if (object.kind !== "tavern" && object.kind !== "house") return null;
  const eaveHeight = object.eave_height ?? (object.height * 11) / 14;
  return (
    <>
      <div className={s.fields}>
        <label>
          Eave height (m)
          <input
            aria-label="Eave height"
            type="number"
            min={0.1}
            max={object.height - 0.05}
            step={0.1}
            value={Number(eaveHeight.toFixed(3))}
            onChange={(e) => onUpdate({ eave_height: Number(e.target.value) })}
          />
        </label>
        <label>
          Ridge offset (m)
          <input
            aria-label="Ridge offset"
            type="number"
            min={-object.width * 0.45}
            max={object.width * 0.45}
            step={0.1}
            value={Number((object.roof_offset ?? 0).toFixed(3))}
            onChange={(e) => onUpdate({ roof_offset: Number(e.target.value) })}
          />
        </label>
      </div>
      <div className={s.addRow} role="group" aria-label="Roof material">
        {(["terracotta", "teal"] as const).map((material) => (
          <button
            key={material}
            title={`${material} roof`}
            aria-label={`${material} roof`}
            aria-pressed={(object.roof_material ?? "terracotta") === material}
            onClick={() => onUpdate({ roof_material: material })}
          >
            <span
              style={{
                display: "block",
                width: 22,
                height: 22,
                background: material === "teal" ? "#438780" : "#9a5140",
                border: "1px solid #647970",
              }}
            />
          </button>
        ))}
      </div>
    </>
  );
}

function ObjectDetailsSection({
  context,
  definition,
  object,
  activeFloorId,
  busy,
  dirty,
  demo,
  newWorld,
  hasProposal,
  onUpdate,
  onError,
  onFloorSelect,
  onSetMeshStretch,
  onSetMeshOrientation,
  onToggleMeshShell,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  object: PlaceSceneObject;
  activeFloorId: string | undefined;
  busy: boolean;
  dirty: boolean;
  demo: boolean;
  newWorld: boolean;
  hasProposal: boolean;
  onUpdate: (patch: Partial<PlaceSceneObject>) => void;
  onError: (msg: string) => void;
  onFloorSelect: (floorId: string) => void;
  onSetMeshStretch: (stretch: boolean) => void;
  onSetMeshOrientation: (orientation: MeshOrientation) => void;
  onToggleMeshShell: () => void;
}) {
  const canEditMaterials = !demo && !newWorld;
  const hasMaterialTarget =
    (object.kind === "building" && Boolean(object.structure)) ||
    object.kind === "path";
  return (
    <>
      {object.kind !== "mesh" && (
        <label className={s.color}>
          Material color
          <input
            aria-label="Material color"
            type="color"
            value={object.color}
            onChange={(e) => onUpdate({ color: e.target.value })}
          />
        </label>
      )}
      {object.kind === "volume" && (
        <span className={s.meshMeta}>
          Authored volume / solid box / no interior
        </span>
      )}
      <ObjectMeshControls
        object={object}
        busy={busy}
        dirty={dirty}
        hasProposal={hasProposal}
        onSetMeshStretch={onSetMeshStretch}
        onSetMeshOrientation={onSetMeshOrientation}
        onToggleMeshShell={onToggleMeshShell}
      />
      {object.kind === "building" && object.structure && (
        <BuildingInspector
          object={object}
          definition={definition}
          activeFloorId={activeFloorId}
          onChange={onUpdate}
          onError={onError}
          onFloorSelect={onFloorSelect}
        />
      )}
      {canEditMaterials && hasMaterialTarget && (
        <MaterialEditor
          key={object.id}
          sessionId={context.session_id}
          object={object}
          onChange={onUpdate}
        />
      )}
      <ObjectRoofControls object={object} onUpdate={onUpdate} />
    </>
  );
}

function ObjectInspector({
  context,
  definition,
  object,
  floors,
  activeFloorId,
  busy,
  dirty,
  demo,
  newWorld,
  hasProposal,
  onUpdate,
  onChange,
  onClearSelected,
  onError,
  onAssignFloor,
  onFloorSelect,
  onDuplicateMesh,
  onSetMeshStretch,
  onSetMeshOrientation,
  onToggleMeshShell,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  object: PlaceSceneObject;
  floors: FloorEntry[];
  activeFloorId: string | undefined;
  busy: boolean;
  dirty: boolean;
  demo: boolean;
  newWorld: boolean;
  hasProposal: boolean;
  onUpdate: (patch: Partial<PlaceSceneObject>) => void;
  onChange: (next: PlaceSceneDefinition) => void;
  onClearSelected: () => void;
  onError: (msg: string) => void;
  onAssignFloor: (floorId: string) => void;
  onFloorSelect: (floorId: string) => void;
  onDuplicateMesh: () => void;
  onSetMeshStretch: (stretch: boolean) => void;
  onSetMeshOrientation: (orientation: MeshOrientation) => void;
  onToggleMeshShell: () => void;
}) {
  const removeObject = () => {
    const next = {
      ...definition,
      objects: definition.objects.filter((o) => o.id !== object.id),
    };
    try {
      validateFloorPlacements(next);
      onChange(next);
      onClearSelected();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  return (
    <div className={s.objectFields}>
      <div className={s.sectionHeading}>
        <h2>{object.kind}</h2>
        {object.kind === "mesh" && (
          <button
            title="Duplicate mesh"
            aria-label="Duplicate mesh"
            disabled={busy || definition.objects.length >= 100}
            onClick={onDuplicateMesh}
          >
            <Copy size={16} />
          </button>
        )}
        <button
          title="Remove object"
          aria-label="Remove object"
          onClick={removeObject}
        >
          <Trash2 size={16} />
        </button>
      </div>
      <label>
        Name
        <input
          aria-label="Object name"
          value={object.label}
          maxLength={100}
          onChange={(e) => onUpdate({ label: e.target.value })}
        />
      </label>
      {FURNISHINGS.includes(object.kind) && floors.length > 0 && (
        <label>
          Placement
          <select
            aria-label="Object floor"
            value={object.placement?.floor_id ?? ""}
            onChange={(e) => onAssignFloor(e.target.value)}
          >
            <option value="">Outdoors</option>
            {floors.map(({ building, floor }) => (
              <option key={floor.id} value={floor.id}>
                {building.label} / {floor.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <ObjectDimensionsFields object={object} onUpdate={onUpdate} />
      <ObjectDetailsSection
        context={context}
        definition={definition}
        object={object}
        activeFloorId={activeFloorId}
        busy={busy}
        dirty={dirty}
        demo={demo}
        newWorld={newWorld}
        hasProposal={hasProposal}
        onUpdate={onUpdate}
        onError={onError}
        onFloorSelect={onFloorSelect}
        onSetMeshStretch={onSetMeshStretch}
        onSetMeshOrientation={onSetMeshOrientation}
        onToggleMeshShell={onToggleMeshShell}
      />
    </div>
  );
}

function ChangeProposalPanel({
  context,
  definition,
  proposal,
  busy,
  demo,
  onApply,
  onCancel,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  proposal: WorldEditProposal;
  busy: boolean;
  demo: boolean;
  onApply: () => void;
  onCancel: () => void;
}) {
  const changes = listProposalChanges(context, definition, proposal);
  return (
    <section className={s.proposal} aria-label="World change preview">
      <h2>Review changes</h2>
      <ul>
        {changes.map((text, i) => (
          <li key={i}>{text}</li>
        ))}
      </ul>
      <p>{proposal.affected_node_ids.length} saved illustrations remain historical.</p>
      <button
        className={s.apply}
        disabled={busy || demo}
        onClick={onApply}
      >
        <Check size={17} />
        Apply to world
      </button>
      <button onClick={onCancel}>Cancel preview</button>
    </section>
  );
}

function PlaceMetadataControls({
  context,
  definition,
  template,
  ankhDemo,
  confirmedScale,
  selected,
  floorId,
  object,
  demo,
  newWorld,
  kind,
  placement,
  shapes,
  shape,
  onTemplateChange,
  onChange,
  onConfirmedScaleChange,
  onSelectGround,
  onSelectObject,
  onError,
  onKindChange,
  onAdd,
  onShapeChange,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  template: string;
  ankhDemo: boolean;
  confirmedScale: boolean;
  selected: string | null;
  floorId: string;
  object: PlaceSceneObject | undefined;
  demo: boolean;
  newWorld: boolean;
  kind: PlaceComponent;
  placement: FloorPlacement | undefined;
  shapes: DrawingElement[];
  shape: string;
  onTemplateChange: (nextTemplate: string, nextDef: PlaceSceneDefinition) => void;
  onChange: (next: PlaceSceneDefinition) => void;
  onConfirmedScaleChange: (confirmed: boolean) => void;
  onSelectGround: () => void;
  onSelectObject: (id: string) => void;
  onError: (msg: string) => void;
  onKindChange: (nextKind: PlaceComponent) => void;
  onAdd: () => void;
  onShapeChange: (nextShape: string) => void;
}) {
  const showGroundMaterial = !object && !floorId && !demo && !newWorld;
  const availableComponents = COMPONENTS.filter(
    (k) => !placement || FURNISHINGS.includes(k)
  );
  return (
    <>
      {!context.scene && (
        <label>
          Starting layout
          <select
            aria-label="Starting layout"
            value={template}
            onChange={(e) => {
              const value = e.target.value;
              onTemplateChange(
                value,
                buildTemplateDefinition(value, ankhDemo, context.initial)
              );
            }}
          >
            <option value="garden">Garden template</option>
            <option value="ankh">Mended Drum street</option>
            <option value="empty">Empty place</option>
          </select>
        </label>
      )}
      <label>
        Place name
        <input
          aria-label="Place name"
          value={definition.label}
          maxLength={160}
          onChange={(e) => onChange({ ...definition, label: e.target.value })}
        />
      </label>
      <div className={s.fields}>
        {(["width", "depth"] as const).map((key) => (
          <label key={key}>
            {key === "width" ? "Place width (m)" : "Place depth (m)"}
            <input
              aria-label={`Place ${key}`}
              type="number"
              min={4}
              max={100}
              step={1}
              value={definition[key]}
              onChange={(e) => {
                onConfirmedScaleChange(false);
                onChange({ ...definition, [key]: Number(e.target.value) });
              }}
            />
          </label>
        ))}
      </div>
      {!context.scene && (
        <label className={s.checkbox}>
          <input
            type="checkbox"
            checked={confirmedScale}
            onChange={(e) => onConfirmedScaleChange(e.target.checked)}
          />
          Confirm authored dimensions
        </label>
      )}
      <h2>Objects</h2>
      <div className={s.objects}>
        <button
          aria-label="Select ground"
          aria-pressed={!selected && !floorId}
          onClick={onSelectGround}
        >
          <i style={{ backgroundColor: "#88a980" }} />
          <span>Ground</span>
          <small>surface</small>
        </button>
        {definition.objects.map((o) => (
          <button
            key={o.id}
            aria-pressed={selected === o.id}
            onClick={() => onSelectObject(o.id)}
          >
            <i style={{ backgroundColor: o.color }} />
            <span>{o.label}</span>
            <small>{o.kind}</small>
          </button>
        ))}
      </div>
      {showGroundMaterial && (
        <GroundMaterialEditor
          sessionId={context.session_id}
          binding={definition.ground_material}
          onChange={(ground_material) => {
            try {
              onChange(parsePlaceScene({ ...definition, ground_material }));
            } catch (e) {
              onError((e as Error).message);
            }
          }}
        />
      )}
      <div className={s.addRow}>
        <select
          aria-label="Component type"
          value={kind}
          onChange={(e) => onKindChange(e.target.value as PlaceComponent)}
        >
          {availableComponents.map((k) => (
            <option key={k} value={k}>
              {k[0]!.toUpperCase() + k.slice(1)}
            </option>
          ))}
        </select>
        <button
          title="Add object"
          aria-label="Add object"
          disabled={definition.objects.length >= 100}
          onClick={onAdd}
        >
          <Plus size={18} />
        </button>
      </div>
      {shapes.length > 0 && (
        <label>
          Drawing shape
          <select
            aria-label="Drawing shape"
            value={shape}
            onChange={(e) => onShapeChange(e.target.value)}
          >
            <option value="">Unbound</option>
            {shapes.map((e, i) => (
              <option key={e.id} value={e.id}>
                {e.type} {i + 1}
              </option>
            ))}
          </select>
        </label>
      )}
    </>
  );
}

function SceneRevisionControls({
  context,
  definition,
  onChange,
  onRestoreRevision,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  onChange: (next: PlaceSceneDefinition) => void;
  onRestoreRevision: (nextDef: PlaceSceneDefinition) => void;
}) {
  return (
    <>
      <details>
        <summary>Entrance</summary>
        <div className={s.fields}>
          {(["x", "z"] as const).map((key) => (
            <label key={key}>
              {key === "x" ? "East" : "South"} (m)
              <input
                aria-label={`Entrance ${key}`}
                type="number"
                step={0.1}
                value={definition.entrance[key]}
                onChange={(e) =>
                  onChange({
                    ...definition,
                    entrance: {
                      ...definition.entrance,
                      [key]: Number(e.target.value),
                    },
                  })
                }
              />
            </label>
          ))}
        </div>
      </details>
      {context.history.length > 1 && (
        <label>
          Restore revision
          <select
            aria-label="Restore revision"
            value=""
            onChange={(e) => {
              const old = context.history.find(
                (h) => h.revision === Number(e.target.value)
              );
              if (old) onRestoreRevision(old.definition);
            }}
          >
            <option value="">Select revision</option>
            {context.history
              .filter((h) => h.revision !== context.scene?.revision)
              .map((h) => (
                <option key={h.revision} value={h.revision}>
                  Revision {h.revision}
                </option>
              ))}
          </select>
        </label>
      )}
    </>
  );
}

function SavedSceneBuilders({
  context,
  mode,
  demo,
  dirty,
  busy,
  placement,
  proposal,
  onAdjacentSaved,
  onBusy,
  onTargetFloorChange,
  onBuilderPreview,
}: {
  context: Context;
  mode: WorldEditorView;
  demo: boolean;
  dirty: boolean;
  busy: boolean;
  placement: FloorPlacement | undefined;
  proposal: WorldEditProposal | null;
  onAdjacentSaved: (pid?: string) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onTargetFloorChange: (target: FloorPlacement | undefined) => void;
  onBuilderPreview: (
    proposal: WorldEditProposal,
    target: FloorPlacement | undefined
  ) => void;
}) {
  if (!context.scene || demo) return null;
  const savedScene = context.scene;
  const reviewingBuildId =
    !busy && mode !== "walk" ? proposal?.generation_job_id : undefined;
  return (
    <>
      <AdjacentPlaceEditor
        key={`${savedScene.place_id}:${savedScene.revision}`}
        scene={savedScene}
        disabled={dirty || mode === "walk"}
        onSaved={onAdjacentSaved}
        onBusy={onBusy}
      />
      <PlaceBuilder
        key={`build:${savedScene.place_id}:${savedScene.revision}`}
        scene={savedScene}
        targetFloor={placement}
        onTargetFloorChange={onTargetFloorChange}
        disabled={dirty || mode === "walk" || busy}
        reviewingBuildId={reviewingBuildId}
        onBusy={onBusy}
        onPreview={onBuilderPreview}
      />
    </>
  );
}

function MeshGeneratorSection({
  sessionId,
  demo,
  newWorld,
  object,
  onPlaceMesh,
  onReplaceMesh,
}: {
  sessionId: string;
  demo: boolean;
  newWorld: boolean;
  object: PlaceSceneObject | undefined;
  onPlaceMesh: (job: Pick<MeshJob, "asset_id" | "prompt">) => Promise<void>;
  onReplaceMesh: (asset: Pick<MeshJob, "asset_id" | "prompt">) => Promise<void>;
}) {
  if (demo || newWorld) return null;
  const replacement = object?.asset_id
    ? { assetId: object.asset_id, replace: onReplaceMesh }
    : undefined;
  return (
    <MeshGenerator
      sessionId={sessionId}
      onPlace={onPlaceMesh}
      {...(replacement ? { replacement } : {})}
    />
  );
}

function PlaceDraftControls(props: {
  context: Context;
  definition: PlaceSceneDefinition;
  mode: WorldEditorView;
  demo: boolean;
  newWorld: boolean;
  dirty: boolean;
  busy: boolean;
  template: string;
  ankhDemo: boolean;
  confirmedScale: boolean;
  selected: string | null;
  floorId: string;
  floors: FloorEntry[];
  activeFloorId: string | undefined;
  placement: FloorPlacement | undefined;
  object: PlaceSceneObject | undefined;
  kind: PlaceComponent;
  shapes: DrawingElement[];
  shape: string;
  proposal: WorldEditProposal | null;
  onAdjacentSaved: (pid?: string) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onTargetFloorChange: (target: FloorPlacement | undefined) => void;
  onBuilderPreview: (
    proposal: WorldEditProposal,
    target: FloorPlacement | undefined
  ) => void;
  onPlaceMesh: (job: Pick<MeshJob, "asset_id" | "prompt">) => Promise<void>;
  onReplaceMesh: (asset: Pick<MeshJob, "asset_id" | "prompt">) => Promise<void>;
  onTemplateChange: (nextTemplate: string, nextDef: PlaceSceneDefinition) => void;
  onChange: (next: PlaceSceneDefinition) => void;
  onConfirmedScaleChange: (confirmed: boolean) => void;
  onSelectGround: () => void;
  onSelectObject: (id: string) => void;
  onClearSelected: () => void;
  onError: (msg: string) => void;
  onKindChange: (nextKind: PlaceComponent) => void;
  onAdd: () => void;
  onShapeChange: (nextShape: string) => void;
  onUpdateObject: (patch: Partial<PlaceSceneObject>) => void;
  onAssignFloor: (floorId: string) => void;
  onFloorSelect: (floorId: string) => void;
  onDuplicateMesh: () => void;
  onSetMeshStretch: (stretch: boolean) => void;
  onSetMeshOrientation: (orientation: MeshOrientation) => void;
  onToggleMeshShell: () => void;
  onRestoreRevision: (nextDef: PlaceSceneDefinition) => void;
  onApplyProposal: () => void;
  onCancelProposal: () => void;
}) {
  const { context, definition, demo, newWorld, dirty, busy, object, proposal } =
    props;
  return (
    <>
      <SavedSceneBuilders
        context={context}
        mode={props.mode}
        demo={demo}
        dirty={dirty}
        busy={busy}
        placement={props.placement}
        proposal={proposal}
        onAdjacentSaved={props.onAdjacentSaved}
        onBusy={props.onBusy}
        onTargetFloorChange={props.onTargetFloorChange}
        onBuilderPreview={props.onBuilderPreview}
      />
      <MeshGeneratorSection
        sessionId={context.session_id}
        demo={demo}
        newWorld={newWorld}
        object={object}
        onPlaceMesh={props.onPlaceMesh}
        onReplaceMesh={props.onReplaceMesh}
      />
      <PlaceMetadataControls
        context={context}
        definition={definition}
        template={props.template}
        ankhDemo={props.ankhDemo}
        confirmedScale={props.confirmedScale}
        selected={props.selected}
        floorId={props.floorId}
        object={object}
        demo={demo}
        newWorld={newWorld}
        kind={props.kind}
        placement={props.placement}
        shapes={props.shapes}
        shape={props.shape}
        onTemplateChange={props.onTemplateChange}
        onChange={props.onChange}
        onConfirmedScaleChange={props.onConfirmedScaleChange}
        onSelectGround={props.onSelectGround}
        onSelectObject={props.onSelectObject}
        onError={props.onError}
        onKindChange={props.onKindChange}
        onAdd={props.onAdd}
        onShapeChange={props.onShapeChange}
      />
      {object && (
        <ObjectInspector
          context={context}
          definition={definition}
          object={object}
          floors={props.floors}
          activeFloorId={props.activeFloorId}
          busy={busy}
          dirty={dirty}
          demo={demo}
          newWorld={newWorld}
          hasProposal={Boolean(proposal)}
          onUpdate={props.onUpdateObject}
          onChange={props.onChange}
          onClearSelected={props.onClearSelected}
          onError={props.onError}
          onAssignFloor={props.onAssignFloor}
          onFloorSelect={props.onFloorSelect}
          onDuplicateMesh={props.onDuplicateMesh}
          onSetMeshStretch={props.onSetMeshStretch}
          onSetMeshOrientation={props.onSetMeshOrientation}
          onToggleMeshShell={props.onToggleMeshShell}
        />
      )}
      <SceneRevisionControls
        context={context}
        definition={definition}
        onChange={props.onChange}
        onRestoreRevision={props.onRestoreRevision}
      />
      {proposal && (
        <ChangeProposalPanel
          context={context}
          definition={definition}
          proposal={proposal}
          busy={busy}
          demo={demo}
          onApply={props.onApplyProposal}
          onCancel={props.onCancelProposal}
        />
      )}
    </>
  );
}

function ConnectedPlaceSelector({
  network,
  mode,
  walkingPlace,
  placeId,
  dirty,
  onOpenPlace,
}: {
  network: PlaceNetwork | null;
  mode: WorldEditorView;
  walkingPlace: string | null;
  placeId: string;
  dirty: boolean;
  onOpenPlace: (pid: string) => void;
}) {
  if (!network) return null;
  const activePlace = mode === "walk" ? (walkingPlace ?? placeId) : placeId;
  return (
    <label>
      Place
      <select
        aria-label="Connected place"
        disabled={dirty}
        value={activePlace}
        onChange={(e) => onOpenPlace(e.target.value)}
      >
        {network.chunks.map((c) => (
          <option key={c.scene.place_id} value={c.scene.place_id}>
            {c.scene.definition.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function InspectorWalkVideo({
  context,
  mode,
  illustratedWalk,
  handoff,
  capture,
  dirty,
  busy,
  cameraPending,
  preparedWalkViews,
  walkQuoteRefresh,
}: {
  context: Context;
  mode: WorldEditorView;
  illustratedWalk: boolean;
  handoff: WalkWaypoint[] | null;
  capture: CapturePlaceView | null;
  dirty: boolean;
  busy: boolean;
  cameraPending: boolean;
  preparedWalkViews: string[];
  walkQuoteRefresh: number;
}) {
  if (!context.scene || illustratedWalk) return null;
  return (
    <WalkVideo
      key={`walk:${context.session_id}:${context.place_id}:${context.scene.revision}`}
      sessionId={context.session_id}
      placeId={context.place_id}
      route={mode === "walk" ? (handoff ?? undefined) : undefined}
      capture={mode === "walk" ? capture : null}
      disabled={dirty || busy || cameraPending}
      initialViewIds={preparedWalkViews}
      refreshKey={walkQuoteRefresh}
    />
  );
}

function SceneMediaTools({
  context,
  definition,
  mode,
  dirty,
  busy,
  cameraPending,
  illustratedWalk,
  handoff,
  capture,
  refreshIllustration,
  refreshView,
  captureMotion,
  illustrationTarget,
  selected,
  objectLabel,
  walkViewsRefresh,
  walkFirstView,
  preparedWalkViews,
  walkQuoteRefresh,
  onLoadCameraPath,
  onArtworkAccepted,
  onCameraPendingChange,
  onOpenIllustration,
  onSelectedViewChange,
  onComposeSelection,
  onSelectObject,
}: {
  context: Context;
  definition: PlaceSceneDefinition;
  mode: WorldEditorView;
  dirty: boolean;
  busy: boolean;
  cameraPending: boolean;
  illustratedWalk: boolean;
  handoff: WalkWaypoint[] | null;
  capture: CapturePlaceView | null;
  refreshIllustration: RefreshPlaceView;
  refreshView: RefreshPlaceView | null;
  captureMotion: CaptureMotion;
  illustrationTarget: HTMLDivElement | null;
  selected: string | null;
  objectLabel: string | undefined;
  walkViewsRefresh: number;
  walkFirstView: string | null;
  preparedWalkViews: string[];
  walkQuoteRefresh: number;
  onLoadCameraPath: (view: SavedPlaceView) => void;
  onArtworkAccepted: () => void;
  onCameraPendingChange: (pending: boolean) => void;
  onOpenIllustration: () => void;
  onSelectedViewChange: (id: string | null) => void;
  onComposeSelection: (() => void) | undefined;
  onSelectObject: (id: string) => void;
}) {
  const scene = context.scene;
  if (!scene) return null;
  const landmarkLabels = scene.definition.objects
    .filter((o) => o.kind === "building")
    .map((o) => o.label);
  const inIllustration = mode === "illustration";
  return (
    <>
      <PlaceViewLibrary
        key={`${context.session_id}:${context.place_id}`}
        onLoadPath={onLoadCameraPath}
        refreshKey={walkViewsRefresh}
        selectedViewId={walkFirstView}
        onArtworkAccepted={onArtworkAccepted}
        onPendingChange={onCameraPendingChange}
        sessionId={context.session_id}
        placeId={context.place_id}
        revision={scene.revision}
        sourceArtworkUrl={context.source_url}
        landmarkLabels={landmarkLabels}
        capture={capture}
        refreshView={inIllustration ? refreshIllustration : refreshView}
        captureMotion={captureMotion}
        disabled={dirty || busy || mode === "reference"}
        surfaceTarget={inIllustration ? illustrationTarget : null}
        onOpenIllustration={onOpenIllustration}
        selectedObject={selected}
        onSelectedViewChange={onSelectedViewChange}
        selectedObjectLabel={objectLabel}
        onComposeSelection={onComposeSelection}
        onSelectObject={(id) => {
          if (definition.objects.some((o) => o.id === id)) onSelectObject(id);
        }}
      />
      {/* A /play walk's route, walked in 3D: checkpoint views along it, then one video. */}
      <InspectorWalkVideo
        context={context}
        mode={mode}
        illustratedWalk={illustratedWalk}
        handoff={handoff}
        capture={capture}
        dirty={dirty}
        busy={busy}
        cameraPending={cameraPending}
        preparedWalkViews={preparedWalkViews}
        walkQuoteRefresh={walkQuoteRefresh}
      />
    </>
  );
}

function SceneEditsPanel({
  context,
  demo,
  savedIdentity,
  selected,
  objectLabel,
  dirty,
  busy,
  mode,
  onPendingChange,
  onProposal,
}: {
  context: Context;
  demo: boolean;
  savedIdentity: string;
  selected: string | null;
  objectLabel: string | undefined;
  dirty: boolean;
  busy: boolean;
  mode: WorldEditorView;
  onPendingChange: (pending: boolean) => void;
  onProposal: (proposal: WorldEditProposal) => void;
}) {
  if (demo || !context.scene) return null;
  return (
    <PlaceSceneEdits
      key={`edit:${savedIdentity}`}
      sessionId={context.session_id}
      placeId={context.place_id}
      baseRevision={context.scene.revision}
      selectedObjectId={selected}
      {...(objectLabel ? { selectedObjectLabel: objectLabel } : {})}
      disabled={dirty || busy || mode === "walk"}
      onPendingChange={onPendingChange}
      onProposal={onProposal}
    />
  );
}

export function WorldEditorInspector(props: {
  context: Context;
  definition: PlaceSceneDefinition;
  savedIdentity: string;
  mode: WorldEditorView;
  network: PlaceNetwork | null;
  walkingPlace: string | null;
  demo: boolean;
  newWorld: boolean;
  dirty: boolean;
  busy: boolean;
  creationRequestPending: boolean;
  sceneEditPending: boolean;
  cameraPending: boolean;
  illustratedWalk: boolean;
  handoff: WalkWaypoint[] | null;
  capture: CapturePlaceView | null;
  refreshIllustration: RefreshPlaceView;
  refreshView: RefreshPlaceView | null;
  captureMotion: CaptureMotion;
  illustrationTarget: HTMLDivElement | null;
  selected: string | null;
  floorId: string;
  floors: FloorEntry[];
  activeFloorId: string | undefined;
  placement: FloorPlacement | undefined;
  object: PlaceSceneObject | undefined;
  template: string;
  ankhDemo: boolean;
  confirmedScale: boolean;
  kind: PlaceComponent;
  shapes: DrawingElement[];
  shape: string;
  proposal: WorldEditProposal | null;
  walkViewsRefresh: number;
  walkFirstView: string | null;
  preparedWalkViews: string[];
  walkQuoteRefresh: number;
  onSceneEditPendingChange: (pending: boolean) => void;
  onSceneEditProposal: (proposal: WorldEditProposal) => void;
  onOpenPlace: (pid: string) => void;
  onLoadCameraPath: (view: SavedPlaceView) => void;
  onArtworkAccepted: () => void;
  onCameraPendingChange: (pending: boolean) => void;
  onOpenIllustration: () => void;
  onSelectedViewChange: (id: string | null) => void;
  onComposeSelection: (() => void) | undefined;
  onAdjacentSaved: (pid?: string) => Promise<void>;
  onBusy: (busy: boolean) => void;
  onTargetFloorChange: (target: FloorPlacement | undefined) => void;
  onBuilderPreview: (
    proposal: WorldEditProposal,
    target: FloorPlacement | undefined
  ) => void;
  onPlaceMesh: (job: Pick<MeshJob, "asset_id" | "prompt">) => Promise<void>;
  onReplaceMesh: (asset: Pick<MeshJob, "asset_id" | "prompt">) => Promise<void>;
  onTemplateChange: (nextTemplate: string, nextDef: PlaceSceneDefinition) => void;
  onChange: (next: PlaceSceneDefinition) => void;
  onConfirmedScaleChange: (confirmed: boolean) => void;
  onSelectGround: () => void;
  onSelectObject: (id: string) => void;
  onClearSelected: () => void;
  onError: (msg: string) => void;
  onKindChange: (nextKind: PlaceComponent) => void;
  onAdd: () => void;
  onShapeChange: (nextShape: string) => void;
  onUpdateObject: (patch: Partial<PlaceSceneObject>) => void;
  onAssignFloor: (floorId: string) => void;
  onFloorSelect: (floorId: string) => void;
  onDuplicateMesh: () => void;
  onSetMeshStretch: (stretch: boolean) => void;
  onSetMeshOrientation: (orientation: MeshOrientation) => void;
  onToggleMeshShell: () => void;
  onRestoreRevision: (nextDef: PlaceSceneDefinition) => void;
  onApplyProposal: () => void;
  onCancelProposal: () => void;
}) {
  const { context, mode, network, demo, dirty, busy, object } = props;
  const showSavedSceneTools = !demo && Boolean(context.scene);
  return (
    <aside
      className={s.inspector}
      inert={busy || props.creationRequestPending}
    >
      <SceneEditsPanel
        context={context}
        demo={demo}
        savedIdentity={props.savedIdentity}
        selected={props.selected}
        objectLabel={object?.label}
        dirty={dirty}
        busy={busy}
        mode={mode}
        onPendingChange={props.onSceneEditPendingChange}
        onProposal={props.onSceneEditProposal}
      />
      <div inert={props.sceneEditPending} data-testid="world-edit-controls">
        {showSavedSceneTools && (
          <WorldPublication
            key={`publication:${context.session_id}`}
            sessionId={context.session_id}
          />
        )}
        <ConnectedPlaceSelector
          network={network}
          mode={mode}
          walkingPlace={props.walkingPlace}
          placeId={context.place_id}
          dirty={dirty}
          onOpenPlace={props.onOpenPlace}
        />
        {showSavedSceneTools && (
          <SceneMediaTools
            context={context}
            definition={props.definition}
            mode={mode}
            dirty={dirty}
            busy={busy}
            cameraPending={props.cameraPending}
            illustratedWalk={props.illustratedWalk}
            handoff={props.handoff}
            capture={props.capture}
            refreshIllustration={props.refreshIllustration}
            refreshView={props.refreshView}
            captureMotion={props.captureMotion}
            illustrationTarget={props.illustrationTarget}
            selected={props.selected}
            objectLabel={object?.label}
            walkViewsRefresh={props.walkViewsRefresh}
            walkFirstView={props.walkFirstView}
            preparedWalkViews={props.preparedWalkViews}
            walkQuoteRefresh={props.walkQuoteRefresh}
            onLoadCameraPath={props.onLoadCameraPath}
            onArtworkAccepted={props.onArtworkAccepted}
            onCameraPendingChange={props.onCameraPendingChange}
            onOpenIllustration={props.onOpenIllustration}
            onSelectedViewChange={props.onSelectedViewChange}
            onComposeSelection={props.onComposeSelection}
            onSelectObject={props.onSelectObject}
          />
        )}
        {mode === "walk" && network ? (
          <button
            onClick={() =>
              props.onOpenPlace(props.walkingPlace ?? context.place_id)
            }
          >
            <Map size={16} />
            Edit this place
          </button>
        ) : (
          <PlaceDraftControls
            context={context}
            definition={props.definition}
            mode={mode}
            demo={demo}
            newWorld={props.newWorld}
            dirty={dirty}
            busy={busy}
            template={props.template}
            ankhDemo={props.ankhDemo}
            confirmedScale={props.confirmedScale}
            selected={props.selected}
            floorId={props.floorId}
            floors={props.floors}
            activeFloorId={props.activeFloorId}
            placement={props.placement}
            object={object}
            kind={props.kind}
            shapes={props.shapes}
            shape={props.shape}
            proposal={props.proposal}
            onAdjacentSaved={props.onAdjacentSaved}
            onBusy={props.onBusy}
            onTargetFloorChange={props.onTargetFloorChange}
            onBuilderPreview={props.onBuilderPreview}
            onPlaceMesh={props.onPlaceMesh}
            onReplaceMesh={props.onReplaceMesh}
            onTemplateChange={props.onTemplateChange}
            onChange={props.onChange}
            onConfirmedScaleChange={props.onConfirmedScaleChange}
            onSelectGround={props.onSelectGround}
            onSelectObject={props.onSelectObject}
            onClearSelected={props.onClearSelected}
            onError={props.onError}
            onKindChange={props.onKindChange}
            onAdd={props.onAdd}
            onShapeChange={props.onShapeChange}
            onUpdateObject={props.onUpdateObject}
            onAssignFloor={props.onAssignFloor}
            onFloorSelect={props.onFloorSelect}
            onDuplicateMesh={props.onDuplicateMesh}
            onSetMeshStretch={props.onSetMeshStretch}
            onSetMeshOrientation={props.onSetMeshOrientation}
            onToggleMeshShell={props.onToggleMeshShell}
            onRestoreRevision={props.onRestoreRevision}
            onApplyProposal={props.onApplyProposal}
            onCancelProposal={props.onCancelProposal}
          />
        )}
      </div>
    </aside>
  );
}
