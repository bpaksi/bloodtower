# The Ruined Keep — Warden Roaming Copy (Loremaster, #1160)

Scope: 1.0 Warden roaming in *The Ruined Keep* (`DEC-1036`, `UI-053`, `UI-054`). Printed Board space names only; no TV map; no new art or audio assets. Existing VO is reused where a matching clip exists; no first-arrival line is added because none exists in the pack (`PT-33`).

## Threat bar (`UI-047`, `UI-053`)

| Slot | Copy |
| --- | --- |
| `warden.threat.entering` | `The Warden stirs at the Tower — {days} {days == 1 ? "day" : "days"} to {target}.` |
| `warden.threat.roaming` | `The Warden: {space} ({days} {days == 1 ? "day" : "days"} to {target})` |
| `warden.threat.sameSpace` | `The Warden: {space} (with {target})` |
| `warden.threat.returned` | `The Warden waits in the Tower.` |

## Day's effects panel (`UI-053`)

| Slot | Copy |
| --- | --- |
| `warden.effect.move` | `The Warden moves to {space}.` |
| `warden.effect.arriveBuilding` | `The Warden reaches {space} and leaves a skull.` |
| `warden.effect.arriveWild` | `The Warden reaches {space}.` |
| `warden.effect.strike` | `The Warden strikes at {space}.` |
| `warden.effect.cancelledByLock` | `The Lock holds him back tonight. The Warden returns to the Tower.` |
| `warden.effect.returned` | `The Warden returns to the Tower.` |

## Physical token confirmation (`MEC-034 .27`, `UI-053`)

| Slot | Copy |
| --- | --- |
| `warden.token.enter.title` | `The Warden enters the Board` |
| `warden.token.enter.line` | `Set the Warden's token beside the Tower. He hunts from dusk.` |
| `warden.token.move.title` | `Move the Warden` |
| `warden.token.move.line` | `Move the Warden's token to {space}.` |
| `warden.token.moveBuilding.line` | `Move the Warden's token to {space} and place 1 skull there.` |
| `warden.token.return.title` | `The Warden returns` |
| `warden.token.return.line` | `Take the Warden's token off the Board. He waits in the Tower.` |
| `warden.token.done` | `Done` |

## Unknown-count arrival fallen check (`DEC-1003`)

| Slot | Copy |
| --- | --- |
| `warden.fallen.prompt` | `The Warden added a skull to {space}. Did {space} fall?` |
| `warden.fallen.yes` | `Yes, it fell` |
| `warden.fallen.no` | `No, it stands` |

## Strike Reveal & iPad picks (`UI-054`)

| Slot | Copy |
| --- | --- |
| `warden.strike.title` | `The Warden strikes` |
| `warden.strike.line` | `The Warden strikes at {space}. Take a corruption, or lose {hp} hit points.` |
| `warden.strike.pickCorruption` | `Take a corruption` |
| `warden.strike.pickHp` | `Lose {hp} hit points` |
| `warden.strike.tookCorruption` | `{hero} takes a corruption.` |
| `warden.strike.tookHp` | `{hero} loses {hp} hit points.` |
| `warden.strike.pickFor` | `Pick for {hero}` |

## Check the Board (`UI-033`, `#1165`) & Continue piece check

| Slot | Copy |
| --- | --- |
| `warden.board.absent` | `The Warden is not on the Board.` |
| `warden.board.entering` | `The Warden waits at the Tower edge, hunting {target} at {targetSpace}.` |
| `warden.board.roaming` | `The Warden stands at {space}, hunting {target} at {targetSpace}.` |
| `warden.board.returned` | `The Warden waits in the Tower.` |
| `warden.pieceCheck` | `Set the Warden's token on {space}.` |
| `warden.pieceCheck.towerEdge` | `Set the Warden's token beside the Tower.` |
