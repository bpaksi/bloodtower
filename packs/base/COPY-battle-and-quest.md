# Base pack copy: battle, battle ends, quest payout

Final player-facing text for issues #672, #676 and #693, written 2026-11-30 for Loremaster's request m-20261130-fc8b70f5. A later code PR swaps the placeholders for these lines and cites the ids.

**Why this is a note.** `pack.yaml` is a strict schema with no copy section, and base-pack assets have no `text` field. The loader skips Markdown notes in a pack folder (`apps/bloodtower/src/server/pack/v2/load.ts`, `isMarkdownNote`). So the copy is here, and each row names the code constant the swap PR changes. If a later PR adds a pack copy section, these ids move into it unchanged.

**Rules for every row.** Words in braces are filled in by the app. Captions equal the spoken text and stay at or under 120 characters (C4/11 Copy rule). Narration lines have no braces, so one voice clip covers every battle.

## Bob's ruling: gold only in 1.0

**Bob, 2026-11-30, 11:21 AM ET (reward decks, option 2):** a won battle pays gold only at every 1.0 foe level, L1 to L4. No reward card is drawn until 1.1. This extends DEC-120's 27 Nov level-3 note ("the level-3 reward deck is gold only") to every 1.0 level.

What follows from it:

- The victory line is gold-only at every level (`board.victory` below). C4/11's older locked row 1, "Victory. You found {N} gold and a card.", is not used in 1.0.
- The reward narration is gold-only. No card is drawn, so 1.0 has no "card taken" beat to voice. Its line is a 1.1 draft only.
- `board.who-takes`, `button.give`, `board.taken` and `help.reward-and-retreat` (C4/11 rows 2, 3, 4 and 15) stay locked for 1.1. No 1.0 screen shows them.
- #676 needs no reward-deck item definitions. AST-B19, AST-B20 and AST-B21 are not defined here and wait for 1.1.

## #672: Battle copy (C4 slice 1)

| Id | Exact text | Swap path (today's placeholder) | Source |
|----|------------|---------------------------------|--------|
| `board.retreat` | You fell back. It cost {item}. | `RETREAT_COPY.retreat` in `apps/bloodtower/src/web/components/board/RetreatResult.tsx` (was `[COPY: battle.retreat]`; already holds this text) | Confirmed. C4/11 row 5, locked 2026-10-31 (Loremaster). `{item}` is defined under #676 |
| `board.fall` | {hero} fell. It cost {item}. | `RETREAT_COPY.fall` in `RetreatResult.tsx` (was `[COPY: battle.fall]`; already holds this text) | Confirmed. C4/11 row 6, locked 2026-10-31. With two or more fallen, `{hero}` is the joined names ("Hero A and Hero B") |
| `ipad.cover.prompt` | Does {hero} cover the retreat? | `ROUND_COPY.coverPrompt` in `apps/bloodtower/src/web/components/device/RoundPicker.tsx` (stand-in "{hero}: cover the last attack?") | New, Loremaster. DEC-680, UI-027 |
| `button.cover.yes` | Cover the retreat | `battleLabel`, verb `battle-cover`, last part `yes`, in `apps/bloodtower/src/engine/loops/battle/play.ts` (stand-in "Cover the last attack") | New, Loremaster |
| `button.cover.no` | No cover | `battleLabel`, verb `battle-cover`, last part `no`, in `play.ts` (stand-in "Do not cover it") | New, Loremaster |
| `board.battle-victory` | The foe falls. Victory. | `BATTLE_COPY.victory` in `apps/bloodtower/src/web/components/board/BattleScene.tsx` (no change) | Confirmed. C4/09. The gold Reveal (`board.victory`) comes after it |

Narration for the battle beats. Each is one voice clip, spoken by the narrator. The clip's beat waits for the audio to end instead of the 4 s fallback (Q-C4-17).

| Id | Beat | Exact text (spoken and captioned) |
|----|------|-----------------------------------|
| `vo.narrator.battle-round-won` | Round won | A clean strike. The foe gives ground. |
| `vo.narrator.battle-round-lost` | Round lost | The foe strikes back, and the blow lands. |
| `vo.narrator.battle-victory` | Victory | The foe falls. The field is yours. |

The victory narration names no card, as Bob's ruling requires.

**The board's "Pick for" row.** There is no separate board copy row, and none is needed. The board reuses the locked C4/10 slots `button.pick-for` = "Pick for {hero}" and `ipad.pick-for.note` = "Sets Guard, or a normal attack if they cannot Guard." (filled 2026-11-15). Both are already wired in `BATTLE_COPY.pickFor` and `BATTLE_COPY.pickForNote` in `BattleScene.tsx` (DEC-928). I found no gap.

## #676: Battle-ends copy (C4 slice 2)

| Id | Exact text | Swap path (today) | Source |
|----|------------|-------------------|--------|
| `board.victory` | Victory. You found {N} gold. | `REWARD_COPY.victoryGoldOnly` in `apps/bloodtower/src/web/components/board/BattleReward.tsx`. In 1.0 this is the only victory line. `REWARD_COPY.victory` (the "and a card" line) waits for 1.1 | New 1.0 row, Loremaster, by Bob's ruling of 2026-11-30. It replaces C4/11 row 1 for 1.0 |
| `cost.hit-point` | 1 hit point | `retreatCost` in `RetreatResult.tsx` | Confirmed (today's text) |
| `cost.hit-points` | {N} hit points | `retreatCost` | Confirmed (today's text). Used for any N other than 1 |
| `cost.hits-and-move` | {hits} and a move | `retreatCost`. `{hits}` is `cost.hit-point` or `cost.hit-points` | Confirmed (today's text). DEC-313 |
| `cost.move` | a move | `retreatCost`, a move spent with no hit | Confirmed (today's text) |
| `cost.nothing` | nothing | `retreatCost`, the zero-cost fallback. It reads "You fell back. It cost nothing." | Confirmed (today's text) |
| `cost.gold` | {N} gold | `retreatLines` in `RetreatResult.tsx` passes `REWARD_COPY.gold(end.lost)` as the fall's `{item}`. Swap it to this id. **When `{N}` is 0, use `cost.nothing` instead**, so the line never reads "It cost 0 gold." | New, Loremaster |
| `board.hero-gold` | {N} gold left | The hero-gold rows in `RetreatResult` (`<span>{REWARD_COPY.gold(row.gold)}</span>`). Shown beside the hero's name | New, Loremaster. "left" says it is the purse after the cost, not the amount lost |

`reveal.gold` = "{N} gold" (C4/11 row 8) stays the reward Reveal's gold row. `board.hero-gold` is a separate row, so the two can differ.

Narration for the battle-end beats:

| Id | Beat | Exact text (spoken and captioned) | Note |
|----|------|-----------------------------------|------|
| `vo.narrator.battle-reward` | Reward | You search the fallen and gather what coin they carried. | Gold only (Bob's ruling) |
| `vo.narrator.battle-retreat` | Retreat result | You break away and fall back. It was not free. | |
| `vo.narrator.battle-fall` | Fall result | Beaten, you drag yourselves clear. The foe takes its toll. | |
| `vo.narrator.battle-card-taken` | Card taken | The prize changes hands. | **1.1 draft only.** No card is drawn in 1.0, so this beat never shows. Do not record or wire it for 1.0 |

## #693: Quest payout copy

| Id | Exact text | Swap path | Source |
|----|------------|-----------|--------|
| `quest.gold` | {N} gold shared by the group | `QUEST_SCENE_COPY.questGold` in `apps/bloodtower/src/web/components/board/QuestScene.tsx` (placeholder "{n} gold to the group"). `{N}` stays the number from tuning (`gold.won_quest` in `packs/base/tuning.yaml`), never a hardcoded 10 | New, Loremaster. DEC-827, DEC-646 |

The line is one item in the rewards line, `You gain: {reward}`, which joins items with ", ". So it has no comma of its own. With today's tuning it reads "You gain: 10 gold shared by the group". The `quest +{n}` badge (`QUEST_SCENE_COPY.badgeQuestGold`) is unchanged.

The split (evenly among the heroes present, any extra coin to the poorest) is too long for the rewards line. If a help panel ever explains it, use `help.quest-gold`: "Quest gold is split evenly. Any coin left over goes to whoever has least." No screen needs it today.

`QuestScene.test.ts` follows the new line in the swap PR.

## Follow-ups

- **Swap PR (kind:code):** put these lines into the constants named above. It touches `RetreatResult.tsx`, `BattleReward.tsx`, `RoundPicker.tsx`, `play.ts`, `QuestScene.tsx` and their tests. It also adds the `cost.nothing` fallback for a 0-gold fall.
- **Battle narration clips (kind:art, Illusionist):** the six 1.0 `vo.narrator.battle-*` lines above (all but `battle-card-taken`) need voice clips and asset rows. Base-pack assets have no `text` or `speaker` field today, so either the schema gains them or the clips are declared with this note as their text source. Add their rows to `docs/assets/inventory.md` when they are declared.
- **C4/11 Copy table:** row 1 (`board.victory`, "… gold and a card.") is wrong for 1.0. The brief should say the gold-only line above holds for 1.0 and row 1 waits for 1.1. That brief is outside this issue's Touches, so its owner (Gamewright) amends it.
- **DEC-120 card:** add Bob's 2026-11-30 ruling (gold only at every 1.0 level) beside the level-3 note. This is Gamewright's card, so it is not edited here.
- **1.1:** the reward decks AST-B19, AST-B20 and AST-B21, and the card-taken narration.
