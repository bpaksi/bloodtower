Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: C4 / 08-c4-game-end — The C4 game end: chapter 3 won, or lost on any chapter

- Brief: ./plan.md
- Mockup: none
- Done-when: EV-01 … EV-07; survival evals last (EV-05).
- Amended 2026-12-02 (docs cleanup, Bob via Warden): EV-01 uses the current win line; EV-07 added (straight from the last seal break to the win scene, no glyph or freed-skull picks). Approved by Bob 2026-12-04 (see ./approval.md).
- Amended 2026-12-04 (Bob, via Warden): EV-07 spells out the final seal break: the board banner, the seal-break.03 line, the iPad's Continue card, the engine's own `seal_broken`, and that seal N breaks at chapter N. Approved by Bob 2026-12-04.
- Amended 2026-12-04 12:15 PM ET (Bob, via Warden): the final seal break board shows `seal.line.3` under the banner "The Warden's Seal", and the `seal-break.03` voice line plays (already ruled).
- Mockup: none of its own. The final seal break state is `../13-seal-break-live/mockup.html#final-seal` (./screen-spec.md).
- Amended 2026-11-27 (Bob, via Warden): EV-02 adds chapter 1 and chapter 3 losses; EV-04's two kinds are approved; EV-06 adds the end rule to Best time.

## Checks

### EV-01 — Chapter 3 won ends it (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)
- Requirement: Q-C4-01.
- Method: unit
- How: (sim) win chapter 3.
- Pass evidence: won; `[COPY: chapter 3 win, Loremaster = "The gate is open and the last stand held. The Warden's door is open, for now."]` key (the script's line; the old "The Lock is turned…" is retired).
- Fails if: no end.

### EV-02 — A loss in chapter 1, 2 or 3 ends it (Amended 2026-11-27, Bob via Warden)
- Requirement: DEC-117.
- Method: unit
- How: (sim) a third corruption in chapter 1, then the same in chapter 2, then the same in chapter 3.
- Pass evidence: each game is lost. Chapter 3 does not play on, and chapter 1 does not open chapter 2.
- Fails if: any of the three continues.

### EV-03 — Battle stats counted
- Requirement: DEC-116.
- Method: unit
- How: fixture game: 2 battles won, 1 retreat, 1 fall, 5 Tomb rooms entered.
- Pass evidence: stats fields `battles_won` 2, `retreats` 1, `falls` 1, `tomb_rooms` 5.
- Fails if: any field missing or a different value.

### EV-04 — New key moments (approved Bob, 2026-11-27, via Warden)
- Requirement: DEC-955.
- Method: unit
- How: win a battle, clear the Tomb.
- Pass evidence: the stats' key moments include `km.battle_won` and `km.tomb_cleared`, once each.
- Fails if: either id missing or listed twice.

### EV-06 — Best time's key includes the end rule (Bob, 2026-11-27, via Warden)
- Requirement: DEC-917.
- Method: unit
- How: two won games of the same story, length, difficulty and party size. One ends under `c4_end_after_chapter_3` at 40 min. The other plays on to the Tower and wins at 90 min. Read each game's best.
- Pass evidence: the chapter-3 win's best is 40 min, not 90; the Tower win's best is 90 min, not 40.
- Fails if: either game uses the other's time as its best.

### EV-07 — Chapter 3's close-out order and the final seal break (Bob, 2026-12-02 and 2026-12-04, via Warden)
- Requirement: DEC-303, DEC-144, Q-C4-01; mockup C4/13 `#final-seal`. The seal is fixed by chapter: seal N breaks at chapter N, so chapter 3 always breaks The Warden's Seal (not random; DEC-303).
- Method: unit
- How: (sim) tower on, `c4_end_after_chapter_3: true`, win chapter 3; read the event log and the board and iPad views at the break.
- Pass evidence: in order, `seal.broken` for The Warden's Seal (live), then the win scene with the chapter 3 win key, then the game end, each once. At the break: the board plays the tower seal breaking over `painting.seal-break-final` (final, 1920×1080) with the banner "The Warden's Seal" and no glyph or boon Reveal panel; under that banner the board shows `seal.line.3`, "The last stand holds, and the third seal breaks. Only the Warden remains."; the `seal-break.03` voice line plays the same words (Bob, 2026-12-04 12:15 PM ET); the iPad shows one card, "The Warden's Seal breaks", with one **Continue** button, and waits for the press (no auto-advance), and the win scene starts only after Continue. The engine records `seal_broken` itself when Continue is pressed, with no physical-seal confirm (the game is ending); `seal_broken` is recorded exactly once. No `glyph.revealed`, no `table.shown` or `table.done` (Set the table), no `skulls.placed`, no `chapter.card`, no Enter the Tower offer; the `the-tower` `end` narration and the `tower-end` scene (the C5 finale lines) never play.
- Fails if: the win scene comes before the seal break, a glyph or boon Reveal or a freed-skull pick shows, `seal.line.3` is missing from under the banner, the `seal-break.03` voice line does not play, the iPad card is missing or has more than one button, the card auto-advances without a press, `seal_broken` is missing, recorded twice, or waits for a physical confirm, a seal other than The Warden's Seal breaks, a finale line plays, a next chapter card or Set the table shows, or the game does not end.

## Survival evals (one per survival invariant in plan.md)

### EV-05 — Record stable after reload
- Requirement: DEC-116.
- Method: playwright
- How: finish, reload.
- Pass evidence: the record store holds exactly 1 record for this game id, unchanged byte for byte.
- Fails if: a count of 0 or 2, or a changed record.

## Assumptions surfaced

- Picks marked "(Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)" are drafts; an eval tied to one changes if Bob picks otherwise.

## OPEN questions

- Resolved Q-C4-01: What ends a C4 game won, before the C5 finale exists? Options: (a) chapter 3 won (The Lock and The Last Stand done) ends the game won, behind tuning switch `c4_end_after_chapter_3` (on in C4, off in C5), with the DEC-144 win scene and `[COPY: chapter 3 win, Loremaster = "The Lock is turned and the last stand held. The Warden's door is open, for now."]`; (b) chapter 3 has no end: the game plays until it is lost, and the win is tested only by fixture until C5. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
