# Screen spec: C4 / 08-c4-game-end — The C4 game end: chapter 3 won, or lost on any chapter

- Brief: ./plan.md
- Evals: ./eval.md
- Cards: UI-044, DEC-303, DEC-144

This spec holds one state only: the final seal break. The C4 win scene and the game-end screens are C4/09's and the existing outcome scenes'; chapters 1 and 2 keep C4/13's seal break, glyph Reveal and Set the table.

## Rules for every screen

- Viewports: Story board 1920×1080 (Samsung TV); iPad 768×1024, portrait, locked by Bob.
- iPad bottom toolbar on every iPad screen: **?** (help) at the left, the **gear** at the right.
- Gear panels display on the Story board; their picks are made on the iPad. The gear never opens a panel on the iPad alone.
- The board is display only and never scrolls or clips (SCR-013); every story line shows on the board (SCR-014, DEC-057). One primary button per step (SCR-016).

## Purpose

Bob, 2026-12-04, via Warden. With `c4_end_after_chapter_3` on, chapter 3's win breaks The Warden's Seal live, with no glyph or boon Reveal, no Set the table and no freed-skull picks (C4/08 EV-07). Nothing else says what the board and iPad show for that break, so this state does.

## States and player actions

### Final seal break (mockup: C4/13 `mockup.html`, tab `#final-seal`)

- **Board:** the seal-break scene plays the tower seal breaking, with the banner **The Warden's Seal**, over the oil-painted picture `painting.seal-break-final` (1920×1080, The Warden's Seal cracking; packed as `packs/test/assets/painting.seal-break-final.webp`, declared `final` in `packs/test/pack.yaml`; Bob approved it as final 2026-12-04 12:21 PM ET, ticked in C5/05 `approval.md`). The mockup's SVG tower is a review stand-in; the live board uses this painting. There is no glyph or boon Reveal panel. Under the banner the board shows `seal.line.3`: "The last stand holds, and the third seal breaks. Only the Warden remains." The `seal-break.03` voice line plays the same words (Bob, 2026-12-04 12:15 PM ET).
- **iPad:** a plain card, **The Warden's Seal breaks**, with one button, **Continue**. It waits for a press so the line lands (no auto-advance). There is no Set the table and no seal row to tick.
- **Record:** the engine records `seal_broken` itself when Continue is pressed, with no physical-seal confirm, because the game is ending. The tower's physical seal is not asked about.
- **Which seal:** seal N breaks at chapter N, fixed (not random), so chapter 3 always breaks The Warden's Seal.
- **After Continue:** the C4 win scene (chapter 3 win key), then the game end.
- Gear: opens its panel on the Story board; picks on the iPad. Toolbar: **?** left, gear right. Help (?): no new help text; it shows the line the app already uses for the seal break (`help.seal-break-live`), sends nothing to the host and does not pause.

## Buttons (exact labels)

- iPad, final seal break: **Continue**.

## Copy (placeholders; Loremaster fills or confirms)

- Board banner: "The Warden's Seal" (the same seal name as C4/13's `table.row.seal`, seal 3; locked `seal.3.name`).
- iPad card heading: "The Warden's Seal breaks" (Gamewright, Bob 2026-12-04; Loremaster to confirm).
- Board caption, under the banner: `seal.line.3` / the `seal-break.03` line (accepted script text; already in `packs/test/pack.yaml` as a draft line). Ruled by Bob, 2026-12-04 12:15 PM ET.

## Mockup

- `../13-seal-break-live/mockup.html#final-seal` (tab "Final seal break (ch. 3)"; also `#warden-seal`, `#c4-08`, `#s=6`). It lives on C4/13's mockup because the seal break screen is C4/13's. Bob approved it 2026-12-04 (row in `../13-seal-break-live/approval.md`). It shows the board with The Warden's Seal cracking under the gold banner "The Warden's Seal", with `seal.line.3` under that banner (no glyph, boon, Reveal, Set the table or skull UI) and the iPad card "The Warden's Seal breaks" with one **Continue** and the `?` and gear toolbar.

## What happens next

C4 win scene, then the game ends (see ./plan.md).

## OPEN questions

- **Answered (Bob, 2026-12-04 12:15 PM ET):** the board shows `seal.line.3` under the banner "The Warden's Seal", and the `seal-break.03` voice line plays. In chapters 1 and 2 that line sits on the Reveal, which this state does not have, so the caption sits under the banner instead.
- The card heading "The Warden's Seal breaks" and the **Continue** label come from the ruling; C4/13's Copy table has no slots for this chapter 3 close-out. Loremaster may add slots.
- The board art in the mockup is an SVG homage of the tower band, not pack art. The live board uses `painting.seal-break-final` (final, Bob 2026-12-04 12:21 PM ET).
