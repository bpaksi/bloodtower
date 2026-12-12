// @vitest-environment jsdom
// The Quiet Studio shell (issue #1046): the top bar, the game-centric sidebar and item list, the
// Center Stage, the inspector column, and the Studio drawer behind Missing (N).
import { type SourceBasePack, sourceBasePackSchema } from "@dark-tower/pack-core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyAuthoring } from "../lib/authoring.ts";
import { basePackJson } from "../lib/fixtures.ts";
import { buildRows } from "../lib/rows.ts";
import { Foundry } from "./Foundry.tsx";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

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
  vi.unstubAllGlobals();
});

const shell = (initialRow: string | null = null) =>
  render(
    <Foundry
      packs={[{ id: "base", kind: "base", name: "Base", dir: "/packs/base", error: null }]}
      mode="base"
      packId="base"
      packName="Base"
      baseId="base"
      rows={rows}
      packsDir="/packs/out"
      initialRow={initialRow}
      authoring={emptyAuthoring()}
      baseAuthoring={emptyAuthoring()}
      autoCompile
      rendererSet={false}
    />,
  );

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
    expect(selectedView()).toBe("Beats & Scenes");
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
    expect(screen.getByRole("table", { name: "Beats" })).toBeTruthy();
    const scenes = screen.getByRole("table", { name: "Quests & scenes" });
    expect(within(scenes).getByText("q-tomb")).toBeTruthy();
  });

  it("opens the bucket of the row in the URL, with its editor and stage", () => {
    shell("assets:foe.troll");
    expect(selectedView()).toBe("Foes & Bosses");
    expect(screen.getByRole("complementary", { name: "Editor: foe.troll" })).toBeTruthy();
    const stage = screen.getByRole("main", { name: "Center Stage" });
    expect(within(stage).getByRole("heading", { name: "foe.troll" })).toBeTruthy();
  });

  it("opens All Assets for a row no game bucket holds", () => {
    shell("assets:sage-portrait");
    expect(selectedView()).toBe("All Assets");
  });

  it("keeps an empty stage and inspector until something is selected", () => {
    shell();
    expect(screen.getByRole("main", { name: "Center Stage" }).textContent).toMatch(/Select/);
    expect(screen.getByRole("region", { name: "Inspector" }).textContent).toMatch(/Nothing/);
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
    expect(drawer.getByRole("button", { name: "Render" })).toBeTruthy();
    expect(drawer.getByText("Art direction (feeds prompt drafts)")).toBeTruthy();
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

  it("shows quiet Gamefoundry and compile status in the top bar", async () => {
    shell();
    const bar = within(screen.getByRole("banner"));
    expect(await bar.findByText("Gamefoundry: off")).toBeTruthy();
    expect(bar.getByText("Compile on save: on")).toBeTruthy();
  });
});
