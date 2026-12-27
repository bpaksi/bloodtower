"use client";

// The foe layer of a picture (#1435): where a foe stands, how large, its shadow and its light. The foe
// and the room on the TV are only for looking, and are never part of the beat.
import { type FoeSlot, foeShadowSchema, type StackLayer } from "@dark-tower/pack-core";
import type { PreviewGroup } from "../../../lib/foe-preview.ts";
import type { FoeChange } from "../../../lib/timeline-edit.ts";
import { Field, Slide, Two } from "../fields.tsx";

const USUAL_SHADOW = foeShadowSchema.parse({});

export type FoePanelProps = {
  slot: FoeSlot;
  pictureName: string;
  layers: readonly StackLayer[];
  locked: boolean;
  /** The foe is being moved on the TV. */
  aiming: boolean;
  setAim: (on: boolean) => void;
  foes: readonly PreviewGroup[];
  /** Who the TV shows. Null for nobody. */
  foe: string | null;
  setFoe: (id: string | null) => void;
  rooms: readonly PreviewGroup[];
  /** The room the TV shows in place of the beat's own picture. */
  room: string | undefined;
  setRoom: (id: string | undefined) => void;
  apply: (change: FoeChange, tag?: string) => void;
  onRemove: () => void;
};

function Look(props: {
  label: string;
  none: string;
  value: string;
  groups: readonly PreviewGroup[];
  set: (id: string) => void;
}) {
  return (
    <Field title={props.label}>
      <select
        aria-label={props.label}
        value={props.value}
        onChange={(event) => props.set(event.target.value)}
      >
        <option value="">{props.none}</option>
        {props.groups.map(({ label, choices }) => (
          <optgroup key={label} label={label}>
            {choices.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </Field>
  );
}

export function FoePanel(props: FoePanelProps) {
  const { slot, layers, locked, aiming, apply } = props;
  const { anchor, tint } = slot;
  const shadow = slot.shadow ?? USUAL_SHADOW;
  const slide = (
    name: string,
    value: number,
    [low, high]: readonly [number, number],
    change: (value: number) => FoeChange,
  ) => (
    <Slide
      name={name}
      value={value}
      low={low}
      high={high}
      step={0.01}
      off={locked}
      onChange={(next, tag) => apply(change(next), tag)}
    />
  );
  return (
    <>
      <p className="meta">
        The game stands the foe of the fight in “{props.pictureName}”, as it is set here.
      </p>
      <Look
        label="Foe on the TV"
        none="Nobody"
        value={props.foe ?? ""}
        groups={props.foes}
        set={(id) => props.setFoe(id === "" ? null : id)}
      />
      <Look
        label="Room on the TV"
        none="This beat's own picture"
        value={props.room ?? ""}
        groups={props.rooms}
        set={(id) => props.setRoom(id === "" ? undefined : id)}
      />
      <p className="meta">
        {props.room === undefined
          ? "These two are only for looking. They change nothing in the beat."
          : "The TV shows another room. The beat keeps its own picture, and its effects are left out here."}
      </p>
      <Field
        title="Place"
        side={
          <button
            type="button"
            className="pill-button"
            aria-pressed={aiming}
            disabled={locked}
            onClick={() => props.setAim(!aiming)}
          >
            {aiming ? "Done" : "Move it on the TV"}
          </button>
        }
      >
        <p className="meta">
          Where its feet are.{aiming && " The picture holds still while you move it."}
        </p>
      </Field>
      {slide("From the left", anchor.x, [0, 1], (x) => ({ anchor: { ...anchor, x } }))}
      {slide("From the top", anchor.y, [0, 1], (y) => ({ anchor: { ...anchor, y } }))}
      {slide("Height", slot.scale, [0.05, 3], (scale) => ({ scale }))}
      {layers.length > 1 && (
        <Field title="In front of">
          <select
            aria-label="In front of"
            value={slot.over ?? ""}
            disabled={locked}
            onChange={(event) =>
              apply({ over: event.target.value === "" ? undefined : Number(event.target.value) })
            }
          >
            <option value="">Everything</option>
            {layers.slice(0, -1).map((layer, at) => (
              <option key={layer.file} value={at}>
                {layer.name}
              </option>
            ))}
            {slot.over !== undefined && slot.over >= layers.length - 1 && (
              <option value={slot.over}>{layers[slot.over]?.name ?? "An image it has not"}</option>
            )}
          </select>
          <p className="meta">What is nearer hides it.</p>
        </Field>
      )}
      {layers.length <= 1 && slot.over !== undefined && (
        <p className="beat-saves">
          <button
            type="button"
            className="pill-button"
            disabled={locked}
            onClick={() => apply({ over: undefined })}
          >
            Put it in front of the whole picture
          </button>
        </p>
      )}
      <Field
        title="Shadow"
        side={
          slot.shadow && (
            <button
              type="button"
              className="pill-button"
              disabled={locked}
              onClick={() => apply({ shadow: undefined })}
            >
              The usual one
            </button>
          )
        }
      >
        <p className="meta">
          {shadow.opacity === 0
            ? "It has none."
            : slot.shadow
              ? "On the ground at its feet, set for this picture."
              : "The usual one, on the ground at its feet."}
        </p>
      </Field>
      {slide("Shadow strength", shadow.opacity, [0, 1], (opacity) => ({ shadow: { opacity } }))}
      {slide("Shadow width", shadow.width, [0.01, 1], (width) => ({ shadow: { width } }))}
      {slide("Shadow height", shadow.height, [0.01, 1], (height) => ({ shadow: { height } }))}
      {slide("Shadow softness", shadow.blur, [0, 1], (blur) => ({ shadow: { blur } }))}
      {slide("Shadow below its feet", shadow.offsetY, [-0.2, 0.2], (offsetY) => ({
        shadow: { offsetY },
      }))}
      <Field
        title="Light of the room"
        side={
          <Two
            label="Light of the room"
            on={tint !== undefined}
            yes="On it"
            no="None"
            off={locked}
            set={(on) => apply({ tint: on ? {} : undefined })}
          />
        }
      >
        <p className="meta">A colour laid over the foe, so it belongs in the picture.</p>
      </Field>
      {tint && (
        <>
          <Field
            title="Colour"
            side={
              <span className="colour">
                <input
                  type="color"
                  aria-label="Colour of the light"
                  value={tint.color}
                  disabled={locked}
                  onChange={(event) => apply({ tint: { color: event.target.value } }, "foe colour")}
                />
              </span>
            }
          />
          {slide("Colour strength", tint.strength, [0, 1], (strength) => ({ tint: { strength } }))}
          {slide("Brightness", tint.brightness, [0.2, 2], (brightness) => ({
            tint: { brightness },
          }))}
          {slide("Contrast", tint.contrast, [0.2, 2], (contrast) => ({ tint: { contrast } }))}
        </>
      )}
      <p className="desk-field">
        <button type="button" className="pill-button" disabled={locked} onClick={props.onRemove}>
          Take the foe layer off
        </button>
      </p>
    </>
  );
}
