"use client";

// Make (#1301): write what the piece should be, copy the prompt, and bring back what was made. Research
// and Make work alike. Nothing here asks a provider, and nothing enters the pack.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { EffectPart, Track } from "../../../lib/beat-timeline.ts";
import type { LinePart } from "../../../lib/line-parts.ts";
import type { Where } from "../../../lib/make-prompt.ts";
import type { Candidate } from "../../../lib/server/candidates.ts";
import type { Offered, PasteResult } from "../../../lib/server/making.ts";
import { asNotice, call } from "../../api.ts";
import { copyText, readClipboard } from "./clipboard.ts";
import { LineParts, type Person } from "./LineParts.tsx";
import { PictureFolder } from "./PictureFolder.tsx";
import type { Pictures } from "./usePictures.ts";

/** What is typed and chosen for one piece. The desk holds it, so another piece or tab loses nothing. */
export type Making = {
  want?: string | undefined;
  stack?: 3 | 4 | undefined;
  names?: string[] | undefined;
  /** One image of the stack it has, to make again alone. */
  again?: string | undefined;
  where?: Where | undefined;
  ticks?: Record<string, boolean> | undefined;
  /** A line, in the parts it is spoken in. */
  parts?: LinePart[] | undefined;
  /** A version for each mood of the Tower, made by hand in the piece's folder. */
  moods?: boolean | undefined;
  /** The prompt copied last, which a file brought in by hand answers. */
  run?: string | undefined;
};

const LAYERS: Record<3 | 4, readonly string[]> = {
  3: ["Back", "Middle", "Front"],
  4: ["Back", "Far", "Middle", "Front"],
};
/** What Make needs to know about a line, and the other lines of the beat with no recording. */
export type LineOf = {
  caption: string;
  parts: LinePart[];
  people: readonly Person[];
  missing: readonly { clip: string; want: string; parts: LinePart[] }[];
};
type Way = { where: Where; name: string; note: string; off?: boolean };
const HAND = "A web page, by hand";
const WAYS: Partial<Record<Track, readonly Way[]>> = {
  picture: [
    { where: "t3", name: "T3, on Codex", note: "Not ready yet", off: true },
    { where: "hand", name: HAND, note: "ChatGPT or Gemini, in your own account" },
  ],
  dialogue: [
    { where: "t3", name: "T3", note: "Your Gemini key, under $0.01 a line" },
    { where: "hand", name: HAND, note: "Google AI Studio" },
  ],
  music: [
    { where: "t3", name: "T3", note: "Your Gemini key, about $0.10 a take" },
    { where: "hand", name: HAND, note: "The Gemini app makes music and saves an MP3" },
  ],
};
const STACK_WAYS: readonly Way[] = [
  { where: "t3", name: "T3, on Claude Opus", note: "Your Claude plan. No image generator needed" },
  { where: "hand", name: "By hand", note: "Any image editor, one file for each distance" },
];
/** For an effect's own pictures. A mask is a black picture, white where the effect shows. */
const PART_WAYS: Record<EffectPart, readonly Way[]> = {
  mask: [
    {
      where: "t3",
      name: "T3, on Claude Opus",
      note: "Your Claude plan. No image generator needed",
    },
    { where: "hand", name: "By hand", note: "Any image editor, white on black" },
  ],
  art: [{ where: "hand", name: HAND, note: "ChatGPT or Gemini, in your own account" }],
};
const RECORDINGS = ".wav,.mp3,.ogg,.m4a,audio/*";
const PICTURES = "image/png,image/jpeg,image/webp";

type Kept = { key: string; name: string; text: string; bad?: boolean };
type Old = { folder: string; title: string; bytes: number };
/** Old results are cleared once for each time the page is opened. */
let cleared: Promise<Old[]> | undefined;

const facts = (take: Candidate): string =>
  take.stack
    ? `A stack of ${take.stack.length} images`
    : take.sound
      ? "A recording"
      : `${take.width} × ${take.height}`;

export function Make(props: {
  pack: string;
  beat: string;
  clip: string;
  track: Track;
  /** Which picture of an effect it is. */
  part?: EffectPart | undefined;
  name: string;
  /** What the pack has written for it. */
  saved: string;
  /** There is a picture here, which can be taken apart. */
  drawn: boolean;
  /** It stays one flat picture. */
  flat?: boolean | undefined;
  /** Changes when the pack does, so what may go with the prompt is asked again. */
  version: unknown;
  making: Making;
  set: (next: Making) => void;
  busy: boolean;
  /** The beat has unsaved changes. The prompt is written from the saved one. */
  unsaved: boolean;
  saveWords: ((want: string) => void) | undefined;
  onTakes: () => void;
  /** The pack's row for the piece. */
  row: string;
  pictures: Pictures;
  line?: LineOf | undefined;
  /** Under the words: what T3 suggests, and the earlier versions. */
  beside?: ReactNode;
}) {
  const { line } = props;
  const parts = line?.parts;
  const { pack, beat, clip, track, part, making, saved } = props;
  const mask = part === "mask";
  const picture = track === "picture";
  const again = picture && props.drawn ? making.again : undefined;
  const stack =
    picture && !props.flat && props.drawn && again === undefined ? making.stack : undefined;
  const labels = stack ? LAYERS[stack] : [];
  const ways = part
    ? PART_WAYS[part]
    : stack || again !== undefined
      ? STACK_WAYS
      : (WAYS[track === "ambience" ? "music" : track] ?? []);
  const open = ways.filter((way) => !way.off);
  const where = open.find((way) => way.where === making.where)?.where ?? open[0]?.where ?? "hand";
  const hand = where === "hand";
  const want = making.want ?? saved;
  const change = (next: Making) => props.set({ ...making, ...next });

  const [offers, setOffers] = useState<Offered[]>([]);
  const [failed, setFailed] = useState("");
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState("");
  /** The prompt, when it is read or could not be copied. */
  const [prompt, setPrompt] = useState<string | null>(null);
  const [box, setBox] = useState(false);
  const [files, setFiles] = useState<Record<number, File>>({});
  const [kept, setKept] = useState<Kept[]>([]);
  const [old, setOld] = useState<Old[]>([]);

  const say = useCallback((where: string, error: unknown) => {
    const notice = asNotice(error);
    console.error(`[${notice.code}] ${where}: ${notice.message}`);
    setFailed(`${notice.message} (${notice.code})`);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` is why it is asked again.
  useEffect(() => {
    let live = true;
    call<Offered[]>("/api/making", "POST", {
      action: "offer",
      pack,
      beat,
      clip,
      stack: stack !== undefined,
      again: again !== undefined,
      part,
    }).then(
      (list) => live && setOffers(list),
      (error) => live && say("what may go with the prompt", error),
    );
    return () => {
      live = false;
    };
  }, [pack, beat, clip, part, stack !== undefined, again !== undefined, props.version, say]);
  useEffect(() => {
    let live = true;
    cleared ??= call<Old[]>("/api/making", "POST", { action: "old" });
    cleared.then(
      (list) => live && setOld(list),
      (error) => {
        cleared = undefined;
        if (live) say("old results", error);
      },
    );
    return () => {
      live = false;
    };
  }, [say]);

  const ticked = (item: Offered) => item.may && (making.ticks?.[item.key] ?? item.ticked);
  const painting = offers.find((item) => item.needed);
  /** Lines a prompt for every missing line would hold. */
  const others = line?.missing.filter((item) => item.clip !== clip) ?? [];
  const isMissing = line?.missing.some((item) => item.clip === clip) === true;
  const all = isMissing && others.length > 0 && where === "t3";
  const blocked =
    track === "dialogue"
      ? line
        ? undefined
        : "This line has no written words to speak."
      : !want.trim()
        ? mask
          ? "Write what should be white first."
          : "Write what to make first."
        : (mask || stack || again !== undefined) && painting && !ticked(painting)
          ? painting.may
            ? `A ${mask ? "mask" : "stack"} is cut from the picture, so tick it.`
            : `This picture cannot be ${mask ? "masked" : "taken apart"}. ${painting.why}`
          : undefined;
  const ask = (action: "read" | "copy", every = false) =>
    call<{ run?: string; prompt: string }>("/api/making", "POST", {
      action,
      pack,
      beat,
      clip,
      where,
      want: want.trim(),
      files: offers.filter(ticked).map((item) => item.key),
      ...(again === undefined ? {} : { again }),
      ...(part ? { part } : {}),
      ...(parts ? { parts } : {}),
      ...(every ? { others } : {}),
      ...(stack
        ? { stack: labels.map((label, at) => ({ name: making.names?.[at]?.trim() || label })) }
        : {}),
    });
  const during = async (job: () => Promise<void>, what: string) => {
    setWorking(true);
    setFailed("");
    try {
      await job();
    } catch (error) {
      say(what, error);
    } finally {
      setWorking(false);
    }
  };

  const copy = (every = false) =>
    during(async () => {
      const asked = ask("copy", every);
      const done = await copyText(asked.then((answer) => answer.prompt));
      const { run, prompt: text } = await asked;
      change({ run });
      setCopied(done ? (every ? `Copied, for ${others.length + 1} lines. ` : "Copied. ") : "");
      setPrompt(done ? null : text);
      if (!done) setFailed("This browser would not copy it. Select the prompt below and copy it.");
    }, "copy the prompt");
  const read = () =>
    prompt === null
      ? during(async () => setPrompt((await ask("read")).prompt), "read the prompt")
      : setPrompt(null);

  const paste = (text: string) =>
    during(async () => {
      const results = await call<PasteResult[]>("/api/making", "POST", {
        action: "paste",
        pack,
        beat,
        text,
      });
      setBox(false);
      setKept(
        results.map((item, at) => ({
          key: `${at}`,
          name: item.name ?? "A take",
          text: item.take
            ? `Kept. ${facts(item.take)}, ${item.take.made?.model ?? ""}`
            : item.again
              ? "It is here already."
              : (item.why ?? "It could not be kept."),
          bad: !item.take && !item.again,
        })),
      );
    }, "paste takes");
  const bring = (form: Record<string, string | File>) =>
    during(async () => {
      const body = new FormData();
      const run = making.run === undefined ? {} : { run: making.run };
      const spoken = parts ? { parts: JSON.stringify(parts) } : {};
      for (const [key, value] of Object.entries({
        pack,
        beat,
        clip,
        ...(part ? { part } : {}),
        ...run,
        ...spoken,
        ...form,
      }))
        body.set(key, value);
      const take = await call<Candidate>("/api/making", "POST", body);
      setFiles({});
      setKept([{ key: take.id, name: props.name, text: `Kept. ${facts(take)}` }]);
    }, "bring in a file");
  const bringOne = (file: File | undefined) => {
    if (!file) return;
    if (stack) setFailed("A stack needs one file for each image. Choose them below.");
    else void bring({ file, ...(again === undefined ? {} : { layer: again }) });
  };
  const bringStack = () => {
    const names = labels.map((label, at) => making.names?.[at]?.trim() || label);
    const layers = Object.fromEntries(
      labels.flatMap((_, at) => (files[at] ? [[`layer-${at}`, files[at]]] : [])),
    );
    void bring({ names: JSON.stringify(names), ...layers });
  };

  const bringParts = () =>
    void bring(
      Object.fromEntries(
        (parts ?? []).flatMap((_, at) => (files[at] ? [[`part-${at}`, files[at]]] : [])),
      ),
    );

  // A block or a file can be pasted anywhere on the page while this is open.
  const pasted = useRef<(event: ClipboardEvent) => void>(() => {});
  pasted.current = (event) => {
    const at = event.target;
    if (at instanceof Element && at.closest("input,textarea,select,[contenteditable]")) return;
    const file = event.clipboardData?.files[0];
    const text = event.clipboardData?.getData("text") ?? "";
    if (!file && !text.trim()) return;
    event.preventDefault();
    if (file) bringOne(file);
    else void paste(text);
  };
  useEffect(() => {
    const hear = (event: ClipboardEvent) => pasted.current(event);
    document.addEventListener("paste", hear);
    return () => document.removeEventListener("paste", hear);
  }, []);

  const off = working || props.busy;
  const accept = picture || part ? PICTURES : RECORDINGS;
  const what = mask ? "mask" : picture || part ? "picture" : "recording";
  /** Made from the painting itself, so by Opus or in an image editor. */
  const cut = mask || stack !== undefined || again !== undefined;
  /** One flat picture made by hand has a folder of its own, once the author chose where. */
  const folders = picture && hand && !stack && again === undefined;
  const steps = (
    <div className="desk-field steps">
      {blocked && <p className="desk-note">{blocked}</p>}
      <button
        type="button"
        className={copied ? "done" : "next"}
        disabled={off || blocked !== undefined}
        onClick={() => void copy()}
      >
        <b>{copied ? "✓" : 1}</b>
        <span>
          Copy the prompt
          <small>
            {copied}
            {hand
              ? cut
                ? "Use it in your image editor"
                : "Paste it into the web page"
              : `Run it in T3 on ${cut ? "Opus" : "Haiku"}`}
          </small>
        </span>
      </button>
      {all && (
        <button type="button" disabled={off} onClick={() => void copy(true)}>
          <b>{others.length + 1}</b>
          <span>
            Copy all missing lines
            <small>One prompt and one paste for {others.length + 1} lines of this beat</small>
          </span>
        </button>
      )}
      {!hand && (
        <button
          type="button"
          className={copied ? "next" : ""}
          disabled={off}
          onClick={() =>
            void readClipboard().then((text) => (text?.trim() ? paste(text) : setBox(true)))
          }
        >
          <b>2</b>
          <span>
            Paste takes<small>The block T3 prints at the end</small>
          </span>
        </button>
      )}
      {hand && !stack && (
        <label className={`file ${copied ? "next" : ""}`} data-off={off || undefined}>
          <b>2</b>
          <span>
            Choose the file
            <small>
              {(parts?.length ?? 1) > 1
                ? "One recording of every part. You mark where each ends"
                : "Or drop it here, or paste it"}
            </small>
          </span>
          <input
            type="file"
            accept={accept}
            disabled={off}
            aria-label={`Choose the ${what}`}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              bringOne(file);
            }}
          />
        </label>
      )}
      {hand && parts && parts.length > 1 && (
        <details className="part-files">
          <summary>Or one recording for each part</summary>
          {parts.map((part, at) => (
            <label key={part.id} className="file" data-off={off || undefined}>
              <b>{files[at] ? "✓" : part.id}</b>
              <span>
                {part.words}
                <small>{files[at]?.name ?? "A WAV file"}</small>
              </span>
              <input
                type="file"
                accept=".wav,audio/wav"
                disabled={off}
                aria-label={`Choose the recording of part ${part.id}`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) setFiles((now) => ({ ...now, [at]: file }));
                }}
              />
            </label>
          ))}
          <button
            type="button"
            className="pill-button"
            disabled={off || !parts.every((_, at) => files[at])}
            onClick={bringParts}
          >
            Join them
          </button>
        </details>
      )}
      {hand && stack && (
        <>
          {labels
            .map((label, at) => ({ label, at }))
            .reverse()
            .map(({ label, at }) => (
              <label key={label} className="file" data-off={off || undefined}>
                <b>{files[at] ? "✓" : 2}</b>
                <span>
                  {making.names?.[at]?.trim() || label}
                  <small>{files[at]?.name ?? "Choose the file"}</small>
                </span>
                <input
                  type="file"
                  accept="image/png,image/webp"
                  disabled={off}
                  aria-label={`Choose the file for ${label}`}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) setFiles((now) => ({ ...now, [at]: file }));
                  }}
                />
              </label>
            ))}
          <button
            type="button"
            className={labels.every((_, at) => files[at]) ? "next" : ""}
            disabled={off || !labels.every((_, at) => files[at])}
            onClick={bringStack}
          >
            <b>3</b>
            <span>
              Keep the stack<small>As a take. The pack does not change</small>
            </span>
          </button>
        </>
      )}
      <button
        type="button"
        className="link"
        disabled={off || (prompt === null && blocked !== undefined)}
        onClick={() => void read()}
      >
        {prompt === null ? "Read the prompt" : "Hide the prompt"}
      </button>
      {prompt !== null && (
        <textarea
          className="prompt-text"
          aria-label="The prompt"
          readOnly
          rows={12}
          value={prompt}
          onFocus={(event) => event.target.select()}
        />
      )}
      {props.unsaved && (
        <p className="meta">The prompt is written from the saved beat, without your changes.</p>
      )}
      {box && (
        <label className="desk-field">
          <span>Paste the block here</span>
          <textarea
            // biome-ignore lint/a11y/noAutofocus: the author has just asked to paste.
            autoFocus
            rows={5}
            value=""
            onChange={(event) => void paste(event.target.value)}
          />
        </label>
      )}
    </div>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a place to drop a file; the button does the same.
    <div
      className="make"
      onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        if (event.dataTransfer.files.length > 1) setFailed("Drop one file at a time.");
        else if (!off) bringOne(event.dataTransfer.files[0]);
      }}
    >
      {line && parts && (
        <LineParts
          parts={parts}
          people={line.people}
          off={off}
          set={(next) => {
            setPrompt(null);
            setCopied("");
            setFiles({});
            change({ parts: next, run: undefined });
          }}
        />
      )}
      <label className="desk-field">
        <span>
          {track === "dialogue" ? "How it is said" : mask ? "What should be white" : "What to make"}
        </span>
        <textarea
          value={want}
          maxLength={5000}
          placeholder={
            track === "dialogue"
              ? "Such as: low and tired, almost to himself"
              : mask
                ? "Such as: the two lit windows"
                : ""
          }
          onChange={(event) => change({ want: event.target.value })}
        />
      </label>
      {props.saveWords && want.trim() !== saved.trim() && (
        <p className="beat-saves">
          <button
            type="button"
            className="pill-button"
            disabled={off}
            onClick={() => props.saveWords?.(want.trim())}
          >
            Save these words
          </button>
          <button
            type="button"
            className="pill-button"
            disabled={off}
            onClick={() => change({ want: undefined })}
          >
            Undo them
          </button>
        </p>
      )}
      {props.beside}

      {again !== undefined && (
        <div className="desk-field">
          <span>
            Only “{again}”
            <button
              type="button"
              className="pill-button"
              disabled={off}
              onClick={() => {
                setPrompt(null);
                setCopied("");
                change({ again: undefined, run: undefined });
              }}
            >
              The whole picture
            </button>
          </span>
          <p className="meta">The other images of the stack stay as they are.</p>
        </div>
      )}
      {picture && !props.flat && again === undefined && (
        <div className="desk-field">
          <span>
            Images
            {/* biome-ignore lint/a11y/useSemanticElements: buttons that belong together, not a form. */}
            <span className="two" role="group" aria-label="Images">
              {([undefined, 3, 4] as const).map((count) => (
                <button
                  key={count ?? 1}
                  type="button"
                  aria-pressed={stack === count}
                  disabled={off || (count !== undefined && !props.drawn)}
                  onClick={() => {
                    setPrompt(null);
                    setCopied("");
                    setFiles({});
                    change({ stack: count, names: undefined, where: undefined, run: undefined });
                  }}
                >
                  {count ? `Stack of ${count}` : "One"}
                </button>
              ))}
            </span>
          </span>
          {!props.drawn && <p className="meta">Once there is a picture, it can become a stack.</p>}
          {stack && (
            <>
              <div className="layer-names">
                {labels
                  .map((label, at) => ({ label, at }))
                  .reverse()
                  .map(({ label, at }) => (
                    <label key={label}>
                      <span className="meta">{label}</span>
                      <input
                        value={making.names?.[at] ?? ""}
                        maxLength={40}
                        placeholder={at === 0 ? "Such as: sky and keep" : "What is in it"}
                        onChange={(event) =>
                          change({
                            names: labels.map((_, i) =>
                              i === at ? event.target.value : (making.names?.[i] ?? ""),
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
              </div>
              <p className="meta">
                {hand
                  ? "Every image is 1920 × 1080. All but the back have a transparent background."
                  : "Opus takes this picture apart and paints what each image was hiding."}
              </p>
            </>
          )}
        </div>
      )}

      <div className="desk-field">
        <span>Where</span>
        <div className="options" role="radiogroup" aria-label="Where to make it">
          {ways.map((way) => (
            // biome-ignore lint/a11y/useSemanticElements: a choice drawn as a card.
            <button
              key={way.where}
              type="button"
              role="radio"
              aria-checked={where === way.where}
              disabled={off || way.off}
              onClick={() => {
                setPrompt(null);
                setCopied("");
                change({ where: way.where, run: undefined });
              }}
            >
              {way.name}
              <small>{way.note}</small>
            </button>
          ))}
        </div>
      </div>

      {offers.length > 0 && (
        <div className="desk-field">
          <span>{hand ? "Attach these yourself" : "Goes with it"}</span>
          <ul className="attached">
            {offers.map((item) => (
              <li key={item.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={ticked(item)}
                    disabled={off || !item.may}
                    onChange={(event) =>
                      change({ ticks: { ...making.ticks, [item.key]: event.target.checked } })
                    }
                  />
                  {/* biome-ignore lint/performance/noImgElement: local pack media at a small size. */}
                  <img src={item.small} alt="" loading="lazy" />
                  <span>
                    {item.name}
                    <small>{item.why}</small>
                  </span>
                </label>
                {hand && ticked(item) && (
                  <a className="pill-button" href={item.full} download>
                    Save the file
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {folders ? (
        <PictureFolder
          pack={pack}
          beat={beat}
          clip={clip}
          row={props.row}
          want={want}
          files={offers.filter(ticked).map((item) => item.key)}
          moods={making.moods === true}
          setMoods={(moods) => change({ moods })}
          blocked={blocked}
          busy={off}
          pictures={props.pictures}
        >
          {steps}
        </PictureFolder>
      ) : (
        steps
      )}
      {working && <p role="status">Working…</p>}
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
      {kept.length > 0 && (
        <div className="desk-note" role="status">
          <ul className="kept">
            {kept.map((item) => (
              <li key={item.key} className={item.bad ? "bad" : undefined}>
                <b>{item.name}</b> {item.text}
              </li>
            ))}
          </ul>
          {kept.some((item) => !item.bad) && (
            <button type="button" className="pill-button" onClick={props.onTakes}>
              See the takes
            </button>
          )}
        </div>
      )}
      {old.length > 0 && (
        <details className="old-results">
          <summary>Results never pasted ({old.length})</summary>
          <p className="meta">
            These are over 30 days old. They may hold something you paid for, so nothing is deleted.
          </p>
          <ul>
            {old.map((item) => (
              <li key={item.folder}>
                {item.title}, {(item.bytes / 1024 / 1024).toFixed(1)} MB
                <small className="mono">{item.folder}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
