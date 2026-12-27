# Screen spec: C5 / 07-tower-screens — The Tower on screen: level map, room view, the iPad's doors

- Brief: ./plan.md
- Evals: ./eval.md
- Cards: MEC-076, DEC-566, DEC-583

## Rules for every screen

- Viewports: Story board 1920×1080 (Samsung TV); iPad 768×1024, portrait, locked by Bob.
- iPad bottom toolbar on every iPad screen: **?** (help) at the left, the **gear** at the right. Help text is this screen's help line in the Copy table in ./plan.md.
- Gear panels display on the Story board; their picks are made on the iPad. The gear never opens a panel on the iPad alone.
Auto-advance: no beat on this screen auto-advances; every step waits for a named button.
- The board is display only and never scrolls or clips (SCR-013); every story line shows on the board (SCR-014, DEC-057). One primary button per step (SCR-016).
- All story and help text is in the Copy table in ./plan.md (Loremaster, 2026-11-12).

## Purpose

The Tower reuses the Tomb's two halves: the level's room map and the room view (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C5-01). The iPad: Open the next door, Rest (at a found shrine), Retreat.

## States and player actions

- Board: shows the state and every line "The Tower. Level {N}. / Rooms found: {N}. / A door, shut and cold. / A shrine. You can rest here. / The stairs climb on." (Copy table: board.* rows); never scrolls.
- Gear: opens its panel on the Story board; picks on the iPad. Toolbar: **?** left, gear right.
- Help (?): a help sheet on the iPad, "Tap Open the next door to go deeper. Tap Rest at a shrine, or Retreat to fall back." (Copy table: help.tower-screens), `data-help-screen` = `tower-screens`; it sends nothing to the host and does not pause.

## Buttons (exact labels)

- **Open the next door**, **Rest** (only at a found shrine; hidden otherwise, an intake default Bob accepted 2026-12-05), **Retreat**.
- Stairs (the stair guard beaten): **Climb** goes up to the next level (Gamewright ruling).
- Trap room (Bob, 2026-12-05): the result is one line per hero, all shown together (Copy rows 7, 22, 23: each hero's real loss after the 1 HP floor, DEC-960), and it is a HELD beat with one **Continue** (Copy row 16), not one per hero. It waits for a press; nothing on this screen moves on by itself.
- Top level (Bob, 2026-12-05): the tower level's last room is The Warden's. The iPad shows the normal Tower room panel: the room name, **Fight** and **Retreat** (Retreat only with a move left, DEC-687). The TV shows The Warden's phase-1 painting (`foe.warden~phase-1`), or his arrival's own beat, over its whole width with no map (#1412; before that, in the room-view half). Fight starts The Warden's battle (C5/02), which hands to the round picker (C4 10) and C5/08's screens.
- A guard or stair battle hands to the round picker (C4 10).

## Tokens

- {N}

## What happens next

Back to the loop that called it (see ./plan.md).

## Values (filled from cards)

- Level map: one row of 3 rooms per level, the stair guard last, levels basement / main / tower (DEC-566).
- Paintings (Bob, 2026-12-08, #935): the map half's backdrop is `painting.tower-basement-map`, `painting.tower-main-map` or `painting.tower-top-map` for level 1, 2 or 3, with the room cells over it. Each room view shows its level's own beat when the story binds one, and `painting.ch3-the-tower` graded by level when not (#1412; before that, door and trap showed the Tomb's corridor). A painting that fails to load logs `tower-picture` and leaves no placeholder.
- Shrine +2 HP each, once; trap −2 HP each, but never below 1 HP (DEC-703, DEC-960).
- Trap lines (Loremaster, 2026-12-05): "{hero} loses {N} hit points." (N 2 or more), "{hero} loses 1 hit point.", "{hero} loses 0 hit points." (Copy rows 7, 22, 23): each hero's real hit-point loss. The old fixed line "Every hero loses 2 hit points." is false for a hero at 1 or 2 HP (DEC-960) and no longer applies. The Tomb's Falling Rocks line (C4-12) is a separate line and is not changed here.

## OPEN questions

- Resolved Q-C5-01 **[Bob taste call]**: The Tower has no screen cards. What does the board show in the Tower (MEC-076)? Options: (a) reuse the Tomb's two halves (DEC-583): the level's room map left, the room view right; Gamewright files UI cards for it in a design session; (b) the room map only, full width. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
