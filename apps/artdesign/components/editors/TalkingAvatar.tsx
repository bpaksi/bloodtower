"use client";

// The character editor's talking avatar (#1031): give a mood's portrait and mouth set new draft
// takes, and pick the voice line the live preview speaks. Nothing here approves (DEC-384).
import type { SourceCharacter } from "@dark-tower/pack-core";
import type { StageLibrary } from "@dark-tower/stage-player";
import { moodsOf, slotRefs, speakersByLine } from "../../lib/character.ts";
import { AddTake } from "../AddTake.tsx";
import type { EditorContext } from "./parts.tsx";
import { LineTimingNote } from "./StagePreview.tsx";

const PICTURES = [
  { slot: "portrait", label: "portrait", kind: "portrait" },
  { slot: "mouths", label: "mouth set", kind: "mouth_set" },
] as const;

export function TalkingAvatar(props: {
  ctx: EditorContext;
  character: SourceCharacter;
  library: StageLibrary;
  mood: string;
  line: string;
  onMood: (mood: string) => void;
  onLine: (line: string) => void;
}) {
  const { ctx, character, library, mood, line } = props;
  const slots = PICTURES.map(({ slot, label, kind }) => ({
    label,
    kind,
    ...slotRefs(character, mood === "" ? null : mood, slot),
  }));
  const rowOf = (id: string) => ctx.rows.find((row) => row.key === `assets:${id}`);

  const lines = [...speakersByLine(library.assets)];
  const spoken = lines.filter(([, speakers]) =>
    speakers.some((speaker) => speaker.character === ctx.row.id),
  );
  const others = lines.filter((entry) => !spoken.includes(entry));
  const voice = line === "" ? undefined : library.assets[line];

  return (
    <section aria-label="Talking avatar">
      <h3>Talking avatar</h3>
      <div className="row-actions">
        <label className="field inline">
          <span>Avatar mood</span>
          <select value={mood} onChange={(event) => props.onMood(event.target.value)}>
            <option value="">default</option>
            {moodsOf(character).map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ul className="bindings">
        {slots.map(({ label, kind, refs, own }) =>
          refs.length === 0 ? (
            <li key={label} className="muted small">
              No {label}: set one in the matrix above.
            </li>
          ) : (
            refs.map((id) => {
              const row = rowOf(id);
              const isFinal = row?.status === "final";
              const readOnly = row === undefined || row.readOnly || row.editPath === undefined;
              return (
                <li key={`${label}:${id}`}>
                  {label} <span className="mono">{id}</span>{" "}
                  <span className={`badge status-${row?.status ?? "missing"}`}>
                    {row?.status ?? "missing"}
                  </span>
                  {!own && <span className="muted small"> · from default</span>}{" "}
                  {!readOnly && (
                    <AddTake
                      ctx={ctx}
                      id={id}
                      kind={kind}
                      label={`Add a ${label} take of ${id}`}
                      isFinal={isFinal}
                    />
                  )}
                  {readOnly && <span className="muted small"> read-only here</span>}
                </li>
              );
            })
          ),
        )}
      </ul>
      <label className="field inline">
        <span>Voice line</span>
        <select value={line} onChange={(event) => props.onLine(event.target.value)}>
          <option value="">none</option>
          {spoken.length > 0 && (
            <optgroup label="This character's lines">
              {spoken.map(([id]) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Other voice lines">
            {others.map(([id]) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {voice?.type === "atomic" && (
        <LineTimingNote library={library} file={voice.file} onError={ctx.notify} />
      )}
    </section>
  );
}
