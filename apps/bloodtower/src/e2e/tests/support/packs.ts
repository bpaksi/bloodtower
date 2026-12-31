import {
  compileEditedFixture,
  ladderStory,
  routeStory,
  type SourceJson,
  timedStory,
  unvoiceStoryLines,
} from "../../../server/pack/fixture.ts";

/*
 * The compiled pack-v3 fixture the e2e host plays (#956). `playwright.config.ts` compiles
 * `packs/fixture` once per run and names the folder in `BT_E2E_PACKS_DIR`; a spec that needs an
 * edited pack compiles its own copy with `editedPacks` and removes it when done.
 */
export const e2ePacksDir = (): string => {
  const dir = process.env.BT_E2E_PACKS_DIR;
  if (!dir)
    throw new Error("BT_E2E_PACKS_DIR is not set: run the specs through playwright.config.ts.");
  return dir;
};

export const editedPacks = (edit: (packs: { base: SourceJson; test: SourceJson }) => void) =>
  compileEditedFixture(edit);

/** The fixture with a route and two Tombs of its own (#1383). */
export const routedPacks = () => editedPacks(({ test }) => routeStory(test));

/** `routedPacks`, with the objectives and Board pieces that story names (#1382, #1385). */
export const ladderPacks = () => editedPacks(({ test }) => ladderStory(test));

/** `ladderPacks`, with the side jobs' costs and these days on each (#1386). */
export const timedPacks = (days: Record<string, number>) =>
  editedPacks(({ test }) => {
    timedStory(test);
    const { detours } = test.route as { detours: { id: string; days: number }[] };
    for (const detour of detours) detour.days = days[detour.id] ?? detour.days;
  });

export type { SourceJson };
export { unvoiceStoryLines };
