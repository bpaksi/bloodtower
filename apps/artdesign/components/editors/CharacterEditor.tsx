"use client";

// Character & mood editor: profile, base voice, per-mood delivery, the Mood × Asset matrix
// (inherited vs story-overridden cells), and a live speaker preview with mood switching.
import type { SourceCharacter } from "@dark-tower/pack-core";
import { useMemo, useRef, useState } from "react";
import {
  addMood,
  type Delivery,
  MATRIX_COLUMNS,
  type MatrixCell,
  moodMatrix,
  moodsOf,
  PROFILE_FIELDS,
  removeMood,
  SLOTS,
  type Slot,
  setMoodDelivery,
  setMoodSlot,
  setProfile,
} from "../../lib/character.ts";
import { asCharacter } from "../../lib/edit-target.ts";
import { PREVIEW_ID, stageLibraryOf } from "../../lib/stage.ts";
import { GameArtSearch } from "./BeatEditor.tsx";
import { assetIds, type EditorContext } from "./parts.tsx";
import { StagePreview, useAnchors } from "./StagePreview.tsx";
import { TalkingAvatar } from "./TalkingAvatar.tsx";

type Selected = { mood: string | null; column: (typeof MATRIX_COLUMNS)[number] };

const refsText = (refs: readonly string[] | undefined) => (refs ?? []).join(", ");
const parseRefs = (text: string) =>
  text
    .split(",")
    .map((ref) => ref.trim())
    .filter((ref) => ref !== "");

function CellEditor(props: {
  cell: MatrixCell;
  editable: boolean;
  slotOptions: Record<Slot, string[]>;
  onSlot: (refs: string[] | null) => void;
  onDelivery: (delivery: Delivery | null) => void;
}) {
  const { cell } = props;
  const [refs, setRefs] = useState(refsText(cell.refs));
  const [style, setStyle] = useState(cell.delivery?.style ?? "");
  const [pace, setPace] = useState(cell.delivery?.pace?.toString() ?? "");
  const [pitch, setPitch] = useState(cell.delivery?.pitch?.toString() ?? "");
  const moodLabel = cell.mood ?? "default";
  if (cell.column !== "delivery") {
    const slot = cell.column;
    return (
      <form
        className="cell-editor"
        aria-label={`${moodLabel} ${slot}`}
        onSubmit={(event) => {
          event.preventDefault();
          props.onSlot(parseRefs(refs));
        }}
      >
        <label className="field">
          <span>
            {moodLabel} · {slot} refs (comma-separated; options:{" "}
            {props.slotOptions[slot].join(", ") || "none"})
          </span>
          <input
            value={refs}
            disabled={!props.editable}
            onChange={(e) => setRefs(e.target.value)}
          />
        </label>
        <button type="submit" disabled={!props.editable}>
          Set
        </button>
        {cell.mood !== null && cell.own && (
          <button type="button" disabled={!props.editable} onClick={() => props.onSlot(null)}>
            Use default
          </button>
        )}
      </form>
    );
  }
  const number = (text: string) => (text.trim() === "" ? undefined : Number(text));
  return (
    <form
      className="cell-editor"
      aria-label={`${moodLabel} delivery`}
      onSubmit={(event) => {
        event.preventDefault();
        props.onDelivery({ style, pace: number(pace), pitch: number(pitch) });
      }}
    >
      <label className="field">
        <span>{cell.mood === null ? "Base voice style" : `${moodLabel} delivery style`}</span>
        <input
          value={style}
          disabled={!props.editable}
          onChange={(e) => setStyle(e.target.value)}
        />
      </label>
      {cell.mood !== null && (
        <>
          <label className="field inline">
            <span>Pace</span>
            <input
              type="number"
              step={0.05}
              min={0.05}
              value={pace}
              placeholder="unset"
              disabled={!props.editable}
              onChange={(e) => setPace(e.target.value)}
            />
          </label>
          <label className="field inline">
            <span>Pitch</span>
            <input
              type="number"
              step={0.5}
              value={pitch}
              placeholder="unset"
              disabled={!props.editable}
              onChange={(e) => setPitch(e.target.value)}
            />
          </label>
        </>
      )}
      <button type="submit" disabled={!props.editable}>
        Set
      </button>
      {cell.mood !== null && cell.own && (
        <button type="button" disabled={!props.editable} onClick={() => props.onDelivery(null)}>
          Use base voice
        </button>
      )}
    </form>
  );
}

function cellSummary(cell: MatrixCell): string {
  if (cell.column === "delivery") {
    const d = cell.delivery ?? {};
    const parts = [
      d.style,
      d.pace === undefined ? undefined : `pace ${d.pace}`,
      d.pitch === undefined ? undefined : `pitch ${d.pitch}`,
    ];
    return parts.filter(Boolean).join(" · ") || "—";
  }
  return cell.refs && cell.refs.length > 0 ? cell.refs.join(", ") : "0 refs";
}

export function CharacterEditor({ ctx }: { ctx: EditorContext }) {
  const start = asCharacter(ctx.row.value);
  const base = asCharacter(ctx.row.baseValue);
  const [draft, setDraft] = useState<SourceCharacter | undefined>(start);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Selected | null>(null);
  const [newMood, setNewMood] = useState("");
  const [artMood, setArtMood] = useState("");
  const [artSlot, setArtSlot] = useState<Slot | "">("portrait");
  const [avatarMood, setAvatarMood] = useState("");
  const [line, setLine] = useState("");
  const anchors = useAnchors(ctx);
  // A mood removed from the matrix is no longer the avatar's.
  const mood = draft !== undefined && moodsOf(draft).includes(avatarMood) ? avatarMood : "";
  /** What an import fills the slot from when it finishes: the editor as it is then. */
  const latest = useRef({ ctx, draft, start, artMood, artSlot });
  latest.current = { ctx, draft, start, artMood, artSlot };
  const library = useMemo(
    () =>
      draft === undefined
        ? stageLibraryOf(ctx.rows, ctx.packId)
        : stageLibraryOf(ctx.rows, ctx.packId, {
            characters: { [ctx.row.id]: draft },
            assets: {
              [PREVIEW_ID]: {
                type: "composite",
                layers: {
                  speaker: { character: ctx.row.id, ...(mood === "" ? {} : { mood }) },
                  ...(line === "" ? {} : { voice: line }),
                },
              },
            },
          }),
    [ctx.rows, ctx.packId, ctx.row.id, draft, mood, line],
  );
  if (draft === undefined || start === undefined) {
    return <p className="alert">This character has no voice or presentation to edit.</p>;
  }
  const change = (next: SourceCharacter, key: string) => {
    setDraft(next);
    setTouched((current) => new Set([...current, key]));
  };
  const matrix = moodMatrix(draft, ctx.mode === "story" ? base : undefined);
  const dirty = JSON.stringify(draft) !== JSON.stringify(start);
  const slotOptions: Record<Slot, string[]> = {
    portrait: assetIds(ctx.rows, ["portrait", "image"]),
    mouths: assetIds(ctx.rows, ["mouth_set"]),
    anchor: assetIds(ctx.rows, ["portrait", "image"]),
  };
  const cell = selected
    ? matrix.flat().find((c) => c.mood === selected.mood && c.column === selected.column)
    : undefined;
  const disabled = !ctx.editable;
  /** Append a new asset to the chosen slot's own refs and save; never over unsaved edits. */
  const addToSlot = async (id: string) => {
    const { ctx, draft, start, artMood, artSlot } = latest.current;
    if (draft === undefined || !ctx.editable || artSlot === "") return;
    if (JSON.stringify(draft) !== JSON.stringify(start)) return;
    const mood = artMood === "" ? null : artMood;
    const pool =
      mood === null
        ? draft.presentation.default[artSlot]
        : draft.presentation.moods?.[mood]?.[artSlot];
    const next = setMoodSlot(draft, mood, artSlot, [...(pool?.refs ?? []), id]);
    const saved =
      mood === null
        ? next.presentation.default[artSlot]
        : next.presentation.moods?.[mood]?.[artSlot];
    if (saved?.weights) saved.weights = [...saved.weights, 1];
    await ctx.save(next, ["presentation"]);
  };
  return (
    <div className="editor character-editor">
      <section aria-label="Profile">
        <h3>Profile</h3>
        <label className="field">
          <span>Name</span>
          <input
            value={draft.name}
            disabled={disabled}
            onChange={(e) => change({ ...draft, name: e.target.value }, "name")}
          />
        </label>
        <div className="profile-grid">
          {PROFILE_FIELDS.map((field) =>
            field === "notes" || field === "motivation" ? (
              <label className="field" key={field}>
                <span>{field}</span>
                <textarea
                  rows={2}
                  value={draft.profile?.[field]?.toString() ?? ""}
                  disabled={disabled}
                  onChange={(e) => change(setProfile(draft, field, e.target.value), "profile")}
                />
              </label>
            ) : (
              <label className="field" key={field}>
                <span>{field}</span>
                <input
                  value={draft.profile?.[field]?.toString() ?? ""}
                  disabled={disabled}
                  onChange={(e) => change(setProfile(draft, field, e.target.value), "profile")}
                />
              </label>
            ),
          )}
        </div>
      </section>
      <section aria-label="Voice">
        <h3>Base voice</h3>
        <div className="profile-grid">
          <label className="field">
            <span>Engine</span>
            <input
              value={draft.voice.engine ?? ""}
              disabled={disabled}
              onChange={(e) => {
                const voice = { ...draft.voice };
                if (e.target.value === "") delete voice.engine;
                else voice.engine = e.target.value;
                change({ ...draft, voice }, "voice");
              }}
            />
          </label>
          <label className="field">
            <span>Voice</span>
            <input
              value={draft.voice.voice}
              disabled={disabled}
              onChange={(e) =>
                change({ ...draft, voice: { ...draft.voice, voice: e.target.value } }, "voice")
              }
            />
          </label>
        </div>
      </section>
      <section aria-label="Mood matrix">
        <h3>Mood × asset</h3>
        <table className="matrix">
          <thead>
            <tr>
              <th>Mood</th>
              {MATRIX_COLUMNS.map((column) => (
                <th key={column}>{column}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {matrix.map((cells) => {
              const mood = cells[0]?.mood ?? null;
              return (
                <tr key={mood ?? "(default)"}>
                  <th>{mood ?? "default"}</th>
                  {cells.map((c) => (
                    <td
                      key={c.column}
                      className={`cell ${c.own ? "own" : "fallback"} ${c.layer ? `layer-${c.layer}` : ""} ${selected?.mood === c.mood && selected?.column === c.column ? "selected" : ""}`}
                      data-testid={`cell-${mood ?? "default"}-${c.column}`}
                      data-layer={c.layer}
                    >
                      <button
                        type="button"
                        onClick={() => setSelected({ mood: c.mood, column: c.column })}
                      >
                        {cellSummary(c)}
                      </button>
                      <span className="muted small">
                        {c.own ? (c.mood === null ? "" : "own") : "from default"}
                        {c.layer ? ` · ${c.layer}` : ""}
                      </span>
                    </td>
                  ))}
                  <td>
                    {mood !== null && (
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Remove mood ${mood}`}
                        onClick={() => {
                          change(removeMood(draft, mood), "presentation");
                          setTouched((current) => new Set([...current, "voice"]));
                          setSelected(null);
                        }}
                      >
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <form
          className="row-form"
          onSubmit={(event) => {
            event.preventDefault();
            const mood = newMood.trim();
            if (!/^[a-z0-9][a-z0-9._-]*$/.test(mood)) return;
            change(addMood(draft, mood), "presentation");
            setNewMood("");
          }}
        >
          <input
            aria-label="New mood"
            placeholder="new mood id"
            value={newMood}
            disabled={disabled}
            onChange={(e) => setNewMood(e.target.value)}
          />
          <button
            type="submit"
            disabled={disabled || !/^[a-z0-9][a-z0-9._-]*$/.test(newMood.trim())}
          >
            Add mood
          </button>
        </form>
        {cell && (
          <CellEditor
            key={`${cell.mood}:${cell.column}:${JSON.stringify(cell)}`}
            cell={cell}
            editable={ctx.editable}
            slotOptions={slotOptions}
            onSlot={(refs) =>
              change(setMoodSlot(draft, cell.mood, cell.column as Slot, refs), "presentation")
            }
            onDelivery={(delivery) => change(setMoodDelivery(draft, cell.mood, delivery), "voice")}
          />
        )}
        <p className="muted small">
          {SLOTS.join(", ")} are pools; a mood names only the slots it changes, the rest come from
          default.
          {ctx.mode === "story" && base
            ? " Cells marked story differ from base; inherited cells match it."
            : ""}
        </p>
      </section>
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={disabled || ctx.busy || !dirty}
          onClick={() => void ctx.save(draft, [...touched])}
        >
          Save character
        </button>
        <button
          type="button"
          disabled={!dirty}
          onClick={() => {
            setDraft(start);
            setTouched(new Set());
          }}
        >
          Revert
        </button>
      </div>
      <GameArtSearch ctx={ctx} modalities={["image"]} kind="portrait" onAdded={addToSlot}>
        <label className="field inline">
          <span>Put it in mood</span>
          <select value={artMood} onChange={(event) => setArtMood(event.target.value)}>
            <option value="">default</option>
            {moodsOf(draft).map((mood) => (
              <option key={mood} value={mood}>
                {mood}
              </option>
            ))}
          </select>
        </label>
        <label className="field inline">
          <span>Slot</span>
          <select value={artSlot} onChange={(event) => setArtSlot(event.target.value as Slot | "")}>
            {SLOTS.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
            <option value="">none</option>
          </select>
        </label>
        {(dirty || disabled) && (
          <p className="muted small">
            The asset is added but not put in a slot
            {dirty ? " while the character has unsaved edits." : ": this character is read-only."}
          </p>
        )}
      </GameArtSearch>
      <TalkingAvatar
        ctx={ctx}
        character={draft}
        library={library}
        mood={mood}
        line={line}
        onMood={setAvatarMood}
        onLine={setLine}
      />
      <StagePreview
        library={library}
        refFor={() => PREVIEW_ID}
        moods={moodsOf(draft)}
        anchors={anchors}
        onError={ctx.notify}
      />
    </div>
  );
}
