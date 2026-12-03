# Visual testing: screen IDs, coverage, and paired review

**Status:** design locked by Bob on 2026-12-03. All three phases are in [Plan: Bloodtower v1.0](https://github.com/bpaksi/bloodtower/milestone/1).
**Issues:** Phase 1 [#867](https://github.com/bpaksi/bloodtower/issues/867), Phase 2 [#868](https://github.com/bpaksi/bloodtower/issues/868), Phase 3 [#869](https://github.com/bpaksi/bloodtower/issues/869).
**Grounded on:** `origin/main` at `3cfa48df` (2026-12-03).

This is the repo design for identifying every Board + iPad screen variant from code, capturing paired Playwright shots, measuring coverage, and reviewing those pairs side by side. It is not a brief and is not linted by `pnpm brief:lint` (`scripts/check-briefs.mjs` only walks `apps/bloodtower/plans/briefs/`). Top-level files in `apps/bloodtower/plans/*.md` are inside Biome's include set, but Biome does not lint Markdown.

## Locked decisions (Bob, 2026-12-03)

1. **Source of truth lives in the component code**, not a hand-maintained central registry.
2. **Pattern 2 + 3:** each screen declares an explicit `as const` union of reachable visual states, plus a separate `data-bt-meta` bag for diagnostic flags that must never be multiplied into the coverage matrix. Do not take a blind Cartesian product of boolean props.
3. **Static enumeration** comes from a TypeScript AST extractor (`scripts/extract-screens.mjs`), not from hoping every branch was listed by hand.
4. **Opt-in identity badge** via `?screenId=1` or `BT_SCREEN_STAMP=1`. It must not reuse `?debug=1` (already used by `LiveBoard.tsx`). When the stamp is off, the badge is omitted from the DOM: zero pixel or behavior change in normal play and CI.
5. **All three phases ship in v1.0**, as three small sequential PRs, so the live badge, coverage diff, and side-by-side viewer are available for G-C3 (#617) and G-C4 (#618) playtesting.

## Source of truth (Pattern 2 + 3)

Today the Board and iPad already stamp a coarse `data-screen` on their roots (`CoreStoryBoard.tsx`, `StartupBoard.tsx`, `CoreDeviceScreen.tsx`, `JoinScreen.tsx`, `TitleScreen.tsx`) and some battle beats use `data-battle-scene` / `data-battle-beat`. Those attributes stay. Visual-testing identity is a new, orthogonal set:

| Attribute | Counts for coverage? | Meaning |
|---|---|---|
| `data-bt-screen` | yes | Stable screen key aligned with brief paths, e.g. `c4.09-battle`, `c4.12-tomb` |
| `data-bt-variant` | yes | One member of that component's explicit visual-state union |
| `data-bt-role` | no (pairs the seats) | `storyboard` or `device` |
| `data-bt-meta` | no | Diagnostic only: room, seat count, gold, sound playing, etc. |

When a component derives its UI from `BoardView` / `DeviceView` rather than clean props, put the reachable states in an `as const` tuple beside the component and type `resolveVariant(view)` against it:

```ts
export const TOMB_VISUAL_STATES = [
  "map",
  "listen",
  "pit",
  "rocks",
  "battle",
  "exit",
  "signet",
  "help",
] as const;
type TombVisualState = (typeof TOMB_VISUAL_STATES)[number];
```

A thin `<ScreenMark>` in `apps/bloodtower/src/web/lib/ScreenMark.tsx` stamps those attributes onto the component's **existing** root element (no extra wrapper `div` that could break flex/grid). Optional `mockupRef` points at the matching `apps/bloodtower/plans/briefs/.../mockup.html#<hash>`.

A branch-completeness lint (ESLint or AST, landed with Phase 1) flags any conditional JSX branch that swaps layout or copy and is neither a typed `variant` nor marked `// @bt-visual-ignore`. New visual paths cannot slip in silently.

Impossible combinations are avoided by construction: the extractor reads the `as const` tuple (or a discriminated union), never a Cartesian product of booleans. Orthogonal noise stays in `data-bt-meta`.

## Phase 1 — identity, badge, extractor (#867)

**Touches:** `apps/bloodtower/src/web/lib/ScreenMark.tsx`, existing Board and device screen components under `apps/bloodtower/src/web/components/**`, `scripts/extract-screens.mjs`, unit tests. No engine or protocol changes.

- Wrap or stamp ~15–20 existing Board + iPad screen components with `data-bt-*` and their `as const` unions.
- Opt-in corner badge shows `{screen}#{variant}` plus one-click copy of the screen ID and component path. Ignored in production builds. Off by default.
- `scripts/extract-screens.mjs` uses the TypeScript compiler API (`ts.createProgram`) to walk `apps/bloodtower/src/web/components/**`, find every `<ScreenMark>` / `data-bt-screen`, and write `expected-screens.json` as the list of declared `(screen, variant, componentFile, mockupRef)` rows. Fails on duplicate IDs or undeclared variants. Wire this into `pnpm check:repo` so catalog drift fails fast.

Risk to existing components is low: attributes are additive, existing `data-screen` / `data-battle-scene` stay, and the badge is not in the DOM when off.

## Phase 2 — `capturePair`, `shots.json`, `pnpm check:shots` (#868)

**Touches:** new `apps/bloodtower/src/e2e/tests/support/capturePair.ts`; replace the four duplicated `shoot()` helpers in `support/battle.ts`, `c3-building.spec.ts`, `c3-quest.spec.ts`, and `c3-event.spec.ts`; `scripts/check-shots.mjs`; root `package.json` (`pnpm check:shots`).

The existing e2e harness already drives both seats against one live game server: `support/battle.ts` opens a board page at `BOARD_SIZE` `{ width: 1920, height: 1080 }` and one or two pads at `PORTRAIT` `{ width: 768, height: 1024, hasTouch: true }`, including the `two-pads` layout. No new runtime sync protocol is needed.

```ts
capturePair(testInfo, { board, pads, pairId })
```

1. Settle both pages: `waitForBoardAnimationsSettled(board)` (`support/acceptance.ts`) plus `settlePageAnimations` (`support/animations.ts`) on the board and every pad. The quest helper already waits on both pages so inked scroll reveals are not clipped mid-animation; the unified helper must keep that.
2. Read `data-bt-screen`, `data-bt-variant`, `data-bt-role`, and `data-bt-meta` off the live DOMs at that moment.
3. Save `{pairId}--board.png` and `{pairId}--ipad.png` (or `{pairId}--ipad-N.png` for `two-pads`) under `BT_SHOTS_DIR` when that env is set, and keep attaching PNGs to the Playwright report as today's `shoot()` helpers do.
4. Append one linked row per moment to `BT_SHOTS_DIR/shots.json`: `{ pairId, testName, board, pads: [{ role, screenId, variant, meta, png }], mockupRef? }`.
5. Leave the Phase 1 badge off unless `BT_SCREEN_STAMP=1` is explicitly set, so ordinary captures are not polluted by the stamp.

`scripts/check-shots.mjs` (`pnpm check:shots`) diffs `expected-screens.json` against `shots.json`:

| Result | Meaning | Gate |
|---|---|---|
| Covered | Declared in code and captured | info |
| Uncovered | Declared in code, never captured | report-only at first; fail CI once a baseline is agreed |
| Unregistered | Captured DOM state not in the catalog | fail immediately |
| Stale | A test expects a variant that no longer exists in code | fail immediately |

`pnpm check:shots` runs after a `BT_SHOTS_DIR=...` e2e capture run. It is not added to `pnpm check:repo` (that gate has no screenshots).

**Playwright config and process:** no required changes to `apps/bloodtower/src/e2e/playwright.config.ts`, projects, CI jobs, or `BT_SHOTS_DIR`. Other local `shoot` helpers (`startup-shell.spec.ts`, `c2-continue-check.spec.ts`, `cu18-corner-medallions.spec.ts`) stay out of this PR unless they already take a board+pad pair.

## Phase 3 — static side-by-side viewer (#869)

**Touches:** a small generator (`scripts/shots-viewer.mjs` or equivalent). Generated output is `BT_SHOTS_DIR/index.html` and is not committed.

A ~150-line script emits a zero-server HTML page from `shots.json` + `expected-screens.json`. Open it as a local file in a browser; no React app and no server.

The page shows:

- Paired Board (1920×1080) + iPad (768×1024) captures side by side, including multi-pad rows.
- Uncovered slots from `expected-screens.json` as missing-coverage rows, not only the shots that exist.
- One-click **Copy bug stub**: screen ID, `data-bt-meta`, component path, Playwright test name, paired PNG paths, and `mockupRef`.
- Filters for chapter, screen, and coverage status (covered / uncovered / unregistered).
- A link to `mockupRef` when present.

Build this right after #868, ideally before the G-C3 / G-C4 visual review passes. An optional `pnpm shots:view` script may run the generator against `BT_SHOTS_DIR`. No Playwright config or CI job changes are required.

## Two paths in use

**Runtime bug filing (human or AI).** In live play (`?screenId=1`) or in the viewer header, the badge shows the exact key (e.g. `c4.09-battle#warn`) with a copy control. The viewer stub also includes `data-bt-meta`, the source component path, the Playwright test name, both PNG paths, and `mockupRef`. Paste that into a GitHub issue or an Anvil prompt. An AI reviewing `shots.json` plus the paired PNGs (or reading `data-bt-*` off a live DOM) can file the same identifications without reverse-engineering pixels.

**Coverage (Playwright vs. code).** Phase 1 extracts the expected universe from component TypeScript. Phase 2 records what e2e actually rendered. `pnpm check:shots` diffs the two. The same co-located `data-bt-*` attributes power both paths.

## Rollout

Three small sequential PRs, not one giant PR:

1. **#867** — `ScreenMark`, stamps, badge, `extract-screens.mjs`. After this merges, live playtesting can use `?screenId=1` immediately.
2. **#868** — `capturePair`, `shots.json`, `pnpm check:shots`.
3. **#869** — static `BT_SHOTS_DIR/index.html` viewer.

Each PR is roughly 150–300 lines and can be Review A + Review B independently. Do not retouch UI that already landed stamps unless a later phase finds a missing variant in the union.

## Out of scope

- Engine, protocol, or pack changes.
- Replacing or renaming existing `data-screen` / `data-battle-scene` attributes.
- Enabling the badge in default e2e or production renders.
- A central hand-maintained screen registry.
- Committing generated `index.html`, `shots.json`, or capture PNGs.
- Expanding `capturePair` to every local screenshot helper in the first Phase 2 PR.
