// @vitest-environment jsdom
// The workspace shell (issues #1046, #1244): the wall, the list with its game buckets, an open piece
// with its stage and inspector, and the Studio drawer behind Missing (N).
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Suspense, startTransition, use, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyAuthoring } from "../lib/authoring.ts";
import { type BeatGroup, beatsOf } from "../lib/beats.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { wallOf } from "../lib/names.ts";
import { buildRows } from "../lib/rows.ts";
import { Foundry } from "./Foundry.tsx";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
// Publish asks the server for itself: Publish.test.tsx, and publish.spec.ts in the browser.
vi.mock("./Publish.tsx", () => ({ Publish: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const pack = basePackJson();
const base = sourceBasePackSchema.parse({
  ...pack,
  assets: {
    ...pack.assets,
    "por.sage": { type: "atomic", kind: "portrait" },
    "foe.troll": { type: "atomic", kind: "image", file: "img/troll.png" },
    "item.signet": { type: "atomic", kind: "image", file: "img/signet.png" },
  },
}) as SourceBasePack;
const rows = buildRows({ mode: "base", base });

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ available: false, url: "x", reason: "off" })),
  );
});
afterEach(() => {
  cleanup();
  // The place is kept in the address.
  history.replaceState(null, "", "/");
  router.refresh.mockReset();
  vi.unstubAllGlobals();
});

const foundry = ({
  initialRow = null as string | null,
  packId = "base",
  packRows = rows,
  listed = true,
  beats = [] as BeatGroup[],
} = {}) => (
  <Foundry
    packs={[{ id: "base", kind: "base", name: "Base", dir: "/packs/base", error: null }]}
    mode="base"
    packId={packId}
    packName="Base"
    baseId="base"
    wall={wallOf({ rows: packRows, pack: base, base, story: false })}
    beats={beats}
    unused={wallOf({ rows: packRows, pack: base, base, story: false }).slice(0, 1)}
    played={new Set()}
    packStyle={{ text: "", from: null }}
    listed={listed}
    rows={packRows}
    packsDir="/packs/out"
    initialRow={initialRow}
    detailed
    authoring={emptyAuthoring()}
    baseAuthoring={emptyAuthoring()}
    autoCompile
  />
);
const shell = (initialRow: string | null = null) => render(foundry({ initialRow }));

const views = () => within(screen.getByRole("tablist", { name: "Views" }));
const selectedView = () => views().getByRole("tab", { selected: true }).getAttribute("aria-label");

describe("Foundry shell", () => {
  it("lists the game buckets in order, then All Assets", () => {
    shell();
    expect(
      views()
        .getAllByRole("tab")
        .map((tab) => tab.getAttribute("aria-label")),
    ).toEqual([
      "Beats & Scenes",
      "Characters & NPCs",
      "Foes & Bosses",
      "Locations",
      "Items & Relics",
      "Audio & Tower",
      "All Assets",
    ]);
    expect(selectedView()).toBe("All Assets");
  });

  it("shows a bucket's items in the sidebar list", () => {
    shell();
    fireEvent.click(views().getByRole("tab", { name: "Items & Relics" }));
    const list = screen.getByRole("table", { name: "Items & Relics" });
    expect(within(list).getByText("item.signet")).toBeTruthy();
    expect(within(list).queryByText("foe.troll")).toBeNull();
    expect(screen.queryByRole("table", { name: "Beats" })).toBeNull();
  });

  it("lists scenes and quests under the beats", () => {
    shell();
    fireEvent.click(views().getByRole("tab", { name: "Beats & Scenes" }));
    expect(screen.getByRole("table", { name: "Beats" })).toBeTruthy();
    const scenes = screen.getByRole("table", { name: "Quests & scenes" });
    expect(within(scenes).getByText("q-tomb")).toBeTruthy();
  });

  it("opens the row in the URL, with its editor and stage", () => {
    shell("assets:foe.troll");
    expect(screen.getByRole("complementary", { name: "Editor: foe.troll" })).toBeTruthy();
    const stage = screen.getByRole("main", { name: "Center Stage" });
    expect(within(stage).getByRole("heading", { name: "foe.troll" })).toBeTruthy();
  });

  it("keeps the list as it was left while a piece is open", () => {
    shell();
    fireEvent.click(views().getByRole("tab", { name: "Foes & Bosses" }));
    fireEvent.click(within(screen.getByRole("table")).getByText("foe.troll"));
    expect(screen.queryByRole("tablist", { name: "Views" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    fireEvent.click(screen.getByRole("button", { name: "The list" }));
    expect(selectedView()).toBe("Foes & Bosses");
  });

  it("opens a piece no beat plays on the desk, with its editor one step behind it", () => {
    shell();
    fireEvent.click(within(screen.getByRole("table")).getByText("foe.troll"));
    expect(screen.getByRole("heading", { level: 1, name: "Troll" })).toBeTruthy();
    expect(screen.getByRole("main", { name: "Troll" })).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: /^Editor/ })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByRole("complementary", { name: "Editor: foe.troll" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close editor" }));
    expect(screen.getByRole("main", { name: "Troll" })).toBeTruthy();
  });

  it("opens on the wall, with the release check in the list behind its menu", () => {
    render(foundry({ listed: false }));
    expect(screen.getByRole("main", { name: "Wall" })).toBeTruthy();
    fireEvent.click(screen.getByText("More"));
    fireEvent.click(screen.getByRole("button", { name: "All pieces as a list" }));
    expect(screen.getByRole("region", { name: "Release" }).textContent).toMatch(/Release check/);
    fireEvent.click(screen.getByRole("button", { name: "All pieces" }));
    expect(screen.getByRole("main", { name: "Wall" })).toBeTruthy();
  });

  it("opens a pack to its beats, and a beat and what no beat uses from there", () => {
    const bindings = [
      { id: "calm", beat: "ambient.idle", scope: {}, refs: ["hall-chain"] },
      { id: "month", beat: "month.start", scope: {}, refs: ["foe.troll"] },
    ];
    const beats = beatsOf({ rows, bindings, pack: base, base });
    render(foundry({ listed: false, beats }));
    const main = within(screen.getByRole("main", { name: "All beats" }));
    const cards = main.getAllByRole("button").filter((el) => el.className === "beat-card");
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.textContent).join(" ")).not.toMatch(/calm|month\.start/);
    fireEvent.click(main.getByRole("button", { name: "Show them" }));
    expect(main.getAllByRole("button").some((el) => el.className.startsWith("tile"))).toBe(true);
    fireEvent.click(main.getByRole("button", { name: "See every piece" }));
    expect(screen.getByRole("main", { name: "Wall" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All beats" }));
    expect(screen.getByRole("main", { name: "All beats" })).toBeTruthy();
  });

  it("says what the pack is missing and opens the Studio drawer from it", async () => {
    shell();
    expect(screen.queryByRole("dialog", { name: "Studio" })).toBeNull();
    const missing = screen.getByRole("button", { name: /^Missing \(\d+\)$/ });
    // guard (no portrait), por.sage, gate-sfx, the empty pool and the quest with no scene.
    expect(missing.textContent).toBe("Missing (5)");
    fireEvent.click(missing);
    const drawer = within(screen.getByRole("dialog", { name: "Studio" }));
    expect(drawer.getByRole("button", { name: "Needs" })).toBeTruthy();
    expect(drawer.getByLabelText("Add files")).toBeTruthy();
    expect(drawer.getByRole("textbox", { name: "Art direction" })).toBeTruthy();
    expect(drawer.getByText("Drop in")).toBeTruthy();
    fireEvent.click(drawer.getByRole("button", { name: "Close Studio" }));
    expect(screen.queryByRole("dialog", { name: "Studio" })).toBeNull();
  });

  it("closes the drawer on Escape and gives focus back to Missing", async () => {
    shell();
    const missing = screen.getByRole("button", { name: /^Missing/ });
    fireEvent.click(missing);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Studio" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Studio" })).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(missing));
  });

  it("shows quiet compile status in the top bar", async () => {
    shell();
    const bar = within(screen.getByRole("toolbar", { name: "Pack tools" }));
    expect(bar.getByText("Compile on save: on")).toBeTruthy();
  });
});

const report = { ok: true, packId: "base", errors: [], warnings: [], copied: 0, removed: 0 };
const notBuilt = { error: { code: "GF_COMPILE", message: "no compiler" } };

/** Answer each API path. */
const api = (routes: Record<string, () => Response>) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      (routes[url] ?? (() => Response.json({ available: false, url: "x", reason: "off" })))(),
    ),
  );

const pill = () =>
  within(screen.getByRole("toolbar", { name: "Pack tools" })).getByText(
    /^(Compile(:| on save)|Preview updated)/,
  ).textContent;
const clickCompile = () => fireEvent.click(screen.getByRole("button", { name: "Compile" }));
const compiled = () => vi.waitFor(() => expect(pill()).toBe("Preview updated"));

describe("Foundry compile status", () => {
  it("drops the last pack's result when the pack changes", async () => {
    api({ "/api/compile": () => Response.json(report) });
    const { rerender } = shell();
    clickCompile();
    await compiled();
    rerender(foundry({ packId: "other" }));
    expect(pill()).toBe("Compile on save: on");
    expect(screen.queryByRole("region", { name: "Compile report" })).toBeNull();
  });

  it("says a Compile that could not run did not, not what the one before did", async () => {
    let calls = 0;
    api({
      "/api/compile": () =>
        calls++ === 0 ? Response.json(report) : Response.json(notBuilt, { status: 500 }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    shell();
    clickCompile();
    await compiled();
    clickCompile();
    await vi.waitFor(() => expect(pill()).toBe("Compile: did not run (GF_COMPILE)"));
    expect(screen.queryByRole("region", { name: "Compile report" })).toBeNull();
  });

  it("drops the old report when the compile on save cannot run", async () => {
    api({
      "/api/compile": () => Response.json(report),
      "/api/authoring": () =>
        Response.json({ ok: true, compile: { status: "error", ...notBuilt } }),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    shell();
    clickCompile();
    await compiled();
    fireEvent.click(screen.getByRole("button", { name: /^Missing/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Art direction" }), {
      target: { value: "ink" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save art direction" }));
    await vi.waitFor(() => expect(pill()).toBe("Compile: did not run (GF_COMPILE)"));
    expect(screen.queryByRole("region", { name: "Compile report" })).toBeNull();
  });
});

it("says that the flags could not be read when a version is turned off, alone, with others, and beside a failed compile", async () => {
  const flags = "Saved, but the flags from play could not be read first.";
  let compile: object = { status: "off" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/authoring" || url === "/api/entry"
        ? Response.json({ ok: true, compile, ...(url === "/api/authoring" ? { flags } : {}) })
        : Response.json({ available: false, url: "x", reason: "off" }),
    ),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  const off = async (more: (press: () => void) => void = () => {}) => {
    shell("assets:greetings");
    const press = () =>
      fireEvent.click(screen.getAllByRole("button", { name: "Disable" })[0] as HTMLElement);
    press();
    more(press);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    const said = screen.getAllByRole("alert").map((item) => item.textContent ?? "");
    cleanup();
    return said.join(" ");
  };
  expect(await off()).toContain(flags);
  const move = () => {
    fireEvent.click(screen.getAllByRole("button", { name: / down$/ })[0] as HTMLElement);
  };
  expect(await off(move)).toContain(flags);
  // Both versions, so the save is two writes.
  expect(await off((press) => press())).toContain(flags);
  compile = { status: "error", error: { code: "GF_COMPILE", message: "No room." } };
  const both = await off();
  expect(both).toContain("No room.");
  expect(both).toContain(flags);
});

it("resumes only existing rows from this pack, asking for nothing but GameFoundry's status and the flags", async () => {
  localStorage.setItem("artdesign.resume.base", "assets:foe.troll");
  const { rerender } = render(foundry({ listed: false }));
  expect(await screen.findByRole("button", { name: /Resume · Troll/ })).toBeTruthy();
  localStorage.setItem("artdesign.resume.other", "assets:removed");
  rerender(foundry({ packId: "other", listed: false }));
  expect(screen.queryByText(/Resume ·/)).toBeNull();
  for (const [url] of vi.mocked(fetch).mock.calls)
    expect(url).toMatch(/^\/api\/(gamefoundry$|flags\?pack=)/);
  localStorage.clear();
});

let deliver: (next: typeof rows) => void;

/** The page as Next serves it: `router.refresh()` keeps the old rows up until the new ones arrive. */
function Page({ initialRow }: { initialRow: string }) {
  const [source, setSource] = useState<Promise<typeof rows> | null>(null);
  router.refresh.mockImplementation(() => {
    const next = new Promise<typeof rows>((resolve) => {
      deliver = resolve;
    });
    startTransition(() => setSource(next));
  });
  return foundry({ initialRow, packRows: source === null ? rows : use(source) });
}

it("stays busy after a save until the saved rows arrive, so leaving asks nothing", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ ok: true, compile: { status: "off" } })),
  );
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  render(
    <Suspense>
      <Page initialRow="characters:sage" />
    </Suspense>,
  );
  const leave = () => fireEvent.click(screen.getByRole("button", { name: "The list" }));
  fireEvent.change(screen.getByLabelText("race"), { target: { value: "elf" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
  expect(router.refresh).toHaveBeenCalledTimes(1);

  // The write is done, but the page still shows the rows from before it.
  leave();
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Working…" })).toBeTruthy();

  const sage = { ...base.characters.sage, profile: { race: "elf" } };
  const saved = sourceBasePackSchema.parse({
    ...base,
    characters: { ...base.characters, sage },
  }) as SourceBasePack;
  await act(async () => deliver(buildRows({ mode: "base", base: saved })));
  expect(screen.getByRole("button", { name: "Compile" })).toBeTruthy();
  leave();
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.queryByRole("complementary", { name: "Editor: sage" })).toBeNull();
});

it("follows the browser's Back once a save has landed", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ ok: true, compile: { status: "off" } })),
  );
  render(
    <Suspense>
      <Page initialRow="characters:sage" />
    </Suspense>,
  );
  fireEvent.change(screen.getByLabelText("race"), { target: { value: "elf" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
  history.pushState(null, "", "#at=wall");
  fireEvent.popState(window);
  expect(screen.queryByRole("main", { name: "Wall" })).toBeNull();
  expect(location.hash).toBe("#at=wall");
  const sage = { ...base.characters.sage, profile: { race: "elf" } };
  const saved = sourceBasePackSchema.parse({
    ...base,
    characters: { ...base.characters, sage },
  }) as SourceBasePack;
  await act(async () => deliver(buildRows({ mode: "base", base: saved })));
  expect(screen.getByRole("main", { name: "Wall" })).toBeTruthy();
  history.replaceState(null, "", location.pathname);
});
