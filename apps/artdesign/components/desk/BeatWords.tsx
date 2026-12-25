"use client";

// The left panel (#1297): what happens, the style and the dialogue, in view whatever else is open.
// The words of a line belong to the story, so they are read here and never rewritten.
import type { BeatClip, BeatTimeline, DialogueClip, PieceState } from "../../lib/beat-timeline.ts";
import { type Assets, wordsOf } from "../../lib/beat-timeline.ts";
import type { Namer } from "../../lib/piece-names.ts";
import type { Row } from "../../lib/rows.ts";

export type Style = { text: string; from: "beat" | "story" | "base" | null };

/** Words edited in place. Nothing is saved until the author says so. */
function Words(props: {
  title: string;
  saved: string;
  draft: string | undefined;
  set: (draft: string | undefined) => void;
  empty: string;
  /** Under the words, always shown. */
  note?: React.ReactNode;
  busy: boolean;
  readOnly?: string | undefined;
  /** One way to save, or a choice of two. */
  saves: { label: string; go: () => void }[];
}) {
  const { title, saved, draft, set } = props;
  const open = draft !== undefined;
  const changed = open && draft.trim() !== saved;
  return (
    <section aria-label={title}>
      <h2>
        {title}
        {!open && !props.readOnly && (
          <button
            type="button"
            onClick={() => set(saved)}
            aria-label={`Edit ${title.toLowerCase()}`}
          >
            Edit
          </button>
        )}
      </h2>
      {open ? (
        <>
          <textarea
            // biome-ignore lint/a11y/noAutofocus: the author has just asked to write here.
            autoFocus
            aria-label={title}
            value={draft}
            onChange={(event) => set(event.target.value)}
          />
          <div className="beat-saves">
            {props.saves.map(({ label, go }) => (
              <button
                key={label}
                type="button"
                className="pill-button strong"
                disabled={props.busy || !changed}
                onClick={go}
              >
                {label}
              </button>
            ))}
            <button type="button" className="pill-button" onClick={() => set(undefined)}>
              {changed ? "Discard" : "Close"}
            </button>
          </div>
        </>
      ) : (
        <p className={saved ? "words" : "meta"}>{saved || props.empty}</p>
      )}
      {props.note && <p className="meta">{props.note}</p>}
      {props.readOnly && <p className="meta">{props.readOnly}</p>}
    </section>
  );
}

const FROM = {
  beat: "Only this beat has it.",
  story: "The style of the whole story.",
  base: "The base pack's style.",
} as const;

export type WordDrafts = { context?: string | undefined; style?: string | undefined };

export function BeatWords(props: {
  when: string;
  context: string;
  style: Style;
  drafts: WordDrafts;
  setDrafts: (next: WordDrafts) => void;
  busy: boolean;
  story: boolean;
  saveWords: (words: WordDrafts) => void;
  savePackStyle: (text: string) => void;
  timeline: BeatTimeline;
  assets: Assets;
  rows: readonly Row[];
  namer: Namer;
  stateOf: (assetId: string) => PieceState;
  selected: string | null;
  /** Does a mouth move while this line plays? */
  moves: (clip: DialogueClip) => boolean;
  onLine: (clip: BeatClip) => void;
}) {
  const { drafts, setDrafts, style, timeline, assets, stateOf } = props;
  const lines = timeline.clips
    .filter((clip) => clip.track === "dialogue")
    .sort((a, b) => a.startMs - b.startMs);
  const status = new Map(props.rows.map((row) => [row.id, row.status]));
  return (
    <aside className="dock words-dock" aria-label="The beat">
      <Words
        title="What happens"
        saved={props.context}
        draft={drafts.context}
        set={(context) => setDrafts({ ...drafts, context })}
        empty="Nobody has written what happens here yet."
        note={props.when}
        busy={props.busy}
        saves={[{ label: "Save", go: () => props.saveWords({ context: drafts.context }) }]}
      />
      <Words
        title="Style"
        saved={style.text}
        draft={drafts.style}
        set={(next) => setDrafts({ ...drafts, style: next })}
        empty="No style yet. Every piece is made in it once there is one."
        note={style.from && FROM[style.from]}
        busy={props.busy}
        saves={
          style.from === "beat"
            ? [{ label: "Save", go: () => props.saveWords({ style: drafts.style }) }]
            : [
                { label: "Save for this beat", go: () => props.saveWords({ style: drafts.style }) },
                {
                  label: props.story ? "Save for the whole story" : "Save for every beat",
                  go: () => props.savePackStyle(drafts.style ?? ""),
                },
              ]
        }
      />
      <section aria-label="Dialogue">
        <h2>Dialogue</h2>
        {lines.length === 0 && <p className="meta">The story has no line here.</p>}
        {lines.map((clip) => {
          const words = wordsOf(assets, clip);
          const mouth = timeline.clips.find(
            (other) => other.track === "mouth" && other.follows === clip.id,
          );
          const caption = clip.caption ?? (clip.voice && `${clip.voice}.caption`) ?? undefined;
          const approved = caption !== undefined && status.get(caption) === "final";
          const voice = clip.voice === undefined ? null : stateOf(clip.voice);
          return (
            <button
              key={clip.id}
              type="button"
              className="line"
              aria-pressed={props.selected === clip.id}
              onClick={() => props.onLine(clip)}
            >
              {words ?? "This line has no written words."}
              <small>
                {mouth?.track === "mouth" && `${props.namer.character(mouth.character)}, `}
                {words && (
                  <span className={approved ? "is-final" : "is-draft"}>
                    words {approved ? "approved" : "draft"}
                  </span>
                )}
                {voice === null ? (
                  ", caption only"
                ) : (
                  <>
                    {words && ", "}
                    <span className={voice === "missing" ? "is-missing" : undefined}>
                      voice {voice === "final" ? "ready" : voice}
                    </span>
                  </>
                )}
                {props.moves(clip) && ", mouth moves"}
              </small>
            </button>
          );
        })}
        {lines.length > 0 && <p className="meta">The words are changed in the story.</p>}
      </section>
    </aside>
  );
}
