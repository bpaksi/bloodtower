"use client";

// The workspace (DESIGN.md): the beats and the pieces of a pack, one of them on the desk, a piece's
// Details (the Center Stage and inspector every editor draws on) or the whole pack as a list. Studio
// work slides over from the right.
// Client code: imports only pure modules (never lib/server/ or the pack-core compiler).
import { beatStyle } from "@dark-tower/pack-core";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { Authoring, AuthoringOp, BeatOp, StoredBinding } from "../lib/authoring.ts";
import { aloneIn, assetsOf, type BeatGroup, type BeatPlace, placeIn } from "../lib/beats.ts";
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
import { BeatWall } from "./beats/BeatWall.tsx";
import { Conversation, type Tab } from "./Conversation.tsx";
import type { Style } from "./desk/BeatWords.tsx";
import { Desk } from "./desk/Desk.tsx";
import { PieceDesk } from "./desk/PieceDesk.tsx";
import { FocusEditor } from "./editors/FocusEditor.tsx";
import { useAnchors } from "./editors/StagePreview.tsx";
import { Header } from "./Header.tsx";
import { MediaPreview } from "./MediaPreview.tsx";
import { type Opened, openedAt } from "./opened.ts";
import { Publish } from "./Publish.tsx";
import { draftGroups, Release, Review, type Snapshot, standInsOf } from "./Review.tsx";
import { RowStudio } from "./RowStudio.tsx";
import { StudioDrawer } from "./StudioDrawer.tsx";
import { StudioPanel } from "./StudioPanel.tsx";
import type { StudioContext } from "./studio-context.ts";
import { useFlags } from "./useFlags.ts";
import { Wall } from "./Wall.tsx";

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
  /** Open that row's Details (`?details=1`), not the desk. */
  detailed?: boolean | undefined;
  /** The open pack's gamefoundry.json, and the base's (read-only in story mode). */
  authoring: Authoring;
  baseAuthoring: Authoring;
  /** Saves compile the open pack into PACKS_DIR (ARTDESIGN_AUTO_COMPILE). */
  autoCompile: boolean;
};

type WriteBody = Parameters<StudioContext["afterWrite"]>[0];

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

/** Where the page is: a piece that stands alone, a piece's details, a beat, else a home screen. */
type Place = {
  piece: string | null;
  /** The beat on the desk, or the one the piece was opened from. */
  beat: string | null;
  details: boolean;
  home?: Home;
};

function placeAt(hash: string): Place | null {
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

const styleOf = (binding: StoredBinding, pack: Style): Style => {
  const own = beatStyle(binding, undefined, undefined);
  return own ? { text: own.style, from: own.from } : pack;
};

const HOME_NAMES: Record<Home, string> = {
  beats: "All beats",
  wall: "All pieces",
  list: "The list",
};

/** Unsaved edits on the page. Moving between the desk and its Details keeps the desk's own. */
const dirty = (but?: "desk") =>
  !!document.querySelector(
    '.focus-editor[data-dirty="true"],.focus-editor[data-waiting="true"],.desk .take-mark [data-dirty="true"],.shadow-editor[data-dirty="true"]',
  ) ||
  (but !== "desk" && !!document.querySelector('.desk[data-dirty="true"]'));

export function Foundry(props: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab | null>(null);
  /**
   * Where a place really is. A picture or a sound that a beat plays opens on that beat, so an old link
   * and every list lead to the same desk. Details stay where they were asked for.
   */
  const settle = (place: Place): { place: Place; start: BeatPlace | null } => {
    const alone = place.beat === null ? undefined : aloneIn(place.beat);
    const piece = alone === undefined ? place.piece : `assets:${alone}`;
    if (!piece || place.details) return { place, start: null };
    const beat = alone === undefined ? place.beat : null;
    if (beat) return { place: { ...place, piece: null }, start: null };
    const target = props.rows.find((item) => item.key === piece);
    const start =
      target?.section === "assets" &&
      // A line's words are on the timeline with the line.
      (target.detail === "caption" || subjectOf(target, props.rows))
        ? placeIn(props.beats, assetsOf(props.rows), target.id)
        : undefined;
    return start
      ? { place: { ...place, piece: null, beat: start.beat }, start }
      : { place: { ...place, piece, beat: null }, start: null };
  };
  const [arrived] = useState(() =>
    settle({ piece: props.initialRow, beat: null, details: props.detailed === true }),
  );
  const [selected, setSelected] = useState<string | null>(arrived.place.piece);
  const [details, setDetails] = useState(props.detailed === true);
  /** The piece a link or a list asked for, on the beat that plays it. */
  const [start, setStart] = useState<BeatPlace | null>(arrived.start);
  /** The piece chosen on the desk. */
  const [standing, setStanding] = useState<string | null>(null);
  const first: Home = props.listed ? "list" : props.beats.length > 0 ? "beats" : "wall";
  /** What shows when nothing is open. */
  const [home, setHome] = useState<Home>(first);
  /** The beat on the desk. It stays while one of its pieces is open, so back returns to it. */
  const [beatId, setBeat] = useState<string | null>(arrived.place.beat);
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
    const next = settle({
      piece: props.initialRow,
      beat: null,
      details: props.detailed === true,
    });
    setSelected(next.place.piece);
    setDetails(props.detailed === true);
    setHome(first);
    setBeat(next.place.beat);
    setStart(next.start);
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
  const onDesk = (piece: string) =>
    piece.startsWith(`${props.packId} beat `) || piece.startsWith(`${props.packId} piece `);
  const mayLeave = (to?: Pick<Place, "beat" | "piece">) => {
    if (busy) return false;
    // The desk stays behind the details of its pieces, with what is unsaved on it.
    const stays =
      to !== undefined &&
      (to.beat === null
        ? beatId === null && to.piece !== null && to.piece === selected
        : to.beat === beatId);
    if (!dirty(stays ? "desk" : undefined)) return true;
    if (!window.confirm("Discard unsaved changes and leave this editor?")) return false;
    forgetAll((piece) => !stays || !onDesk(piece));
    return true;
  };
  useEffect(() => {
    try {
      const last = row?.key ?? standing;
      if (last) localStorage.setItem(memory, last);
      setRecent(localStorage.getItem(memory));
    } catch (error) {
      console.error("[GF_INTERNAL] Resume", error);
      setNotice({ code: "GF_INTERNAL", message: "Resume is unavailable in this browser." });
    }
  }, [memory, row, standing]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty()) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  // A file dropped beside the place for it would open in the browser, in place of the page.
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setNotice({
        code: "GF_BAD_REQUEST",
        message: "Nothing here takes a file. Open Make on a piece, and drop it there.",
      });
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  /** Go to a place, unless the author stays with unsaved work. */
  const goTo = (to: Place, push = true): boolean => {
    const next = settle(to);
    const { piece, beat } = next.place;
    if (!mayLeave(next.place)) return false;
    setSelected(piece);
    setBeat(beat);
    setDetails(next.place.details);
    if (beat !== beatId || next.start) setStart(next.start);
    setReturnTo(null);
    if (next.place.home) setHome(next.place.home);
    if (push) show(piece, beat, next.place.home ?? home, next.place.details);
    return true;
  };
  const select = (key: string, inDetails = false) =>
    goTo({ piece: key, beat: inDetails ? beatId : null, details: inDetails });
  const goHome = (to: Home) => goTo({ piece: null, beat: null, details: false, home: to });
  const openBeat = (id: string) => goTo({ piece: null, beat: id, details: false });
  // Back and Forward move between the home screens, the beats and the pieces opened from them. The place is
  // kept in the address's `#`, which the server never sees, so nothing reloads.
  const walk = useRef<(place: string) => void>(() => {});
  walk.current = (hash) => {
    const place: Place = placeAt(hash) ?? {
      piece: props.initialRow,
      beat: null,
      details: props.detailed === true,
      home: first,
    };
    const next = settle(place).place;
    if (
      next.piece === selected &&
      next.beat === beatId &&
      (next.piece ? next.details === details : next.beat !== null || next.home === home)
    )
      return;
    // Pressed while a save is landing: it is followed once the save is on the page.
    if (busy) return;
    if (!goTo(place, false)) show(selected, beatId, home, details);
  };
  useEffect(() => {
    if (!busy) walk.current(location.hash);
  }, [busy]);
  useEffect(() => {
    const go = () => walk.current(location.hash);
    if (placeAt(location.hash)) go();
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
    if (select(key, true)) setReturnTo(beatKey);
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
      // On the desk the line starts with "Saved.", which must not stand beside a failed save.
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

  const afterWrite = (result: WriteBody, wroteTo = row?.key) => {
    showCompile(result.compile);
    const { flags } = result;
    // Beside what the compile said just now. `run` took away anything older.
    if (flags)
      setNotice((now) =>
        now
          ? { ...now, message: `${now.message} ${flags}` }
          : { code: "GF_GAME_DATA", message: flags },
      );
    if (wroteTo?.startsWith("assets:"))
      setWrote({ id: wroteTo.slice("assets:".length), rows: props.rows });
    startReload(() => router.refresh());
  };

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
  const write = (
    where: string,
    job: () => Promise<WriteBody>,
    wroteTo?: string,
  ): Promise<boolean> =>
    run(where, async () => {
      afterWrite(await job(), wroteTo);
    });

  const saveStored = (target: Row, stored: unknown) =>
    write("save", () => saveRow(props.packId, target, stored, opened));

  const saveEntry = (target: Row, next: unknown, touched: readonly string[] = []) =>
    write(
      "save",
      async () => {
        let stored: unknown;
        try {
          stored = storedValueFor(target, next, touched);
        } catch (error) {
          throw { code: "GF_READONLY", message: String(error) } satisfies Notice;
        }
        return saveRow(props.packId, target, stored, opened);
      },
      target.key,
    );

  /** `from` is for a text kept outside the row's editor: it knows itself what it started from. */
  const authoringOp = (op: AuthoringOp, from: Opened = opened) =>
    write(op.op, () => saveOp(props.packId, op, from), "row" in op ? op.row : undefined);

  /** Send an edit of the open beat, with what it started from. */
  const flags = useFlags(props.packId, props.rows);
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
    run,
    afterWrite,
    notify,
  };

  // What a piece shows. A beat's entry, a pool or a cue has nothing to look at: it opens in Details.
  const subject = row && subjectOf(row, props.rows);
  const beat = props.beats.flatMap((group) => group.beats).find((item) => item.id === beatId);
  const binding = beat && props.authoring.bindings.find((item) => item.id === beat.id);
  const surface = row ? (subject && !details ? "alone" : "piece") : beat ? "desk" : home;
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
  /** The page's own names, for the list of what is not published. */
  const titles = useMemo(
    () =>
      new Map([
        ...props.wall
          .flatMap((group) => group.pieces)
          .map(({ key, title }) => [key, title] as const),
        ...props.beats
          .flatMap((group) => group.beats)
          .map(({ id, title }) => [`beats:${id}`, title] as const),
      ]),
    [props.wall, props.beats],
  );
  const refresh = () => startReload(() => router.refresh());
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
      <Conversation
        tab={tab}
        setTab={setTab}
        pack={props.packId}
        row={subject ?? props.rows.find((item) => item.key === standing) ?? row}
      />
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
  const session = (key: string) =>
    tab?.pin?.pack === props.packId && tab.pin.row === key ? tab.session : undefined;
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

  const detailsView =
    surface === "piece" && row ? (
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
              <FocusEditor
                // Not `tags` or the art direction: no editor shows them, and an import or the Studio
                // drawer writes them while this one is open with unsaved edits and search results.
                // Nor the shadows: saving one mood must not drop the other's unsaved shape (#1137).
                key={`${fresh.editor}:${row.key}:${JSON.stringify(row.editValue ?? row.value)}:${JSON.stringify({ ...props.authoring, tags: undefined, artDirection: undefined, shadows: undefined })}`}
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
                onClose={() => (beat ? openBeat(beat.id) : subject ? select(row.key) : back?.go())}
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
              <RowStudio
                key={`studio:${row.key}:${JSON.stringify(row.value)}`}
                ctx={studio}
                row={row}
                editable={!row.readOnly && row.editPath !== undefined}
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

  const toolbar = surface === "list" || (surface === "piece" && !beat);

  return (
    <div className={`foundry on-${surface}`}>
      <Header
        inert={studioOpen}
        back={back}
        name={beat ? beat.title : row ? (piece?.title ?? row.name) : picker}
        slot={setSlot}
        menu={surface === "beats" || surface === "wall" ? <Menu>{tools}</Menu> : undefined}
      >
        {!toolbar && conversation}
        <Publish pack={props.packId} rows={props.rows} titles={titles} onMoved={refresh} />
      </Header>
      {toolbar && (
        <div className="topbar" role="toolbar" aria-label="Pack tools" inert={studioOpen}>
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
            packId={props.packId}
            busy={busy}
            groups={props.beats}
            unused={props.unused}
            wall={props.wall}
            played={props.played}
            flags={flags}
            onRemove={(id) => void authoringOp({ op: "piece.remove", id })}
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

      {!beat && !subject && detailsView}

      {!beat && row && subject && (
        <div className="home-layer" inert={studioOpen}>
          <PieceDesk
            key={`${fresh.desk}:${row.key}`}
            packId={props.packId}
            row={subject}
            title={piece?.title ?? row.name}
            words={piece?.words}
            rows={props.rows}
            wall={props.wall}
            onDetails={() => select(row.key, true)}
            onPiece={() => goTo({ piece: row.key, beat: null, details: false })}
            onBeat={openBeat}
            ctx={studio}
            opened={opened}
            authoring={props.authoring}
            saveEntry={saveEntry}
            authoringOp={authoringOp}
            session={session(subject.key)}
            dropped={fresh.editor}
          >
            {detailsView ?? undefined}
          </PieceDesk>
        </div>
      )}

      {beat && binding && (
        <div className="home-layer" inert={studioOpen}>
          <Desk
            key={`${fresh.desk}:${beat.id}:${start?.beat === beat.id ? `${start.variant} ${start.clip}` : ""}`}
            packId={props.packId}
            mode={props.mode}
            beat={beat}
            binding={binding}
            style={styleOf(binding, props.packStyle)}
            rows={props.rows}
            wall={props.wall}
            beats={props.beats}
            flags={flags}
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
            start={start?.beat === beat.id ? start : null}
            session={session}
            onPiece={setStanding}
            toolRow={row ? row.key : null}
            ctx={studio}
            opened={opened}
            authoring={props.authoring}
            dropped={fresh.editor}
            saveEntry={saveEntry}
            authoringOp={authoringOp}
            onDetails={(key) => select(key, true)}
            onTimeline={() => openBeat(beat.id)}
            onBeat={openBeat}
            send={sendBeat}
            settled={settled}
            onNotice={notify}
          >
            {detailsView}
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
