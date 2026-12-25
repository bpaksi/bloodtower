"use client";

// One piece that no beat plays (#1307), such as a hero's face: the desk without a timeline. The piece is
// in the middle, and Research, Make, Takes and Details are the same as for a piece of a beat. Edit is
// for a picture somebody talks in (#1279): there is nothing else to edit without a beat.
import { type ReactNode, useMemo, useState } from "react";
import { type Authoring, type AuthoringOp, own } from "../../lib/authoring.ts";
import { recordedParts, spokenWords } from "../../lib/beat-timeline.ts";
import { ALONE_CLIP, aloneBeat, aloneClip, assetsOf } from "../../lib/beats.ts";
import { type LinePart, NARRATOR, partsFit, startingParts } from "../../lib/line-parts.ts";
import type { WallGroup } from "../../lib/names.ts";
import { namerOf, STATE_NAMES } from "../../lib/piece-names.ts";
import type { Row } from "../../lib/rows.ts";
import type { Candidate } from "../../lib/server/candidates.ts";
import { packMediaUrl } from "../../lib/stage.ts";
import { subjectOf } from "../../lib/subject.ts";
import { atomicOf, talkOf } from "../../lib/talking.ts";
import { call } from "../api.ts";
import { type Parts, Recovery, useKept, valuesPart } from "../editors/Recovery.tsx";
import { type Opened, useFollow } from "../opened.ts";
import type { StudioContext } from "../studio-context.ts";
import { TakePicture } from "../takes/TakePicture.tsx";
import { canEdit, type SaveEntry } from "../takes/useTakeActions.ts";
import { Field } from "./fields.tsx";
import { Grip } from "./Grip.tsx";
import { stackOf, Tabs, type Tool, toolsOf } from "./Piece.tsx";
import { speakersOf } from "./people.ts";
import { Make, type Making } from "./tools/Make.tsx";
import { PromptWords } from "./tools/PromptWords.tsx";
import { Research, type Researched, waitingPicks } from "./tools/Research.tsx";
import { Takes } from "./tools/Takes.tsx";
import { MakeMouths, PlaceOnPicture, type Placing, stripIn, TalkPlaces } from "./tools/Talking.tsx";
import { usePictures } from "./tools/usePictures.ts";
import { LineVoices } from "./tools/Voices.tsx";
import { usePanels } from "./usePanels.ts";
import "./desk.css";

const NOBODY = "No beat plays this. The game may use it by itself, such as a hero's face.";

export function PieceDesk(props: {
  packId: string;
  /** The picture or the sound. A character's is its portrait. */
  row: Row;
  title: string;
  words: string | undefined;
  rows: readonly Row[];
  wall: readonly WallGroup[];
  /** Its Details, in place of the piece. */
  children?: ReactNode;
  onDetails: () => void;
  /** From Details back to the piece. */
  onPiece: () => void;
  /** Open a beat, or another piece like this one. */
  onBeat: (id: string) => void;
  ctx: StudioContext;
  opened: Opened;
  authoring: Authoring;
  saveEntry: SaveEntry;
  authoringOp: (op: AuthoringOp) => Promise<boolean>;
  session: string | undefined;
  /** Changes when the author drops their words for a newer version. */
  dropped: number;
}) {
  const { packId, row, rows, ctx, title } = props;
  const { busy } = ctx;
  const beat = aloneBeat(row.id);
  const assets = useMemo(() => assetsOf(rows), [rows]);
  const clip = useMemo(() => aloneClip(row.id, assets), [row.id, assets]);
  const namer = useMemo(
    () => namerOf({ wall: props.wall, rows, assets, pieces: {} }),
    [props.wall, rows, assets],
  );
  const speakers = useMemo(() => speakersOf(rows, namer), [rows, namer]);
  const drawn = row.media !== undefined && !row.standIn;
  const url = drawn && row.media ? packMediaUrl(row.media.pack, row.media.file) : undefined;
  const pictured = clip?.track === "picture" && url !== undefined;
  const tools = toolsOf(clip?.track ?? "camera").filter((tool) => tool !== "edit" || pictured);
  const [dock, setDock] = useState<Tool>(() => {
    const waiting = typeof window === "undefined" ? null : waitingPicks();
    if (waiting?.pack === packId && waiting.beat === beat) return "research";
    return drawn || !tools.includes("make") ? "takes" : "make";
  });
  const [placing, setPlacing] = useState<Placing | null>(null);
  /** Whose mouth pictures are being made or chosen. */
  const [mouthsOf, setMouthsOf] = useState<string | null>(null);
  const [making, setMaking] = useState<Making>({});
  const [keptMouths, setKept] = useState(0);
  const [researched, setResearched] = useState<Researched>({});
  const [droppedAt, setDroppedAt] = useState(props.dropped);
  if (droppedAt !== props.dropped) {
    setDroppedAt(props.dropped);
    setMaking({});
  }
  const { sizes, resize, zoom } = usePanels();
  const pictures = usePictures(packId, clip?.track === "picture" ? [row.key] : []);

  const asset = assets[row.id];
  const saved = asset?.type === "atomic" ? (asset.prompt ?? "") : "";
  const typed = making.want !== undefined && making.want.trim() !== saved.trim();
  const detailed = props.children !== undefined;
  // Details follows the pack by itself while it is open.
  useFollow(props.opened, !typed && !detailed, rows, props.authoring);
  const parts: Parts = {
    make: valuesPart<string>(
      typed ? { [row.id]: making.want ?? "" } : {},
      () => saved,
      (next) => setMaking((now) => ({ ...now, want: next[row.id] })),
      { label: () => "what to make" },
    ),
  };
  const piece = `${packId} piece ${row.id}`;
  const kept = useKept(piece, parts, typed);

  if (!clip) return null;
  const caption = clip.track === "dialogue" ? spokenWords(assets, clip) : undefined;
  const line: LinePart[] | undefined =
    caption === undefined
      ? undefined
      : making.parts && partsFit(making.parts, caption)
        ? making.parts
        : startingParts(caption, undefined, recordedParts(assets, row.id));
  const state = drawn ? row.status : "missing";
  const media = new Map(
    rows.flatMap((item) => (item.section === "assets" ? [[item.id, item]] : [])),
  );
  const picture = atomicOf(assets, row.id);
  const talks = () => {
    if (!picture || url === undefined) return null;
    const talk = mouthsOf === null ? undefined : talkOf(picture, mouthsOf);
    const mouths = talk?.mouths === undefined ? undefined : media.get(talk.mouths);
    if (mouthsOf !== null && mouths) {
      const name = `${namer.character(mouthsOf)}'s mouth pictures`;
      return (
        <>
          <p className="beat-saves">
            <button type="button" className="pill-button" onClick={() => setMouthsOf(null)}>
              Back to who talks here
            </button>
          </p>
          <Field title={name}>
            <MakeMouths
              pack={packId}
              picture={{ row: row.key, name: title, url }}
              row={mouths.key}
              who={mouthsOf}
              editable={canEdit(mouths)}
              busy={busy}
              onKept={() => setKept((count) => count + 1)}
            />
          </Field>
          <Takes
            key={`${mouths.key} ${keptMouths}`}
            ctx={ctx}
            row={mouths}
            name={name}
            pictures={pictures}
            saveEntry={props.saveEntry}
            nameOf={namer.character}
            onMake={undefined}
          />
        </>
      );
    }
    // Whose face it is comes first, then everybody who has a place on it.
    const faces = rows.flatMap((item) =>
      item.section === "characters" &&
      item.id !== NARRATOR &&
      subjectOf(item, rows)?.key === row.key
        ? [item.id]
        : [],
    );
    return (
      <TalkPlaces
        clip={{ id: ALONE_CLIP, ref: row.id }}
        asset={picture}
        talkers={[...new Set([...faces, ...Object.keys(picture.talks ?? {})])]}
        people={speakers}
        nameOf={namer.character}
        layers={stackOf(assets, row.id)}
        ready={(place) => stripIn(media, assets, place) !== undefined}
        editable={canEdit(row)}
        busy={busy}
        placing={placing}
        setPlacing={setPlacing}
        save={(who, place) =>
          ctx.run("save the mouth", async () => {
            const body = { action: "place", pack: packId, row: row.key, who, talk: place };
            ctx.afterWrite(
              await call<Parameters<typeof ctx.afterWrite>[0]>("/api/talking", "POST", {
                ...body,
                expected: row.value,
              }),
              row.key,
            );
          })
        }
        under={(who, place) =>
          place.mouths !== undefined && (
            <button type="button" className="pill-button" onClick={() => setMouthsOf(who)}>
              Mouth pictures
            </button>
          )
        }
      />
    );
  };
  const tool = (): ReactNode => {
    if (dock === "edit") return talks();
    if (dock === "takes")
      return (
        <Takes
          key={row.key}
          ctx={ctx}
          row={row}
          name={title}
          pictures={pictures}
          saveEntry={props.saveEntry}
          nameOf={namer.character}
          onMake={tools.includes("make") ? () => setDock("make") : undefined}
          bring={
            clip.track === "effects"
              ? { beat, clip: ALONE_CLIP, onResearch: () => setDock("research") }
              : undefined
          }
        />
      );
    if (dock === "research" && clip.track === "dialogue")
      return line ? (
        <LineVoices
          pack={packId}
          rows={rows}
          parts={line}
          people={speakers}
          busy={busy}
          hold={(next) => setMaking((now) => ({ ...now, parts: next, run: undefined }))}
          saveEntry={props.saveEntry}
          onMake={() => setDock("make")}
        />
      ) : (
        <p className="meta">Only a line with written words needs a voice.</p>
      );
    if (dock === "research")
      return (
        <Research
          pack={packId}
          beat={beat}
          clip={ALONE_CLIP}
          track={clip.track}
          row={row.key}
          unsaved={false}
          busy={busy}
          held={researched}
          hold={setResearched}
          onPlace={async (sound) => {
            await call<Candidate>("/api/research", "POST", {
              action: "place",
              take: true,
              pack: packId,
              id: row.id,
              art: sound.art,
              file: sound.file,
              member: sound.member,
            });
            setDock("takes");
          }}
          under={false}
          onGo={(to) =>
            to.pack === packId
              ? props.onBeat(to.beat)
              : window.location.assign(
                  `/?pack=${encodeURIComponent(to.pack)}#beat=${encodeURIComponent(to.beat)}`,
                )
          }
          onTaken={() => setDock("takes")}
        />
      );
    return (
      <Make
        key={row.key}
        pack={packId}
        beat={beat}
        clip={ALONE_CLIP}
        track={clip.track}
        name={title}
        row={row.key}
        pictures={pictures}
        saved={saved}
        drawn={drawn}
        // The game draws a portrait by itself, and only a beat moves a stack.
        flat
        version={rows}
        making={making}
        set={setMaking}
        busy={busy}
        unsaved={false}
        saveWords={
          canEdit(row)
            ? (want) => void props.authoringOp({ op: "prompt", row: row.key, prompt: want })
            : undefined
        }
        onTakes={() => setDock("takes")}
        line={
          line && caption !== undefined
            ? { caption, parts: line, people: speakers, missing: [] }
            : undefined
        }
        beside={
          <PromptWords
            ctx={ctx}
            row={row.key}
            editable={canEdit(row)}
            saved={saved}
            typed={typed}
            history={own(props.authoring.history, row.id) ?? []}
            session={props.session}
            write={(want) => setMaking((now) => ({ ...now, want }))}
          />
        }
      />
    );
  };
  const go = (next: Tool) => {
    if (next === "details") return props.onDetails();
    setDock(next);
    setPlacing(null);
    if (detailed) props.onPiece();
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only stops the browser's own drag.
    <div
      className="desk"
      data-dirty={typed}
      onDragStart={(event) => event.preventDefault()}
      style={{
        // The first two are for the words of a beat, which a piece has not.
        gridTemplateColumns: `0 0 minmax(0,1fr) 9px ${sizes.right}px`,
        ...(zoom < 1 ? { zoom } : {}),
      }}
    >
      <span />
      <span />
      {detailed ? (
        <div className="desk-tool">
          <div className="desk-tool-bar">
            <button type="button" className="pill-button" onClick={props.onPiece}>
              Back to the piece
            </button>
            <Tabs tools={tools} tool="details" onTool={go} />
          </div>
          <div className="desk-tool-body">{props.children}</div>
        </div>
      ) : (
        <>
          <main className="alone" aria-label={title}>
            <div className="desk-said">
              <Recovery piece={piece} parts={parts} dirty={typed} />
              {!kept && typed && (
                <p role="status">
                  This browser cannot keep a copy of unsaved work. Save before you leave.
                </p>
              )}
            </div>
            <div className="alone-room">
              {pictured && placing ? (
                <PlaceOnPicture
                  url={url}
                  placing={placing}
                  name={namer.character(placing.who)}
                  strip={stripIn(media, assets, placing.talk)}
                  set={(talk) => setPlacing({ ...placing, talk })}
                />
              ) : pictured ? (
                <TakePicture url={url} alt={title} />
              ) : (
                <p className="alone-words">{caption ?? props.words ?? title}</p>
              )}
            </div>
            <p className="meta">{NOBODY}</p>
          </main>
          <Grip
            panel="right"
            label="Resize the tool panel"
            value={sizes.right}
            zoom={zoom}
            onSize={(value) => resize("right", value)}
          />
          <aside className="dock" aria-label="Tools">
            <div className="piece-name">
              <small>No beat plays it</small>
              <em className={`is-${state}`}>{STATE_NAMES[state]}</em>
              <h2>{title}</h2>
            </div>
            <Tabs tools={tools} tool={dock} onTool={go} />
            {tool()}
          </aside>
        </>
      )}
    </div>
  );
}
