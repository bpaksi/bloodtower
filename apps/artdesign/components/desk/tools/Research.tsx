"use client";

// Research (#1305): copy a prompt, paste the picks T3 prints, and pin a picture or place a sound.
// Searching by hand and the author's own packs work beside it. Nothing is kept until it is pinned or
// placed, and an address or a reason from a paste is only ever shown as words.
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { Track } from "../../../lib/beat-timeline.ts";
import type { Found, Kind, Pin, Place, Results } from "../../../lib/server/board.ts";
import type { Sound, Sounds } from "../../../lib/server/gamefoundry/contract.ts";
import type { Elsewhere, Picked } from "../../../lib/server/research.ts";
import { asNotice, call } from "../../api.ts";
import { copyText, readClipboard } from "./clipboard.ts";
import { Shown } from "./Shown.tsx";
import { refKey, useBoard } from "./useBoard.ts";
import { useSound } from "./useSound.ts";

/** An open sound the author chose to put on the timeline. */
export type Chosen = { art: number; file: string; member?: string | undefined; name: string };
/** What came back for one piece. The desk holds it, so another piece or tab loses nothing. */
export type Researched = { picked?: Picked | undefined; copied?: boolean | undefined };

/** A block pasted on another piece waits here while the author goes to the one it is for. */
const WAITING = "artdesign.picks";
export type Waiting = { pack: string; beat: string; clip: string; text: string };
export function waitingPicks(): Waiting | null {
  try {
    return JSON.parse(sessionStorage.getItem(WAITING) ?? "null") as Waiting | null;
  } catch (error) {
    console.error("[GF_INTERNAL] picks kept for another beat", error);
    return null;
  }
}
function keepWaiting(next: Waiting | null) {
  if (next) sessionStorage.setItem(WAITING, JSON.stringify(next));
  else sessionStorage.removeItem(WAITING);
}

const PLACES: Record<Place, string> = {
  open: "Open art",
  packs: "Your packs",
  library: "Library",
};
const isKind = (track: Track): track is Track & Kind =>
  track === "picture" || track === "ambience" || track === "music" || track === "effects";

const clock = (seconds: number) =>
  seconds < 60
    ? `${seconds.toFixed(1)} s`
    : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
const creditOf = (item: Pick<Found, "credit" | "ref">) =>
  item.ref.from === "museum"
    ? `${item.credit?.licenses.join(", ")}, ${item.credit?.line}`
    : [item.credit?.author, item.credit?.licenses.join(", ")].filter(Boolean).join(", ");
/** A file's name inside its folder, without what kind of file it is: "boots/0". */
const plainName = (path: string) => path.replace(/\.[a-z0-9]{2,4}$/i, "");

export function Research(props: {
  pack: string;
  beat: string;
  clip: string;
  track: Track;
  /** The pack's row for the piece, once it was saved. A board and a prompt need one. */
  row: string | undefined;
  /** The beat has unsaved changes. The prompt is written from the saved one. */
  unsaved: boolean;
  busy: boolean;
  held: Researched;
  hold: (next: Researched) => void;
  /** Put a sound in the author's draft of the beat. */
  onPlace: (sound: Chosen) => Promise<void>;
  /** Play the beat with the sound over it, and stop it. A piece no beat uses has nothing to play. */
  onUnder?: ((on: boolean) => void) | undefined;
  /** The beat is playing with a sound over it. */
  under: boolean;
  onGo: (to: Elsewhere) => void;
  /** A pinned picture became a take. */
  onTaken: () => void;
}) {
  const { pack, beat, clip, track, row, held } = props;
  const kind = isKind(track) ? track : undefined;
  const picture = track === "picture";
  const board = useBoard(pack, row ?? "", row !== undefined);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [box, setBox] = useState(false);
  const [working, setWorking] = useState("");
  const [failed, setFailed] = useState("");
  const [elsewhere, setElsewhere] = useState<(Elsewhere & { text: string }) | null>(null);
  const [place, setPlace] = useState<Place>("open");
  const [typed, setTyped] = useState("");
  const [asked, setAsked] = useState("");
  const [found, setFound] = useState<Results | null>(null);
  /** What is in each opened piece, by its id. */
  const [inside, setInside] = useState<Record<number, Sounds>>({});
  const [opened, setOpened] = useState<number | null>(null);

  const say = useCallback((where: string, error: unknown) => {
    const notice = asNotice(error);
    console.error(`[${notice.code}] ${where}: ${notice.message}`);
    setFailed(`${notice.message} (${notice.code})`);
  }, []);
  const sound = useSound(say);
  const during = async (what: string, job: () => Promise<void>) => {
    setWorking(what);
    setFailed("");
    try {
      await job();
    } catch (error) {
      say(what, error);
    } finally {
      setWorking("");
    }
  };
  const ask = <T,>(body: Record<string, unknown>) =>
    call<T>("/api/research", "POST", { pack, beat, clip, ...body });

  // The sound goes with the beat it is heard under.
  const { under } = props;
  const { stop } = sound;
  const wasUnder = useRef(under);
  useEffect(() => {
    if (wasUnder.current && !under) stop();
    wasUnder.current = under;
  }, [under, stop]);
  const leave = useRef(props.onUnder);
  leave.current = props.onUnder;
  useEffect(() => () => leave.current?.(false), []);
  const silence = () => {
    stop();
    if (under) props.onUnder?.(false);
  };

  const asking = () => ask<{ prompt: string }>({ action: "prompt" }).then((item) => item.prompt);
  const copy = () =>
    during("copy the prompt", async () => {
      const text = asking();
      const done = await copyText(text);
      setPrompt(done ? null : await text);
      props.hold({ ...held, copied: done });
      if (!done) setFailed("This browser would not copy it. Select the prompt below and copy it.");
    });
  const read = () =>
    prompt === null
      ? during("read the prompt", async () => setPrompt(await asking()))
      : setPrompt(null);
  const paste = (text: string) =>
    during("read the picks", async () => {
      setElsewhere(null);
      const answer = await ask<Picked | { elsewhere: Elsewhere }>({ action: "paste", text });
      setBox(false);
      if ("elsewhere" in answer) setElsewhere({ ...answer.elsewhere, text });
      else props.hold({ picked: answer });
    });
  const pasteRef = useRef(paste);
  pasteRef.current = paste;
  useEffect(() => {
    const waiting = waitingPicks();
    if (waiting?.pack !== pack || waiting.beat !== beat || waiting.clip !== clip) return;
    keepWaiting(null);
    void pasteRef.current(waiting.text);
  }, [pack, beat, clip]);
  // A block can be pasted anywhere on the page while this is open.
  useEffect(() => {
    if (!kind) return;
    const hear = (event: ClipboardEvent) => {
      const at = event.target;
      if (at instanceof Element && at.closest("input,textarea,select,[contenteditable]")) return;
      const text = event.clipboardData?.getData("text") ?? "";
      if (!text.trim()) return;
      event.preventDefault();
      void pasteRef.current(text);
    };
    document.addEventListener("paste", hear);
    return () => document.removeEventListener("paste", hear);
  }, [kind]);

  /** Only the last search asked for is shown. */
  const turn = useRef(0);
  const look = (where: Place, q: string, offset = 0) =>
    during("search", async () => {
      const mine = ++turn.current;
      const next = await ask<Results>({ action: "search", place: where, kind, q, offset });
      if (mine !== turn.current) return;
      setAsked(q);
      setFound((now) =>
        offset > 0 && now ? { ...next, items: [...now.items, ...next.items] } : next,
      );
    });
  const search = (event: FormEvent) => {
    event.preventDefault();
    void look(place, typed.trim());
  };

  const open = (art: number, zip?: string) =>
    during("open the sounds", async () => {
      silence();
      setOpened(art);
      if (inside[art] && zip === undefined) return;
      const next = await ask<Sounds>({ action: "sounds", art, zip });
      setInside((now) => ({ ...now, [art]: next }));
    });
  const add = (choice: Chosen) =>
    during("place the sound", async () => {
      silence();
      await props.onPlace(choice);
    });

  const takePin = (pin: Pin) =>
    during("add the picture as a take", async () => {
      await call("/api/board", "POST", { action: "take", pack, row, id: pin.id });
      props.onTaken();
    });

  const off = working !== "" || props.busy;
  /** The button that plays, what plays, and everything said about it. */
  const heard = (item: {
    url: string;
    name: string;
    more: ReactNode;
    size?: string | undefined;
    seconds?: number | undefined;
    choice?: Chosen | undefined;
    beside?: ReactNode;
  }) => {
    const now = sound.now?.url === item.url ? sound.now : null;
    return (
      <>
        <button
          type="button"
          className="play-sound"
          aria-pressed={now !== null}
          aria-label={`${now ? "Stop" : "Play"} ${item.name}`}
          onClick={() => (now ? silence() : void sound.play(item.url))}
        >
          {now ? "■" : "▶"}
        </button>
        <span>
          {item.name}
          {item.more}
          {now?.waiting && (
            <small role="status">
              Fetching{item.size ? ` ${item.size}` : " it"}. The first play can take half a minute.
            </small>
          )}
          {now && (
            <i className={now.waiting ? "prog waiting" : "prog"}>
              <i style={{ animationDuration: `${now.seconds ?? 8}s` }} />
            </i>
          )}
          {now && !now.waiting && now.seconds !== undefined && item.seconds === undefined && (
            <small>{clock(now.seconds)}</small>
          )}
        </span>
        {item.choice ? (
          <button
            type="button"
            className="pill-button"
            aria-label={`Add ${item.name}`}
            disabled={off}
            onClick={() => item.choice && void add(item.choice)}
          >
            Add
          </button>
        ) : (
          (item.beside ?? <span />)
        )}
        {now && !now.waiting && props.onUnder && (
          <button
            type="button"
            className="pill-button under"
            onClick={() => {
              sound.again();
              props.onUnder?.(true);
            }}
          >
            Hear it under the beat
          </button>
        )}
      </>
    );
  };
  const soundUrl = (art: number, file: string, member?: string) =>
    `/api/research?${new URLSearchParams({ art: String(art), file, ...(member ? { member } : {}) })}`;
  const oneInside = (art: number, title: string, item: Sound) => {
    const name = plainName(item.name);
    const file = item.archive ?? item.name;
    const member = item.archive === undefined ? undefined : item.name;
    return (
      <li key={`${file} ${item.name}`} className="sound">
        {heard({
          url: soundUrl(art, file, member),
          name,
          size: item.size,
          seconds: item.seconds,
          more: (item.size || item.seconds !== undefined) && (
            <small>
              {[item.seconds !== undefined && clock(item.seconds), item.size]
                .filter(Boolean)
                .join(", ")}
            </small>
          ),
          choice: { art, file, member, name: `${name} (${title})` },
        })}
      </li>
    );
  };

  const pinButton = (item: Found) => {
    const pin = board.has(item.ref);
    return (
      <button
        type="button"
        className="pill-button"
        aria-pressed={pin !== undefined}
        aria-label={`${pin ? "Unpin" : "Pin"} ${item.title}`}
        disabled={board.working !== null || row === undefined}
        onClick={() => void (pin ? board.unpin(pin.id) : board.pin(item.ref))}
      >
        {board.working === refKey(item.ref) ? "Pinning…" : pin ? "Pinned" : "Pin"}
      </button>
    );
  };
  const soundRow = (item: Found, reason?: string) => {
    const known = item.sound;
    const art = item.ref.from === "open" ? item.ref.id : undefined;
    const facts = (
      <>
        {reason && <small>{reason}</small>}
        <small>
          {[
            known?.seconds !== undefined && clock(known.seconds),
            art !== undefined && !known?.file && known && "several sounds",
            known?.size,
            creditOf(item) || item.words,
          ]
            .filter(Boolean)
            .join(", ")}
          {known?.mark && <b className="is-draft"> {known.mark}</b>}
        </small>
      </>
    );
    if (art !== undefined && known && !known.file) {
      const shown = opened === art;
      const list = shown ? inside[art] : undefined;
      return (
        <>
          <button
            type="button"
            className="play-sound"
            aria-expanded={shown}
            aria-label={`${shown ? "Close" : "Open"} ${item.title}`}
            disabled={off && !shown}
            onClick={() => (shown ? setOpened(null) : void open(art))}
          >
            {shown ? "−" : "+"}
          </button>
          <span>
            {item.title}
            {facts}
            {shown && !list && working && (
              <small role="status">Opening it. The first time can take half a minute.</small>
            )}
          </span>
          <span />
          {list && (
            <div className="in-zip">
              <ul className="sounds" aria-label={`In ${item.title}`}>
                {list.sounds.map((each) => oneInside(art, item.title, each))}
              </ul>
              {list.sounds.length === 0 && <p className="meta">There is no sound to play in it.</p>}
              {list.archives.map(
                (zip) =>
                  zip.state !== "open" && (
                    <p key={zip.name} className="meta">
                      {zip.state === "closed" ? (
                        <button
                          type="button"
                          className="pill-button"
                          disabled={off}
                          onClick={() => void open(art, zip.name)}
                        >
                          Open {zip.name}
                          {zip.size && `, ${zip.size}`}
                        </button>
                      ) : (
                        `${zip.name} cannot be opened. ${zip.reason ?? ""}`
                      )}
                    </p>
                  ),
              )}
            </div>
          )}
        </>
      );
    }
    const url = art !== undefined && known?.file ? soundUrl(art, known.file) : item.url;
    if (item.shows !== "sound" || !url)
      return (
        <>
          <span />
          <span>
            {item.title}
            <small>{item.why ?? item.words}</small>
          </span>
          {pinButton(item)}
        </>
      );
    return heard({
      url,
      name: item.title,
      more: facts,
      size: known?.size,
      seconds: known?.seconds,
      choice:
        art !== undefined && known?.file ? { art, file: known.file, name: item.title } : undefined,
      beside: pinButton(item),
    });
  };
  const pictureCard = (item: Found, reason?: string) => {
    const pin = board.has(item.ref);
    return (
      <>
        <button
          type="button"
          aria-pressed={pin !== undefined}
          aria-label={`${pin ? "Unpin" : "Pin"} ${item.title}`}
          disabled={board.working !== null || row === undefined}
          onClick={() => void (pin ? board.unpin(pin.id) : board.pin(item.ref))}
        >
          {item.shows === "picture" && item.url ? (
            <Shown url={item.url} title="" />
          ) : (
            <span className="thumb gone">{item.shows === "words" ? "Words" : "No preview"}</span>
          )}
          {reason || item.title}
        </button>
        <small>
          {board.working === refKey(item.ref) ? "Pinning… " : pin ? "Pinned. " : ""}
          {item.why ?? [reason && item.title, creditOf(item)].filter(Boolean).join(", ")}
          {item.credit?.page && (
            <>
              {" · "}
              <a href={item.credit.page} target="_blank" rel="noreferrer">
                Source
              </a>
            </>
          )}
          {item.ref.from === "library" && " For looking only."}
        </small>
      </>
    );
  };
  const list = (items: readonly { item: Found; reason?: string }[], name: string) => (
    <ul className={picture ? "finds" : "sounds"} aria-label={name}>
      {items.map(({ item, reason }) => (
        <li key={refKey(item.ref)} className={picture ? undefined : "sound"}>
          {picture ? pictureCard(item, reason) : soundRow(item, reason)}
        </li>
      ))}
    </ul>
  );

  const picked = held.picked;
  const good = picked?.picks.flatMap(({ found: item, reason }) => (item ? [{ item, reason }] : []));
  const bad = picked?.picks.filter((item) => !item.found) ?? [];
  const done = held.copied === true || picked !== undefined;
  return (
    <div className="research">
      {row === undefined && (
        <p className="desk-note">
          This piece is new. Save the beat to copy a prompt for it. You can search now.
        </p>
      )}
      {kind && (
        <div className="desk-field steps">
          <button
            type="button"
            className={done ? "done" : "next"}
            disabled={off || row === undefined}
            onClick={() => void copy()}
          >
            <b>{done ? "✓" : 1}</b>
            <span>
              {picked ? "Copy a new prompt" : "Copy the prompt"}
              <small>{held.copied ? "Copied. " : ""}Run it in T3 on Haiku</small>
            </span>
          </button>
          <button
            type="button"
            className={held.copied ? "next" : ""}
            disabled={off || row === undefined}
            onClick={() =>
              void readClipboard().then((text) => (text?.trim() ? paste(text) : setBox(true)))
            }
          >
            <b>2</b>
            <span>
              Paste picks<small>The block T3 prints at the end</small>
            </span>
          </button>
          <button
            type="button"
            className="link"
            disabled={off || row === undefined}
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
          {props.unsaved && row !== undefined && (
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
      )}
      {elsewhere && (
        <div className="desk-note" role="status">
          <p>
            That block is for {elsewhere.name ?? "a piece that is gone"} in <b>{elsewhere.title}</b>
            , not this one.
          </p>
          <button
            type="button"
            className="pill-button"
            onClick={() => {
              const { text, title: _, name: __, ...to } = elsewhere;
              keepWaiting({ ...to, text });
              setElsewhere(null);
              props.onGo(elsewhere);
            }}
          >
            Go to {elsewhere.beat === beat && elsewhere.pack === pack ? "that piece" : "that beat"}
          </button>
        </div>
      )}
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
      {picked && good && (
        <section aria-label="Picked in T3">
          <h3>Picked in T3</h3>
          {picked.off && (
            <p className="desk-note">
              {picked.off} What you pinned is still here. Paste the picks again when it is back.
            </p>
          )}
          {list(good, "Picks")}
          {!picked.off && bad.length > 0 && (
            <ul className="kept">
              {bad.map((item, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list with nothing else to tell them apart.
                <li key={at} className="bad">
                  A pick cannot be shown. {item.why}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {row !== undefined && (board.pins.length > 0 || board.error) && (
        <section aria-label="Pinned">
          <h3>Pinned</h3>
          {board.error && <p role="alert">{board.error}</p>}
          <ul className="finds">
            {board.pins.map((pin) => (
              <li key={pin.id}>
                <PinnedItem pin={pin} url={board.urlOf(pin)} />
                {picture &&
                  pin.shows === "picture" &&
                  (pin.ref.from === "open" || pin.ref.from === "museum") && (
                    <button
                      type="button"
                      className="link"
                      aria-label={`Add ${pin.title} as a take`}
                      disabled={off}
                      onClick={() => void takePin(pin)}
                    >
                      Add as a take
                    </button>
                  )}
                <button
                  type="button"
                  className="link"
                  aria-label={`Remove ${pin.title}`}
                  disabled={board.working !== null}
                  onClick={() => void board.unpin(pin.id)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {kind && (
        <section className="by-hand" aria-label="Search it yourself">
          <h3>Search it yourself</h3>
          {/* biome-ignore lint/a11y/useSemanticElements: buttons that belong together, not a form. */}
          <div className="two" role="group" aria-label="Where to look">
            {(Object.keys(PLACES) as Place[]).map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={place === name}
                onClick={() => {
                  setPlace(name);
                  setFound(null);
                  if (name !== "open" || typed.trim()) void look(name, typed.trim());
                }}
              >
                {PLACES[name]}
              </button>
            ))}
          </div>
          <form onSubmit={search}>
            <input
              type="search"
              aria-label="Search"
              value={typed}
              placeholder={
                place === "open"
                  ? picture
                    ? "Open art and museums"
                    : `Open art, ${kind} only`
                  : PLACES[place]
              }
              onChange={(event) => setTyped(event.target.value)}
            />
            <button type="submit" className="pill-button">
              Search
            </button>
          </form>
          {picked && picked.searches.length > 0 && (
            // biome-ignore lint/a11y/useSemanticElements: buttons that belong together, not a form.
            <div className="searched" role="group" aria-label="What T3 searched for">
              {picked.searches.map((words) => (
                <button
                  key={words}
                  type="button"
                  className="pill-button"
                  onClick={() => {
                    setTyped(words);
                    setPlace("open");
                    void look("open", words);
                  }}
                >
                  {words}
                </button>
              ))}
            </div>
          )}
          {working === "search" && <p role="status">Looking…</p>}
          {found?.off ? (
            <p className="desk-note" role="status">
              {found.off} What you pinned and your own packs still work.{" "}
              <button
                type="button"
                className="pill-button"
                onClick={() => void look(place, typed.trim())}
              >
                Try again
              </button>
            </p>
          ) : (
            found && (
              <>
                {found.note && <p className="desk-note">{found.note}</p>}
                {found.items.length === 0 && (
                  <p role="status">Nothing found{asked && ` for “${asked}”`}.</p>
                )}
                {list(
                  found.items.map((item) => ({ item })),
                  "Found",
                )}
                {found.next !== undefined && (
                  <button
                    type="button"
                    className="pill-button"
                    disabled={off}
                    onClick={() => void look(place, asked, found.next)}
                  >
                    More
                  </button>
                )}
              </>
            )
          )}
          {place === "library" && (
            <p className="meta">Library pages are for looking only. They never go into a pack.</p>
          )}
        </section>
      )}
    </div>
  );
}

function PinnedItem({ pin, url }: { pin: Pin; url: string }) {
  return (
    <>
      {pin.shows === "picture" ? (
        <Shown url={url} title={pin.title} />
      ) : pin.shows === "sound" ? (
        // biome-ignore lint/a11y/useMediaCaption: a reference sound with no words
        <audio controls preload="none" src={url} aria-label={pin.title} />
      ) : (
        <span className="thumb gone">Words</span>
      )}
      {pin.title}
      <small>
        {pin.shows === "words" && `${pin.words} `}
        {pin.ref.from === "library" ? "For looking only." : (pin.credit?.line ?? "")}
        {pin.credit?.page && (
          <>
            {" · "}
            <a href={pin.credit.page} target="_blank" rel="noreferrer">
              Source
            </a>
          </>
        )}
      </small>
    </>
  );
}
