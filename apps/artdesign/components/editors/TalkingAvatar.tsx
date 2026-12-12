"use client";

// The character editor's talking avatar (#1031): render a mood's portrait and mouth set as draft
// takes, and pick the voice line the live preview speaks. Nothing here approves (DEC-384).
import type { SourceCharacter } from "@dark-tower/pack-core";
import type { StageLibrary } from "@dark-tower/stage-player";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { moodsOf, slotRefs, speakersByLine } from "../../lib/character.ts";
import type { AutoCompile } from "../../lib/compile-report.ts";
import { asNotice, call } from "../api.ts";
import type { EditorContext } from "./parts.tsx";
import { LineTimingNote } from "./StagePreview.tsx";

const PICTURES = [
  { slot: "portrait", label: "portrait" },
  { slot: "mouths", label: "mouth set" },
] as const;

type Failed = { id: string; code: string; message: string };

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
  const router = useRouter();
  const [mode, setMode] = useState<"studio" | "ai">("studio");
  const [overFinal, setOverFinal] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);

  const slots = PICTURES.map(({ slot, label }) => ({
    label,
    ...slotRefs(character, mood === "" ? null : mood, slot),
  }));
  const rowOf = (id: string) => ctx.rows.find((row) => row.key === `assets:${id}`);
  const anyFinal = slots.some(({ refs }) => refs.some((id) => rowOf(id)?.status === "final"));

  const lines = [...speakersByLine(library.assets)];
  const spoken = lines.filter(([, speakers]) =>
    speakers.some((speaker) => speaker.character === ctx.row.id),
  );
  const others = lines.filter((entry) => !spoken.includes(entry));
  const voice = line === "" ? undefined : library.assets[line];

  const render = async (id: string, isFinal: boolean) => {
    const how = mode === "ai" ? "AI image mode" : "asset-studio";
    if (
      !window.confirm(
        `Render a new take of ${id} with ${how}? A provider render can cost money. The take is saved as a draft.`,
      )
    ) {
      return;
    }
    setFailure(null);
    setRendering(true);
    try {
      const body = await call<{ failed?: Failed; compile?: AutoCompile }>("/api/studio", "POST", {
        pack: ctx.packId,
        action: "renderAsset",
        id,
        mode,
        confirm: "paid",
        ...(isFinal ? { final: overFinal } : {}),
      });
      if (body.failed) {
        console.error(`[${body.failed.code}] ${body.failed.id}: ${body.failed.message}`);
        setFailure(body.failed);
        ctx.notify({ code: body.failed.code, message: `${id}: ${body.failed.message}` });
        return;
      }
      // The pack changed on disk: reload the rows so the preview plays the new take.
      router.refresh();
      if (body.compile?.status === "error") ctx.notify(body.compile.error);
      else if (body.compile?.status === "failed") {
        const first = body.compile.report.errors[0];
        if (first) ctx.notify({ code: first.code, message: first.message });
      }
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] render ${id}: ${notice.message}`);
      ctx.notify(notice);
    } finally {
      setRendering(false);
    }
  };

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
        <label className="field inline">
          <span>Take mode</span>
          <select value={mode} onChange={(event) => setMode(event.target.value as "studio" | "ai")}>
            <option value="studio">asset-studio</option>
            <option value="ai">AI image (--ai)</option>
          </select>
        </label>
        {anyFinal && (
          <label className="field inline">
            <input
              type="checkbox"
              checked={overFinal}
              onChange={(event) => setOverFinal(event.target.checked)}
            />
            <span>Render over a final take</span>
          </label>
        )}
      </div>
      <ul className="bindings">
        {slots.map(({ label, refs, own }) =>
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
                  <button
                    type="button"
                    aria-label={`Render ${label} take of ${id}`}
                    disabled={ctx.busy || rendering || readOnly || (isFinal && !overFinal)}
                    onClick={() => void render(id, isFinal)}
                  >
                    Render take
                  </button>
                  {readOnly && <span className="muted small"> read-only here</span>}
                </li>
              );
            })
          ),
        )}
      </ul>
      {failure && (
        <p className="small error" role="alert">
          <span className="code">{failure.code}</span> {failure.message}
        </p>
      )}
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
