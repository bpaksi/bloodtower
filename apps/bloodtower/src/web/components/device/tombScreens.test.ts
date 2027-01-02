import { type DeviceView, type TombScene, tombSceneSchema } from "bloodtower-protocols";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { foePainting } from "../board/FoePanel.tsx";
import { TOMB_COPY, TombBoard } from "../board/TombBoard.tsx";
import { TombPicker } from "./TombPicker.tsx";

/** C4/12 EV-05: the screens are laid out as the approved mockup draws them. */

const tomb = (over: Partial<TombScene> = {}): TombScene =>
  tombSceneSchema.parse({
    questId: "keep",
    groupId: "g1",
    heroIds: ["hero-a"],
    view: "corridors",
    roomsFound: 3,
    discovery: null,
    advantage: 2,
    rooms: [{ number: 1, x: 0, y: 3, current: true, doors: ["north"] }],
    exit: { x: 3, y: 0, current: false },
    corridors: (["left", "ahead", "right"] as const).map((direction) => ({
      direction,
      open: direction !== "right",
      listened: false,
      heard: null,
      listen: null,
      bold: null,
      guard: null,
    })),
    leave: null,
    heard: null,
    trap: null,
    signet: null,
    ...over,
  });

const view = {
  screen: "play",
  heroes: [{ id: "hero-a" }],
  actions: [],
} as unknown as DeviceView;

const pad = (scene: TombScene) =>
  renderToStaticMarkup(
    createElement(TombPicker, { view, tomb: scene, live: true, onAct: () => undefined }),
  );

const board = (scene: TombScene) =>
  renderToStaticMarkup(createElement(TombBoard, { tomb: scene, battle: null }));

const pit = (): TombScene =>
  tomb({
    view: "trap",
    trap: {
      kind: "pit",
      stance: "bold",
      loss: 4,
      heroes: [],
      victims: [{ heroId: "hero-a", name: "Hero A", promptId: "p" }],
      wait: null,
    },
  } as Partial<TombScene>);

const headOf = (markup: string) => ({
  label: /data-fight-label="">([^<]*)</.exec(markup)?.[1],
  title: /data-tomb-title="">([^<]*)</.exec(markup)?.[1],
  mark: markup.includes('aria-label="The Tower"'),
});

describe("the Tomb's iPad head (shared with the fight screens)", () => {
  it("names the screen, draws the tower and titles the corridors", () => {
    expect(headOf(pad(tomb()))).toEqual({ label: "The Tomb", title: "Choose a way", mark: true });
  });

  it("is headed Trap over the Pit pick", () => {
    expect(headOf(pad(pit()))).toEqual({
      label: "Trap",
      title: "Who takes the fall?",
      mark: true,
    });
  });

  it("explains only the presses on offer, and Leave (#1191)", () => {
    const notes = [TOMB_COPY.listenNote, TOMB_COPY.boldNote, TOMB_COPY.guardNote];
    const shown = (scene: TombScene) => notes.filter((note) => pad(scene).includes(note));
    expect(shown(tomb())).toEqual([]);
    const offered = tomb();
    const ahead = offered.corridors.find((corridor) => corridor.direction === "ahead");
    if (!ahead) throw new Error("Expected a corridor ahead.");
    Object.assign(ahead, { listen: "p-listen", bold: "p-bold", guard: "p-guard" });
    expect(shown(offered)).toEqual(notes);
    Object.assign(ahead, { listen: null, bold: null, listened: true });
    expect(shown(offered)).toEqual([TOMB_COPY.guardNote]);
  });

  it("draws a wall as a greyed row with its side and the word", () => {
    expect(pad(tomb())).toMatch(
      /class="bt-tomb-wall"[^>]*data-corridor="right"[^>]*><p class="bt-tomb-wall__side">Right<\/p><p[^>]*data-tomb-wall="">wall</,
    );
  });
});

describe("#1406: the trap's lines say what the stance really costs", () => {
  const sprung = (kind: "pit" | "falling-rocks", stance: "bold" | "on-guard", loss: number) =>
    tomb({
      view: "trap",
      trap: {
        kind,
        stance,
        loss,
        heroes: [],
        victims: kind === "pit" ? [{ heroId: "hero-a", name: "Hero A", promptId: "p" }] : [],
        wait: null,
      },
    });

  it.each([
    ["pit", "bold", 4, "lose 4 hit points."],
    ["pit", "on-guard", 2, "lose 2 hit points."],
    ["falling-rocks", "bold", 2, "loses 2 hit points."],
    ["falling-rocks", "on-guard", 1, "loses 1 hit point."],
  ] as const)("%s %s on the TV and the iPad", (kind, stance, loss, words) => {
    expect(board(sprung(kind, stance, loss))).toContain(words);
    expect(pad(sprung(kind, stance, loss))).toContain(words);
  });
});

describe("the Tomb's scene on the wire", () => {
  it("#1406, #1408: requires the trap's stance and loss and each corridor's clue", () => {
    const { corridors } = tomb();
    const old = corridors.map(({ heard: _heard, ...corridor }) => corridor);
    expect(tombSceneSchema.safeParse({ ...tomb(), corridors: old }).success).toBe(false);
    const trap = { kind: "pit", heroes: [], victims: [], wait: null };
    expect(tombSceneSchema.safeParse({ ...tomb(), view: "trap", trap }).success).toBe(false);
  });
});

describe("#1408: a listened corridor", () => {
  const listened = () => {
    const scene = tomb();
    const [left, ahead] = scene.corridors;
    if (!left || !ahead) throw new Error("Expected two corridors.");
    Object.assign(left, { listened: true, heard: "snd.listen-trap", listen: "p-left" });
    Object.assign(ahead, { listened: true, heard: "snd.listen-battle", guard: "p-guard" });
    scene.heard = { direction: "ahead", sound: "snd.listen-battle", serial: 2 };
    return scene;
  };

  it("offers Listen again on the iPad, with Bold still struck out", () => {
    const markup = renderToStaticMarkup(
      createElement(TombPicker, {
        view: {
          ...view,
          actions: [{ promptId: "p-left", actionId: "tomb", open: true }],
        } as unknown as DeviceView,
        tomb: listened(),
        live: true,
        onAct: () => undefined,
      }),
    );
    expect(markup).toContain(`>${TOMB_COPY.listenAgain}</button>`);
    expect(markup).toContain(`<s>${TOMB_COPY.bold}</s>`);
  });

  it("captions each heard door on the TV; a page that loads on them shows them at once", () => {
    const markup = board(listened());
    const doors = [...markup.matchAll(/data-heard-door="([a-z]+)"[^>]*>([^<]*)</g)];
    expect(doors.map((row) => [row[1], row[2]])).toEqual([
      ["left", TOMB_COPY.heard["snd.listen-trap"]],
      ["ahead", TOMB_COPY.heard["snd.listen-battle"]],
    ]);
  });

  it("keeps every caption within the caption length", () => {
    for (const caption of Object.values(TOMB_COPY.heard)) {
      expect([...caption].length).toBeLessThanOrEqual(120);
    }
  });
});

describe("the Tomb's board page", () => {
  it("fills the frame with the room, names the open ways and keeps the plan beside it (#1191)", () => {
    const markup = board(tomb());
    expect(markup).not.toContain("Map, 4×4");
    expect(markup).not.toContain(">View<");
    expect(markup).toContain("data-tomb-map");
    const named = [...markup.matchAll(/bt-tomb-bay__name">([^<]*)</g)].map((row) => row[1]);
    const open = tomb().corridors.filter((corridor) => corridor.open);
    expect(named).toEqual(open.map(({ direction }) => TOMB_COPY.direction[direction]));
  });

  it("states the rooms, the Advantage and the corridor in one line along the foot", () => {
    const line = /<p class="bt-tomb-state">(.*?)<\/p>/.exec(board(tomb()))?.[1] ?? "";
    expect(line.replace(/<[^>]*>/g, "")).toBe(
      "The Tomb. Rooms found: 3. Undead Advantage: 2. A cold corridor. Two doors wait.",
    );
  });
});

describe("#1383: a Tomb with its pack's own words", () => {
  const skin = {
    title: "The Keep Below",
    descent: "Steps go down under the gate.",
    threshold: "Behind the door, something stands up.",
    exit: "The way out is open.",
    item: "You take the ring from a skeletal hand.",
  };
  const lineOf = (scene: TombScene, key: string) =>
    new RegExp(`data-tomb-line="${key}">(.*?)</(?:p|span)>`)
      .exec(board(scene))?.[1]
      ?.replace(/<[^>]*>/g, "");
  const left = (item: string) => ({ item, picks: [] }) as unknown as TombScene["signet"];

  it("shows them on the TV, the title ending as a sentence", () => {
    expect(lineOf(tomb({ skin, roomsFound: 1 }), "title")).toBe("The Keep Below. Rooms found: 1.");
    expect(lineOf(tomb({ skin, roomsFound: 1 }), "descent")).toBe(skin.descent);
    expect(lineOf(tomb({ skin, roomsFound: 2 }), "descent")).toBeUndefined();
    expect(lineOf(tomb({ skin, view: "threshold" }), "threshold")).toBe(skin.threshold);
    expect(lineOf(tomb({ skin, view: "exit" }), "exit")).toBe(skin.exit);
    expect(lineOf(tomb({ skin, view: "signet", signet: left("signet") }), "signet")).toBe(
      skin.item,
    );
    expect(lineOf(tomb({ skin: { title: "Is it empty?" } }), "title")).toMatch(/^Is it empty\? R/);
  });

  it("falls back to the game's words with no skin, as in an old save", () => {
    expect(lineOf(tomb(), "title")).toBe("The Tomb. Rooms found: 3.");
    expect(lineOf(tomb({ roomsFound: 1 }), "descent")).toBeUndefined();
    expect(lineOf(tomb({ view: "exit" }), "exit")).toBe(TOMB_COPY.exit);
    expect(lineOf(tomb({ view: "signet", signet: left("signet") }), "signet")).toBe(
      TOMB_COPY.signet.replace("'", "&#x27;"),
    );
  });

  it("never says the Signet's line over another item", () => {
    const markup = board(tomb({ view: "signet", signet: left("quartermaster-lantern") }));
    expect(markup).toContain("The Quartermaster&#x27;s Lantern");
    expect(markup).not.toContain('data-tomb-line="signet"');
  });

  it("asks on the iPad who takes the item the guardian left", () => {
    const title = (item: string) => headOf(pad(tomb({ view: "signet", signet: left(item) }))).title;
    expect(title("signet")).toBe("Who takes the Signet?");
    expect(title("quartermaster-lantern")).toBe("Who takes the Quartermaster&#x27;s Lantern?");
    expect(title("not-listed")).toBe("Who takes it?");
  });

  it("keeps Bold on the iPad after a Listen for the Lantern, and says so", () => {
    const scene = (kept: boolean) => {
      const next = tomb(kept ? { boldKept: true } : {});
      Object.assign(next.corridors[0] ?? {}, {
        listened: true,
        listen: "p-listen",
        bold: kept ? "p-bold" : null,
        guard: "p-guard",
      });
      return next;
    };
    const actions = ["p-listen", "p-bold", "p-guard"].map((promptId) => ({
      promptId,
      actionId: "tomb",
      open: true,
    }));
    const show = (kept: boolean) =>
      renderToStaticMarkup(
        createElement(TombPicker, {
          view: { ...view, actions } as unknown as DeviceView,
          tomb: scene(kept),
          live: true,
          onAct: () => undefined,
        }),
      );
    const lit = show(true);
    expect(lit).toContain('data-tomb-press="bold"');
    expect(lit).not.toContain("<s>");
    expect(lit).toContain(TOMB_COPY.listenKeptNote.replace("'", "&#x27;"));
    expect(lit).toContain(TOMB_COPY.boldNote);
    const dark = show(false);
    expect(dark).not.toContain('data-tomb-press="bold"');
    expect(dark).toContain(`<s>${TOMB_COPY.bold}</s>`);
    expect(dark).toContain(TOMB_COPY.listenNote);
    expect(dark).not.toContain(TOMB_COPY.boldNote);
  });

  it("shows the Quartermaster in his own painting at the levels he fights at", () => {
    for (const level of [2, 3]) {
      const foe = { level, guardianOf: "grain-cache" } as Parameters<typeof foePainting>[0];
      expect(foePainting(foe)).toEqual({
        key: "guardian-grain-cache",
        file: "painting.grain-cache.webp",
      });
    }
  });
});

describe("the skull The Sunken Grain Cache takes off a building (#1477)", () => {
  const asked = (aside: number) =>
    tomb({ view: "skull", skull: { building: "Egan’s End", aside, yes: "p-yes", no: "p-no" } });
  const lines = (aside: number) =>
    [...board(asked(aside)).matchAll(/data-tomb-line="(skull[a-z-]*)">([^<]*)</g)].map(
      ([, key, words]) => [key, words],
    );
  const answer = ["skull-answer", "Answer on the iPad."];

  it("is asked on the TV, with the skulls that go back anyway named first", () => {
    expect(lines(0)).toEqual([["skull", "Is there a skull on Egan’s End?"], answer]);
    expect(lines(1)).toEqual([
      ["skull-aside", "1 skull is one too many and goes back to the reserve. Leave it out."],
      ["skull", "Is there another skull on Egan’s End?"],
      answer,
    ]);
    expect(lines(2)[0]).toEqual([
      "skull-aside",
      "2 skulls are too many and go back to the reserve. Leave them out.",
    ]);
  });

  it("is answered on the iPad with Yes or No, under the same words", () => {
    const actions = ["p-yes", "p-no"].map((promptId) => ({ promptId, actionId: "tomb" }));
    const markup = (aside: number) =>
      renderToStaticMarkup(
        createElement(TombPicker, {
          view: { ...view, actions } as unknown as DeviceView,
          tomb: asked(aside),
          live: true,
          onAct: () => undefined,
        }),
      );
    expect(headOf(markup(0)).title).toBe("Is there a skull on Egan’s End?");
    expect(markup(0)).not.toContain("data-tomb-skull-aside");
    expect(headOf(markup(1)).title).toBe("Is there another skull on Egan’s End?");
    expect(markup(1)).toContain("goes back to the reserve. Leave it out.");
    const presses = [...markup(0).matchAll(/data-tomb-press="(skull-[a-z]+)"/g)].map(
      (row) => row[1],
    );
    expect(presses).toEqual(["skull-yes", "skull-no"]);
  });
});

describe("#1434: dead-end backtrack on the iPad and discovery on the TV", () => {
  const deadEnd = (discovery: string | null = null) =>
    tomb({
      discovery,
      corridors: (["left", "ahead", "right"] as const).map((direction) => ({
        direction,
        open: false,
        listened: false,
        heard: null,
        listen: null,
        bold: null,
        guard: null,
      })),
      leave: "tomb--g1--4--leave",
    });

  it("shows Back to the last fork alongside Leave on the iPad when offered", () => {
    const actions = [
      { promptId: "tomb--g1--4--back", actionId: "tomb", open: true },
      { promptId: "tomb--g1--4--leave", actionId: "tomb", open: true },
    ];
    const markup = renderToStaticMarkup(
      createElement(TombPicker, {
        view: { ...view, actions } as unknown as DeviceView,
        tomb: deadEnd(),
        live: true,
        onAct: () => undefined,
      }),
    );
    expect(markup).toContain('data-tomb-press="back"');
    expect(markup).toContain(`>${TOMB_COPY.back}</button>`);
    expect(markup).toContain(TOMB_COPY.backNote);
    expect(markup).toContain('data-tomb-press="leave"');
  });

  it("omits Back on the iPad when not offered", () => {
    const actions = [{ promptId: "tomb--g1--4--leave", actionId: "tomb", open: true }];
    const markup = renderToStaticMarkup(
      createElement(TombPicker, {
        view: { ...view, actions } as unknown as DeviceView,
        tomb: deadEnd(),
        live: true,
        onAct: () => undefined,
      }),
    );
    expect(markup).not.toContain('data-tomb-press="back"');
    expect(markup).toContain('data-tomb-press="leave"');
  });

  it("shows the dead-end corridor line and optional discovery caption on the TV", () => {
    const markup = board(deadEnd("An iron key lies shattered in the dust."));
    expect(markup).toContain("A cold corridor. No door leads on.");
    expect(markup).toContain('data-tomb-line="discovery">An iron key lies shattered in the dust.');
  });
});
