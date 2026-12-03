# The Ruined Keep copy: battle-option quests (#850)

Final player-facing text for issue #850 (follow-up to PR #838), written 2026-12-03 by Loremaster. Every line is taken word for word from `research/stories/ruined-keep/script.md`, which Bob accepted on 2026-11-06 (status line, `script.md:9`). Nothing here is a new line of story. A later code PR (kind:code) puts the lines into `QUEST_COPY` and the iPad heading.

**Why this is a note.** `pack.yaml` has no copy section, and quest titles, openings and outcomes live in `QUEST_COPY` in code (`apps/bloodtower/src/web/components/board/QuestScene.tsx`). The loader skips Markdown notes in a pack folder (`apps/bloodtower/src/server/pack/v2/load.ts`, `isMarkdownNote`). The voiced lines are not declared as `line` rows in `pack.yaml` in this change, because three asset tests pin the pack's exact rows and ids (see "Pack rows to declare"), and those tests are code.

**Rules for every row.** DEC-834 voice. Captions equal the spoken text and stay at or under 120 characters. No line names or counts the party. The narrator is audio plus captions only.

## Lines for #850

| Quest | Where it shows | Id | Exact text (spoken and captioned) | Chars | Code slot to fill |
|-------|----------------|----|-----------------------------------|-------|-------------------|
| The Lock | Board: quest name on the scene | `quest.lock.title` | The Lock | 8 | `QUEST_COPY.lock.title` |
| The Lock | Board: opening, step "choose" | `lock.opening~vo-01` | The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring. | 116 | `QUEST_COPY.lock.opening[0]` |
| The Last Stand | Board: quest name on the scene | `quest.last-stand.title` | The Last Stand | 14 | `QUEST_COPY["last-stand"].title` |
| The Last Stand | Board: opening, step "choose" | `last-stand.opening~vo-01` | On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now. | 98 | `QUEST_COPY["last-stand"].opening[0]` |
| The Last Stand | Board: result line after the battle is won by Fight (option `hold-the-gate`, "Hold the line") | `last-stand.fight-won~vo-01` | The last of his guard goes down in the grass. Nothing stands between you and the Tower. | 87 | `QUEST_COPY["last-stand"].outcome["hold-the-gate"]` |
| The Ambush | Board: result line after the battle is won by Fight (option `fight`) | `ambush.fight-won~vo-01` | The last raider runs. Every scratched crest on their shields was the same shape. | 80 | `QUEST_COPY.ambush.outcome.fight` |

The title ids are copy ids only (titles are not voiced and have no asset row). The four `~vo-01` ids are the voice-line ids (`scene.moment~variant`, DEC-622), to be declared as below.

The Ambush's opening, toll lines and end hook already exist in `QUEST_COPY.ambush`; only its Fight-win line is new.

## Pack rows to declare (for the code PR)

Append these to `assets:` in `packs/test/pack.yaml`. They use `status: placeholder`, as the 13 other Loremaster lines do: a `draft` line with no file fails `pack:lint` (P2-2, "is missing a file on disk"), and a placeholder only warns (W-asset). They change the pack's row and id sets, so the same PR must update the three tests that pin them: `apps/bloodtower/src/assets/needs/demoPack.test.ts` (appended-rows list), `apps/bloodtower/src/assets/needs/needs.test.ts` (the exact id set for the test pack, 51 ids to 55) and `apps/bloodtower/src/assets/lint/lint.test.ts` (A1-19 count, "1 referenced id has no index entry yet", which becomes 5).

```yaml
  - {id: "lock.opening~vo-01", type: line, target: storyboard, status: placeholder, speaker: narrator, text: "The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring."}
  - {id: "last-stand.opening~vo-01", type: line, target: storyboard, status: placeholder, speaker: narrator, text: "On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now."}
  - {id: "last-stand.fight-won~vo-01", type: line, target: storyboard, status: placeholder, speaker: narrator, text: "The last of his guard goes down in the grass. Nothing stands between you and the Tower."}
  - {id: "ambush.fight-won~vo-01", type: line, target: storyboard, status: placeholder, speaker: narrator, text: "The last raider runs. Every scratched crest on their shields was the same shape."}
```

## iPad heading (`PlaceMenu.tsx`, `fightHeadOf`)

`fightHeadOf` heads a Fight choice with a label and a title, and falls back to "Scene" / "Scene" for every quest but The Ambush. The Last Stand offers Fight, so it needs its own heading:

| Quest | `label` | `title` |
|-------|---------|---------|
| The Last Stand | Last Stand | The Last Stand |
| The Lock | Lock | The Lock |

The Lock offers no Fight (see below), so its heading shows only if a later ruling gives it one.

## The Lock has no Fight-win line

Issue #850 asks for a Fight-win line for The Lock. None is written: *Force it*, The Lock's only battle option, was dropped by Bob on 2026-12-02 via Warden (DEC-674; `research/game-design/c4-rulings-2026-12-02.md` ruling 2; `script.md:144`). Without the Signet, The Lock stays disabled. `packs/test/pack.yaml` on `main` still carries `force-it` because #450's build PR has not removed it yet. When that PR lands, The Lock has no Fight to win. If Bob brings Force it back, the line is still to be written.

## Accepted lines the wiring also needs (not new, not declared as voice rows here)

`QuestCopy` requires an `outcome` map and an `endHook` for each quest, and today neither quest has a `QUEST_COPY` entry at all. These lines are already accepted in `script.md`; they are listed so the code PR does not leave a blank.

| Quest | Where it shows | Source (`script.md`) | Exact text |
|-------|----------------|----------------------|------------|
| The Lock | Result after Turn the Signet (`outcome["turn-the-signet"]`) | `:141` | The ring turns in the lock. The gate opens without a sound. |
| The Lock | End hook | `:142` | The Tower road is open. |
| The Last Stand | Result after Fall back (`outcome["rally-the-guard"]`) | `:156` | You give ground. They don't follow. They don't need to. |
| The Last Stand | End hook | none in the script | Leave `endHook` empty, as the `road` entry does (`questWords` skips an empty hook). Chapter 3's win line follows the quest |
