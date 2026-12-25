"use client";

// Talking pictures (#1279): who talks in a picture, where the mouth is on it, and the four things a
// mouth needs. Saved places go to the picture itself, so every beat that shows it has them.
import type { SourceAsset, StackLayer, Talk } from "@dark-tower/pack-core";
import { stripTransform } from "@dark-tower/stage-player";
import { useRef, useState } from "react";
import type { Assets } from "../../../lib/beat-timeline.ts";
import { type LinePart, NARRATOR, spokenOf } from "../../../lib/line-parts.ts";
import { MOUTH_NAMES, MOUTH_PICTURES } from "../../../lib/mouths.ts";
import type { Row } from "../../../lib/rows.ts";
import type { Candidate } from "../../../lib/server/candidates.ts";
import { packMediaUrl } from "../../../lib/stage.ts";
import {
  atomicOf,
  type MouthReason,
  NEW_PLACE,
  SMALL_MOUTH,
  share,
  talkOf,
} from "../../../lib/talking.ts";
import { asNotice, call } from "../../api.ts";
import { Field, Step, Two } from "../fields.tsx";
import { copyText } from "./clipboard.ts";

type Atomic = Extract<SourceAsset, { type: "atomic" }>;
type Person = { id: string; name: string };

const round = (value: number, places = 3) => Number(value.toFixed(places));
const inside = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));

/** Shown while a mouth is being placed. Nothing is saved until Done. */
export type Placing = { clip: string; ref: string; who: string; talk: Talk };

/** The picture, still and whole, with a box where the mouth goes. */
export function PlaceOnPicture(props: {
  url: string;
  placing: Placing;
  /** The mouths, to see one in its place. */
  strip: { url: string; frames: number } | undefined;
  name: string;
  set: (talk: Talk) => void;
}) {
  const { placing, strip, name } = props;
  const { talk } = placing;
  const room = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(1);
  const to = (x: number, y: number) =>
    props.set({ ...talk, x: round(inside(x)), y: round(inside(y)) });
  const drag = (event: React.PointerEvent) => {
    const box = room.current?.getBoundingClientRect();
    if (!box) return;
    to((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  };
  return (
    <div className="placing">
      <div className="placing-room" ref={room}>
        {/* biome-ignore lint/performance/noImgElement: the painting at its own resolution */}
        <img src={props.url} alt="" draggable={false} />
        <button
          type="button"
          className="mouth-box"
          aria-label={`${name}'s mouth, ${Math.round(talk.x * 100)}% from the left and ${Math.round(talk.y * 100)}% from the top. Drag it, or use the arrow keys.`}
          style={{
            left: `${talk.x * 100}%`,
            top: `${talk.y * 100}%`,
            width: `${talk.width * 100}%`,
            aspectRatio: ratio,
            transform: `translate(-50%,-50%) rotate(${talk.tilt ?? 0}deg)`,
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.focus();
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) =>
            event.currentTarget.hasPointerCapture(event.pointerId) && drag(event)
          }
          onKeyDown={(event) => {
            const step = event.shiftKey ? 0.01 : 0.002;
            const by = {
              ArrowLeft: [-step, 0],
              ArrowRight: [step, 0],
              ArrowUp: [0, -step],
              ArrowDown: [0, step],
            }[event.key];
            if (!by) return;
            event.preventDefault();
            to(talk.x + (by[0] ?? 0), talk.y + (by[1] ?? 0));
          }}
        >
          {strip && (
            // biome-ignore lint/performance/noImgElement: a strip of mouths, one of them in view
            <img
              src={strip.url}
              alt=""
              draggable={false}
              style={{
                width: `${strip.frames * 100}%`,
                transform: stripTransform(3, strip.frames),
              }}
              onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
                naturalHeight > 0 && setRatio(naturalWidth / strip.frames / naturalHeight)
              }
            />
          )}
        </button>
        {talk.chin !== undefined && (
          <i className="chin" style={{ top: `${talk.chin * 100}%` }} aria-hidden="true" />
        )}
      </div>
    </div>
  );
}

/** Size, tilt, the chin and the image of a stack, while the box is on the picture. */
function PlaceFields(props: {
  placing: Placing;
  layers: readonly StackLayer[];
  busy: boolean;
  set: (talk: Talk) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { talk } = props.placing;
  const change = (next: Partial<Talk>) => props.set({ ...talk, ...next });
  const chin = talk.chin;
  return (
    <div className="desk-note place-fields">
      <p>Drag the box on the picture.</p>
      <Field
        title="Size"
        side={
          <Step
            label="size"
            value={share(talk.width)}
            less={() => change({ width: round(inside(talk.width - 0.005, 0.005)) })}
            more={() => change({ width: round(inside(talk.width + 0.005, 0.005)) })}
          />
        }
      />
      <Field
        title="Tilt"
        side={
          <Step
            label="tilt"
            value={`${talk.tilt ?? 0}°`}
            less={() => change({ tilt: Math.max(-180, (talk.tilt ?? 0) - 1) })}
            more={() => change({ tilt: Math.min(180, (talk.tilt ?? 0) + 1) })}
          />
        }
      />
      <Field
        title="Stop at the chin"
        side={
          <Two
            label="Stop at the chin"
            on={chin !== undefined}
            yes="Yes"
            no="No"
            set={(on) => {
              const { chin: _, ...rest } = talk;
              props.set(on ? { ...rest, chin: round(inside(talk.y + talk.width)) } : rest);
            }}
          />
        }
      >
        {chin !== undefined && (
          <Step
            label="chin"
            value={share(chin)}
            less={() => change({ chin: round(inside(chin - 0.005)) })}
            more={() => change({ chin: round(inside(chin + 0.005)) })}
          />
        )}
      </Field>
      {props.layers.length > 1 && (
        <Field title="It moves with">
          <select
            aria-label="Which image the mouth moves with"
            value={talk.image ?? props.layers.length - 1}
            onChange={(event) => change({ image: Number(event.target.value) })}
          >
            {props.layers.map((layer, at) => (
              <option key={layer.file} value={at}>
                {layer.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <p className="beat-saves">
        <button
          type="button"
          className="pill-button strong"
          disabled={props.busy}
          onClick={props.onDone}
        >
          Done
        </button>
        <button type="button" className="pill-button" onClick={props.onCancel}>
          Cancel
        </button>
      </p>
    </div>
  );
}

/** Who talks in a picture. */
function TalksHere(props: {
  asset: Atomic;
  /** Who says something over it, or has a place on it. */
  talkers: readonly string[];
  /** Everybody who could. */
  people: readonly Person[];
  nameOf: (who: string) => string;
  layers: readonly StackLayer[];
  /** Has the character's mouth pictures? */
  ready: (talk: Talk) => boolean;
  editable: boolean;
  busy: boolean;
  placing: Placing | null;
  fields: React.ReactNode;
  /** More about a character's mouth in this picture. */
  under?: ((who: string, talk: Talk) => React.ReactNode) | undefined;
  save: (who: string, talk: Talk) => Promise<boolean>;
  onPlace: (who: string, talk: Talk) => void;
}) {
  const { asset, talkers, nameOf, editable, busy, placing } = props;
  const others = props.people.filter(({ id }) => id !== NARRATOR && !talkers.includes(id));
  const start = (): Talk => ({
    ...NEW_PLACE,
    ...(props.layers.length > 1 ? { image: props.layers.length - 1 } : {}),
  });
  const turnOn = async (who: string, kept: Talk | undefined) => {
    const { off: _, ...place } = kept ?? start();
    if (await props.save(who, place)) props.onPlace(who, place);
  };
  return (
    <>
      {talkers.map((who) => {
        const name = nameOf(who);
        const talk = asset.talks && Object.hasOwn(asset.talks, who) ? asset.talks[who] : undefined;
        const on = talk !== undefined && !talk.off;
        const here = placing?.who === who;
        return (
          <div key={who}>
            <Field
              title={`${name} talks here`}
              side={
                <Two
                  label={`${name} talks here`}
                  on={on}
                  yes="Yes"
                  no="No"
                  off={!editable || busy}
                  set={(next) =>
                    void (next
                      ? turnOn(who, talk)
                      : talk && props.save(who, { ...talk, off: true }))
                  }
                />
              }
            >
              <p className="meta">
                {on
                  ? "The mouth moves while the line plays."
                  : "A still picture. The line is still heard, or shown as a caption."}
              </p>
            </Field>
            {on && (
              <Field
                title={`${name}'s mouth`}
                side={
                  !here && (
                    <button
                      type="button"
                      className="pill-button"
                      disabled={!editable || busy}
                      onClick={() => props.onPlace(who, talk)}
                    >
                      Move it
                    </button>
                  )
                }
              >
                <p className="meta">
                  {share(talk.width)} of the picture's width.{" "}
                  {talk.width < SMALL_MOUTH && "It may be too small to see on the TV. "}
                  {props.ready(talk) ? "Mouth pictures ready." : "No mouth pictures yet."}
                </p>
                {talk.check && !here && (
                  <div className="desk-note">
                    <p>
                      The picture changed after the mouth was placed. It stays closed until you say
                      it is right.
                    </p>
                    <p className="beat-saves">
                      <button
                        type="button"
                        className="pill-button strong"
                        disabled={!editable || busy}
                        onClick={() => props.onPlace(who, talk)}
                      >
                        Look at it
                      </button>
                    </p>
                  </div>
                )}
                {here ? props.fields : props.under?.(who, talk)}
              </Field>
            )}
          </div>
        );
      })}
      {editable && others.length > 0 && (
        <Field title={talkers.length > 0 ? "Somebody else talks here" : "Somebody talks here"}>
          <select
            aria-label="Who talks here"
            value=""
            disabled={busy}
            onChange={(event) => void turnOn(event.target.value, undefined)}
          >
            <option value="">Nobody else</option>
            {others.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {!editable && (
        <p className="meta">
          This picture belongs to the base pack, so who talks in it is changed there.
        </p>
      )}
    </>
  );
}

/** Who talks in a picture, with the box to place while one is being placed. */
export function TalkPlaces(
  props: Omit<React.ComponentProps<typeof TalksHere>, "fields" | "onPlace"> & {
    clip: { id: string; ref: string };
    setPlacing: (placing: Placing | null) => void;
    onStart?: () => void;
  },
) {
  const { clip, setPlacing, onStart, ...rest } = props;
  const { asset, layers, busy, save } = rest;
  const placing = props.placing?.clip === clip.id ? props.placing : null;
  const done = async ({ who, talk: placed }: Placing) => {
    // The place on the pack may have got its mouth pictures since it was opened.
    const kept = talkOf(asset, who);
    const { check: _, ...talk } = { ...kept, ...placed };
    const { mouths = kept?.mouths } = talk;
    // A chin that was taken away stays away.
    if (placed.chin === undefined) delete talk.chin;
    const saved = await save(who, {
      ...talk,
      ...(mouths === undefined ? {} : { mouths }),
      ...(layers.length > 1 ? { image: talk.image ?? layers.length - 1 } : {}),
    });
    if (saved) setPlacing(null);
  };
  return (
    <TalksHere
      {...rest}
      save={async (who, talk) => {
        const saved = await save(who, talk);
        // Turned off while its box was on the picture: there is nothing left to place.
        if (saved && talk.off && placing?.who === who) setPlacing(null);
        return saved;
      }}
      placing={placing}
      onPlace={(who, talk) => {
        onStart?.();
        setPlacing({ clip: clip.id, ref: clip.ref, who, talk });
      }}
      fields={
        placing && (
          <PlaceFields
            placing={placing}
            layers={layers}
            busy={busy}
            set={(talk) => setPlacing({ ...placing, talk })}
            onCancel={() => setPlacing(null)}
            onDone={() => void done(placing)}
          />
        )
      }
    />
  );
}

/** The mouth pictures of a place, when they are there and are not a stand-in. */
export function stripIn(
  media: ReadonlyMap<string, Row>,
  assets: Assets,
  talk: Talk | undefined,
): { url: string; frames: number } | undefined {
  if (talk?.mouths === undefined) return undefined;
  const found = media.get(talk.mouths);
  return found?.media && !found.standIn
    ? {
        url: packMediaUrl(found.media.pack, found.media.file),
        frames: atomicOf(assets, talk.mouths)?.frames ?? 4,
      }
    : undefined;
}

function Need(props: {
  ok: boolean;
  title: string;
  note: string;
  side?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section className="need" aria-label={props.title}>
      <header>
        <b className={props.ok ? undefined : "no"} aria-hidden="true">
          {props.ok ? "✓" : "○"}
        </b>
        <span>
          {props.title}
          <small>{props.note}</small>
        </span>
        {props.side}
      </header>
      {props.children}
    </section>
  );
}

/** Every mouth of a strip, each with the sound it is for. */
export function MouthThumbs({ url }: { url: string }) {
  return (
    <ul className="eight">
      {MOUTH_NAMES.map((name, at) => (
        <li key={name}>
          <i
            style={{
              backgroundImage: `url("${url}")`,
              backgroundPosition: `${(at / (MOUTH_PICTURES - 1)) * 100}% 0`,
            }}
          />
          {name}
        </li>
      ))}
    </ul>
  );
}

/** The words of a recording. Another speaker's are faded, and a chosen one can be corrected. */
function MapWords(props: {
  parts: readonly LinePart[];
  who: string;
  name: string;
  busy: boolean;
  onCorrect: (parts: LinePart[]) => Promise<boolean>;
}) {
  const [chosen, setChosen] = useState<{ part: number; word: number; text: string } | null>(null);
  const words = props.parts.map((part) => spokenOf(part).split(/\s+/));
  const correct = async () => {
    if (!chosen) return;
    const next = props.parts.map((part, at) => {
      if (at !== chosen.part) return part;
      const own = words[at] ?? [];
      return {
        ...part,
        spoken: own
          .map((word, i) => (i === chosen.word ? chosen.text.trim() : word))
          .filter(Boolean)
          .join(" "),
      };
    });
    if (await props.onCorrect(next)) setChosen(null);
  };
  return (
    <div className="map-words">
      <p className="words-row">
        {words.flatMap((list, part) =>
          list.map((word, at) => (
            <button
              // biome-ignore lint/suspicious/noArrayIndexKey: the words of one fixed sentence.
              key={`${part} ${at}`}
              type="button"
              className={props.parts[part]?.who === props.who ? undefined : "other"}
              aria-pressed={chosen?.part === part && chosen.word === at}
              disabled={props.busy}
              onClick={() => setChosen({ part, word: at, text: word })}
            >
              {word}
            </button>
          )),
        )}
      </p>
      {props.parts.some(({ who }) => who !== props.who) && (
        <p className="meta">
          Faded words are somebody else's. {props.name}'s mouth stays closed on them.
        </p>
      )}
      {chosen && (
        <form
          className="correct"
          onSubmit={(event) => {
            event.preventDefault();
            void correct();
          }}
        >
          <label>
            How it sounds
            <input
              value={chosen.text}
              maxLength={80}
              onChange={(event) => setChosen({ ...chosen, text: event.target.value })}
            />
          </label>
          <button
            type="submit"
            className="pill-button strong"
            disabled={props.busy || !chosen.text.trim()}
          >
            Make the map again
          </button>
          <p className="meta">Only the map hears this. The story's words stay.</p>
        </form>
      )}
    </div>
  );
}

/** A mouth in a scene: the four things that make it move. */
export function MouthNeeds(props: {
  who: string;
  name: string;
  picture: string;
  talk: Talk;
  reason: MouthReason;
  strip: string | undefined;
  voice: { ready: boolean; note: string };
  /** The recording's words, or undefined when nobody wrote them down. */
  parts: readonly LinePart[] | undefined;
  mapped: boolean;
  /** Why there is no map yet, when GameFoundry said so. */
  waiting: string | undefined;
  mapping: boolean;
  /** The recording can be changed in this pack. */
  editable: boolean;
  busy: boolean;
  onPicture: () => void;
  onMake: () => void;
  onLine: () => void;
  onMap: (parts?: LinePart[]) => Promise<boolean>;
}) {
  const { name, talk, reason, voice, mapped, mapping, busy } = props;
  const placed = !talk.off && !talk.check;
  const off = busy || mapping || !props.editable;
  return (
    <>
      <p className={reason.moves ? "meta" : "desk-note"}>{reason.why}</p>
      <p className="meta">Four things make this mouth move.</p>
      <Need
        ok={placed}
        title="Position"
        note={
          talk.off
            ? `${name} doesn't talk in “${props.picture}”`
            : talk.check
              ? "The picture changed. Look at it again"
              : `${name} in “${props.picture}”`
        }
        side={
          <button type="button" className="pill-button" onClick={props.onPicture}>
            Open
          </button>
        }
      />
      <Need
        ok={props.strip !== undefined}
        title="Mouth pictures"
        note={props.strip ? "Eight, used by every line over this picture" : "None yet"}
        side={
          <button type="button" className="pill-button" onClick={props.onMake}>
            {props.strip ? "Make again" : "Make"}
          </button>
        }
      >
        {props.strip && <MouthThumbs url={props.strip} />}
      </Need>
      <Need
        ok={voice.ready}
        title="Voice"
        note={voice.note}
        side={
          <button type="button" className="pill-button" onClick={props.onLine}>
            Open the line
          </button>
        }
      />
      <Need
        ok={mapped}
        title="Mouth map"
        note={
          mapping
            ? "GameFoundry is following the recording…"
            : mapped
              ? `Made from the recording by Rhubarb${props.parts ? ". Choose a word to correct it" : ""}`
              : voice.ready
                ? "Waiting to be made"
                : "Made once there is a voice"
        }
        side={
          voice.ready &&
          !mapped && (
            <button
              type="button"
              className="pill-button"
              disabled={off}
              onClick={() => void props.onMap()}
            >
              Make it
            </button>
          )
        }
      >
        {props.waiting && !mapping && (
          <p className="desk-note refused" role="alert">
            {props.waiting}
          </p>
        )}
        {mapped && props.parts && (
          <MapWords
            key={props.parts.map(spokenOf).join()}
            parts={props.parts}
            who={props.who}
            name={name}
            busy={off}
            onCorrect={props.onMap}
          />
        )}
      </Need>
    </>
  );
}

/** Mouth pictures are made on a web page: copy the words, attach the picture, bring the files back. */
export function MakeMouths(props: {
  pack: string;
  /** The picture the mouth is on, and the piece its mouths go in. */
  picture: { row: string; name: string; url: string };
  row: string;
  who: string;
  editable: boolean;
  busy: boolean;
  onKept: () => void;
}) {
  const { pack, picture, who } = props;
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState("");
  const [asked, setAsked] = useState<{ prompt: string; attach: boolean; why: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const off = working || props.busy || !props.editable;
  const tell = (error: unknown, where: string) => {
    const notice = asNotice(error);
    console.error(`[${notice.code}] ${where}: ${notice.message}`);
    setFailed(`${notice.message} (${notice.code})`);
  };
  const doing = async (where: string, job: () => Promise<void>) => {
    setWorking(true);
    setFailed("");
    try {
      await job();
    } catch (error) {
      tell(error, where);
    } finally {
      setWorking(false);
    }
  };
  const copy = () =>
    doing("copy the mouth prompt", async () => {
      const answer = call<{ prompt: string; attach: boolean; why: string }>(
        "/api/talking",
        "POST",
        { action: "prompt", pack, row: picture.row, who },
      );
      const done = await copyText(answer.then(({ prompt }) => prompt));
      setAsked(await answer);
      setCopied(done);
      if (!done) setFailed("This browser would not copy it. Select the prompt below and copy it.");
    });
  const bring = (files: readonly File[]) =>
    doing("bring in mouth pictures", async () => {
      if (files.length === 0) return;
      const body = new FormData();
      body.set("action", "import");
      body.set("pack", pack);
      body.set("row", props.row);
      // Chosen files come in the page's own order, and their names say which is first.
      const inOrder = [...files].sort((a, b) =>
        a.name.localeCompare(b.name, "en", { numeric: true }),
      );
      for (const [at, file] of inOrder.entries()) body.set(`file-${at}`, file);
      await call<Candidate>("/api/workbench", "POST", body);
      props.onKept();
    });
  return (
    <>
      <p className="meta">
        The same mouth {MOUTH_PICTURES} times, changing only its shape. Every line over “
        {picture.name}” uses them.
      </p>
      <div className="desk-field steps">
        <button
          type="button"
          className={copied ? "done" : "next"}
          disabled={off}
          onClick={() => void copy()}
        >
          <b>{copied ? "✓" : 1}</b>
          <span>
            {copied ? "Copied" : "Copy the prompt"}
            <small>For Google AI Studio, or another page that edits pictures</small>
          </span>
        </button>
        {asked &&
          (asked.attach ? (
            <a className="file" href={picture.url} download>
              <b>2</b>
              <span>
                Save the picture to attach<small>{picture.name}</small>
              </span>
            </a>
          ) : (
            <p className="desk-note">
              “{picture.name}” cannot go to a web page. {asked.why}
            </p>
          ))}
        <label
          className="file"
          data-off={off || undefined}
          onDragOver={(event) =>
            event.dataTransfer.types.includes("Files") && event.preventDefault()
          }
          onDrop={(event) => {
            if (!event.dataTransfer.types.includes("Files")) return;
            event.preventDefault();
            if (!off) void bring([...event.dataTransfer.files]);
          }}
        >
          <b>+</b>
          <span>
            Choose the files
            <small>
              {working
                ? "Reading…"
                : `One strip of ${MOUTH_PICTURES}, or ${MOUTH_PICTURES} pictures named in order`}
            </small>
          </span>
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp"
            disabled={off}
            aria-label="Choose the mouth pictures"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void bring(files);
            }}
          />
        </label>
      </div>
      <p className="meta">In order: {MOUTH_NAMES.join("; ")}.</p>
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
      {asked && (
        <details className="earlier" open={!copied}>
          <summary>The prompt</summary>
          <textarea readOnly rows={10} aria-label="The prompt" value={asked.prompt} />
        </details>
      )}
    </>
  );
}
