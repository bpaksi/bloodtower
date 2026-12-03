# Screen spec: C3 / 17-game-stats — Game stats: the game in numbers

- Brief: ./plan.md
- Evals: ./eval.md
- Cards: SCR-019, DEC-116, DEC-117, DEC-627, SCR-021
- Viewports: Story board 1920×1080 (Samsung TV), iPad 768×1024 portrait (locked by Bob)
- Rules for every screen: the board is display only and never scrolls or clips (SCR-013); iPads carry choices and taps only, and every story line shows on the board (SCR-014, DEC-057); one step, one primary button on the iPad (SCR-016); the bottom toolbar on every iPad state, "?" help at the left and the gear (Menu) at the right (C2 feature 04; Bob 2026-10-31 10:37/10:38); the happy path never needs the gear. Help text (Loremaster 2026-10-31): "Here's how tonight went. Rate it if you like, then tap Play again.". Story copy is in the Copy table in ./plan.md.

## Purpose

Show the game in numbers (SCR-019).

## States

- **Stats**: the list per DEC-627, all from stored stats, in this order: Outcome (Won or Lost), time played, days, quests done, corruptions taken, gold left, key moments, then this game's active length with the best and the average. The length line is `stats.length`, "Length: {L} (best {B} · average {A})". On a first win under the key, `stats.best.first` (row 27) replaces `best {B}`: "Length: {L} (Best: this game · average {A})" (PT-04, DEC-917). When no win exists under the key, `stats.best.none` (row 28) replaces `best {B}`: "Length: {L} (No win yet to compare · average {A})". A lost game with an earlier win under its key keeps the earlier best minutes. There is no "Skulls on the board" row.
- **Rating**: optional 1–5 on the iPads.
- **Drill-in** (from tonight's games, C2 07): the same screen, with Play again.

## Player actions

- iPad: rate (optional), then Play again or Back. Button order is pinned: Play again first, then Back (the same buttons and order on drill-in).

## Mechanics behind it

SCR-019 as its own screen after the outcome (DEC-627): outcome, time played, days, quests done, corruptions taken, gold left, key moments (no Seals broken in C3: no seal breaks, Q-C3-01), and the optional 1–5 fun rating that never blocks Play again or Back; DEC-116's active length against the best and the average. "Best" is the shortest active length of a won game of this story (Bob approved 2026-10-31); the average is over all finished games of this story.

## What happens next

The session screen (SCR-021), with the game listed won or lost.

## OPEN questions

- ANSWERED Q-C3-18 (Bob approved 2026-10-31): key moments are quest done, item gained, building fallen, corruption taken, chapter won. (key moments)
- ANSWERED Q-C3-21 (Bob approved 2026-10-31): the fun rating is per iPad, shown per seat.
