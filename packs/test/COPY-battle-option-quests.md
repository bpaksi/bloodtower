# The Ruined Keep copy: battle-option quests (#850)

Final player-facing text for issue #850 (follow-up to PR #838), by Loremaster. Round 1 wrote the note (2026-12-03). Round 2 (2026-12-04, Bob via Warden) wires the lines into code and declares the voice rows. Every line is word for word from `research/stories/ruined-keep/script.md` (accepted by Bob, 2026-11-06), except The Lock's Walk away line marked below.

**Where the words live.** Quest titles, openings and results are in `QUEST_COPY` in `apps/bloodtower/src/web/components/board/QuestScene.tsx`. The iPad's Fight heading is `FIGHT_HEADS` in `apps/bloodtower/src/web/components/device/PlaceMenu.tsx`. The spoken lines are `line` rows in `packs/test/pack.yaml` (status `placeholder`: a `draft` line with no file fails `pack:lint` P2-2). The tests that pin the pack's rows and ids (`demoPack.test.ts`, `needs.test.ts`, `lint.test.ts`) list them too.

**Rules for every row.** DEC-834 voice. Captions equal the spoken text and stay at or under 120 characters. No line names or counts the party. The narrator is audio plus captions only.

## Lines

| Quest | Where it shows | Id | Exact text (spoken and captioned) | Chars |
|-------|----------------|----|-----------------------------------|-------|
| The Lock | Board: quest name | `quest.lock.title` | The Lock | 8 |
| The Lock | Board: opening | `lock.opening~vo-01` | The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring. | 116 |
| The Lock | Board: result after Walk away (Bob, 2026-12-04; Loremaster) | `lock.walked-away~vo-01` | The gate stays shut. Whatever fits that hollow, you don't have it yet. | 70 |
| The Last Stand | Board: quest name | `quest.last-stand.title` | The Last Stand | 14 |
| The Last Stand | Board: opening | `last-stand.opening~vo-01` | On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now. | 98 |
| The Last Stand | Board: result after Hold the line (Fight) is won | `last-stand.fight-won~vo-01` | The last of his guard goes down in the grass. Nothing stands between you and the Tower. | 87 |
| The Ambush | Board: result after Fight is won | `ambush.fight-won~vo-01` | The last raider runs. Every scratched crest on their shields was the same shape. | 80 |

Titles are not voiced and have no asset row.

## The Lock has no Fight line; Walk away has its own line

Bob dropped *Force it* on 2026-12-02 (`script.md:144`, DEC-674, `research/game-design/c4-rulings-2026-12-02.md` ruling 2). On 2026-12-04 Bob replaced it with a no-cost *Walk away* option (label "Walk away", copy id `lock.option.walk-away`; DEC-654, DEC-674), which uses #650's leave effect, so The Lock stays open. Loremaster's result line for it is `lock.walked-away~vo-01`: "The gate stays shut. Whatever fits that hollow, you don't have it yet." It replaces the reserve line `lock.fight-won~vo-01`, which went with the Lock's Fight heading. The line is a `placeholder` until a voice file is packed.

## iPad Fight heading

| Quest | `label` | `title` |
|-------|---------|---------|
| The Ambush | Ambush | The Ambush |
| The Last Stand | Last Stand | The Last Stand |

Any other quest that offers Fight keeps "Scene" / "Scene".

## Other lines already in `QUEST_COPY` for these quests

| Quest | Where it shows | Source (`script.md`) | Text |
|-------|----------------|----------------------|------|
| The Lock | Result after Turn the Signet | `:141` | The ring turns in the lock. The gate opens without a sound. |
| The Lock | End hook | `:142` | The Tower road is open. |
| The Last Stand | Result after Fall back | `:156` | You give ground. They don't follow. They don't need to. |
| The Last Stand | End hook | none in the script | Empty, like `road` (`questWords` skips an empty hook). Chapter 3's win line follows the quest |
