"use client";

// The panel of one Tower clip (#1340): its lights or its sound, Try, and its approval.
import type { TowerPiece as Cue } from "@dark-tower/pack-core";
import { useEffect } from "react";
import type { Row } from "../../../lib/rows.ts";
import { commandOf, type Showing, showingOf } from "../../../lib/tower-pieces.ts";
import type { TowerSound } from "../../../lib/tower-sound.ts";
import type { StudioContext } from "../../studio-context.ts";
import { type SaveEntry, useTakeActions } from "../../takes/useTakeActions.ts";
import type { TowerTry } from "../../tower/useTowerTry.ts";
import { TowerLights } from "./TowerLights.tsx";
import { SoundPiece } from "./TowerSounds.tsx";
import { TryNote } from "./TryNote.tsx";
import type { TowerSoundsHere } from "./useTowerSounds.ts";

export function TowerPiece(props: {
  piece: Cue | undefined;
  name: string;
  locked: boolean;
  tower: TowerTry;
  sounds: TowerSoundsHere;
  /** What the beat lights at the playhead, while it plays. */
  now: { showing: Showing } | undefined;
  onChange: (piece: Cue) => void;
  onSound: (sound: TowerSound) => void;
  onLength: (lengthMs: number | undefined) => void;
  onRefuse: (why: string) => void;
  /** The pack's own row, when it is saved and still a draft. */
  approval: { row: Row; ctx: StudioContext; saveEntry: SaveEntry } | undefined;
}) {
  const { piece, tower, locked } = props;
  // Whoever leaves the clip leaves its light too.
  const { rest } = tower;
  useEffect(() => rest, [rest]);
  if (piece === undefined)
    return (
      <p className="meta">
        This is an older word for a Tower cue. The game plays what it stands for, if anything. It
        cannot be changed here. Add another clip, and remove this one.
      </p>
    );
  if (piece.kind === "drums")
    return <p className="meta">It turns the drums. That cannot be changed here yet.</p>;
  const command = piece.kind === "lights" ? commandOf(piece, tower.volume ?? 0) : undefined;
  return (
    <>
      {piece.kind === "sound" ? (
        <SoundPiece
          key={piece.sound}
          number={piece.sound}
          all={props.sounds}
          tower={tower}
          locked={locked}
          onUse={props.onSound}
          onLength={props.onLength}
        />
      ) : (
        <>
          <TowerLights
            showing={showingOf(piece)}
            now={props.now}
            locked={locked}
            onChange={props.onChange}
            onRefuse={props.onRefuse}
          />
          <p className="beat-saves">
            <button
              type="button"
              className="pill-button strong"
              disabled={!command || tower.why !== undefined || tower.busy}
              onClick={() => command && void tower.send(props.name, command)}
            >
              {tower.busy ? "Asking the Tower…" : "Try it on the Tower"}
            </button>
            {tower.lit && (
              <button type="button" className="pill-button" onClick={rest}>
                Put the lights back
              </button>
            )}
          </p>
          <TryNote tower={tower} doing="Connect it at the top of the screen." />
        </>
      )}
      {props.approval && <Approve {...props.approval} name={props.name} />}
    </>
  );
}

function Approve(props: { row: Row; ctx: StudioContext; saveEntry: SaveEntry; name: string }) {
  const { editable, revision, approve } = useTakeActions({
    ctx: props.ctx,
    row: props.row,
    title: props.name,
    saveEntry: props.saveEntry,
  });
  if (!editable) return null;
  return (
    <p className="beat-saves">
      <button
        type="button"
        className="pill-button"
        disabled={props.ctx.busy || !revision}
        onClick={() => void approve()}
      >
        Approve as final
      </button>
    </p>
  );
}
