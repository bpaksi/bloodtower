"use client";

// The workspace (DESIGN.md): the wall, one piece on the easel, and behind it the piece's Details (the
// Center Stage and inspector every editor draws on) or the whole pack as a list. Studio work slides
// over from the right.
// Client code: imports only pure modules (never lib/server/ or the pack-core compiler).
import { beatStyle } from "@dark-tower/pack-core";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { AiStatus } from "../lib/ai-types.ts";
import type { Authoring, AuthoringOp, BeatOp, StoredBinding } from "../lib/authoring.ts";
import type { BeatGroup } from "../lib/beats.ts";
import type { AutoCompile, CompileReport, ReportIssue } from "../lib/compile-report.ts";
import { storedValueFor } from "../lib/edit-target.ts";
import { missingCount } from "../lib/entities.ts";
import { ERROR_CODES, type ErrorCode } from "../lib/errors.ts";
import type { WallGroup } from "../lib/names.ts";
import { isObject } from "../lib/objects.ts";
import { forgetAll } from "../lib/recovery.ts";
import type { Mode, Row } from "../lib/rows.ts";
import { subjectOf } from "../lib/subject.ts";
import { AllPieces, factsOf } from "./AllPieces.tsx";
import { asNotice, call, type Notice, saveBeat, saveOp, saveRow } from "./api.ts";
import { BriefReview } from "./BriefReview.tsx";
import { BeatWall } from "./beats/BeatWall.tsx";
import type { Style } from "./desk/BeatWords.tsx";
import { Desk } from "./desk/Desk.tsx";
import type { Tool } from "./desk/Piece.tsx";
import { Easel } from "./easel/Easel.tsx";
import type { ViewName } from "./easel/view.ts";
import { FocusEditor } from "./editors/FocusEditor.tsx";
import { useAnchors } from "./editors/StagePreview.tsx";
import { Header } from "./Header.tsx";
import { MediaPreview } from "./MediaPreview.tsx";
import { type Opened, openedAt } from "./opened.ts";
import { draftGroups, Release, Review, type Snapshot, standInsOf } from "./Review.tsx";
import { RowStudio } from "./RowStudio.tsx";
import { StudioDrawer } from "./StudioDrawer.tsx";
import { StudioPanel } from "./StudioPanel.tsx";
import type { StudioContext } from "./studio-context.ts";
import { Wall } from "./Wall.tsx";
import { Conversation, type Tab, Workbench } from "./Workbench.tsx";

export type PackOption = {
  id: string | null;
  kind: "base" | "story" | null;
  name: string | null;
  dir: string;
  error: string | null;
};

type Props = {
  snapshot?: Snapshot;
  reviewKey?: string | undefined;
  returnPack?: string | undefined;
  packs: PackOption[];
  mode: Mode;
  packId: string;
  packName: string;
  baseId: string;
  rows: Row[];
  /** The pieces in story order, under plain names. */
  wall: WallGroup[];
  /** The pack as its beats. A pack with none opens to its pieces. */
  beats: BeatGroup[];
  /** The pieces no beat plays. */
  unused: WallGroup[];
  /** Assets some beat plays. */
  played: ReadonlySet<string>;
  /** The style of every beat with none of its own: the story's, then the base's. */
  packStyle: Style;
  /** Open as the list (`?view=list`), not the beats. */
  listed: boolean;
  packsDir: string;
  initialRow: string | null;
  /** Open that row's Details (`?details=1`), not the easel. */
  detailed?: boolean | undefined;
  /** The open pack's gamefoundry.json, and the base's (read-only in story mode). */
  authoring: Authoring;
  baseAuthoring: Authoring;
  /** Saves compile the open pack into PACKS_DIR (ARTDESIGN_AUTO_COMPILE). */
  autoCompile: boolean;
};

type WriteBody = { compile?: AutoCompile | undefined };

/** How `saveOp` names the art direction, which is edited in the Studio drawer. */
const ART_TARGET = "art:";
/** What a refused save was of: the art direction, the beat on the desk, or the piece being edited. */
type Part = "art" | "desk" | "editor";
const DESK_TARGET = /^(beat\.timeline|beat\.words|pack\.style):/;

/** What compiling one pack last came to. Another pack's result is never shown. */
type Compiled = {
  pack: string;
  report: CompileReport | null;
  /** The compile on save. */
  last: AutoCompile | null;
  /** The error code of a Compile click that could not run. */
  thrown: string | null;
};

const notCompiled = (pack: string): Compiled => ({
  pack,
  report: null,
  last: null,
  thrown: null,
});

/** What a save or the Compile button last did, for the quiet top-bar pill. */
const count = (things: number) => (things === 1 ? "1 thing" : `${things} things`);

function compileStatus({ report, last, thrown }: Compiled, autoCompile: boolean): string {
  if (thrown) return `Compile: did not run (${thrown})`;
  if (report) return report.ok ? "Preview updated" : "Compile: failed";
  if (last && last.status !== "off") {
    if (last.status === "error") return `Compile: did not run (${last.error.code})`;
    return last.status === "ok" ? "Preview updated" : "Compile: failed";
  }
  return `Compile on save: ${autoCompile ? "on" : "off"}`;
}

function IssueList({ title, issues }: { title: string; issues: ReportIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <details open={title === "Errors"}>
      <summary>
        {title} ({issues.length})
      </summary>
      <ul className="issues">
        {issues.map((issue) => (
          <li
            key={`${issue.pack}:${issue.path}:${issue.code}:${issue.message}`}
            className={issue.severity}
          >
            <span className="code">{issue.rule}</span> <span className="code">{issue.code}</span>{" "}
            <span className="mono">
              {issue.pack}:{issue.path}
            </span>{" "}
            {issue.message}
          </li>
        ))}
      </ul>
    </details>
  );
}

type Home = "beats" | "wall" | "list";
const isHome = (value: string | null): value is Home =>
  value === "beats" || value === "wall" || value === "list";

/** Where the page is: a piece (on the easel, or its details), a beat, else one of the home screens. */
type Place = {
  piece: string | null;
  /** The beat on the desk, or the one the piece was opened from. */
  beat: string | null;
  details: boolean;
  home?: Home;
};

function placeIn(hash: string): Place | null {
  const place = new URLSearchParams(hash.slice(1));
  const piece = place.get("piece");
  const beat = place.get("beat");
  if (piece || beat) return { piece, beat, details: piece !== null && place.has("details") };
  const home = place.get("at");
  return isHome(home) ? { piece: null, beat: null, details: false, home } : null;
}

const show = (piece: string | null, beat: string | null, home: Home, details = false) => {
  const place: Record<string, string> = {
    ...(beat ? { beat } : {}),
    ...(piece ? { piece, ...(details ? { details: "1" } : {}) } : beat ? {} : { at: home }),
  };
  const hash = `#${new URLSearchParams(place)}`;
  if (location.hash !== hash) history.pushState(null, "", hash);
};

/** The easel's view behind each of the desk's tools. */
const VIEW_OF: Record<Tool, ViewName | null> = {
  edit: null,
  research: "Explore",
  make: "Create",
  takes: "Review",
  details: null,
};
const toolOf = (view: ViewName | null | undefined): Tool =>
  view === "Explore" ? "research" : view === "Create" || view === "Develop" ? "make" : "takes";

const styleOf = (binding: StoredBinding, pack: Style): Style => {
  const own = beatStyle(binding, undefined, undefined);
  return own ? { text: own.style, from: own.from } : pack;
};

const HOME_NAMES: Record<Home, string> = {
  beats: "All beats",
  wall: "All pieces",
  list: "The list",
};

/** Unsaved edits on the page. Moving between a beat and its pieces keeps the beat's own. */
const dirty = (but?: "desk") =>
  !!document.querySelector(
    '.focus-editor[data-dirty="true"],.focus-editor[data-waiting="true"],.easel[data-dirty="true"],.easel [data-dirty="true"]',
  ) ||
  (but !== "desk" && !!document.querySelector('.desk[data-dirty="true"]'));

export function Foundry(props: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab | null>(null);
  const [selected, setSelected] = useState<string | null>(props.initialRow);
  const [details, setDetails] = useState(props.detailed === true);
  /** The view chosen for a piece. It outlives the easel, which opens anew after a conflict. */
  const [start, setStart] = useState<{ key: string; view: ViewName | null } | null>(null);
  const first: Home = props.listed ? "list" : props.beats.length > 0 ? "beats" : "wall";
  /** What shows when nothing is open. */
  const [home, setHome] = useState<Home>(first);
  /** The beat on the desk. It stays while one of its pieces is open, so back returns to it. */
  const [beatId, setBeat] = useState<string | null>(null);
  /** The beat a bound asset was opened from, so "Back to beat" returns to it. */
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  /** A write's reload: until it lands, the editor still holds the saved edit as an unsaved one. */
  const [reloading, startReload] = useTransition();
  const busy = working || reloading;
  const [notice, setNotice] = useState<Notice | null>(null);
  const [stored, setCompiled] = useState<Compiled>(() => notCompiled(props.packId));
  const compiled = stored.pack === props.packId ? stored : notCompiled(props.packId);
  const { report, last: lastCompile } = compiled;
  /** The compile report the author asked to read in full. */
  const [whole, setWhole] = useState<CompileReport | null>(null);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [aiModel, setAiModel] = useState("");
  const [studioOpen, setStudioOpen] = useState(false);
  const [opened] = useState(() => openedAt(props.rows, props.authoring));
  const anchors = useAnchors(props);
  /** Drafts to drop once the newer version is on the page. Dropping them sooner would refill them with the old one. */
  const [discard, setDiscard] = useState<{ rows: readonly Row[]; part: Part } | null>(null);
  /** Counts what was discarded: a new number is a new editor. */
  const [fresh, setFresh] = useState({ editor: 0, art: 0, desk: 0 });
  if (discard !== null && discard.rows !== props.rows) {
    const { part } = discard;
    setDiscard(null);
    setFresh({ ...fresh, [part]: fresh[part] + 1 });
  }
  // A refresh that failed brought nothing newer, so it drops nothing: not now, and not at a later reload.
  useEffect(() => {
    if (!reloading) setDiscard(null);
  }, [reloading]);
  /** The edits a refusal was about are gone: saved, dropped, or left behind for another piece. */
  const settled = useCallback(() => {
    setDiscard((now) => (now?.part === "art" ? now : null));
    setNotice((now) => (now?.conflict && now.conflict.target !== ART_TARGET ? null : now));
  }, []);
  const missingButton = useRef<HTMLButtonElement>(null);

  const standIns = useMemo(() => standInsOf(props.rows), [props.rows]);
  const row = props.rows.find((item) => item.key === selected);
  const missing = useMemo(() => missingCount(props.rows), [props.rows]);

  const [review, setReview] = useState(props.reviewKey);
  const [activePack, setActivePack] = useState(props.packId);
  if (activePack !== props.packId) {
    setActivePack(props.packId);
    setSelected(props.initialRow);
    setDetails(props.detailed === true);
    setHome(first);
    setBeat(null);
    setReturnTo(null);
    setReview(props.reviewKey);
    setNotice(null);
  }
  const [recent, setRecent] = useState<string | null>(null);
  /** The piece this page has just written, so its beat does not take that for somebody else's edit. */
  const [wrote, setWrote] = useState<{ id: string; rows: readonly Row[] } | null>(null);
  /** The newer versions of a beat its author has seen and chosen to replace. */
  const overs = useRef(new Map<string, unknown>());
  /** Where the header shows the open beat's own buttons. */
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const memory = `artdesign.resume.${props.packId}`;
  const drafts = draftGroups(props.rows);
  const onDesk = (piece: string) => piece.startsWith(`${props.packId} beat `);
  const mayLeave = (to?: { beat: string | null }) => {
    if (busy) return false;
    const stays = to?.beat != null && to.beat === beatId;
    if (!dirty(stays ? "desk" : undefined)) return true;
    if (!window.confirm("Discard unsaved changes and leave this editor?")) return false;
    forgetAll((piece) => !stays || !onDesk(piece));
    return true;
  };
  useEffect(() => {
    try {
      if (row) localStorage.setItem(memory, row.key);
      setRecent(localStorage.getItem(memory));
    } catch (error) {
      console.error("[GF_INTERNAL] Resume", error);
      setNotice({ code: "GF_INTERNAL", message: "Resume is unavailable in this browser." });
    }
  }, [memory, row]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const select = (key: string, inDetails = false, view: ViewName | null = null) => {
    if (!mayLeave({ beat: beatId })) return;
    setStart({ key, view });
    setSelected(key);
    setDetails(inDetails);
    setReturnTo(null);
    show(key, beatId, home, inDetails);
  };
  const goHome = (to: Home) => {
    if (!mayLeave()) return;
    setSelected(null);
    setBeat(null);
    setReturnTo(null);
    setHome(to);
    show(null, null, to);
  };
  const openBeat = (id: string) => {
    if (!mayLeave({ beat: id })) return;
    setSelected(null);
    setBeat(id);
    setReturnTo(null);
    show(null, id, home);
  };
  // Back and Forward move between the home screens, the beats and the pieces opened from them. The place is
  // kept in the address's `#`, which the server never sees, so nothing reloads.
  const walk = useRef<(place: string) => void>(() => {});
  walk.current = (hash) => {
    const place: Place = placeIn(hash) ?? {
      piece: props.initialRow,
      beat: null,
      details: props.detailed === true,
      home: first,
    };
    const key = place.piece;
    if (
      key === selected &&
      place.beat === beatId &&
      (key ? place.details === details : place.beat !== null || place.home === home)
    )
      return;
    if (!mayLeave({ beat: place.beat })) {
      show(selected, beatId, home, details);
      return;
    }
    setSelected(key);
    setBeat(place.beat);
    setDetails(place.details);
    setReturnTo(null);
    if (place.home) setHome(place.home);
  };
  useEffect(() => {
    const go = () => walk.current(location.hash);
    if (placeIn(location.hash)) go();
    window.addEventListener("popstate", go);
    return () => window.removeEventListener("popstate", go);
  }, []);
  const open = (pack: string, key: string, asDraft = false) => {
    if (dirty() || busy) {
      setNotice({
        code: "GF_NOT_EDITABLE",
        message: "Save or discard your changes before opening another item.",
      });
      return;
    }
    const target = props.rows.find((r) => r.key === key);
    if (pack !== props.packId) {
      router.push(
        "/?" +
          new URLSearchParams({
            pack,
            row: key,
            back: props.packId,
            ...(asDraft ? { review: key } : {}),
          }),
      );
    } else if (asDraft && target?.media) {
      setReview(key);
    } else if (target) {
      select(key);
    } else
      setNotice({
        code: "GF_ROW_UNKNOWN",
        message: "This item is no longer available. Check again.",
      });
  };
  /** Open a bound asset from its beat; Back returns to the beat with the filters as they were. */
  const openBound = (beatKey: string, key: string) => {
    if (!mayLeave({ beat: beatId })) return;
    setSelected(key);
    setDetails(true);
    setReturnTo(beatKey);
    show(key, beatId, home, true);
  };

  const closeStudio = useCallback(() => {
    setStudioOpen(false);
    // The button is inert until the drawer's state has rendered.
    requestAnimationFrame(() => missingButton.current?.focus());
  }, []);

  const fail = (where: string, error: unknown) => {
    const found = asNotice(error);
    console.error(`[${found.code}] ${where}: ${found.message}`);
    if (!found.inline) setNotice(found);
  };

  const run = async (where: string, job: () => Promise<void>): Promise<boolean> => {
    setWorking(true);
    setNotice(null);
    try {
      await job();
      return true;
    } catch (error) {
      fail(where, error);
      // On the easel the line starts with "Saved.", which must not stand beside a failed save.
      if (brief) setCompiled((current) => ({ ...current, report: null }));
      return false;
    } finally {
      setWorking(false);
    }
  };

  /** Show what the compile-on-save did: its report, or the error that kept it from running. */
  const showCompile = (compile: AutoCompile | undefined) => {
    if (compile === undefined || compile.status === "off") return;
    let shown: CompileReport | null = null;
    if (compile.status === "error") {
      console.error(`[${compile.error.code}] compile on save: ${compile.error.message}`);
      setNotice(compile.error);
    } else if (compile.status === "failed" || compile.report.warnings.length > 0) {
      shown = compile.report;
    }
    setCompiled({ pack: props.packId, report: shown, last: compile, thrown: null });
  };

  const afterWrite = (result: { compile?: AutoCompile | undefined }) => {
    showCompile(result.compile);
    if (row?.section === "assets") setWrote({ id: row.id, rows: props.rows });
    startReload(() => router.refresh());
  };

  const checkAi = useCallback(async (model: string) => {
    try {
      const query = model ? `?model=${encodeURIComponent(model)}` : "";
      setAi(await call<AiStatus>(`/api/ai${query}`, "GET"));
    } catch (error) {
      const found = asNotice(error);
      console.error(`[${found.code}] AI status: ${found.message}`);
      setNotice(found);
      setAi({ available: false, url: "", reason: `${found.code}: ${found.message}` });
    }
  }, []);

  const compile = () =>
    run("compile", async () => {
      const pack = props.packId;
      const set = (next: Pick<Compiled, "report" | "thrown">) =>
        setCompiled((current) => ({
          ...(current.pack === pack ? current : notCompiled(pack)),
          ...next,
        }));
      try {
        const found = await call<CompileReport>("/api/compile", "POST", { pack });
        set({ report: found, thrown: null });
      } catch (error) {
        set({ report: null, thrown: asNotice(error).code });
        throw error; // `run` logs it and shows it.
      }
    });

  const storyAction = (target: Row, action: "extend" | "override") =>
    run(action, async () => {
      afterWrite(
        await call<WriteBody>("/api/story-action", "POST", {
          pack: props.packId,
          row: target.key,
          action,
        }),
      );
    });

  /** Run a write; resolves true when it succeeded (the page then reloads the pack). */
  const write = (where: string, job: () => Promise<WriteBody>): Promise<boolean> =>
    run(where, async () => {
      afterWrite(await job());
    });

  const saveStored = (target: Row, stored: unknown) =>
    write("save", () => saveRow(props.packId, target, stored, opened));

  const saveEntry = (target: Row, next: unknown, touched: readonly string[] = []) =>
    write("save", async () => {
      let stored: unknown;
      try {
        stored = storedValueFor(target, next, touched);
      } catch (error) {
        throw { code: "GF_READONLY", message: String(error) } satisfies Notice;
      }
      return saveRow(props.packId, target, stored, opened);
    });

  /** `from` is for a text kept outside the row's editor: it knows itself what it started from. */
  const authoringOp = (op: AuthoringOp, from: Opened = opened) =>
    write(op.op, () => saveOp(props.packId, op, from));

  /** Send an edit of the open beat, with what it started from. */
  const sendBeat = async (op: BeatOp, from: unknown) => {
    const target = `${op.op}:${"binding" in op ? op.binding : ""}`;
    let done: { ref?: string | undefined } = {};
    const ok = await write(op.op, async () => {
      const result = await saveBeat(props.packId, op, from, {
        get: () => overs.current.get(target),
        set: (stored) => overs.current.set(target, stored),
      });
      overs.current.delete(target);
      done = { ref: result.ref };
      return result;
    });
    return ok && done;
  };

  const notify = (found: Notice) => {
    console.error(`[${found.code}] ${found.message}`);
    if (!found.inline) setNotice(found);
  };

  const studio: StudioContext = {
    revisions: props.snapshot?.revisions,
    packId: props.packId,
    mode: props.mode,
    busy,
    rows: props.rows,
    ai,
    aiModel,
    run,
    afterWrite,
    notify,
  };

  // What stands on the easel. A beat, a pool or a cue has nothing to look at: it opens in Details.
  const subject = row && subjectOf(row, props.rows);
  const beat = props.beats.flatMap((group) => group.beats).find((item) => item.id === beatId);
  const binding = beat && props.authoring.bindings.find((item) => item.id === beat.id);
  const surface = row ? (subject && !details ? "easel" : "piece") : beat ? "desk" : home;
  // A save made among the artwork says how the pack stands in one line; the report is one step away.
  const brief =
    report !== null &&
    surface !== "list" &&
    surface !== "piece" &&
    whole !== report &&
    lastCompile !== null &&
    "report" in lastCompile &&
    lastCompile.report === report;
  const piece = useMemo(
    () => props.wall.flatMap((group) => group.pieces).find((item) => item.key === selected),
    [props.wall, selected],
  );
  const picker = (
    <select
      aria-label="Pack"
      value={props.packId}
      onChange={(event) =>
        mayLeave() && router.push(`/?pack=${encodeURIComponent(event.target.value)}`)
      }
    >
      {props.packs.map((pack) =>
        pack.id ? (
          <option key={pack.dir} value={pack.id}>
            {pack.name ?? pack.id}
          </option>
        ) : null,
      )}
    </select>
  );
  const conversation = (
    <>
      <Conversation tab={tab} setTab={setTab} pack={props.packId} row={row} />
      {props.returnPack && (
        <button
          type="button"
          onClick={() => {
            if (mayLeave()) router.push(`/?pack=${encodeURIComponent(props.returnPack ?? "")}`);
          }}
        >
          Back to {props.returnPack}
        </button>
      )}
    </>
  );
  /** The pack's own upkeep. Folded away among the artwork. */
  const tools = (
    <>
      {surface === "beats" &&
        drafts.map(([pack, items]) => (
          <button key={pack} type="button" onClick={() => open(pack, items[0]?.key ?? "", true)}>
            Review {items.length} {pack} {items.length === 1 ? "draft" : "drafts"}
          </button>
        ))}
      {surface !== "list" && (
        <button type="button" onClick={() => goHome("list")}>
          All pieces as a list
        </button>
      )}
      {props.snapshot && surface !== "list" && (
        <button type="button" onClick={() => goHome("list")}>
          Release ·{" "}
          {props.snapshot.errors.length ||
            (standIns.length > 0 ? `${standIns.length} need art` : "Checked")}
        </button>
      )}
      <button
        ref={missingButton}
        type="button"
        aria-haspopup="dialog"
        onClick={() => setStudioOpen(true)}
      >
        Missing ({missing})
      </button>
      <button type="button" disabled={busy} onClick={compile}>
        {busy ? "Working…" : "Compile"}
      </button>
      <button
        type="button"
        onClick={() => void checkAi(aiModel)}
        className="pill"
        title={ai?.available ? `AI helper on (${ai.model})` : (ai?.reason ?? "AI helper")}
      >
        Gamefoundry: {ai === null ? "Connect" : ai.available ? "on" : "off"}
      </button>
      <span className="pill" title={`PACKS_DIR: ${props.packsDir}`}>
        {compileStatus(compiled, props.autoCompile)}
      </span>
      <span className={`mode mode-${props.mode}`}>
        {props.mode === "base"
          ? "base: read/write"
          : `story: ${props.packName}, over ${props.baseId} (read-only)`}
      </span>
    </>
  );

  const pieceView =
    surface === "easel" && row && subject ? (
      <div className="easel-layer" inert={studioOpen}>
        <Easel
          key={`${fresh.editor}:${row.key}`}
          ctx={studio}
          row={subject}
          title={piece?.title ?? row.name}
          words={piece?.words}
          authoring={props.authoring}
          opened={opened}
          conversation={conversation}
          authoringOp={authoringOp}
          settled={settled}
          direction={props.authoring.artDirection ?? props.baseAuthoring.artDirection ?? ""}
          session={
            tab?.pin?.pack === props.packId && tab.pin.row === subject.key ? tab.session : undefined
          }
          start={start?.key === row.key ? start.view : null}
          onView={(view) => setStart({ key: row.key, view })}
          onLeave={() => back?.go()}
          onDetails={() => select(row.key, true)}
          saveEntry={saveEntry}
        />
      </div>
    ) : surface === "piece" && row ? (
      <div className="studio-shell" inert={studioOpen}>
        <main className="stage-area" aria-label="Center Stage">
          {row ? (
            <>
              <h2 className="mono">{row.id}</h2>
              {row.name !== row.id && <p className="muted">{row.name}</p>}
              {row.media && (
                <div className="stage-media">
                  <MediaPreview key={`${row.media.pack}/${row.media.file}`} media={row.media} />
                </div>
              )}
              <p className="muted small">{factsOf(row)}</p>
            </>
          ) : null}
        </main>

        <section className="inspector-col" aria-label="Inspector">
          {row ? (
            <>
              {tab?.pin?.pack === props.packId && tab.pin.row === row.key && !row.suppressed && (
                <BriefReview
                  key={JSON.stringify([tab.session, props.packId, row.key])}
                  target={tab.pin}
                  session={tab.session}
                  busy={busy}
                  dirty={dirty}
                  readOnly={row.readOnly}
                  afterWrite={afterWrite}
                />
              )}
              <FocusEditor
                // Not `tags` or the art direction: no editor shows them, and an import or the Studio
                // drawer writes them while this one is open with unsaved edits and search results.
                key={`${fresh.editor}:${row.key}:${JSON.stringify(row.editValue ?? row.value)}:${JSON.stringify({ ...props.authoring, tags: undefined, artDirection: undefined })}`}
                ctx={{
                  row,
                  rows: props.rows,
                  mode: props.mode,
                  packId: props.packId,
                  baseId: props.baseId,
                  busy,
                  editable: !row.readOnly && row.editPath !== undefined,
                  authoring: props.authoring,
                  opened,
                  settled,
                  baseAuthoring: props.baseAuthoring,
                  save: (next, touched) => saveEntry(row, next, touched),
                  saveStored: (stored) => saveStored(row, stored),
                  authoringOp,
                  run,
                  afterWrite,
                  notify,
                }}
                onClose={() => (subject ? select(row.key) : back?.go())}
                onAction={(action) => storyAction(row, action)}
                onBack={
                  returnTo === null
                    ? undefined
                    : () => {
                        select(returnTo, true);
                      }
                }
                onOpenRow={row.section === "beats" ? (key) => openBound(row.key, key) : undefined}
              />
              {!row.suppressed &&
                row.kind === "atomic" &&
                (row.detail === "image" || row.detail === "portrait") && (
                  <Workbench
                    expected={props.mode === "story" && !row.readOnly ? row.value : undefined}
                    afterWrite={afterWrite}
                    key={JSON.stringify([
                      props.packId,
                      row.key,
                      tab?.session,
                      row.readOnly,
                      tab?.pin,
                      (row.value as { prompt?: string }).prompt,
                    ])}
                    onAdd={() => select(row.key, false, "Create")}
                    dirty={dirty}
                    brief={(row.value as { prompt?: string }).prompt ?? null}
                    pack={props.packId}
                    row={row.key}
                  />
                )}
              <RowStudio
                key={`studio:${row.key}:${JSON.stringify(row.value)}`}
                ctx={studio}
                row={row}
                editable={!row.readOnly && row.editPath !== undefined}
                authoringOp={authoringOp}
              />
            </>
          ) : null}
        </section>
      </div>
    ) : null;

  const back =
    row && !beat
      ? { label: HOME_NAMES[home], go: () => goHome(home) }
      : beat || (home !== "beats" && props.beats.length > 0)
        ? { label: HOME_NAMES.beats, go: () => goHome("beats") }
        : home === "list"
          ? { label: HOME_NAMES.wall, go: () => goHome("wall") }
          : undefined;

  return (
    <div className={`foundry on-${surface}`}>
      <Header
        inert={studioOpen}
        back={back}
        name={beat ? beat.title : row ? (piece?.title ?? row.name) : picker}
        slot={setSlot}
        menu={surface === "beats" || surface === "wall" ? <Menu>{tools}</Menu> : undefined}
      >
        {(surface === "beats" || surface === "wall" || surface === "desk") && conversation}
      </Header>
      {(surface === "list" || (surface === "piece" && !beat)) && (
        <div className="topbar" role="toolbar" aria-label="Pack tools" inert={studioOpen}>
          {surface === "piece" && row && subject && (
            <button type="button" className="ghost" onClick={() => select(row.key)}>
              Easel
            </button>
          )}
          {conversation}
          <span className="spacer" />
          {tools}
        </div>
      )}

      <div className={`notices ${studioOpen ? "over" : ""}`}>
        {props.packs.some((pack) => pack.error) && (
          <div className="alert" role="alert">
            <b>Some pack folders cannot be read</b> <span className="code">GF_PACK_READ</span>
            <ul>
              {props.packs
                .filter((pack) => pack.error)
                .map((pack) => (
                  <li key={pack.dir} className="mono">
                    {pack.error}
                  </li>
                ))}
            </ul>
          </div>
        )}

        {notice?.conflict && (
          <Conflict
            message={notice.message}
            conflict={notice.conflict}
            onNewer={() => {
              const target = notice.conflict?.target ?? "";
              const part =
                target === ART_TARGET ? "art" : DESK_TARGET.test(target) ? "desk" : "editor";
              setNotice(null);
              // Only what the refusal was about. The desk behind a piece keeps its own work.
              if (part !== "art") forgetAll((piece) => onDesk(piece) === (part === "desk"));
              overs.current.clear();
              setDiscard({ rows: props.rows, part });
              startReload(() => router.refresh());
            }}
          />
        )}

        {notice && !notice.conflict && (
          <div className="alert" role="alert">
            <b>{ERROR_CODES[notice.code as ErrorCode] ?? "Error"}</b>{" "}
            <span className="code">{notice.code}</span>
            <p className="mono">{notice.message}</p>
            <button type="button" onClick={() => setNotice(null)}>
              Dismiss
            </button>
          </div>
        )}

        {brief && report && (
          <p className="report-line" role="status">
            {report.ok
              ? `Saved. ${count(report.warnings.length)} to check before release.`
              : `Saved. The game keeps its last playable version until ${count(report.errors.length)} ${report.errors.length === 1 ? "is" : "are"} finished.`}{" "}
            <button type="button" onClick={() => setWhole(report)}>
              See the report
            </button>
            <button type="button" onClick={() => setCompiled({ ...compiled, report: null })}>
              Dismiss
            </button>
          </p>
        )}

        {report && !brief && (
          <section className={`report ${report.ok ? "ok" : "failed"}`} aria-label="Compile report">
            <p>
              {report.ok ? (
                <>
                  Compiled <b>{report.packId}</b> to <span className="mono">{report.outPath}</span>{" "}
                  ({report.copied} media copied, {report.removed} removed).
                </>
              ) : (
                <>
                  Compile of <b>{report.packId ?? props.packId}</b> failed; nothing was written.
                </>
              )}
            </p>
            <IssueList title="Errors" issues={report.errors} />
            <IssueList title="Warnings" issues={report.warnings} />
          </section>
        )}
      </div>

      {surface === "beats" && (
        <div className="home-layer" inert={studioOpen}>
          <BeatWall
            groups={props.beats}
            unused={props.unused}
            rows={props.rows}
            onBeat={openBeat}
            onPiece={(key) => open(props.packId, key)}
            onPieces={() => goHome("wall")}
          />
        </div>
      )}

      {surface === "wall" && (
        <div className="home-layer" inert={studioOpen}>
          <Wall
            key={props.packId}
            rows={props.rows}
            groups={props.wall}
            recent={recent}
            onOpen={(key) => open(props.packId, key)}
            onList={() => goHome("list")}
            drafts={drafts}
            onReview={(pack, items) => open(pack, items[0]?.key ?? "", true)}
          />
        </div>
      )}

      {!beat && pieceView}

      {beat && binding && (
        <div className="home-layer" inert={studioOpen}>
          <Desk
            key={`${fresh.desk}:${beat.id}`}
            packId={props.packId}
            mode={props.mode}
            beat={beat}
            binding={binding}
            style={styleOf(binding, props.packStyle)}
            rows={props.rows}
            wall={props.wall}
            shared={(pool) =>
              props.authoring.bindings.some(
                (other) => other.id !== binding.id && other.refs.includes(pool),
              )
            }
            played={props.played}
            anchors={anchors}
            busy={busy}
            wrote={wrote}
            slot={slot}
            tool={
              details || !subject ? "details" : toolOf(start?.key === row?.key ? start?.view : null)
            }
            toolRow={row ? row.key : null}
            onTool={(key, tool) => select(key, tool === "details", VIEW_OF[tool])}
            onTimeline={() => openBeat(beat.id)}
            send={sendBeat}
            settled={settled}
            onNotice={notify}
          >
            {pieceView}
          </Desk>
        </div>
      )}

      {(home === "list" || surface === "list") && (
        // Kept while a piece is open, so the list comes back as it was left.
        <div className="list-layer" hidden={surface !== "list"} inert={studioOpen}>
          <AllPieces
            key={props.packId}
            rows={props.rows}
            mode={props.mode}
            selected={selected ?? recent}
            returnTo={returnTo}
            onSelect={select}
          >
            {props.snapshot ? (
              <Release
                rows={props.rows}
                snapshot={props.snapshot}
                open={open}
                recheck={() => router.refresh()}
              />
            ) : (
              <p className="muted">Release check unavailable.</p>
            )}
          </AllPieces>
        </div>
      )}

      {review && (
        <Review
          ctx={studio}
          initial={review}
          close={() => {
            setReview(undefined);
            if (props.returnPack) router.push(`/?pack=${encodeURIComponent(props.returnPack)}`);
          }}
        />
      )}
      <StudioDrawer open={studioOpen} onClose={closeStudio}>
        <StudioPanel
          key={props.packId}
          ctx={studio}
          autoCompile={props.autoCompile}
          lastCompile={lastCompile}
          authoring={props.authoring}
          artKey={fresh.art}
          authoringOp={authoringOp}
          onModel={(model) => {
            setAiModel(model);
            void checkAi(model);
          }}
          onRecheckAi={() => void checkAi(aiModel)}
        />
      </StudioDrawer>
    </div>
  );
}

/** The header's one menu. It closes on a choice, on Escape and on a click elsewhere. */
function Menu({ children }: { children: React.ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const el = menu.current;
      if (!el?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        el.querySelector("summary")?.focus();
      } else if (el.contains(event.target as Node)) return;
      el.open = false;
    };
    document.addEventListener("keydown", close);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close);
      document.removeEventListener("pointerdown", close);
    };
  }, []);
  return (
    <details className="menu" ref={menu}>
      <summary>More</summary>
      <div>{children}</div>
    </details>
  );
}

/** A save refused because the piece changed meanwhile. The author's words stay in the editor. */
function Conflict(props: {
  message: string;
  conflict: NonNullable<Notice["conflict"]>;
  onNewer: () => void;
}) {
  const [keeping, setKeeping] = useState(false);
  const { fields, stored } = props.conflict;
  return (
    <div className="alert" role="alert">
      <b>{ERROR_CODES.GF_EDIT_CONFLICT}</b> <span className="code">GF_EDIT_CONFLICT</span>
      <p>{props.message}</p>
      <details>
        <summary>See the newer version</summary>
        <pre className="newer">{newerText(stored, fields)}</pre>
      </details>
      {keeping ? (
        <p role="status">Save again to replace the newer version with yours.</p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              props.conflict.keepMine();
              setKeeping(true);
            }}
          >
            Keep mine
          </button>{" "}
          <button type="button" onClick={props.onNewer}>
            Discard my changes and load the newer version
          </button>
        </>
      )}
    </div>
  );
}

const FIELDS_OF: Record<string, readonly string[]> = {
  brief: ["prompt"],
  words: ["text"],
  "camera move": ["camera"],
  take: ["file", "status", "rejects", "redo", "stack"],
  variants: ["refs", "weights", "mode", "replace"],
  type: ["type", "kind"],
};

/** The newer value of the fields in question, as plain words where they are words. */
function newerText(stored: unknown, fields: readonly string[]): string {
  const show = (value: unknown) =>
    typeof value === "string" ? value : JSON.stringify(value ?? null, null, 2);
  const inner = isObject(stored) && "op" in stored ? stored.value : stored;
  if (!isObject(inner) || fields.length === 0 || fields.includes("entry"))
    return show(inner) || "(empty)";
  return fields
    .map((name) => {
      const found = (FIELDS_OF[name] ?? [name]).filter((key) => key in inner);
      const [only] = found;
      if (only === undefined) return `${name}: (empty)`;
      if (found.length === 1) return `${name}: ${show(inner[only])}`;
      return `${name}:\n${found.map((key) => `  ${key}: ${show(inner[key])}`).join("\n")}`;
    })
    .join("\n\n");
}
