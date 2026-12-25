"use client";

// The Tower's own 113 sounds to search, hear on the Tower and use (#1340). The author's words come first,
// then the card's, and what an AI heard is marked (DEC-845).
import { useState } from "react";
import {
  findSounds,
  lengthWords,
  SOUND_NOTE_MAX,
  soundLength,
  type TowerSound,
} from "../../../lib/tower-sound.ts";
import type { TowerTry } from "../../tower/useTowerTry.ts";
import { Field } from "../fields.tsx";
import { TryNote } from "./TryNote.tsx";
import type { TowerSoundsHere } from "./useTowerSounds.ts";

/** What it sounds like, in the order of who said it. */
export function SoundWords({ sound }: { sound: TowerSound }) {
  return (
    <>
      <small>
        {[sound.group, sound.tone, lengthWords(soundLength(sound))].filter(Boolean).join(" · ")}
      </small>
      {sound.mine?.note && <small className="mine">{sound.mine.note}</small>}
      {sound.soundsLike && <small>{sound.soundsLike}</small>}
      {sound.heard && (
        <small>
          <i>AI listened, not approved:</i> {sound.heard}
        </small>
      )}
    </>
  );
}

function PlayOnTower(props: { sound: TowerSound; tower: TowerTry }) {
  const { sound, tower } = props;
  const words = `Play ${sound.name} on the Tower`;
  return (
    <button
      type="button"
      className="play-sound"
      aria-label={words}
      title={tower.why ?? words}
      disabled={tower.why !== undefined || tower.busy}
      onClick={() =>
        void tower.send(sound.name, {
          capabilityId: "sound.play-stateful",
          params: { soundIndex: sound.number, volume: tower.volume ?? 0 },
        })
      }
    >
      ▶
    </button>
  );
}

function Problem({ all }: { all: TowerSoundsHere }) {
  if (!all.problem) return all.sounds ? null : <p className="meta">Reading the sound cards.</p>;
  return (
    <p className="desk-note refused" role="alert">
      {all.problem.message} ({all.problem.code}){" "}
      {!all.sounds && (
        <button type="button" className="pill-button" onClick={all.again}>
          Read them again
        </button>
      )}
    </p>
  );
}

/** The list, with a search over every word about them. */
export function SoundList(props: {
  all: TowerSoundsHere;
  tower: TowerTry;
  /** The sound the clip plays now. */
  used?: number | undefined;
  locked: boolean;
  onUse: (sound: TowerSound) => void;
}) {
  const { all, tower, used } = props;
  const [words, setWords] = useState("");
  const found = findSounds(all.sounds ?? [], words);
  return (
    <div className="tower-sounds">
      <Problem all={all} />
      {all.sounds && (
        <>
          <input
            type="search"
            aria-label="Search the Tower's sounds"
            placeholder="growl, wail, bell…"
            value={words}
            onChange={(event) => setWords(event.target.value)}
          />
          <TryNote tower={tower} doing="To hear one here, connect the Tower." />
          <p className="meta" role="status">
            {words.trim() === ""
              ? `The Tower has ${all.sounds.length} sounds.`
              : found.length === 0
                ? "No sound has those words."
                : `${found.length} of ${all.sounds.length}`}
          </p>
          <ul className="sounds">
            {found.map((sound) => (
              <li key={sound.number} className="sound">
                <PlayOnTower sound={sound} tower={tower} />
                <span>
                  {sound.name}
                  <SoundWords sound={sound} />
                </span>
                <button
                  type="button"
                  className="pill-button"
                  aria-label={`Use ${sound.name}`}
                  aria-pressed={sound.number === used}
                  disabled={props.locked || sound.number === used}
                  onClick={() => props.onUse(sound)}
                >
                  {sound.number === used ? "In use" : "Use"}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** One sound clip: what it plays, with room for the author's own note and length. */
export function SoundPiece(props: {
  number: number;
  all: TowerSoundsHere;
  tower: TowerTry;
  locked: boolean;
  onUse: (sound: TowerSound) => void;
  /** Its length was added or changed. */
  onLength: (lengthMs: number | undefined) => void;
}) {
  const { all, number, tower } = props;
  const [listed, setListed] = useState(false);
  const sound = all.sounds?.find((item) => item.number === number);
  return (
    <>
      {!sound && <Problem all={all} />}
      {sound && (
        <>
          <div className="sounds">
            <div className="sound one">
              <PlayOnTower sound={sound} tower={tower} />
              <span>
                Tower sound {sound.number}
                <SoundWords sound={sound} />
              </span>
            </div>
          </div>
          <TryNote tower={tower} doing="To hear it, connect the Tower." />
          <SoundNote
            key={`${number} ${sound.mine?.note} ${sound.mine?.lengthMs}`}
            sound={sound}
            all={all}
            onLength={props.onLength}
          />
        </>
      )}
      <Field
        title="Another sound"
        side={
          <button
            type="button"
            className="pill-button"
            aria-expanded={listed}
            onClick={() => setListed(!listed)}
          >
            {listed ? "Close" : "Search the Tower's sounds"}
          </button>
        }
      >
        {listed && (
          <SoundList
            all={all}
            tower={tower}
            used={number}
            locked={props.locked}
            onUse={props.onUse}
          />
        )}
      </Field>
    </>
  );
}

function SoundNote(props: {
  sound: TowerSound;
  all: TowerSoundsHere;
  onLength: (lengthMs: number | undefined) => void;
}) {
  const { sound, all } = props;
  const mine = sound.mine ?? {};
  const [note, setNote] = useState(mine.note ?? "");
  const [length, setLength] = useState(
    mine.lengthMs === undefined ? "" : String(mine.lengthMs / 1000),
  );
  const seconds = length.trim() === "" ? null : Number(length.replace(",", "."));
  const lengthMs = seconds === null ? null : Math.round(seconds * 1000);
  const wrong = lengthMs !== null && !(lengthMs >= 100);
  const changed = note.trim() !== (mine.note ?? "") || lengthMs !== (mine.lengthMs ?? null);
  return (
    <form
      className="sound-note"
      onSubmit={(event) => {
        event.preventDefault();
        void all.note(sound.number, note, lengthMs).then((kept) => {
          if (kept && lengthMs !== (mine.lengthMs ?? null))
            props.onLength(lengthMs ?? sound.lengthMs);
        });
      }}
    >
      <label>
        <span>Your note</span>
        <textarea
          rows={2}
          maxLength={SOUND_NOTE_MAX}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      <label>
        <span>Your length, in seconds</span>
        <input
          inputMode="decimal"
          value={length}
          placeholder={sound.lengthMs === undefined ? "Not timed" : String(sound.lengthMs / 1000)}
          aria-invalid={wrong}
          onChange={(event) => setLength(event.target.value)}
        />
      </label>
      {all.problem && (
        <p className="refused" role="alert">
          {all.problem.message} ({all.problem.code})
        </p>
      )}
      {changed && (
        <button type="submit" className="pill-button strong" disabled={wrong || all.saving}>
          {all.saving ? "Keeping…" : "Keep it on this Mac"}
        </button>
      )}
    </form>
  );
}
