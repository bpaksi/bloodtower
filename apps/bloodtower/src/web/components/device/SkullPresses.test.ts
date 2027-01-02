import type { DeviceView } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type FallenPick, FallenPicker } from "./FallenPicker.tsx";
import { SkullPresses } from "./SkullPresses.tsx";

type OfferedAction = DeviceView["actions"][number];

const action = (promptId: string, label: string): OfferedAction => ({
  promptId,
  actionId: "record",
  label,
  open: true,
});

describe("SkullPresses guidance and consequences (#1511)", () => {
  it("explains when to use Already dropped while waiting for a drop", () => {
    const html = renderToStaticMarkup(
      createElement(SkullPresses, {
        actions: [action("skull-in--1", "Already dropped")],
        line: "The Tower is ready for a skull. Drop it to end the day.",
        fell: false,
        live: true,
        onAct: () => {},
        onFell: () => {},
      }),
    );
    expect(html).toContain("Already dropped");
    expect(html).toContain("Only tap Already dropped if the Tower missed a skull");
    expect(html).not.toContain("data-skull-consequences");
  });

  it("explains optional correction consequences without falsely claiming an automatic countdown", () => {
    const html = renderToStaticMarkup(
      createElement(SkullPresses, {
        actions: [action("skull-undo--1", "Not a skull")],
        line: null,
        fell: true,
        live: true,
        onAct: () => {},
        onFell: () => {},
      }),
    );
    expect(html).not.toContain("data-skull-guidance");
    expect(html).not.toContain("play continues automatically");
    expect(html).toContain("Corrections only — skip these if skulls were placed normally");
    expect(html).toContain("Not a skull");
    expect(html).toContain("A building fell");
    expect(html).toContain("Not a skull undoes the last count and asks for the drop again");
    expect(html).toContain(
      "A building fell permanently destroys a building that took its 4th skull",
    );
  });

  it("distinguishes extra-count undo from due-skull undo so it does not promise a new drop request", () => {
    const html = renderToStaticMarkup(
      createElement(SkullPresses, {
        actions: [
          action("skull-back--2", "It’s back in the reserve"),
          action("skull-stuck--2", "It’s stuck"),
          action("skull-undo--2", "Not a skull"),
        ],
        line: "That is a skull too many. Where is it now?",
        fell: true,
        live: true,
        onAct: () => {},
        onFell: () => {},
      }),
    );
    expect(html).toContain("Not a skull clears an extra count (no new drop is asked)");
    expect(html).not.toContain("asks for the drop again");
    expect(html).toContain(
      "A building fell permanently destroys a building that took its 4th skull",
    );
  });
});

describe("FallenPicker consequence note (#1511)", () => {
  const pick: FallenPick = {
    kingdoms: [
      {
        id: "N",
        label: "North",
        buildings: [{ name: "Egan’s End", promptId: "skull-fell--1--N-egans-end" }],
      },
    ],
  };

  it("makes the permanent consequence explicit and reassures Back when nothing fell", () => {
    const html = renderToStaticMarkup(
      createElement(FallenPicker, {
        pick,
        live: true,
        onAct: () => {},
        onClose: () => {},
      }),
    );
    expect(html).toContain("data-fallen-note");
    expect(html).toContain("4th skull");
    expect(html).toContain("Tap Back if no building fell");
    expect(html).toContain("data-fallen-back");
  });
});
