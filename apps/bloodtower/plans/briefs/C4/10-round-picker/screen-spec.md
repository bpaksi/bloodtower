# Screen spec: C4 / 10-round-picker — The round picker on the iPad: Fight or Retreat, then one action

- Brief: ./plan.md
- Evals: ./eval.md
- Cards: UI-027, DEC-118, DEC-129

## Rules for every screen

- Viewports: Story board 1920×1080 (Samsung TV); iPad 768×1024, portrait, locked by Bob.
- iPad bottom toolbar on every iPad screen: **?** (help) at the left, the **gear** at the right. Help text is this screen's help line in the Copy table in ./plan.md.
- Gear panels display on the Story board; their picks are made on the iPad. The gear never opens a panel on the iPad alone.
Auto-advance: no beat on this screen auto-advances; every step waits for a named button. "All picked" is not a held beat: once the last present hero picks, the round runs and the board goes straight to the round result (C4 09) (Gamewright ruling).
- The board is display only and never scrolls or clips (SCR-013); every story line shows on the board (SCR-014, DEC-057). One primary button per step (SCR-016).
- All story and help text is in the Copy table in ./plan.md (Loremaster, 2026-11-12).

## Purpose

UI-027: the group picks Fight or Retreat; then each present hero picks one action, all at once (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C4-16); the board ticks each hero who has picked. No timer (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C4-11).

## States and player actions

- Board: shows the state and every line "Fight or Retreat? / Waiting on: {hero}. / {hero} has picked. / Everyone has picked. The round begins." (Copy table: board.* rows); never scrolls.
- Gear: opens its panel on the Story board; picks on the iPad. Toolbar: **?** left, gear right.
- Help (?): a help sheet on the iPad, "Choose Fight or Retreat, then each hero picks Attack, Cast a spell, Spend an Advantage, Drink a potion or Guard. The round starts when everyone has picked." (Copy table: help.round-picker), `data-help-screen` = `round-picker`; it sends nothing to the host and does not pause.

## Buttons (exact labels)

- Step 1, the group (every present iPad): **Fight**, **Retreat**.
- Step 2, each present hero: **Attack**, **Cast a spell** (then the spell: **Lightning**, **Fireball**, **Magic Missile**), **Spend an Advantage**, **Drink a potion** (then **On {hero}**), **Guard** (guard virtue). An action the hero cannot take is greyed with its label. After picking: **Change pick** until the last present hero has picked (approved by Bob 2026-10-31 6:16 PM ET, Q-C4-18).
- Tomas's Map (Bob, 2026-12-04, via Warden; DEC-461, DEC-922; mockup `#spend`): no new control. In a quest or Tower room battle, a hero who holds Tomas's Map sees one extra row, **Tomas's Map**, in the **Spend an Advantage** list, shown only to the holder. Spending it uses it up, adds +5 Wild Advantage for the round about to be fought, and the spender adds no fight number that round (DEC-484). It is not offered in map encounters or the day-close battle.
- A sat-out hero: no buttons; "You are sitting out this battle. Watch the board." (Copy table: ipad.sitting-out).

## Mockup state

- `./mockup.html#spend` (tab "Spend · Tomas's Map"; also `#s=9`): the holder's iPad Spend list with one **Tomas's Map** row (sub line "+5 Wild this round", DEC-461) selected, a **Spend** button on the row, and the round total "{N} + 5 Wild", where `{N}` is the party's fight total after the spender's fight number is dropped (DEC-484). The dropped fight number is not shown as its own term (Bob, 2026-12-04 12:18 PM ET). It extends the Spend an Advantage step; UI-038 (the old use button) is retired by DEC-922, so the state is C4/10's. Bob approved it 2026-12-04 (see ./approval.md).

## Tokens

- {hero}, {N}

## What happens next

Back to the loop that called it (see ./plan.md).

## Values (filled from cards)

- Changing a pick: after picking, a hero sees **Change pick** (label and rule approved by Bob 2026-10-31 6:16 PM ET, Q-C4-18); a hero may change their pick until the last present hero has picked; then the round runs (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET) (Q-C4-18). DEC-129 is silent.

## OPEN questions

- Resolved Q-C4-18 **[Bob taste call]**: Can a hero change a pick before the round runs (DEC-129)? Options: (a) yes, until the last present hero has picked; (b) no, a pick locks on tap. Gamewright pick: (a). Resolved: (a), approved by Bob 2026-10-31 6:16 PM ET ("Approve all").

- Resolved Q-C4-16 **[Bob taste call]**: Round actions on the iPads (DEC-129): all at once or in turn? Options: (a) all at once; the board ticks each hero who has picked, and the round runs when all have; (b) in turn order, one iPad at a time. Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
- Resolved Q-C4-11 **[Bob taste call]**: Does a battle round have a timer on the iPads? Options: (a) no timer; the round waits for every present hero; (b) 30 seconds, then a missing pick becomes a normal attack (DEC-129). Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).
- **Answered (Bob, 2026-12-04 12:18 PM ET):** the round total stays "{N} + 5 Wild". The spender's dropped fight number is not shown as its own term. `{N}` is the party's fight total after that number is dropped (DEC-484).
- The Spend row's button label "Spend" and the round total line have no locked Copy slot; they are assumed in the mockup. Loremaster may fill slots.
- Only Tomas's Map is drawn; other spendable cards the holder has would be further rows.
