"use client";

// A pack as its beats (#1296, DESIGN.md "The beat desk"): each with its picture, its opening line and
// the state of its parts, in story order. What no beat uses hangs under one heading at the end.
import { useMemo, useState } from "react";
import type { BeatCard, BeatGroup } from "../../lib/beats.ts";
import type { WallGroup } from "../../lib/names.ts";
import type { Row } from "../../lib/rows.ts";
import { MissingPictures } from "../desk/tools/PictureFolder.tsx";
import { MediaPreview } from "../MediaPreview.tsx";
import { hang, Tiles } from "../Wall.tsx";
import "./beats.css";

export const STATE_WORDS = { missing: "missing", draft: "draft", final: "final" } as const;

function Card({ beat, onOpen }: { beat: BeatCard; onOpen: (id: string) => void }) {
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
  onBeat: (id: string) => void;
  onPiece: (key: string) => void;
  /** Every piece, used or not. */
  onPieces: () => void;
}) {
  const [shown, setShown] = useState(false);
  const { unused, rows } = props;
  const hung = useMemo(() => hang(unused, rows), [unused, rows]);
  const count = hung.reduce((sum, group) => sum + group.pieces.length, 0);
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
      {props.groups.map((group) => (
        <section key={group.title} aria-label={group.title}>
          <h2>{group.title}</h2>
          <div className="beat-row">
            {group.beats.map((beat) => (
              <Card key={beat.id} beat={beat} onOpen={props.onBeat} />
            ))}
          </div>
        </section>
      ))}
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
