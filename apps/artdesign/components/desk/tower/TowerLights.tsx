"use client";

// A light clip on a small drawing of the Tower (#1340): its 24 lights, unrolled, to click. While the beat
// plays, the drawing shows what the beat lights at that moment, with or without a Tower.
import { TOWER_SEQUENCES, TOWER_SIDES, type TowerPiece } from "@dark-tower/pack-core";
import { useState } from "react";
import {
  LIGHT_ROWS,
  LIGHTS,
  type LightName,
  type LightStyle,
  type Lit,
  lightName,
  lightsFrom,
  lightsOfSide,
  type Sequence,
  type Showing,
  STYLE_NAMES,
  STYLES,
  sequenceName,
} from "../../../lib/tower-pieces.ts";
import { Field, Two } from "../fields.tsx";

const capital = (word: string) => `${word[0]?.toUpperCase()}${word.slice(1)}`;
export const NO_LIGHT = "A light clip needs one light at least. Remove the clip to have none.";

/** A clip that was just added: the doorways at the top. */
export const FIRST_LIGHTS: TowerPiece = {
  kind: "lights",
  lights: lightsFrom(new Map((LIGHT_ROWS[0]?.lights ?? []).map((name) => [name, "on"]))),
};

/** The unrolled Tower. Without `onPress` it only shows. */
export function TowerDrawing(props: {
  showing: Showing;
  off?: boolean;
  onPress?: ((lights: readonly LightName[]) => void) | undefined;
}) {
  const { showing, onPress } = props;
  const lit: Lit = showing && "lights" in showing ? showing.lights : new Map();
  const off = props.off || onPress === undefined;
  return (
    <>
      <div className="tower-map">
        <span />
        {TOWER_SIDES.map((side) => (
          <button
            key={side}
            type="button"
            className="tower-all"
            disabled={off}
            title={`Every light on the ${side} side`}
            aria-label={`Every light, ${side}`}
            onClick={() => onPress?.(lightsOfSide(side))}
          >
            {capital(side)}
          </button>
        ))}
        {LIGHT_ROWS.map((row) => (
          <div key={row.id} className="tower-row" data-row={row.id}>
            <button
              type="button"
              className="tower-all"
              disabled={off}
              title="Every light of this row"
              onClick={() => onPress?.(row.lights)}
            >
              {row.name}
            </button>
            {row.lights.map((name) => {
              const style = lit.get(name);
              const words = `${lightName(name)}: ${style ? STYLE_NAMES[style] : "not lit by this"}`;
              return (
                <button
                  key={name}
                  type="button"
                  className="tower-light"
                  data-style={style}
                  aria-pressed={style !== undefined}
                  aria-label={words}
                  title={words}
                  disabled={off}
                  onClick={() => onPress?.([name])}
                />
              );
            })}
          </div>
        ))}
      </div>
      {showing && "sequence" in showing && (
        <p className="meta">
          The Tower's own pattern: {sequenceName(showing.sequence)}. How it moves can only be seen
          on the Tower.
        </p>
      )}
    </>
  );
}

export function TowerLights(props: {
  /** What the clip lights. */
  showing: Showing;
  /** What the beat lights at the playhead, while it plays. */
  now: { showing: Showing } | undefined;
  locked: boolean;
  onChange: (piece: TowerPiece) => void;
  onRefuse: (why: string) => void;
}) {
  const { showing, now, locked, onChange } = props;
  const [style, setStyle] = useState<LightStyle>("on");
  const lit: Lit = showing && "lights" in showing ? showing.lights : new Map();
  const sequence = showing && "sequence" in showing ? showing.sequence : undefined;
  const put = (next: Lit) => {
    if (next.size === 0) props.onRefuse(NO_LIGHT);
    else onChange({ kind: "lights", lights: lightsFrom(next) });
  };
  /** The lights get the chosen style. Lights that all have it already go out of the clip. */
  const press = (names: readonly LightName[]) => {
    const next = new Map(lit);
    if (names.every((name) => next.get(name) === style))
      for (const name of names) next.delete(name);
    else for (const name of names) next.set(name, style);
    put(next);
  };
  return (
    <>
      <Field
        title="Lights"
        side={
          <Two
            label="Lights"
            on={sequence === undefined}
            yes="Choose them"
            no="A pattern"
            off={locked}
            set={(own) =>
              onChange(own ? FIRST_LIGHTS : { kind: "lights", sequence: TOWER_SEQUENCES[0] })
            }
          />
        }
      >
        {sequence !== undefined && (
          <select
            aria-label="Pattern"
            value={sequence}
            disabled={locked}
            onChange={(event) =>
              onChange({ kind: "lights", sequence: event.target.value as Sequence })
            }
          >
            {TOWER_SEQUENCES.map((id) => (
              <option key={id} value={id}>
                {sequenceName(id)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <TowerDrawing
        showing={now ? now.showing : showing}
        off={locked || now !== undefined}
        onPress={sequence === undefined || now ? press : undefined}
      />
      {now && (
        <p className="meta">
          {now.showing ? "What the beat lights now." : "The beat lights nothing now."}
        </p>
      )}
      {sequence === undefined && (
        <Field
          title="Style"
          side={
            <button
              type="button"
              className="pill-button"
              disabled={locked || [...lit.values()].every((own) => own === style)}
              onClick={() => put(new Map([...lit].map(([name]) => [name, style])))}
            >
              Give it to all of them
            </button>
          }
        >
          <div className="options two-wide" role="radiogroup" aria-label="Style">
            {STYLES.map((item) => (
              // biome-ignore lint/a11y/useSemanticElements: a choice drawn as a card.
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={style === item}
                disabled={locked}
                onClick={() => setStyle(item)}
              >
                {STYLE_NAMES[item]}
              </button>
            ))}
          </div>
          <p className="meta">
            A light you click gets this style. Click it again and the clip leaves it alone.{" "}
            {lit.size} of {LIGHTS.length} chosen.
          </p>
        </Field>
      )}
    </>
  );
}
