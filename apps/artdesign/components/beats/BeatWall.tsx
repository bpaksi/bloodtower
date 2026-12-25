"use client";

// A pack as its beats (#1296, DESIGN.md "The beat desk"): each with its picture, its opening line and
// the state of its parts, in story order. What no beat uses hangs under one heading at the end.
import { useMemo, useState } from "react";
import type { BeatCard, BeatGroup } from "../../lib/beats.ts";
import { openIn } from "../../lib/flags.ts";
import { type Leftover, leftoversOf } from "../../lib/leftovers.ts";
import type { WallGroup } from "../../lib/names.ts";
import type { Row } from "../../lib/rows.ts";
import { MissingPictures } from "../desk/tools/PictureFolder.tsx";
import { MediaPreview } from "../MediaPreview.tsx";
import type { FlagsHere } from "../useFlags.ts";
import { hang, Tiles } from "../Wall.tsx";
import { FlagBar, LooseFlags } from "./WallFlags.tsx";
import "./beats.css";

export const STATE_WORDS = { missing: "missing", draft: "draft", final: "final" } as const;

function Card(props: {
  beat: BeatCard;
  /** Open flags from play. */
  flags: number;
  onOpen: (id: string) => void;
}) {
  const { beat, flags, onOpen } = props;
  return (
    <button type="button" className="beat-card" onClick={() => onOpen(beat.id)}>
      <span className="beat-pic">
        {beat.picture ? (
          <MediaPreview media={beat.picture} brief small />
        ) : (
          <span className="beat-nopic">
            {beat.parts.some((part) => part.track === "picture")
              ? "The picture is not there yet"
              : "No picture of its own"}
          </span>
        )}
      </span>
      {flags > 0 && (
        <span className="flag-count">
          {flags} {flags === 1 ? "flag" : "flags"}
        </span>
      )}
      <strong>{beat.title}</strong>
      <q>{beat.opening ?? beat.when}</q>
      <span className="beat-parts">
        {beat.parts.length === 0 && <span>Nothing in it yet</span>}
        {beat.parts.map((part) => (
          <span key={part.track} className={`is-${part.state}`}>
            {part.name}
            {part.state !== "final" && ` ${STATE_WORDS[part.state]}`}
          </span>
        ))}
      </span>
    </button>
  );
}

export function BeatWall(props: {
  packId: string;
  busy: boolean;
  groups: readonly BeatGroup[];
  /** The pieces no beat plays, in the wall's own groups. */
  unused: readonly WallGroup[];
  rows: readonly Row[];
  /** Assets some beat plays. */
  played: ReadonlySet<string>;
  /** Take a piece out of the pack for good. */
  onRemove: (id: string) => void;
  onBeat: (id: string) => void;
  onPiece: (key: string) => void;
  /** Every piece, by its title. */
  wall: readonly WallGroup[];
  /** What was flagged while playing. */
  flags: FlagsHere;
  /** Every piece, used or not. */
  onPieces: () => void;
}) {
  const [shown, setShown] = useState(false);
  const [only, setOnly] = useState(false);
  const [closed, setClosed] = useState(false);
  const flagged = props.flags.all?.flags ?? [];
  const groups = only
    ? props.groups.flatMap((group) => {
        const beats = group.beats.filter(({ id }) => openIn(flagged, id).length > 0);
        return beats.length > 0 ? [{ ...group, beats }] : [];
      })
    : props.groups;
  const { unused, rows } = props;
  const hung = useMemo(() => hang(unused, rows), [unused, rows]);
  const count = hung.reduce((sum, group) => sum + group.pieces.length, 0);
  const leftovers = useMemo(() => {
    const titles = new Map(
      [...props.wall].flatMap(({ pieces }) =>
        pieces.map(({ key, title }) => [key, title] as const),
      ),
    );
    return leftoversOf(rows, props.played, (id) => titles.get(`assets:${id}`) ?? "a picture");
  }, [rows, props.played, props.wall]);
  const missing = rows.some(
    (row) =>
      row.section === "assets" &&
      (row.detail === "image" || row.detail === "portrait") &&
      (row.media === undefined || row.standIn) &&
      !row.readOnly &&
      !row.suppressed,
  );
  return (
    <main className="beats" aria-label="All beats">
      {missing && (
        <div className="desk beat-folders">
          <MissingPictures pack={props.packId} busy={props.busy} />
        </div>
      )}
      <FlagBar here={props.flags} only={only} setOnly={setOnly} />
      {only && groups.length === 0 && <p className="beat-note">No beat has an open flag.</p>}
      {groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h2>{group.title}</h2>
          <div className="beat-row">
            {group.beats.map((beat) => (
              <Card
                key={beat.id}
                beat={beat}
                flags={openIn(flagged, beat.id).length}
                onOpen={props.onBeat}
              />
            ))}
          </div>
        </section>
      ))}
      <LooseFlags here={props.flags} done={closed} setDone={setClosed} />
      <section aria-label="Pieces no beat uses">
        <h2>Pieces no beat uses</h2>
        <p className="beat-note">
          {count === 0
            ? "None. Every piece is in a beat."
            : `${count} ${count === 1 ? "picture, voice or sound" : "pictures, voices and sounds"}. The game may use some of them outside its beats, such as a hero's face.`}
        </p>
        <p className="beat-more">
          {count > 0 && (
            <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)}>
              {shown ? "Hide them" : "Show them"}
            </button>
          )}
          <button type="button" onClick={props.onPieces}>
            See every piece
          </button>
        </p>
        {leftovers.length > 0 && (
          <Leftovers all={leftovers} busy={props.busy} onRemove={props.onRemove} />
        )}
        {shown &&
          hung.map((group) => (
            <section key={group.title} aria-label={group.title} className="beat-pieces">
              <h3>{group.title}</h3>
              <Tiles group={group} onOpen={props.onPiece} />
            </section>
          ))}
      </section>
    </main>
  );
}

/** What a changed beat left behind. Each stops a release until it is removed, or a beat plays it again. */
function Leftovers(props: {
  all: readonly Leftover[];
  busy: boolean;
  onRemove: (id: string) => void;
}) {
  return (
    <section aria-label="Left behind by changed beats" className="beat-left">
      <h3>Left behind by changed beats</h3>
      <p className="beat-note">
        No beat of this pack uses these any more. A release waits until they are gone.
      </p>
      <ul>
        {props.all.map(({ id, name, what }) => (
          <li key={id}>
            <span>
              {name}
              <small>{what}</small>
            </span>
            <button
              type="button"
              disabled={props.busy}
              aria-label={`Remove ${name}`}
              onClick={() => {
                if (
                  window.confirm(
                    `Remove “${name}” from the pack? It has no file, and it cannot be brought back. Nothing is removed while a pack still uses it.`,
                  )
                )
                  props.onRemove(id);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
