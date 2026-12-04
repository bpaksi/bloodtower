Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: C5 / 01-tower-loop — The Tower: three levels, dealt rooms, stair guards, retreat keeps progress

- Brief: ./plan.md
- Mockup: none
- Done-when: EV-01 … EV-13; survival evals last (EV-11).
- Amended 2026-11-27 (Bob, via Warden): EV-05 costs a move between Tower rooms and asks the guard; EV-12 is a total Tower fall, a game loss.
- Amended 2026-12-04 (Bob, via Warden): EV-01 unlocks only once all of chapter 3's quests are done (The Lock and The Last Stand, DEC-645/DEC-636).
- Amended 2026-12-04 (Bob, via Warden): EV-13 added. A Tower trap never takes a hero below 1 HP, so it never causes a fall or a game loss (DEC-960).

## Checks

### EV-01 — Locked until the unlock fires
- Requirement: DEC-645, DEC-636.
- Method: unit
- How: (sim) after only The Last Stand; after only The Lock; then after both. Sims must take the Barrow path: without the Signet, The Lock can't be finished (DEC-062).
- Pass evidence: Enter stays hidden after only The Last Stand and after only The Lock; offered once both chapter 3 quests are done.
- Fails if: offered after only one of the two quests, or still hidden after both.

### EV-02 — Enter costs 1 move
- Requirement: DEC-363.
- Method: unit
- How: enter.
- Pass evidence: moves exactly −1.
- Fails if: any change but −1.

### EV-03 — Rooms dealt once from the seed (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)
- Requirement: Q-C5-11.
- Method: unit
- How: same seed twice; revisit.
- Pass evidence: same layout; kept.
- Fails if: redealt.

### EV-04 — Up only through a won stair
- Requirement: DEC-566.
- Method: unit
- How: lose the stair battle.
- Pass evidence: still on the level.
- Fails if: goes up.

### EV-05 — Retreat costs as a battle retreat, including between Tower rooms (Bob, 2026-11-27, via Warden)
- Requirement: Q-C5-04; DEC-687. This is the Tower part of the guard-prompt check. The prompt itself is C4/03 EV-15.
- Method: unit
- How: retreat from a Tower battle, including a retreat between Tower rooms, with 1 move left and a standing guard; then the same retreat with 0 moves.
- Pass evidence: with 1 move, the retreat spends it (moves read 0), rooms are kept, and the guard prompt is asked once before the last attack; with 0 moves, Retreat is not offered.
- Fails if: the retreat is free, including a free exit between Tower rooms, the rooms reset, or the guard prompt is skipped when a guard is present.

### EV-06 — Each level deals guard, trap or shrine, then a stair guard
- Requirement: DEC-566.
- Method: unit
- How: 100 seeds; inspect each level.
- Pass evidence: rooms 1–2 each a guard, trap or shrine; room 3 a stair guard; level 3 room 3 is The Warden.
- Fails if: any other kind, or The Warden elsewhere.

### EV-07 — Tower guards are the adversary's level − 2
- Requirement: DEC-702.
- Method: unit
- How: 100 seeds under The Warden (level 5).
- Pass evidence: every guard and stair guard is level 3.
- Fails if: any other level.

### EV-08 — Rooms 1–2 are guard, trap or shrine at 1 in 3
- Requirement: DEC-566, DEC-703.
- Method: unit
- How: (sim) 10,000 seeded levels.
- Pass evidence: each kind 0.333 ± 0.02.
- Fails if: any rate outside.

### EV-09 — A Tower trap costs each hero 2 HP
- Requirement: DEC-566.
- Method: unit
- How: 2 heroes at 10 HP enter a trap room.
- Pass evidence: both at 8 HP.
- Fails if: any other value.

### EV-10 — A shrine heals each hero 2 HP, once
- Requirement: DEC-566.
- Method: unit
- How: 2 heroes at 5 HP use a shrine, then try again.
- Pass evidence: both at 7 HP; the second use is refused.
- Fails if: no heal, a different amount, or a second heal.

## Survival evals (one per survival invariant in plan.md)

### EV-11 — Progress survives Continue
- Requirement: DEC-360.
- Method: playwright
- How: reach main level, quit, Continue.
- Pass evidence: main level, rooms cleared.
- Fails if: reset.

### EV-12 — Every hero falling in a Tower battle loses the game (Bob, 2026-11-27, via Warden)
- Requirement: DEC-956. A fall outside the Tower is not this check.
- Method: unit
- How: a Tower guard battle; every present hero falls. Then the same fall in a battle on the board.
- Pass evidence: the Tower case ends the game lost. The board case ends the battle fallen and the game goes on (DEC-119).
- Fails if: the Tower group returns to the board, or the board fall ends the game.

### EV-13 — A Tower trap never fells a hero or loses the game (Bob, 2026-12-04, via Warden)
- Requirement: DEC-960 (refines MEC-076 .11). A loss comes only from a Tower battle the group chose (DEC-956, EV-12).
- Method: unit
- How: (a) 2 heroes at 1 HP enter a trap room whose loss is 2 HP each. (b) A group of 3 at 2, 1 and 3 HP enters the same trap. (c) A solo hero at 1 HP enters it.
- Pass evidence: every hero is at 1 HP afterwards (a hero already at 1 HP stays at 1); no hero is fallen, no corruption or sit-out starts, the game is not lost, and the group stays in the Tower and goes on to the next room.
- Fails if: any hero reaches 0 HP or falls, the game ends lost, or the group is sent back to the board.

## Assumptions surfaced

- Added 2026-12-02 (docs cleanup, Bob via Warden): a Tower trap is "a flat loss, as the Tomb's" (DEC-566, DEC-489), so it uses the same `rules/trap` code as the Tomb (C4/06 EV-06 and EV-19 hold the short-payer and fall cases). EV-09 only pins the 10 HP to 8 HP case. A Tower trap that fells every hero is ruled by Bob, 2026-12-04 (DEC-960): hit points floor at 1, so a trap never causes a fall or a loss (EV-13). A trap type that costs a corruption is not a hit-point loss and is not ruled by DEC-960; Gamewright to say whether Tower traps use it.
- Picks marked "(Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)" are drafts; an eval tied to one changes if Bob picks otherwise.

## OPEN questions

- Resolved Q-C5-11: The Tower's guards and traps (DEC-566, DEC-702): fixed or dealt? Options: (a) dealt fresh on the first visit from the seed, then kept; (b) fixed by the story pack. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
- Resolved Q-C5-04: The Tower's retreat (DEC-360): what does it cost? Options: (a) the same as a battle retreat (C4 feature 03); the rooms stay cleared; (b) nothing beyond the moves spent. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
