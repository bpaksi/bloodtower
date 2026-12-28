Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: C5 / 07-tower-screens — The Tower on screen: level map, room view, the iPad's doors

- Brief: ./plan.md
- Mockup: ./mockup.html (Bob approved 2026-12-03, PR #843)
- Done-when: EV-01 … EV-14; survival evals last (EV-11 … EV-12).
- Amended 2026-12-05 (Bob, via Warden; Gamewright's brief check for #465): the top level is The Warden's room with the normal room panel (EV-04, EV-06 to EV-08, new EV-14); the trap line is a held beat with Continue (new EV-13); EV-09 covers heroes at 10, 2 and 1 HP with Loremaster's three lines (Copy rows 7, 22, 23). The header above was stale (it read EV-01 … EV-10).

## Checks

### EV-01 — Two halves (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)
- Requirement: Q-C5-01.
- Method: playwright
- How: enter the Tower.
- Pass evidence: map left, view right.
- Fails if: one half.

### EV-02 — Three iPad choices
- Requirement: DEC-566.
- Method: playwright
- How: a cleared room with a shrine.
- Pass evidence: Open, Rest, Retreat.
- Fails if: other.

### EV-03 — The level shown
- Requirement: DEC-364.
- Method: playwright
- How: climb.
- Pass evidence: basement, main, tower named.
- Fails if: missing.

### EV-04 — Screenshots match
- Requirement: MEC-076.
- Method: screenshot
- How: the mockup has no element ids, so the states are its tabs: "Level map and room view" (a basement room), "Stairs", and "Guard battle". The top level is compared with "Level map and room view" with the level and room name swapped and The Warden's phase-1 painting in the room-view half (no top-level tab is drawn; the Illusionist may add `#top`).
- Pass evidence: pixel diff under 1% against each of those tabs, board 1920×1080 and iPad 768×1024, where reachable; otherwise the PR names each remaining difference with screenshots, and Bob approves (Bob, 2026-12-05, via bt-build: "Fix content, accept style").
- Fails if: an image is over 1% diff with a difference the PR does not name or Bob has not approved, or the top level is not compared.

### EV-05 — Open, Rest and Retreat do what they say (Amended 2026-11-27, Bob via Warden)
- Requirement: DEC-566, DEC-360, DEC-687. Retreat is not free.
- Method: playwright
- How: Open the next door; at a found shrine Rest with heroes at 5/12; then Retreat with 1 move left; then the same room with 0 moves.
- Pass evidence: Open: the next room shows on the view half; Rest: each hero 7/12 and Rest is gone (hidden when unavailable: intake default Bob accepted 2026-12-05); with 1 move, Retreat spends it and the group stands on the Tower-adjacent space with the level kept; with 0 moves, Retreat is not offered.
- Fails if: any button without its effect, or Retreat spends no move.

### EV-06 — The toolbar is on every state
- Requirement: every iPad state has the bottom toolbar, "?" at the left and the gear at the right (C3 rule, Bob 2026-10-31 10:37 AM ET).
- Method: playwright
- How: (iPad portrait 768×1024) stop on each state: closed door, cleared room with shrine, stair room, top level (The Warden's room).
- Pass evidence: on each stop `footer.bt-bar--bottom` is visible in the viewport; its first control is "?" and its last is the gear; no body element covers them.
- Fails if: any state lacks the toolbar, "?" or the gear.

### EV-07 — The happy path never needs the gear
- Requirement: this screen's happy path uses only the iPad body's flow buttons (Bob 2026-10-31 10:37 AM ET).
- Method: playwright
- How: play the happy path through closed door, cleared room with shrine, stair room, top level (The Warden's room), counting Menu and help opens.
- Pass evidence: Menu open count 0 and help open count 0; the screen reaches its next screen. At the top level the next screen is The Warden's battle, started by Fight (C5/02).
- Fails if: a Menu or help open is needed.

### EV-08 — Help matches this screen
- Requirement: "?" opens a help sheet on the iPad for this screen; Close returns to the same state; help does not pause and sends nothing (C2-04, C3 rule).
- Method: playwright
- How: on each state (closed door, cleared room with shrine, stair room, top level, The Warden's room) press "?", then Close.
- Pass evidence: the sheet's `data-help-screen` is `tower-screens` and its text is exactly "Tap Open the next door to go deeper. Tap Rest at a shrine, or Retreat to fall back." (Loremaster 2026-10-31); the host receives 0 messages from the iPad while it is open and `paused` is unchanged; after Close the same state shows.
- Fails if: help is missing, shows on the board, shows another screen's text, sends a message, pauses the game or changes state.

### EV-09 — A Tower trap shows each hero's real loss, with the 1 HP floor (Amended 2026-12-05, Bob via Warden)
- Requirement: DEC-566, DEC-960 (a trap never takes a hero below 1 HP). The trap lines are Copy rows 7, 22 and 23 (Loremaster, 2026-12-05): `trap.line` "{hero} loses {N} hit points." (N 2 or more), `trap.line.one` "{hero} loses 1 hit point.", `trap.line.none` "{hero} loses 0 hit points."
- Method: playwright
- How: three heroes open a trap room, one at 10 HP, one at 2 HP and one at 1 HP.
- Pass evidence: the room view shows the 10 HP hero as exactly `8/10 HP` (loses 2), the 2 HP hero as `1/10 HP` (loses 1) and the 1 HP hero as `1/10 HP` (loses 0); the result shows one line per hero, all together on the one held Continue beat (not one Continue per hero): exactly "{hero} loses 2 hit points." for the 10 HP hero, "{hero} loses 1 hit point." for the 2 HP hero and "{hero} loses 0 hit points." for the 1 HP hero, with each hero's name.
- Fails if: no change shown, a hero is shown below 1 HP, a line states a loss the hero did not take, the wrong form is used ("1 hit points"), a hero has no line, or there is more than one Continue.

### EV-10 — Climb takes the stairs (Amended 2026-11-27, Bob via Warden)
- Requirement: the Stairs state shows Climb and Retreat (DEC-566).
- Method: playwright
- How: beat the basement stair guard, with 1 move left; read the buttons; press Climb.
- Pass evidence: the iPad shows **Climb** and **Retreat**, and no Open or Rest; after Climb the map shows the main level, room 1.
- Fails if: no Climb button, Retreat is missing, or the level does not change.

## Survival evals (one per survival invariant in plan.md)

### EV-11 — Map survives Continue
- Requirement: DEC-360.
- Method: playwright
- How: quit on main; Continue.
- Pass evidence: the same `[data-level]`, the same `[data-room][data-cleared]` set and the same group HP.
- Fails if: reset.

### EV-12 — The gear comes back closed after a restart
- Requirement: after a restart and Continue on this screen the Menu and any gear panel come back closed, the game is not paused and the toolbar is back (C3 rule, Bob 2026-10-31 10:37 AM ET).
- Method: playwright
- How: on this screen open a gear panel (Volume), restart the host, Continue.
- Pass evidence: no `[data-menu]` or `[data-panel]`; `paused: false`; every iPad shows the toolbar with "?" and the gear.
- Fails if: the Menu or panel reopens, the game stays paused, or the toolbar is missing.

### EV-13 — The trap line is a held beat with Continue (Bob, 2026-12-05, via Warden)
- Requirement: the screen-spec's "no beat on this screen auto-advances"; Copy row 16 `button.continue` (replaces the retired `tick.auto`).
- Method: playwright
- How: open a trap room; wait 15 s on the result line without pressing; press Continue.
- Pass evidence: the result lines (Copy rows 7, 22, 23; one per hero) stay up with one button, **Continue**, for the full 15 s; the toolbar is visible; after Continue the next prompts show (the next door, or the stairs). No "Moves on by itself." text shows anywhere.
- Fails if: the line moves on by itself, there is no Continue, the next prompts show before Continue, or `tick.auto` text shows.

### EV-14 — The top level is The Warden's room, with the normal room panel (Bob, 2026-12-05, via Warden)
- Requirement: Gamewright's brief check, Q8.
- Method: playwright
- How: clear the tower level's rooms 1 and 2 and open the last room (The Warden's), with 1 move left and then with 0.
- Pass evidence: the iPad shows the normal Tower room panel: the room name, **Fight** and **Retreat**; with 0 moves left only **Fight** shows (DEC-687). The TV shows The Warden's phase-1 painting (`foe.warden~phase-1`) over its whole width, his head in the frame, and no level map (#1412). Fight starts The Warden's battle, which hands to the round picker (C4 10) and C5/08's screens.
- Fails if: the panel shows only Retreat or End turn, Retreat is offered with no move, the board shows another painting or a blank half, or Fight does nothing.

## Assumptions surfaced

- Picks marked "(Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)" are drafts; an eval tied to one changes if Bob picks otherwise.

## OPEN questions

- Resolved Q-C5-01 **[Bob taste call]**: The Tower has no screen cards. What does the board show in the Tower (MEC-076)? Options: (a) reuse the Tomb's two halves (DEC-583): the level's room map left, the room view right; Gamewright files UI cards for it in a design session; (b) the room map only, full width. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
