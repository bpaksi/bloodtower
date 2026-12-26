"use client";

// Getting the newest version of a pack when it opens, and the one button that publishes it (#1358). The
// page never waits for this: it draws from the folder, and GitHub is asked beside it.
import { useCallback, useEffect, useRef, useState } from "react";
import { isObject } from "../lib/objects.ts";
import type { Row } from "../lib/rows.ts";
import type {
  CheckRun,
  Choices,
  PublishResult,
  Question,
  SyncState,
  Trouble,
  Version,
} from "../lib/sync-state.ts";
import {
  countOf,
  entryIn,
  inOrder,
  MARKS,
  nameOf,
  shortState,
  statusWords,
  WHAT,
} from "../lib/sync-words.ts";
import { asNotice, call } from "./api.ts";
import { usePop } from "./usePop.ts";

/** How often GitHub's check is asked for while it has not ended, and for how long. */
export const CHECK_EVERY = 20_000;
const CHECKS = 30;

type Props = {
  pack: string;
  /** Another list means something was saved or loaded. */
  rows: readonly Row[];
  /** The page's names of things, by key. */
  titles: ReadonlyMap<string, string>;
  /** The folder has changed: show what is in it now. */
  onMoved: () => void;
};

/** Without the ones the author has given a status since. */
const stillUnmarked = (keys: string[], { changes }: SyncState): string[] =>
  keys.filter(
    (key) =>
      !changes.some((item) => item.key === key && item.mark !== "unmarked" && !item.stillUnmarked),
  );

const troubleFrom = (error: unknown): Trouble => {
  const { code, message, more } = asNotice(error);
  console.error(`[${code}] publish: ${message}`);
  return { code, message, ...more };
};

export function Publish({ pack, rows, titles, onMoved }: Props) {
  const { open, setOpen, root, button } = usePop();
  const [state, setState] = useState<SyncState | null>(null);
  const [working, setWorking] = useState<"open" | "publish" | null>(null);
  const [failed, setFailed] = useState<Trouble | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  /** The list the questions are about. A newer one was not on show, so it is not published with them. */
  const [askedOf, setAskedOf] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, "mine" | "theirs">>({});
  const [said, setSaid] = useState<string | null>(null);
  /** Came from GitHub with no status, since this pack was opened. */
  const [unmarked, setUnmarked] = useState<string[]>([]);
  const [check, setCheck] = useState<CheckRun | null>(null);
  /** Counts the times GitHub's check is worth asking for from the start. */
  const [asked, setAsked] = useState(0);
  /** Only the newest answer about the folder counts. */
  const latest = useRef(0);
  const moved = useRef(onMoved);
  moved.current = onMoved;

  const take = useCallback((next: SyncState) => {
    setState(next);
    setUnmarked((now) => stillUnmarked([...new Set([...now, ...next.unmarked])], next));
    if (next.moved) moved.current();
  }, []);

  const get = useCallback(
    async (action: "open" | "finish") => {
      const mine = ++latest.current;
      setWorking("open");
      setFailed(null);
      setQuestions([]);
      try {
        const next = await call<SyncState>("/api/sync", "POST", { pack, action });
        if (mine !== latest.current) return;
        take(next);
        setAsked((now) => now + 1);
      } catch (error) {
        if (mine === latest.current) setFailed(troubleFrom(error));
      } finally {
        if (mine === latest.current) setWorking(null);
      }
    },
    [pack, take],
  );

  useEffect(() => {
    setState(null);
    setQuestions([]);
    setPicks({});
    setSaid(null);
    setUnmarked([]);
    setCheck(null);
    void get("open");
    return () => {
      latest.current++;
    };
  }, [get]);

  /** What is not published now. This asks only this computer. */
  const look = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const next = await call<SyncState>("/api/sync", "POST", { pack, action: "look" });
      // A look does not know what the last fetch found out.
      if (mine !== latest.current) return;
      setState((now) => ({ ...next, trouble: next.trouble ?? now?.trouble ?? null }));
      setUnmarked((now) => stillUnmarked(now, next));
    } catch (error) {
      if (mine === latest.current) setFailed(troubleFrom(error));
    }
  }, [pack]);

  // After a save the list is another one.
  const shown = useRef(rows);
  useEffect(() => {
    if (shown.current === rows || working) return;
    shown.current = rows;
    void look();
  }, [rows, working, look]);

  useEffect(() => {
    if (asked === 0) return;
    let left = CHECKS;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const next = await call<CheckRun>(
          `/api/sync/check?pack=${encodeURIComponent(pack)}`,
          "GET",
        );
        if (stopped) return;
        setCheck(next);
        if (next.state !== "waiting" && next.state !== "running") return;
      } catch (error) {
        if (stopped) return;
        setCheck({ state: "unknown", url: null, why: troubleFrom(error).message });
        return;
      }
      if (--left > 0) timer = setTimeout(() => void ask(), CHECK_EVERY);
    };
    void ask();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [asked, pack]);

  const publish = async () => {
    const seen = questions.length > 0 ? askedOf : state?.seen;
    if (!seen || working) return;
    const mine = ++latest.current;
    setWorking("publish");
    setFailed(null);
    setSaid(null);
    const choices: Choices = {};
    for (const { key, mine: ours, theirs } of questions) {
      const keep = picks[key];
      if (keep) choices[key] = { keep, mine: ours.id, theirs: theirs.id };
    }
    try {
      const result = await call<PublishResult>("/api/publish", "POST", {
        pack,
        confirm: "publish",
        seen,
        choices,
      });
      if (mine !== latest.current) return;
      take(result.state);
      // A picture that is another one now is another question.
      const before = new Map(questions.map((item) => [item.key, item]));
      setPicks((now) =>
        Object.fromEntries(
          Object.entries(now).filter(([key]) => {
            const [was, is] = [before.get(key), result.questions.find((item) => item.key === key)];
            return was && is && was.mine.id === is.mine.id && was.theirs.id === is.theirs.id;
          }),
        ),
      );
      setQuestions(result.questions);
      // Not `result.state`: something may have been saved since the questions were worked out.
      setAskedOf(seen);
      if (result.outcome === "changed")
        setSaid("The list has changed since you opened it. Look at it again, then publish.");
      if (result.outcome === "nothing") setSaid("There was nothing to publish.");
      if (result.outcome === "published") {
        setSaid("Published. The other computers get it when they open this pack.");
        setCheck(null);
        setAsked((now) => now + 1);
        moved.current();
      }
    } catch (error) {
      if (mine === latest.current) {
        setFailed(troubleFrom(error));
        // The newer version may be in the folder already.
        moved.current();
      }
    } finally {
      if (mine === latest.current) setWorking(null);
    }
  };

  const name = (key: string) => nameOf(key, titles);
  const short =
    working === "publish"
      ? { words: "Publishing…", dot: "draft" }
      : questions.length > 0
        ? { words: `${questions.length} to choose`, dot: "off" }
        : failed && !state
          ? { words: "Cannot be checked", dot: "off" }
          : unmarked.length > 0 && state?.changes.length === 0
            ? { words: `${unmarked.length} with no status`, dot: "off" }
            : check?.state === "failed" && state?.changes.length === 0
              ? { words: "Check failed", dot: "off" }
              : shortState(state);
  const trouble = failed ?? state?.trouble ?? null;
  const open_ = questions.filter(({ key }) => !picks[key]).length;

  return (
    <div className="head-publish" ref={root}>
      <button
        ref={button}
        type="button"
        className="head-button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen(!open);
          // Another session may have changed the folder meanwhile.
          if (!open && state && !working) void look();
        }}
      >
        <i className={`head-dot ${short.dot}`} />
        <span>
          Publish
          <small aria-live="polite">{short.words}</small>
        </span>
      </button>
      {open && (
        <div className="head-pop publish-pop" role="dialog" aria-label="Publish">
          <h2>{questions.length > 0 ? "Choose one of each" : "Publish"}</h2>
          {trouble && (
            <div role="alert" className="publish-trouble">
              <p>{trouble.message}</p>
              {trouble.code === "GF_SYNC_KEPT" && trouble.files && (
                <button
                  type="button"
                  disabled={working !== null}
                  onClick={() => void get("finish")}
                >
                  Keep a copy and finish
                </button>
              )}
              <details>
                <summary>Details</summary>
                <pre>
                  {trouble.code}
                  {trouble.details ? `\n${trouble.details}` : ""}
                </pre>
              </details>
            </div>
          )}
          {said && <p role="status">{said}</p>}

          {questions.length > 0 ? (
            <>
              <p>
                {questions.length === 1 ? "This was" : "These were"} changed here and on GitHub.
                Nothing is published yet, and both versions stay in the history.
              </p>
              {questions.map((question) => (
                <Ask
                  key={question.key}
                  question={question}
                  pack={pack}
                  name={name}
                  pick={picks[question.key]}
                  onPick={(side) => setPicks({ ...picks, [question.key]: side })}
                />
              ))}
            </>
          ) : (
            state && <Changes state={state} name={name} />
          )}
          {unmarked.length > 0 && (
            <p className="publish-warn">
              Came from GitHub with no status: {unmarked.map(name).join(", ")}. The game takes{" "}
              {unmarked.length === 1 ? "it" : "them"} for final, and you have not approved{" "}
              {unmarked.length === 1 ? "it" : "them"}.
            </p>
          )}
          {state && state.baseChanges > 0 && (
            <p className="publish-warn">
              The base pack has {countOf(state.baseChanges, "change")} that{" "}
              {state.baseChanges === 1 ? "is" : "are"} not published. GitHub checks this story
              against the published base.
            </p>
          )}
          <Checked check={check} />
          <div className="publish-do">
            <button
              type="button"
              className="publish-go"
              disabled={working !== null || !state?.seen || state.changes.length === 0 || open_ > 0}
              onClick={() => void publish()}
            >
              {working === "publish"
                ? "Publishing…"
                : questions.length > 0
                  ? "Publish with these choices"
                  : state && state.changes.length > 0
                    ? `Publish ${countOf(state.changes.length, "change")}`
                    : "Publish"}
            </button>
            <button type="button" disabled={working !== null} onClick={() => void get("open")}>
              {working === "open" ? "Checking…" : "Check again"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Changes({ state, name }: { state: SyncState; name: (key: string) => string }) {
  if (state.seen === null) return null;
  return (
    <>
      {state.changes.length === 0 ? (
        <p>Everything here is on GitHub.</p>
      ) : (
        <>
          <ul className="publish-list" aria-label="Changes">
            {inOrder(state.changes).map(({ key, what, mark }) => (
              <li key={key}>
                <span>{name(key)}</span>
                <small className={mark ? `mark-${mark}` : ""}>
                  {WHAT[what]}
                  {mark ? `, ${MARKS[mark]}` : ""}
                </small>
              </li>
            ))}
          </ul>
          <p className="publish-small">
            An edit that is still open on the page is not in this list.
          </p>
        </>
      )}
      {state.waiting > 0 && (
        <p>
          {state.waiting === 1
            ? "A newer version is on GitHub."
            : `${state.waiting} newer versions are on GitHub.`}{" "}
          {state.changes.length > 0
            ? "Publish brings it together with your changes."
            : "Check again to get it."}
        </p>
      )}
      {state.leftOut.length > 0 && (
        <details>
          <summary>{countOf(state.leftOut.length, "other file")} will not be published</summary>
          <p className="publish-small">{state.leftOut.join(", ")}</p>
        </details>
      )}
    </>
  );
}

const CHECK_WORDS = {
  waiting: "has not started yet",
  running: "is running",
  passed: "passed",
  failed: "failed",
  unknown: "is not known here",
} as const;

function Checked({ check }: { check: CheckRun | null }) {
  // A pack that is not on GitHub has no check, and the panel says so already.
  if (!check || (check.state === "unknown" && !check.url)) return null;
  return (
    <p className={check.state === "failed" ? "publish-warn" : ""}>
      GitHub's check of the published version {CHECK_WORDS[check.state]}.{" "}
      {check.why && `${check.why} `}
      {check.url && (
        <a href={check.url} target="_blank" rel="noreferrer">
          See it on GitHub
        </a>
      )}
    </p>
  );
}

/** One piece that is different here and on GitHub, both side by side. */
function Ask(props: {
  question: Question;
  pack: string;
  name: (key: string) => string;
  pick: "mine" | "theirs" | undefined;
  onPick: (side: "mine" | "theirs") => void;
}) {
  const { question } = props;
  return (
    <fieldset className="publish-ask">
      <legend>{question.pieces.map(props.name).join(", ")}</legend>
      {(["mine", "theirs"] as const).map((side) => (
        <label key={side}>
          <span>
            <input
              type="radio"
              name={question.key}
              checked={props.pick === side}
              onChange={() => props.onPick(side)}
            />{" "}
            {side === "mine" ? "Yours" : "The one on GitHub"}
          </span>
          <Side question={question} side={side} pack={props.pack} name={props.name} />
        </label>
      ))}
    </fieldset>
  );
}

const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
const SOUND = /\.(wav|mp3|m4a|ogg)$/i;

/** What one side has of one piece: nothing when it is removed there. */
const valueOn = ({ pieces }: Question, { value }: Version, key: string): unknown =>
  pieces.length === 1 ? value : ((value as Record<string, unknown> | null)?.[key] ?? null);

function Side(props: {
  question: Question;
  side: "mine" | "theirs";
  pack: string;
  name: (key: string) => string;
}) {
  const { question, pack } = props;
  const version = question[props.side];
  const other = question[props.side === "mine" ? "theirs" : "mine"];
  const url = (file: string) =>
    `/api/publish/version?${new URLSearchParams({ pack, commit: version.commit, file })}`;
  // A file that no entry names, such as a README.
  if (question.pieces.every((key) => key.startsWith("file:"))) {
    const [file] = version.files;
    if (!file) return <p>Removed.</p>;
    return (
      <div className="publish-side">
        {PICTURE.test(file) || SOUND.test(file) ? (
          <Heard url={url(file)} file={file} />
        ) : (
          <TextFile url={url(file)} />
        )}
      </div>
    );
  }
  return (
    <div className="publish-side">
      {version.value !== null &&
        version.files
          .filter((file) => PICTURE.test(file) || SOUND.test(file))
          .map((file) => <Heard key={file} url={url(file)} file={file} />)}
      {question.pieces.map((key) => {
        const value = valueOn(question, version, key);
        const text = (from: unknown) => {
          const words = entryIn(from)?.text;
          return typeof words === "string" ? words : "";
        };
        const status = statusWords(value);
        const plain = plainWords(value, props.name);
        return (
          <div key={key}>
            {question.pieces.length > 1 && <b>{props.name(key)}</b>}
            {value === null ? (
              <p>Removed.</p>
            ) : (
              <>
                {status && <small>{status}</small>}
                {text(value) && <p>{text(value)}</p>}
                {plain}
                {!plain && text(value) === text(valueOn(question, other, key)) && (
                  <details>
                    <summary>As it is stored</summary>
                    <pre>{JSON.stringify(value, null, 1)}</pre>
                  </details>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A setting, an order or a piece left out, in words. Undefined for an entry. */
function plainWords(value: unknown, name: (key: string) => string) {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return <p>{value === true ? "On" : value === false ? "Off" : value}</p>;
  if (Array.isArray(value) && value.every((item) => typeof item === "string"))
    return (
      <ol>
        {value.map((id) => (
          <li key={id}>{name(`beats:${id}`)}</li>
        ))}
      </ol>
    );
  if (isObject(value) && value.op === "suppress") return <p>Left out of this story.</p>;
  return undefined;
}

const Heard = ({ url, file }: { url: string; file: string }) =>
  PICTURE.test(file) ? (
    // biome-ignore lint/performance/noImgElement: one version of local pack media, served raw.
    <img src={url} alt={file} />
  ) : (
    // biome-ignore lint/a11y/useMediaCaption: one version of a raw voice or sound file.
    <audio src={url} controls preload="none" />
  );

/** A text file as it is in one version. */
function TextFile({ url }: { url: string }) {
  const [text, setText] = useState("Loading…");
  useEffect(() => {
    let gone = false;
    const load = async () => {
      try {
        const response = await fetch(url);
        const found = await response.text();
        if (!response.ok) throw { code: "GF_SYNC", message: found };
        if (!gone) setText(found);
      } catch (error) {
        const { code, message } = asNotice(error);
        console.error(`[${code}] ${url}: ${message}`);
        if (!gone) setText(`It cannot be shown (${code}).`);
      }
    };
    void load();
    return () => {
      gone = true;
    };
  }, [url]);
  return <pre>{text}</pre>;
}
