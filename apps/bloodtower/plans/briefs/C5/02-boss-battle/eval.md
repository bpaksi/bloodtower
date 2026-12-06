Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: C5 / 02-boss-battle — The Warden: his own deck and three phases

- Brief: ./plan.md
- Mockup: none
- Done-when: EV-01 … EV-17; survival evals last (EV-08).
- Amended 2026-11-27 (Bob, via Warden): EV-03 allows a retreat and keeps damage; EV-09 moved here from C4/04 and is not required there.
- Amended 2026-12-05 (Bob, via Warden; Gamewright's brief check for #460): EV-01 (Ward, the deck's cards), EV-02 (lines from the starting count, rounded down), EV-03 (a win returns `TowerDone` won), EV-04 (phases before the win), EV-05 (every hit, before the guard's cut), EV-06 (level shifts on easy and hard; started from the Warden's room), EV-08 (added Rends survive) and EV-09(a) (the Warden has Ward). New: EV-10 to EV-17. **Phase numbering in every eval below:** phase 1 is the opening state; the first line enters phase 2 and adds the first Rend; the second enters phase 3 and adds the second. Code that counts from 0 maps to this.

## Checks

### EV-01 — Deck shape
- Requirement: DEC-567.
- Method: unit
- How: build the deck; read the Warden's foe entry.
- Pass evidence: 8 cards, 2 Rends, no Falter (4 base: Claw ×2, Sweep, Howl; 2 trait Claws +1 for Melee and Humanoid; 2 Rends, DEC-557 minus Falter, DEC-567); level 5; traits Melee and Humanoid; abilities Crushing blow and Ward (DEC-688, Bob 2026-12-05).
- Fails if: other, or no Ward.

### EV-02 — Phase at 2/3 and 1/3
- Requirement: DEC-567.
- Method: unit
- How: start with 1 hero (20 wounds) and with 2 heroes (21); cut wounds with a won round's Fight cut one wound at a time.
- Pass evidence: the lines come from the starting count, rounded down: 20 gives 13 and 6 (phase 2 when wounds reach 13 or less, phase 3 at 6 or less); 21 gives 14 and 7. Phase 1 is the opening state. +1 Rend at each, shuffled into the unrevealed cards (DEC-909). Each phase fires once, at or below its line.
- Fails if: a phase is missed or fires one wound late, lines are rounded up or taken from a fixed 20, a phase fires twice, or phase 1 is read as the first line crossed.

### EV-03 — Wounds end him; a retreat keeps the damage (Bob, 2026-11-27, via Warden)
- Requirement: DEC-567, DEC-361, DEC-360. (Inventive, DEC-549, is 1.1: no potions in 1.0, DEC-502, DEC-581. Its block returns with 1.1. Changed 2026-11-12 by Gamewright under Bob's 11/1 small-tweak rule; the original check cannot run in 1.0.)
- Method: unit
- How: (a) The Warden in phase 3 at 2 wounds; the group takes every round action the 1.0 engine offers. (b) The same battle after a Fight cut has lowered his wounds; the group Retreats with a move left.
- Pass evidence: (a) his wounds change only by a Fight cut (and Howl's regrowth, DEC-557); he falls only at 0 wounds; a fall of every hero ends the battle; there is no Inventive card in the 1.0 pool (DEC-581). (b) Retreat is offered and ends the battle; the wounds already cut stay cut.
- Fails if: an action other than a Fight cut, a total fall, or a retreat ends the battle or changes his wounds; a retreat is refused; or a retreat restores wounds.

### EV-04 — Falls at 0
- Requirement: DEC-567.
- Method: unit
- How: cut to 0 from the Warden's room in the Tower loop (`tower/loop.ts` starts the boss battle; today the room offers only Retreat or End turn).
- Pass evidence: won; no false death; the Tower loop returns `TowerDone` with a won outcome (Bob, 2026-12-05, Q7).
- Fails if: revives, the battle never starts from the room, or the result is left, fallen or none.

### EV-05 — His ability grows at each phase
- Requirement: DEC-567.
- Method: unit
- How: The Warden's real Crushing blow (DEC-688); lose a Claw round in each phase against 1 hero, then a Rend round in phase 3. Repeat with the retreat's last attack, and with the on-guard stance card, in each phase; repeat one lost round with a guard covering the hit.
- Pass evidence: the hit is 5 + 1 = 6 in phase 1, 7 in phase 2, 8 in phase 3; a phase-3 Rend hits 2 × 5 + 3 = 13 (Rend is twice the level, DEC-557). The same +1/+2/+3 applies to the retreat's last attack and the on-guard stance card. Crushing blow is added BEFORE the guard's cut: a phase-3 Rend covered by a guard is a guarded hit (a seeded quarter to half, rounded up, at least 1, DEC-556) of the full 13, so 4 to 7 and exactly the seeded rule's value for 13, not for 10.
- Fails if: the same in every phase, a Rend hits 5 or 10 without the bonus, the bonus is missing on the retreat's last attack or the stance card, or it is added after the guard's cut.

### EV-06 — The Warden is level 5 with 20 wounds for 1 hero, 21 for 2
- Requirement: DEC-703, DEC-563.
- Method: unit
- How: start the boss battle from the Warden's room with 1 hero, then with 2; then at normal, easy and hard.
- Pass evidence: level 5; wounds 20, then 21. At easy his level reads 4 and at hard 6 (DEC-569); his wounds and phase lines do not change.
- Fails if: any other level or count, or the difficulty shift is missing.

### EV-07 — Strength stays 5 in every phase
- Requirement: DEC-567, DEC-688.
- Method: unit
- How: drive the battle through phases 1, 2 and 3.
- Pass evidence: the round-odds level reads 5 in each phase.
- Fails if: any change.

## Survival evals (one per survival invariant in plan.md)

### EV-08 — Phase survives Continue
- Requirement: DEC-675.
- Method: playwright
- How: phase 2, quit, Continue.
- Pass evidence: phase 2, and the saved deck holds the Rend that phase 2 added.
- Fails if: phase 1, or the added Rend is missing from the saved deck.

### EV-09 — Ward and boss deck end to end through the session (moved from C4/04 EV-09; Bob, 2026-11-27, via Warden)
- Requirement: R04's Ward and boss-deck cases; DEC-908, DEC-909. Not required by C4/04.
- Method: unit
- How: one test that drives a seeded game through the session step shell by presses (as `towerLost.test.ts` does) into the Warden's battle: (a) Lightning and Magic Missile in round 1, against the Warden's own Ward (Bob, 2026-12-05: he has Ward); (b) a second seed where a won round crosses a phase line with 3 cards in the draw pile.
- Pass evidence: (a) the foe count drops by 4 and the Missile is the cancelled spell; (b) the next round's view data shows cards left 3 + 1 and Rends left one higher, and the card face-up when the phase fired was resolved, not replaced.
- Fails if: any step needs a direct state write after the start, the Ward cancels the strong spell, or the phase touches the face-up card.

### EV-10 — A phase fires from any wound source, not only a won round (Bob, 2026-12-05, via Warden)
- Requirement: DEC-567, DEC-688 (phases checked after every wound change).
- Method: unit
- How: with 1 hero (lines 13 and 6), put the Warden at 14 wounds; (a) cut 1 with a spell; (b) the same with a Bold stance cut of 1 at the start of a round; (c) a fixture already in phase 2 at 7 wounds, then a spell cut of 1.
- Pass evidence: (a) wounds 13 and the phase becomes 2, with its Rend added, before the next round; (b) the same; (c) wounds 6, phase 3 fires. No phase waits for a won round.
- Fails if: a spell or stance cut leaves the phase unchanged until a later round, or fires it twice.

### EV-11 — One blow over both lines to 0 plays phases 2 and 3, then the win (Bob, 2026-12-05, via Warden; DEC-658)
- Requirement: DEC-658, DEC-567.
- Method: unit
- How: a fixture of 1 hero (starting count 20, lines 13 and 6) with the Warden still in phase 1 at 14 wounds, then one cut of 14 (a fixture blow; play cannot cut that much in one round).
- Pass evidence: the log reads `boss.phase` for phase 2, then `boss.phase` for phase 3, then the win, in that order; two Rends were added; the result is `TowerDone` won.
- Fails if: the win comes at once with no phases, only the deepest phase fires, or phase 3 comes before phase 2.

### EV-12 — Howl may lift wounds over a line; phases are one-way (Bob, 2026-12-05, via Warden)
- Requirement: DEC-557 (Howl regrows 2), DEC-567.
- Method: unit
- How: in phase 2 at 13 wounds, a Howl round lifts him to 15; then cut to 13 again; then cut to 6.
- Pass evidence: the phase stays 2 while he is at 15 (not undone); cutting back to 13 fires nothing; at 6 phase 3 fires once; exactly two Rends were added in all.
- Fails if: the phase drops to 1, phase 2 fires a second time, or a third Rend is added.

### EV-13 — A retreat and a return keep the phase and the deck (Bob, 2026-12-05, via Warden)
- Requirement: DEC-567, DEC-360, DEC-555 (not applied), DEC-569.
- Method: unit
- How: reach phase 2 with 3 cards left in the draw pile and 1 face-up; Retreat with a move left; re-enter the Warden's room; repeat 20 seeds, then once each at easy and hard.
- Pass evidence: the phase is 2 and the deck is as saved, including the Rend that phase 2 added (cards left, Rends left, discards); his wounds are kept; in all 20 seeds his level is still 5 (no DEC-555 step-up, no `+1`); at easy it reads 4 and at hard 6.
- Fails if: the phase or deck is rebuilt from wounds, a Rend is lost or added twice, any seed steps his level up, or the difficulty shift is missing.

### EV-14 — The Warden's retreat follows DEC-687 (Bob, 2026-12-05, via Warden)
- Requirement: DEC-687, DEC-360, DEC-567.
- Method: unit
- How: in the Warden's battle with 0 moves left, read the Fight or Retreat offer; then with 1 move left, Retreat.
- Pass evidence: with 0 moves left, Retreat is not offered and the group cannot leave; with 1 move left Retreat is offered, the last attack lands (with Crushing blow, EV-05), the step back spends the 1 move, and the group stands on the Tower-adjacent space it entered from.
- Fails if: Retreat is offered with no move, the retreat is free, or his last attack does not land.

### EV-15 — When the Warden falls the game goes to the win scene, then the end (Bob, 2026-12-05, via Warden)
- Requirement: DEC-567 (Q7); C5/03 (the last choice) is built (#461), so the vote runs before `won`.
- Method: unit
- How: through the session step shell, win the Warden's battle in a seeded game.
- Pass evidence: the last choice's vote step runs after his fall (C5/03), then the Tower loop returns `TowerDone` with outcome `won`; the existing win scene plays, then the end; the game is not stuck at the top room.
- Fails if: the group stays in the Tower, `TowerDone` reads left or fallen, or the game does not end.

### EV-16 — Rend is twice the level for every foe (Bob, 2026-12-05, via Warden)
- Requirement: DEC-557.
- Method: unit
- How: a level-3 ordinary foe at normal difficulty reveals its Rend in a lost round against a hero with 12 HP.
- Pass evidence: the Rend hits 6 (2 × 3), not 3; a level-5 Warden's phase-1 Rend hits 2 × 5 + 1 = 11.
- Fails if: a Rend hits for the level, or only the boss's Rend doubles.

### EV-17 — The Warden's room is a Tower room battle for Tomas's Map (Bob, 2026-12-05, via Warden)
- Requirement: DEC-672, DEC-461; C4/10 EV-24 to EV-27.
- Method: unit
- How: the holder of Tomas's Map in the Warden's battle, and a non-holder in the same battle.
- Pass evidence: the Spend list shows the Map row to the holder only; spending it gives +5 Wild for that round and drops the spender's fight number (C4/10 EV-25).
- Fails if: the Map is not offered in the Warden's battle, or it is offered to a non-holder.

## Assumptions surfaced

- Picks marked "(Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)" are drafts; an eval tied to one changes if Bob picks otherwise.

## OPEN questions

- Resolved Q-C5-02 **[Bob taste call]**: The Warden's three phases (DEC-567): three paintings or one? Options: (a) three paintings, one per phase; (b) one painting, darkening at each phase. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
