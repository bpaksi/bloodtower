# C5-06 Headless Tuning Pass Report

- **Story:** `test` (The Ruined Keep, compiled pack-v3)
- **Settings:** length unset (`standard`), difficulty `normal`, no solo (DEC-959)
- **Games:** 300 total (100 each at 2, 3, and 4 heroes)
- **Band (DEC-959 / DEC-823):** ~80% floor per cell (lift only cells below floor); > ~95% flagged, not tuned down; length and falls reported with no pass/fail band.
- **Hangs (EV-03):** 0 (all games terminated)

## Results by Party Size

| Heroes | Games | Wins | Losses | Hung | Win Rate | DEC-959 Status | Avg Days (min–max) | Avg Falls (total) |
| --- | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
| 2 | 100 | 0 | 100 | 0 | 0.0% | BELOW 80% FLOOR (candidate to lift) | 33.1 (4–43) | 2.02 (202) |
| 3 | 100 | 0 | 100 | 0 | 0.0% | BELOW 80% FLOOR (candidate to lift) | 18.6 (4–24) | 2.29 (229) |
| 4 | 100 | 0 | 100 | 0 | 0.0% | BELOW 80% FLOOR (candidate to lift) | 18.2 (4–22) | 3.06 (306) |

## Loss Causes

- **2 heroes:** skulls: 82, corruption: 13, tower: 5
- **3 heroes:** skulls: 75, corruption: 22, tower: 3
- **4 heroes:** skulls: 65, corruption: 26, tower: 9

## Table Calibration & Proposed 1.0 Tuning Changes (Q-C5-05, DEC-817)

- **Playtest gates cross-check:** `G-C3` (#617, `apps/bloodtower/plans/C3-ruined-keep.md`) and `G-C4` (#618, `apps/bloodtower/plans/C4-battle-tomb.md`) have not yet been played at the table.
- **Tuning values changed in this PR:** **none** (per Q-C5-05 and EV-02, a number moves only when both the 300-game sim and gates G-C3/G-C4 agree, and every 1.0 change is listed for Bob before merge under DEC-817).
- **Candidate changes to review with Bob after G-C3 / G-C4** (in `bloodtower-pack-base/pack.json` and `packs/fixture/base/pack.json`):
  1. `skulls.supply` (currently `24`, candidate `32`–`36` for Standard): 65%–82% of losses across all three party sizes (2, 3, and 4 heroes) were skull-clock losses before finishing Chapter 3 / Tower.
  2. `tower.warden.level` (currently `5`, candidate `4`) and/or `tower.warden.howl_regrow` (currently `2`, candidate `1`): 100% of simulated parties reaching the Tower fell inside it (`tower` losses across 2, 3, and 4 heroes).
  3. `battle.foe_count.per_level` (currently `4`, candidate `3`): high battle fall rates (2.02–3.06 falls/game) drove 13%–26% corruption losses and slowed chapter progression.
- **Engine bug discovered by EV-03 (follow-up):** In `apps/bloodtower/src/engine/loops/encounter/menu.ts` and `loop.ts`, `step.kind === "who"` enables all corrupted heroes for Sanctuary Cure regardless of individual `pickPrice` affordability; selecting an unaffordable hero with 2+ corruptions transitions via `afterCureHero` into `step.kind === "corruption"` with no Back option, soft-locking the encounter.
