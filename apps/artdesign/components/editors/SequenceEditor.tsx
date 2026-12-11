"use client";

// Composite & chain editor: a multi-lane timeline (visuals, voice, SFX, beds, tower cues,
// transitions), the step or layer form, and instant playback of the unsaved draft on <StagePlayer />.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { useMemo, useState } from "react";
import { moodsOf } from "../../lib/character.ts";
import { stageLibraryOf } from "../../lib/stage.ts";
import {
  addStep,
  LANE_LABELS,
  LANES,
  moveStep,
  removeStep,
  setStep,
  type Timeline,
  timelineOf,
} from "../../lib/timeline.ts";
import { assetIds, type EditorContext, RefInput } from "./parts.tsx";
import { StagePreview } from "./StagePreview.tsx";

type Chain = Extract<SourceAsset, { type: "chain" }>;
type Composite = Extract<SourceAsset, { type: "composite" }>;
const TRANSITIONS = ["cut", "fade", "crossfade", "wait"] as const;

function TimelineView({ timeline }: { timeline: Timeline }) {
  return (
    <section className="timeline" aria-label="Timeline">
      {LANES.map((lane) => (
        <div className="lane" key={lane} data-lane={lane}>
          <span className="lane-label">{LANE_LABELS[lane]}</span>
          <div className="lane-track">
            {timeline.clips
              .filter((clip) => clip.lane === lane)
              .map((clip) => (
                <span
                  key={`${clip.step ?? "bed"}:${clip.label}`}
                  className={`clip ${clip.missing ? "missing" : ""} ${clip.estimated ? "estimated" : ""}`}
                  style={{
                    left: `${(clip.startMs / timeline.totalMs) * 100}%`,
                    width: `${(clip.durationMs / timeline.totalMs) * 100}%`,
                  }}
                  title={`${clip.label} · ${clip.estimated ? "duration not set" : `${clip.durationMs} ms`}`}
                >
                  {clip.label}
                </span>
              ))}
          </div>
        </div>
      ))}
    </section>
  );
}

const effectiveAssets = (ctx: EditorContext): Record<string, SourceAsset> =>
  Object.fromEntries(
    ctx.rows
      .filter((row) => row.section === "assets" && !row.suppressed)
      .map((row) => [row.id, row.value as SourceAsset]),
  );

function ChainForm(props: { ctx: EditorContext; draft: Chain; onChange: (next: Chain) => void }) {
  const { ctx, draft, onChange } = props;
  const all = assetIds(ctx.rows).filter((id) => id !== ctx.row.id);
  const [adding, setAdding] = useState<string | undefined>(undefined);
  const disabled = !ctx.editable;
  return (
    <>
      <table className="steps">
        <thead>
          <tr>
            <th>#</th>
            <th>Ref</th>
            <th>Transition</th>
            <th>Duration (ms)</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {draft.steps.map((step, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: steps are positional and may repeat a ref.
            <tr key={index}>
              <td>{index + 1}</td>
              <td>
                <RefInput
                  label={`Step ${index + 1} ref`}
                  value={step.ref}
                  options={all}
                  disabled={disabled}
                  onChange={(ref) => onChange(setStep(draft, index, { ref: ref ?? "" }))}
                />
              </td>
              <td>
                <select
                  aria-label={`Step ${index + 1} transition`}
                  value={step.transition ?? "cut"}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(
                      setStep(draft, index, {
                        transition: e.target.value as Chain["steps"][number]["transition"],
                      }),
                    )
                  }
                >
                  {TRANSITIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <input
                  aria-label={`Step ${index + 1} duration`}
                  type="number"
                  min={0}
                  step={100}
                  placeholder="media length"
                  value={step.durationMs ?? ""}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange(
                      setStep(draft, index, {
                        durationMs:
                          e.target.value === ""
                            ? undefined
                            : Math.max(0, Math.round(Number(e.target.value))),
                      }),
                    )
                  }
                />
              </td>
              <td className="actions">
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Move step ${index + 1} up`}
                  onClick={() => onChange(moveStep(draft, index, -1))}
                >
                  ↑
                </button>
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={`Move step ${index + 1} down`}
                  onClick={() => onChange(moveStep(draft, index, 1))}
                >
                  ↓
                </button>
                <button
                  type="button"
                  disabled={disabled || draft.steps.length <= 1}
                  aria-label={`Remove step ${index + 1}`}
                  onClick={() => onChange(removeStep(draft, index))}
                >
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row-form">
        <RefInput
          label="Add step"
          value={adding}
          options={all}
          disabled={disabled}
          onChange={setAdding}
        />
        <button
          type="button"
          disabled={disabled || adding === undefined}
          onClick={() => {
            if (adding === undefined) return;
            onChange(addStep(draft, adding));
            setAdding(undefined);
          }}
        >
          Add step
        </button>
      </div>
      <div className="row-form">
        {(["ambient", "music"] as const).map((bed) => (
          <RefInput
            key={bed}
            label={`${bed} bed`}
            value={draft[bed]}
            options={assetIds(ctx.rows, [bed])}
            disabled={disabled}
            onChange={(ref) => {
              const next = { ...draft };
              if (ref === undefined) delete next[bed];
              else next[bed] = ref;
              onChange(next);
            }}
          />
        ))}
      </div>
    </>
  );
}

function CompositeForm(props: {
  ctx: EditorContext;
  draft: Composite;
  onChange: (next: Composite) => void;
}) {
  const { ctx, draft, onChange } = props;
  const disabled = !ctx.editable;
  const characters = ctx.rows.filter((row) => row.section === "characters" && !row.suppressed);
  const speaker = draft.layers.speaker;
  const speakerMoods = (() => {
    const row = characters.find((c) => c.id === speaker?.character);
    return row ? moodsOf(row.value as SourceCharacter) : [];
  })();
  const setLayer = <K extends keyof Composite["layers"]>(
    key: K,
    value: Composite["layers"][K] | undefined,
  ) => {
    const layers = { ...draft.layers };
    if (value === undefined) delete layers[key];
    else layers[key] = value;
    onChange({ ...draft, layers });
  };
  const layer = (key: "backdrop" | "voice" | "sfx" | "tower_cue", kinds: string[]) => (
    <RefInput
      key={key}
      label={key}
      value={draft.layers[key]}
      options={assetIds(ctx.rows, kinds)}
      disabled={disabled}
      onChange={(ref) => setLayer(key, ref)}
    />
  );
  return (
    <div className="layer-form">
      {layer("backdrop", ["image"])}
      <label className="field">
        <span>Speaker</span>
        <select
          value={speaker?.character ?? ""}
          disabled={disabled}
          onChange={(e) =>
            setLayer("speaker", e.target.value === "" ? undefined : { character: e.target.value })
          }
        >
          <option value="">none</option>
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {speaker && (
        <label className="field">
          <span>Speaker mood</span>
          <select
            value={speaker.mood ?? ""}
            disabled={disabled}
            onChange={(e) =>
              setLayer(
                "speaker",
                e.target.value === ""
                  ? { character: speaker.character }
                  : { ...speaker, mood: e.target.value },
              )
            }
          >
            <option value="">default</option>
            {speakerMoods.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
      )}
      {layer("voice", ["voice"])}
      {layer("sfx", ["sfx"])}
      {layer("tower_cue", ["tower_cue"])}
    </div>
  );
}

export function SequenceEditor({ ctx, asset }: { ctx: EditorContext; asset: Chain | Composite }) {
  const [draft, setDraft] = useState<Chain | Composite>(asset);
  const dirty = JSON.stringify(draft) !== JSON.stringify(asset);
  const assets = useMemo(() => effectiveAssets(ctx), [ctx]);
  const timeline = useMemo(
    () => timelineOf(draft, assets, ctx.row.id),
    [draft, assets, ctx.row.id],
  );
  const library = useMemo(
    () => stageLibraryOf(ctx.rows, ctx.packId, { assets: { [ctx.row.id]: draft } }),
    [ctx.rows, ctx.packId, ctx.row.id, draft],
  );
  const moods = useMemo(
    () => [
      ...new Set(
        ctx.rows
          .filter((row) => row.section === "characters")
          .flatMap((row) => moodsOf(row.value as SourceCharacter)),
      ),
    ],
    [ctx.rows],
  );
  return (
    <div className="editor sequence-editor">
      <TimelineView timeline={timeline} />
      {draft.type === "chain" ? (
        <ChainForm ctx={ctx} draft={draft} onChange={setDraft} />
      ) : (
        <CompositeForm ctx={ctx} draft={draft} onChange={setDraft} />
      )}
      <div className="actions">
        <button
          type="button"
          className="primary"
          disabled={!ctx.editable || ctx.busy || !dirty}
          onClick={() => void ctx.save(draft)}
        >
          Save {draft.type}
        </button>
        <button type="button" disabled={!dirty} onClick={() => setDraft(asset)}>
          Revert
        </button>
        {dirty && <span className="muted small">Unsaved: the preview plays the draft.</span>}
      </div>
      <StagePreview
        library={library}
        refFor={() => ctx.row.id}
        moods={moods}
        onError={ctx.notify}
      />
    </div>
  );
}
