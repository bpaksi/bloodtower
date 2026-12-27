"use client";

// The right panel (#1299): one piece and nothing else. A picture, a movement, a line, a mouth, a
// sound, or the join between two pictures.
import {
  rootedTravel,
  type SourceAsset,
  type StackLayer,
  travelLimit,
} from "@dark-tower/pack-core";
import { useState } from "react";
import {
  type Assets,
  type BeatClip,
  type BeatTimeline,
  clipOf,
  LANE_NAMES,
  laneOf,
  MOVES,
  type PieceState,
  spanOf,
  TRACK_NAMES,
  TRANSITIONS,
  type Track,
  type TransitionKind,
  wordsOf,
} from "../../lib/beat-timeline.ts";
import { MOVE_NAMES, type Namer, STATE_NAMES, TRANSITION_NAMES } from "../../lib/piece-names.ts";
import type { Media } from "../../lib/rows.ts";
import type { MouthReason } from "../../lib/talking.ts";
import {
  type Change,
  type EditResult,
  picturesOf,
  setAsset,
  setFade,
  setMouth,
  setMovement,
  setTransition,
  setVoice,
  transitionMs,
} from "../../lib/timeline-edit.ts";
import { MediaPreview } from "../MediaPreview.tsx";
import { Field, Step, Two } from "./fields.tsx";
import type { Chosen } from "./Timeline.tsx";

export const TOOLS = ["edit", "research", "make", "takes", "details"] as const;
export type Tool = (typeof TOOLS)[number];
export const TOOL_NAMES: Record<Tool, string> = {
  edit: "Edit",
  research: "Research",
  make: "Make",
  takes: "Takes",
  details: "Details",
};

/** What can be done with each kind of piece. */
export const toolsOf = (track: Track, placed = false): readonly Tool[] =>
  track === "camera" || (track === "visual" && !placed)
    ? ["edit"]
    : placed && (track === "mouth" || track === "visual")
      ? // Its mouth pictures, for the picture it is in. An effect's mask, or its own picture.
        ["edit", "make", "takes", "details"]
      : track === "mouth" || track === "tower"
        ? ["edit", "details"]
        : track === "effects"
          ? ["edit", "research", "takes", "details"]
          : TOOLS;

export function Tabs(props: { tools: readonly Tool[]; tool: Tool; onTool: (tool: Tool) => void }) {
  if (props.tools.length < 2) return null;
  return (
    <div className="desk-tabs" role="tablist" aria-label="Tools for this piece">
      {props.tools.map((tool) => (
        <button
          key={tool}
          type="button"
          role="tab"
          aria-selected={tool === props.tool}
          onClick={() => props.onTool(tool)}
        >
          {TOOL_NAMES[tool]}
        </button>
      ))}
    </div>
  );
}

const INTO: Record<TransitionKind, string> = {
  cut: "One picture, then the next",
  crossfade: "One melts into the other",
  "through-black": "Out to black, then in",
  flash: "A burst of light between them",
  wipe: "The new one is drawn across",
};

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** Another piece of the same kind that the pack already has. */
export type Choice = { id: string; name: string; media?: Media | undefined };

/** Make an edit with a recording's length, which is undefined when it cannot be read. */
export type OnSound = (
  assetId: string,
  make: (timeline: BeatTimeline, ms: number | undefined) => EditResult,
  pieces?: Record<string, SourceAsset>,
) => void;

export type PieceProps = {
  timeline: BeatTimeline;
  assets: Assets;
  chosen: NonNullable<Chosen>;
  namer: Namer;
  stateOf: (clip: BeatClip) => PieceState | null;
  guessed: ReadonlySet<string>;
  problem: string | undefined;
  locked: boolean;
  choices: (clip: BeatClip) => Choice[];
  people: { id: string; name: string }[];
  lengthOf: (assetId: string) => number | null | undefined;
  onSound: OnSound;
  /** Voices and speakers taken off a line in this session, to put back. */
  before: Map<string, { voice?: string; character?: string; mood?: string | undefined }>;
  newVoice: (words: string) => { id: string; asset: SourceAsset };
  apply: (result: EditResult, pieces?: Record<string, SourceAsset>, tag?: string) => void;
  onTime: (id: string, change: Change, to: number) => void;
  onChoose: (chosen: Chosen) => void;
  onTool: (tool: Tool) => void;
  onHear: (clip: BeatClip, join: boolean) => void;
  onAddMovement: () => void;
  /** Why a line's mouth moves or stays still. */
  reasonOf: (clip: Extract<BeatClip, { track: "dialogue" }>) => MouthReason;
  /** What a mouth in a scene needs. Null for one whose own face shows over the picture. */
  mouthNeeds: (clip: Extract<BeatClip, { track: "mouth" }>) => React.ReactNode;
  /** Who talks in a picture. */
  talksHere: (clip: Extract<BeatClip, { track: "picture" }>) => React.ReactNode;
  onPortrait: (character: string, mood: string | undefined) => void;
  /** Take a flat picture apart: open Make on it with a stack chosen. */
  onStack: (picture: string) => void;
  /** The images of a picture's stack, to look at one by one. */
  stackImages: (clip: Extract<BeatClip, { track: "picture" }>) => React.ReactNode;
  /** The panel of a Tower clip. */
  towerPanel: (clip: Extract<BeatClip, { track: "tower" }>) => React.ReactNode;
  /** The panel of an effect you see. */
  effectPanel: (clip: Extract<BeatClip, { track: "visual" }>) => React.ReactNode;
  /** The panel of a picture's foe layer. */
  foePanel: (clip: Extract<BeatClip, { track: "picture" }>) => React.ReactNode;
  /** Open the foe layer of a picture, and add it when there is none. */
  onFoe: (picture: string) => void;
  /** What Make or Takes shows, when one of them is open. */
  children?: React.ReactNode;
};

function Join(props: PieceProps & { clip: Extract<BeatClip, { track: "picture" }> }) {
  const { clip, timeline, namer, locked } = props;
  const pictures = picturesOf(timeline);
  const before = pictures[pictures.findIndex((item) => item.id === clip.id) - 1];
  const kind = clip.in?.kind ?? "cut";
  const kinds = before ? TRANSITIONS : (["cut", "through-black"] as const);
  const set = (next: TransitionKind, ms?: number) => {
    props.apply(setTransition(timeline, clip.id, next, ms), undefined, `join ${clip.id}`);
    props.onHear(clip, true);
  };
  const long = transitionMs(clip);
  return (
    <>
      <p className="meta">
        From <b>{before ? namer.clip(before, timeline) : "the beat before"}</b> to{" "}
        <b>{namer.clip(clip, timeline)}</b>
      </p>
      <div className="options" role="radiogroup" aria-label="Transition">
        {kinds.map((item) => (
          // biome-ignore lint/a11y/useSemanticElements: a choice drawn as a card.
          <button
            key={item}
            type="button"
            role="radio"
            aria-checked={kind === item}
            disabled={locked}
            onClick={() => set(item)}
          >
            {TRANSITION_NAMES[item]}
            <small>{INTO[item]}</small>
          </button>
        ))}
      </div>
      {kind !== "cut" && (
        <Field
          title="Length"
          side={
            <Step
              label="length"
              value={seconds(long)}
              off={locked}
              less={() => set(kind, long - 500)}
              more={() => set(kind, long + 500)}
            />
          }
        />
      )}
      <p className="desk-field">
        <button type="button" className="pill-button" onClick={() => props.onHear(clip, true)}>
          Play it again
        </button>
      </p>
    </>
  );
}

export const stackOf = (assets: Assets, ref: string): readonly StackLayer[] => {
  const asset = Object.hasOwn(assets, ref) ? assets[ref] : undefined;
  return (asset?.type === "atomic" && asset.stack) || [];
};

function Movement(props: PieceProps & { clip: Extract<BeatClip, { track: "camera" }> }) {
  const { clip, timeline, locked } = props;
  const picture = clipOf(timeline, clip.picture);
  const name = picture ? props.namer.clip(picture, timeline) : "The picture";
  const { start, end } = spanOf(clip, timeline);
  const strength = clip.strength ?? 1;
  const layers = picture?.track === "picture" ? stackOf(props.assets, picture.ref) : [];
  const travel = clip.travel ?? layers.map((layer) => layer.travel);
  const set = (change: Parameters<typeof setMovement>[2], play = false) => {
    props.apply(setMovement(timeline, clip.id, change), undefined, `move ${clip.id}`);
    if (play) props.onHear(clip, false);
  };
  return (
    <>
      <Field
        title="As long as the picture"
        side={
          <Two
            label="As long as the picture"
            on={clip.fit === true}
            yes="Yes"
            no="No"
            off={locked}
            set={(fit) => set({ fit })}
          />
        }
      >
        <p className="meta">
          {clip.fit
            ? `${seconds(end - start)}, all the time “${name}” shows. It follows if the picture gets longer or shorter.`
            : "It has its own time. The picture holds still before and after it."}
        </p>
      </Field>
      {!clip.fit && <Times {...props} start={start} end={end} />}
      <Field title="Direction">
        <div className="options" role="radiogroup" aria-label="Direction">
          {MOVES.map((move) => (
            // biome-ignore lint/a11y/useSemanticElements: a choice drawn as a card.
            <button
              key={move}
              type="button"
              role="radio"
              aria-checked={clip.move === move}
              disabled={locked}
              onClick={() => set({ move }, true)}
            >
              {MOVE_NAMES[move]}
            </button>
          ))}
        </div>
      </Field>
      <Field
        title="Strength"
        side={
          <Two
            label="Strength"
            on={strength <= 0.5}
            yes="Gentle"
            no="Strong"
            off={locked}
            set={(gentle) => set({ strength: gentle ? 0.5 : 1 }, true)}
          />
        }
      />
      {layers.length > 1 ? (
        <Field title="How far each image travels">
          <p className="meta">
            Of the screen's width, in {seconds(end - start)}. The bigger the difference, the deeper
            it looks.
          </p>
          <div className="travels">
            {layers
              .map((layer, i) => ({ layer, i }))
              .reverse()
              .map(({ layer, i }) => {
                const value = travel[i] ?? 0;
                const label = layer.name;
                // What stands on the ground goes with it, so it has no control of its own.
                const rooted = rootedTravel(layers, layer);
                if (rooted !== undefined)
                  return (
                    <div key={layer.file}>
                      <span>
                        {label}
                        <small>
                          {layer.ground ? "The ground, at its nearest" : "Stands on the ground"}
                        </small>
                      </span>
                      <b>{Math.round(rooted * strength * 100)}%</b>
                    </div>
                  );
                const go = (by: number) =>
                  set({
                    travel: layers.map((_, n) => {
                      const old = travel[n] ?? 0;
                      return n === i
                        ? Math.round(Math.max(0, Math.min(travelLimit(layer), old + by)) * 100) /
                            100
                        : old;
                    }),
                  });
                return (
                  <div key={layer.file}>
                    <span>
                      {label}
                      {value >= travelLimit(layer) && (
                        <small>The most it can go. Further, its edge would show.</small>
                      )}
                    </span>
                    <Step
                      label={label}
                      value={`${Math.round(value * strength * 100)}%`}
                      off={locked}
                      less={() => go(-0.02)}
                      more={() => go(0.02)}
                    />
                  </div>
                );
              })}
          </div>
        </Field>
      ) : (
        <div className="desk-note">
          <p>“{name}” is one flat image, so all of it moves together.</p>
          {picture?.track === "picture" && props.stateOf(picture) !== "missing" && (
            <p className="beat-saves">
              <button
                type="button"
                className="pill-button"
                onClick={() => props.onStack(picture.id)}
              >
                Make it a stack
              </button>
            </p>
          )}
        </div>
      )}
    </>
  );
}

function Times(props: PieceProps & { start: number; end: number; noLength?: boolean | undefined }) {
  const { start, end, chosen, locked, onTime } = props;
  return (
    <>
      <Field
        title="Starts at"
        side={
          <Step
            label="start"
            value={seconds(start)}
            off={locked}
            less={() => onTime(chosen.id, "move", start - 500)}
            more={() => onTime(chosen.id, "move", start + 500)}
          />
        }
      />
      {!props.noLength && (
        <Field
          title="Lasts"
          side={
            <Step
              label="length"
              value={seconds(end - start)}
              off={locked}
              less={() => onTime(chosen.id, "end", end - 500)}
              more={() => onTime(chosen.id, "end", end + 500)}
            />
          }
        />
      )}
    </>
  );
}

/** Your words are spoken in the bright part; the rest is the Loremaster's. */
function Said({ text }: { text: string }) {
  if (!/[“”]/.test(text)) return <p className="said">{text}</p>;
  return (
    <p className="said">
      {text.split(/(“[^”]*”)/).map((bit, i) =>
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one fixed sentence.
        bit.startsWith("“") ? bit : <i key={i}>{bit}</i>,
      )}
    </p>
  );
}

function Line(props: PieceProps & { clip: Extract<BeatClip, { track: "dialogue" }> }) {
  const { clip, timeline, assets, namer, locked, before } = props;
  const words = wordsOf(assets, clip);
  const mouth = timeline.clips.find((item) => item.track === "mouth" && item.follows === clip.id);
  const { start, end } = spanOf(clip, timeline);
  const known = before.get(clip.id) ?? {};
  const reason = props.reasonOf(clip);
  const speaker =
    mouth?.track === "mouth" ? mouth.character : (known.character ?? reason.who ?? "");
  const voiced = clip.voice !== undefined;
  const recording = clip.voice === undefined ? undefined : props.lengthOf(clip.voice);
  // A tenth of a second is what two programs can differ by about one file.
  const fits = recording == null || Math.abs(recording - (end - start)) <= 100;
  const sound = (on: boolean) => {
    if (!on) {
      before.set(clip.id, {
        ...known,
        ...(clip.voice ? { voice: clip.voice } : {}),
        ...(mouth?.track === "mouth" ? { character: mouth.character, mood: mouth.mood } : {}),
      });
      props.apply(setVoice(timeline, clip.id, undefined));
      return;
    }
    if (known.voice) {
      const { voice } = known;
      props.onSound(voice, (now, ms) => setVoice(now, clip.id, voice, ms));
      return;
    }
    const { id, asset } = props.newVoice(words ?? "");
    props.apply(setVoice(timeline, clip.id, id), { [id]: asset });
  };
  const speak = (character: string) => {
    before.set(clip.id, { ...known, character });
    props.apply(
      setMouth(
        timeline,
        clip.id,
        character === ""
          ? undefined
          : { character, mood: character === known.character ? known.mood : undefined },
      ),
    );
  };
  /** The one step that helps now. */
  const next = ((): { label: string; go: () => void } | undefined => {
    if (reason.needs === "mouth" && speaker)
      return { label: "Let the mouth move", go: () => speak(speaker) };
    const { picture } = reason;
    if ((reason.needs === "place" || reason.needs === "look") && picture)
      return { label: "Open the picture", go: () => props.onChoose({ id: picture }) };
    if (reason.needs === "place" && !picture) return undefined;
    if (mouth && picture)
      return { label: "Open the mouth", go: () => props.onChoose({ id: mouth.id }) };
    return undefined;
  })();
  return (
    <>
      {words ? <Said text={words} /> : <p className="meta">This line has no written words.</p>}
      <p className="meta">The words are changed in the story.</p>
      <Field
        title="Sound"
        side={
          <Two label="Sound" on={voiced} yes="Voiced" no="Caption only" off={locked} set={sound} />
        }
      >
        <p className="meta">
          {voiced ? "Spoken, with its words on the TV." : "Shown on the TV, not spoken."}
        </p>
      </Field>
      {voiced && (
        <Field
          title="Mouth"
          side={
            <Two
              label="Mouth"
              on={mouth !== undefined && !clip.still}
              yes="Moves"
              no="Still"
              off={locked || (speaker === "" && props.people.length === 0)}
              set={(on) => {
                if (on) speak(speaker || (props.people[0]?.id ?? ""));
                else {
                  if (mouth?.track === "mouth")
                    before.set(clip.id, { ...known, character: mouth.character, mood: mouth.mood });
                  props.apply(setMouth(timeline, clip.id, undefined));
                }
              }}
            />
          }
        >
          <p className="meta">{reason.why}</p>
          {mouth?.track === "mouth" && (
            <select
              aria-label="Who speaks"
              value={mouth.character}
              disabled={locked}
              onChange={(event) => speak(event.target.value)}
            >
              {!props.people.some((person) => person.id === mouth.character) && (
                <option value={mouth.character}>{namer.character(mouth.character)}</option>
              )}
              {props.people.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name}
                </option>
              ))}
            </select>
          )}
          {next && (
            <button type="button" className="pill-button" disabled={locked} onClick={next.go}>
              {next.label}
            </button>
          )}
        </Field>
      )}
      <Times {...props} start={start} end={end} noLength={voiced} />
      {voiced && (
        <p className="meta">
          {props.guessed.has(clip.id)
            ? `${seconds(end - start)} long. The length is a guess until there is a recording that can be read.`
            : recording == null
              ? `${seconds(end - start)} long.`
              : fits
                ? `${seconds(end - start)} long, from the recording.`
                : `${seconds(end - start)} long. The recording is ${seconds(recording)}.`}
        </p>
      )}
      {!fits && !locked && (
        <button
          type="button"
          className="pill-button"
          onClick={() =>
            clip.voice !== undefined &&
            props.apply(setAsset(timeline, clip.id, clip.voice, recording ?? undefined))
          }
        >
          Make it as long as the recording
        </button>
      )}
    </>
  );
}

function Mouth(props: PieceProps & { clip: Extract<BeatClip, { track: "mouth" }> }) {
  const { clip, timeline, namer } = props;
  const line = clipOf(timeline, clip.follows);
  const state = line && props.stateOf(line);
  const needs = props.mouthNeeds(clip);
  if (needs) return needs;
  return (
    <>
      <p className="meta">It follows a line. Move the line, and the mouth goes with it.</p>
      <Field
        title="Position"
        side={
          <button
            type="button"
            className="pill-button"
            onClick={() => props.onPortrait(clip.character, clip.mood)}
          >
            Open the face
          </button>
        }
      >
        <p className="meta">
          {namer.character(clip.character)}'s own picture, drawn over the scene.
        </p>
      </Field>
      <Field
        title="Voice"
        side={
          line && (
            <button
              type="button"
              className="pill-button"
              onClick={() => props.onChoose({ id: line.id })}
            >
              Open the line
            </button>
          )
        }
      >
        <p className="meta">
          {state === "missing" ? "Not recorded yet, so the mouth stays closed." : "Recorded."}
        </p>
      </Field>
    </>
  );
}

function Choices(props: PieceProps & { clip: BeatClip }) {
  const { clip, timeline } = props;
  const [open, setOpen] = useState(false);
  const all = props.choices(clip);
  const now = "ref" in clip ? clip.ref : clip.track === "dialogue" ? clip.voice : undefined;
  const picture = clip.track === "picture";
  if (all.length === 0) return null;
  return (
    <Field
      title={picture ? "Picture" : "Sound"}
      side={
        <button
          type="button"
          className="pill-button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Close" : "Use one from the pack"}
        </button>
      }
    >
      {open && (
        <ul className={picture ? "finds" : "sounds"}>
          {all.map((choice) => (
            <li key={choice.id}>
              {picture ? (
                <button
                  type="button"
                  aria-pressed={choice.id === now}
                  disabled={props.locked}
                  onClick={() => props.apply(setAsset(timeline, clip.id, choice.id))}
                >
                  <MediaPreview media={choice.media} brief small />
                  {choice.name}
                </button>
              ) : (
                <>
                  <span>{choice.name}</span>
                  <button
                    type="button"
                    className="pill-button"
                    aria-label={`Use ${choice.name}`}
                    aria-pressed={choice.id === now}
                    disabled={props.locked}
                    onClick={() =>
                      props.onSound(choice.id, (now, ms) => setAsset(now, clip.id, choice.id, ms))
                    }
                  >
                    {choice.id === now ? "In use" : "Use"}
                  </button>
                  <MediaPreview media={choice.media} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

export function Piece(props: PieceProps & { tool: Tool; tools: readonly Tool[] }) {
  const { chosen, timeline, namer, locked } = props;
  const clip = clipOf(timeline, chosen.id);
  if (clip === undefined) return null;
  const join = chosen.join === true && clip.track === "picture";
  const foe = chosen.foe === true && clip.track === "picture" && clip.foeSlot !== undefined;
  const state = props.stateOf(clip);
  const { start, end } = spanOf(clip, timeline);
  const lane = laneOf(clip, props.assets);
  const kind = join
    ? "Transition"
    : foe
      ? "Foe layer"
      : lane
        ? LANE_NAMES[lane]
        : TRACK_NAMES[clip.track];
  const title = join
    ? TRANSITION_NAMES[(clip.track === "picture" && clip.in?.kind) || "cut"]
    : clip.track === "mouth"
      ? `${namer.clip(clip, timeline)}'s mouth`
      : namer.clip(clip, timeline);
  const sound = clip.track === "ambience" || clip.track === "music" || clip.track === "effects";
  return (
    <section aria-label={`${kind}: ${title}`}>
      <div className="piece-name">
        <small>{kind}</small>
        {!join && !foe && state && <em className={`is-${state}`}>{STATE_NAMES[state]}</em>}
        <h2>{title}</h2>
      </div>
      {!join && !foe && <Tabs tools={props.tools} tool={props.tool} onTool={props.onTool} />}
      {props.problem && (
        <p className="desk-note refused" role="alert">
          {props.problem}
        </p>
      )}
      {props.children ? (
        props.children
      ) : join && clip.track === "picture" ? (
        <Join {...props} clip={clip} />
      ) : foe && clip.track === "picture" ? (
        <>
          <p className="desk-field">
            <button
              type="button"
              className="pill-button"
              onClick={() => props.onChoose({ id: clip.id })}
            >
              Back to the picture
            </button>
          </p>
          {props.foePanel(clip)}
        </>
      ) : clip.track === "camera" ? (
        <Movement {...props} clip={clip} />
      ) : clip.track === "dialogue" ? (
        <Line {...props} clip={clip} />
      ) : clip.track === "mouth" ? (
        <Mouth {...props} clip={clip} />
      ) : clip.track === "visual" ? (
        props.effectPanel(clip)
      ) : (
        <>
          {state === "missing" && clip.track !== "tower" && (
            <div className="big">
              <button type="button" onClick={() => props.onTool("research")}>
                Research one
                <small>
                  {clip.track === "picture" ? "References and open art" : "Open art sounds"}
                </small>
              </button>
              {clip.track === "effects" ? (
                <button type="button" onClick={() => props.onTool("takes")}>
                  Bring in a file
                  <small>Nothing here or in T3 makes an effect</small>
                </button>
              ) : (
                <button type="button" onClick={() => props.onTool("make")}>
                  Make one
                  <small>Or bring in a file</small>
                </button>
              )}
            </div>
          )}
          {clip.track === "tower" && props.towerPanel(clip)}
          <Times {...props} start={start} end={end} noLength={lane === "sound"} />
          {lane === "sound" && (
            <p className="meta">The Tower plays it to its end. It cannot be cut short.</p>
          )}
          {sound &&
            (["fadeInMs", "fadeOutMs"] as const).map((side) => {
              const value = clip[side] ?? 0;
              const label = side === "fadeInMs" ? "Fades in" : "Fades out";
              const set = (ms: number) =>
                props.apply(setFade(timeline, clip.id, side, ms), undefined, `${side} ${clip.id}`);
              return (
                <Field
                  key={side}
                  title={label}
                  side={
                    <Step
                      label={label.toLowerCase()}
                      value={seconds(value)}
                      off={locked}
                      less={() => set(value - 500)}
                      more={() => set(value + 500)}
                    />
                  }
                />
              );
            })}
          <Choices {...props} clip={clip} />
          {clip.track === "picture" && (
            <>
              {props.talksHere(clip)}
              <Depth {...props} clip={clip} />
              <Field
                title="Foe"
                side={
                  <button
                    type="button"
                    className="pill-button"
                    disabled={locked && !clip.foeSlot}
                    onClick={() => props.onFoe(clip.id)}
                  >
                    {clip.foeSlot ? "Open the foe layer" : "Add a foe layer"}
                  </button>
                }
              >
                <p className="meta">
                  {clip.foeSlot
                    ? "The game stands the foe of the fight in this picture."
                    : "No foe stands in this picture."}
                </p>
              </Field>
              <p className="desk-field">
                <button
                  type="button"
                  className="pill-button"
                  onClick={() => props.onChoose({ id: clip.id, join: true })}
                >
                  Transition into this picture
                </button>
              </p>
            </>
          )}
        </>
      )}
    </section>
  );
}

function Depth(props: PieceProps & { clip: Extract<BeatClip, { track: "picture" }> }) {
  const { clip, timeline } = props;
  const layers = stackOf(props.assets, clip.ref);
  const move = timeline.clips.find((item) => item.track === "camera" && item.picture === clip.id);
  return (
    <Field
      title={layers.length > 1 ? `Stack of ${layers.length} images` : "Movement"}
      side={
        move ? (
          <button
            type="button"
            className="pill-button"
            onClick={() => props.onChoose({ id: move.id })}
          >
            {props.namer.clip(move, timeline)}
          </button>
        ) : (
          <button
            type="button"
            className="pill-button"
            disabled={props.locked}
            onClick={props.onAddMovement}
          >
            Add a movement
          </button>
        )
      }
    >
      <p className="meta">
        {layers.length > 1
          ? move
            ? "The near images travel further. That is parallax."
            : "The stack holds still. It needs a movement to show parallax."
          : move
            ? "One flat image, so all of it moves together."
            : "The picture holds still."}
      </p>
      {layers.length > 1 && props.stackImages(clip)}
    </Field>
  );
}
