Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: C4 / 03-retreat-fall-reward — Battle ends: the reward, the retreat, the group's fall

- Brief: ./plan.md
- Mockup: none
- Done-when: EV-01 … EV-15; survival evals last (EV-11, EV-14).
- Amended 2026-11-27 (Bob, via Warden): EV-01 level 3 is gold only; EV-15 is the retreat guard prompt. The Tower part of that prompt is C5/01 EV-05, not this brief.
- Amended 2026-11-18: EV-12 to EV-14 moved from F1 / 01-tomb-to-battle (#505), Bob 2026-11-18 7:12 AM ET (F1 became cards-only). Needs Bob's new approval row.

## Checks

### EV-01 — Reward by level
- Requirement: DEC-120.
- Method: unit
- How: win vs level 3.
- Pass evidence: gold = 2 × 3 = 6 (`battle.reward_gold_per_level` = 2, DEC-547, DEC-703); no card is drawn. The 1.0 level-3 reward deck is gold only (Bob, 2026-11-27, via Warden). With two present heroes the 6 is split 3 and 3 (DEC-178).
- Fails if: any other gold, or a card is given.
- Note 2026-11-30 (Bob, via Gamewright; DEC-120): every 1.0 foe level, 1 to 4, is gold only, so a win at any level draws no card. The unit tests check all four levels.

### EV-02 — A foe steps up 1 in 3, +1 level, stopping at lethal
- Requirement: DEC-555, DEC-703.
- Method: unit
- How: (sim) 10,000 seeded retreats and falls from a level-2 foe at status 1; then a fixture foe at lethal.
- Pass evidence: step rate 0.333 ± 0.01; each step is exactly +1 level; the lethal foe never steps.
- Fails if: rate outside, a step of 0 or 2+, or a lethal foe steps.

### EV-03 — A fall costs 2 × the foe's level, split and capped
- Requirement: DEC-177, DEC-179, DEC-703.
- Method: unit
- How: a level-3 foe; two present heroes fall holding 25 and 2 gold (`battle.fall_gold_per_level` = 2, so the loss is 6, split 3 and 3).
- Pass evidence: heroes hold 22 and 0; the 1-gold shortfall is not passed on; each fallen hero takes a corruption and returns at 1 HP (DEC-119).
- Fails if: 21 and 0, any other split, or no corruption.

### EV-04 — A retreat that fells everyone is a fall
- Requirement: DEC-671.
- Method: unit
- How: retreat with all at 0.
- Pass evidence: fall result.
- Fails if: retreat result.

### EV-05 — Retreat at day close needs no move
- Requirement: DEC-670.
- Method: unit
- How: a battle open at the day's close with 0 moves left; pick Retreat.
- Pass evidence: the retreat succeeds with moves still 0 and no `move.spent` event.
- Fails if: the retreat is refused or a move is spent.

### EV-06 — Retreat in a group's turn needs and spends a move
- Requirement: DEC-313.
- Method: unit
- How: a battle in a group's turn with 1 move left; pick Retreat; then the same battle with 0 moves.
- Pass evidence: with 1 move: retreat succeeds and moves read 0, log `move.spent`; with 0 moves: Retreat is not offered.
- Fails if: retreat with 0 moves in a group's turn, or no move spent.

### EV-07 — Retreat gives the foe its last attack
- Requirement: DEC-313, DEC-015.
- Method: unit
- How: a level-3 foe, 1 hero at 10 HP, seeded so the last attack lands on that hero; retreat.
- Pass evidence: the hero is at 7 HP (a lost round's hit, the foe's level).
- Fails if: no hit, or any other amount.

### EV-08 — Retreat falls back a space, or stays at a building
- Requirement: DEC-313.
- Method: unit
- How: retreat from a battle entered from space A into space B; then retreat from a battle at a Tavern.
- Pass evidence: first: the group is on A; second: the group is still at the Tavern.
- Fails if: any other space.

### EV-09 — A disaster win pays double
- Requirement: DEC-547.
- Method: unit
- How: win against a level-3 disaster foe.
- Pass evidence: gold = 2 × 3 × 2 = 12.
- Fails if: 6 or any other value.

### EV-10 — A foe nobody fights does not grow
- Requirement: DEC-555.
- Method: unit
- How: leave a level-2 foe unfought for 5 days.
- Pass evidence: still level 2.
- Fails if: any step.

### EV-15 — Retreat asks the guard prompt once (Bob, 2026-11-27, via Warden)
- Requirement: DEC-680. The Tower part of this check is C5/01 EV-05, not here.
- Method: unit
- How: (a) retreat from a level-3 foe; one standing hero has a guard virtue. (b) the same retreat with no guard virtue present.
- Pass evidence: (a) the prompt is asked once, before the last attack; covering makes that attack a guarded hit on the guard (DEC-556); (b) the prompt is not asked and the last attack lands as a normal retreat hit.
- Fails if: the prompt is skipped when a guard is present, asked when none is, asked twice, or the cover is not a guarded hit.

### Moved from F1 (#505), Bob 2026-11-18 7:12 AM ET: retreat keeps the room uncleared (EV-12, EV-13)

Source: F1 / 01-tomb-to-battle eval.md and docs/audits/2026-11-12-f1-tomb-to-battle-package.md section 4. Fixtures: own-turn Tomb visit, zero corruptions unless set, no companion, guard, conditional Advantage, item or story effect unless named; foe level and status fixed, status draw forced no-step where a count is asserted. Use direct fixture state and injected card and RNG outcomes.

### EV-12 — Retreat keeps the room uncleared (moved from F1 TB-09 / EV-09)
- Requirement: DEC-497, DEC-651, QD-01: a living foe stays, count kept, no board token, no move cost.
- Method: unit
- How: living foe, count 7; forced retreat status draw no-step; a last-attack fixture that changes nothing; retreat and return to the Tomb.
- Pass evidence: room uncleared; count 7; no external foe token; Tomb result left; group stays on the Tomb space; no move spent.
- Fails if: the room clears, the count resets or drops, or a move is charged.

### EV-13 — Retreat's last attack fells everyone (moved from F1 TB-11 / EV-11)
- Requirement: DEC-671, DEC-497, QD-01.
- Method: unit
- How: standing foe, one hero 1 HP, no corruption or companion; lethal retreat card; forced status no-step.
- Pass evidence: classified fallen and outside the Tomb; the foe stays, room uncleared; fall penalties once; no second last attack on return through the caller.
- Fails if: a second last attack, a cleared room, or penalties twice.

## Survival evals (one per survival invariant in plan.md)

### EV-11 — A grown foe survives Continue
- Requirement: DEC-016.
- Method: playwright
- How: grow a foe, quit, Continue.
- Pass evidence: same level on the board.
- Fails if: reset.

### EV-14 — Loss, reward and penalty happen once (moved from F1 EV-17, Bob 2026-11-18 7:12 AM ET)
- Requirement: DEC-676 and DEC-905 (one game-loss unwind), DEC-119 and DEC-120 (battle close once), the quest wrapper owns the quest reward.
- Method: unit
- How: run C4 / 02 EV-23, EV-26, EV-28 and C4 / 06 EV-16 B (moved from F1 TB-02, TB-05, TB-07, TB-14 B) with a counter on the game-loss exit, the battle-end hook, the battle reward and the fall penalty.
- Pass evidence: each counter is exactly 1 where it applies and 0 elsewhere (game loss only in EV-28; no battle reward in EV-26 or EV-28).
- Fails if: any counter is 2, or a loss and a normal close both fire.

## Assumptions surfaced

- Picks marked "(Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)" are drafts; an eval tied to one changes if Bob picks otherwise.

## OPEN questions

- Q-C4-12 ANSWERED by card DEC-177, DEC-179 (in commit 0005 "C4/C5 plans: fill the 14 [TBD] values"; not a Bob question). Card: "DEC-177: "the app sets a loss and splits it equally across the group's heroes, each losing at most what they hold"; DEC-703 row "Lost on a fall | 2 × the foe's level, split and capped | DEC-179, DEC-177"" Source: research/game-design/cards/DEC-177.md, research/game-design/cards/DEC-179.md. ~~Old option (a) half the purse, rounded down, as `battle.fall_gold_loss` = 0.5; Gamewright pick (a)~~ (superseded by card DEC-177, DEC-179).
- Q-C4-13 ANSWERED by card DEC-555 (in commit 0005 "C4/C5 plans: fill the 14 [TBD] values"; not a Bob question). Card: "**Chance:** 1 in 3 per retreat or fall, seeded (DEC-011). / **A step:** the foe's level rises by 1. / **Lethal:** the fourth and last step. A lethal foe does not step again." Source: research/game-design/cards/DEC-555.md. ~~Old option (a) capped at +2 levels over its start; Gamewright pick (a)~~ (superseded by card DEC-555).
