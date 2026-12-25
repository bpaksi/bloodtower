"use client";

// A voice for each person in a line (#1303). A character keeps one voice in every beat, until the
// author gives them another. A new voice can be tried on this line first.
import { useCallback, useEffect, useState } from "react";
import type { LinePart } from "../../../lib/line-parts.ts";
import { isObject } from "../../../lib/objects.ts";
import type { Row } from "../../../lib/rows.ts";
import type { VoiceChoice } from "../../../lib/server/voices.ts";
import { asNotice, call } from "../../api.ts";
import { canEdit, type SaveEntry } from "../../takes/useTakeActions.ts";
import type { Person } from "./LineParts.tsx";
import { useSound } from "./useSound.ts";

export function Voices(props: {
  pack: string;
  parts: readonly LinePart[];
  people: readonly Person[];
  busy: boolean;
  /** Why a character's voice cannot be changed here, or nothing when it can. */
  fixed: (who: string) => string | undefined;
  /** Try a voice on this line only; undefined goes back to the character's own. */
  onTry: (who: string, voice: string | undefined) => void;
  onGive: (who: string, voice: string) => Promise<boolean>;
  onMake: () => void;
}) {
  const { parts, people } = props;
  const speakers = people.filter(({ id }) => parts.some((part) => part.who === id));
  const [open, setOpen] = useState<string | null>(null);
  const [list, setList] = useState<VoiceChoice[] | null>(null);
  const [failed, setFailed] = useState("");
  const say = useCallback((where: string, error: unknown) => {
    const notice = asNotice(error);
    console.error(`[${notice.code}] ${where}: ${notice.message}`);
    setFailed(`${notice.message} (${notice.code})`);
  }, []);
  const sound = useSound(say);
  useEffect(() => {
    let live = true;
    call<VoiceChoice[]>("/api/research", "POST", { action: "voices", pack: props.pack }).then(
      (voices) => live && setList(voices),
      (error) => live && say("the voices", error),
    );
    return () => {
      live = false;
    };
  }, [props.pack, say]);
  const heard = (choice: VoiceChoice | undefined) => {
    const sample = choice?.sample;
    if (!choice || !sample) return null;
    const now = sound.now?.url === sample.url;
    return (
      <button
        type="button"
        className="play-sound"
        aria-pressed={now}
        aria-label={`${now ? "Stop" : "Play"} ${choice.voice}`}
        onClick={() => (now ? sound.stop() : void sound.play(sample.url))}
      >
        {now ? "■" : "▶"}
      </button>
    );
  };
  return (
    <div className="voices">
      {speakers.map((person) => {
        const trying = parts.find(({ who }) => who === person.id)?.voice;
        const fixed = props.fixed(person.id);
        const shown = open === person.id;
        return (
          <section key={person.id} aria-label={`A voice for ${person.name}`}>
            <div className="voice-row">
              {heard(list?.find(({ voice }) => voice === person.voice))}
              <p>
                {person.name} speaks with <b>{person.voice}</b> in every beat.
              </p>
            </div>
            {trying !== undefined && trying !== person.voice && (
              <div className="desk-note">
                <p>
                  The next recording of this line tries <b>{trying}</b>.
                </p>
                <p className="beat-saves">
                  <button type="button" className="pill-button strong" onClick={props.onMake}>
                    Make it
                  </button>
                  <button
                    type="button"
                    className="pill-button"
                    onClick={() => props.onTry(person.id, undefined)}
                  >
                    Back to {person.voice}
                  </button>
                </p>
              </div>
            )}
            <button
              type="button"
              className="pill-button"
              aria-expanded={shown}
              onClick={() => {
                sound.stop();
                setOpen(shown ? null : person.id);
              }}
            >
              {shown ? "Close the voices" : "Look for another voice"}
            </button>
            {shown && fixed && <p className="meta">{fixed}</p>}
            {shown && !list && !failed && <p role="status">Looking for recordings…</p>}
            {shown && list && (
              <ul className="voice-list" aria-label="Voices">
                {[...list]
                  .sort((a, b) => Number(b.sample !== undefined) - Number(a.sample !== undefined))
                  .map((choice) => (
                    <li key={choice.voice}>
                      {heard(choice) ?? <span />}
                      <span>
                        {choice.voice}
                        <small>
                          Google calls it {choice.sounds}.{" "}
                          {choice.sample ? choice.sample.from : "Not recorded in your packs yet"}
                        </small>
                      </span>
                      {choice.voice === person.voice ? (
                        <span className="meta">In use</span>
                      ) : (
                        <span className="voice-do">
                          <button
                            type="button"
                            className="pill-button"
                            aria-pressed={trying === choice.voice}
                            aria-label={`Try ${choice.voice} on this line`}
                            onClick={() => {
                              sound.stop();
                              setOpen(null);
                              props.onTry(person.id, choice.voice);
                            }}
                          >
                            Try
                          </button>
                          <button
                            type="button"
                            className="pill-button"
                            aria-label={`Give ${person.name} the voice ${choice.voice}`}
                            disabled={props.busy || fixed !== undefined}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Give ${person.name} the voice ${choice.voice} in every beat? Recordings made before keep the voice they have.`,
                                )
                              )
                                void props.onGive(person.id, choice.voice).then((ok) => {
                                  if (ok) props.onTry(person.id, undefined);
                                });
                            }}
                          >
                            Use
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
              </ul>
            )}
          </section>
        );
      })}
      <p className="meta">
        A voice with no recording can be tried on this line. Making it in T3 is paid, and asks
        first.
      </p>
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
    </div>
  );
}

/** The voices of one line. A voice is tried on the line, or given to its character for good. */
export function LineVoices(props: {
  pack: string;
  rows: readonly Row[];
  parts: LinePart[];
  people: readonly Person[];
  busy: boolean;
  /** Keep the line's parts with a voice to try. */
  hold: (parts: LinePart[]) => void;
  saveEntry: SaveEntry;
  onMake: () => void;
}) {
  const { rows, parts } = props;
  const character = (who: string) => rows.find((row) => row.key === `characters:${who}`);
  return (
    <Voices
      pack={props.pack}
      parts={parts}
      people={props.people}
      busy={props.busy}
      fixed={(who) => {
        const found = character(who);
        return found && canEdit(found) && isObject(found.value) && isObject(found.value.voice)
          ? undefined
          : "This voice belongs to the base pack. Open the base pack to change it for every story.";
      }}
      onTry={(who, voice) =>
        props.hold(parts.map((part) => (part.who === who ? { ...part, voice } : part)))
      }
      onGive={async (who, voice) => {
        const found = character(who);
        const value = found?.value;
        if (!found || !isObject(value) || !isObject(value.voice)) return false;
        return props.saveEntry(found, { ...value, voice: { ...value.voice, voice } }, ["voice"]);
      }}
      onMake={props.onMake}
    />
  );
}
