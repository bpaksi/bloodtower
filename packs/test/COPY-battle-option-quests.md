# The Ruined Keep copy: battle-option quests (#850)

Final player-facing text for issue #850 (follow-up to PR #838), by Loremaster. Round 1 wrote the note (2026-12-03). Round 2 (2026-12-04, Bob via Warden) wires the lines into code and declares the voice rows. Every line is word for word from `research/stories/ruined-keep/script.md` (accepted by Bob, 2026-11-06), except the Lock reserve line marked below.

**Where the words live.** Quest titles, openings and results are in `QUEST_COPY` in `apps/bloodtower/src/web/components/board/QuestScene.tsx`. The iPad's Fight heading is `FIGHT_HEADS` in `apps/bloodtower/src/web/components/device/PlaceMenu.tsx`. The spoken lines are `line` rows in `packs/test/pack.yaml` (status `placeholder`: a `draft` line with no file fails `pack:lint` P2-2). The tests that pin the pack's rows and ids (`demoPack.test.ts`, `needs.test.ts`, `lint.test.ts`) list them too.

**Rules for every row.** DEC-834 voice. Captions equal the spoken text and stay at or under 120 characters. No line names or counts the party. The narrator is audio plus captions only.

## Lines

| Quest | Where it shows | Id | Exact text (spoken and captioned) | Chars |
|-------|----------------|----|-----------------------------------|-------|
| The Lock | Board: quest name | `quest.lock.title` | The Lock | 8 |
| The Lock | Board: opening | `lock.opening~vo-01` | The gate on the Tower road is sealed with iron and the Warden's crest. In the middle is a hollow the size of a ring. | 116 |
| The Lock | Board: result after Force it (Fight) is won | `lock.fight-won~vo-01` | The gate gives way. The Warden's crest cracks across the iron. | 62 |
| The Last Stand | Board: quest name | `quest.last-stand.title` | The Last Stand | 14 |
| The Last Stand | Board: opening | `last-stand.opening~vo-01` | On the Grass Sea, his sworn guard waits in a line, shields locked. They wear his crest openly now. | 98 |
| The Last Stand | Board: result after Hold the line (Fight) is won | `last-stand.fight-won~vo-01` | The last of his guard goes down in the grass. Nothing stands between you and the Tower. | 87 |
| The Ambush | Board: result after Fight is won | `ambush.fight-won~vo-01` | The last raider runs. Every scratched crest on their shields was the same shape. | 80 |

Titles are not voiced and have no asset row.

## The Lock's Fight line is a reserve line

`script.md:144` and DEC-674 say Bob dropped *Force it* on 2026-12-02 (`research/game-design/c4-rulings-2026-12-02.md` ruling 2). It is still the Lock's battle option in `packs/test/pack.yaml` on `main`, because #450's build PR has not removed it, so a group can win it by Fight today. `lock.fight-won~vo-01` is written for that case and is not in `script.md`. When #450 removes `force-it`, it removes `QUEST_COPY.lock.outcome["force-it"]`, this row in `pack.yaml`, the three pinned test lists and the inventory row with it.

## iPad Fight heading

| Quest | `label` | `title` |
|-------|---------|---------|
| The Ambush | Ambush | The Ambush |
| The Lock | Lock | The Lock |
| The Last Stand | Last Stand | The Last Stand |

Any other quest that offers Fight keeps "Scene" / "Scene".

## Other lines already in `QUEST_COPY` for these quests

| Quest | Where it shows | Source (`script.md`) | Text |
|-------|----------------|----------------------|------|
| The Lock | Result after Turn the Signet | `:141` | The ring turns in the lock. The gate opens without a sound. |
| The Lock | End hook | `:142` | The Tower road is open. |
| The Last Stand | Result after Fall back | `:156` | You give ground. They don't follow. They don't need to. |
| The Last Stand | End hook | none in the script | Empty, like `road` (`questWords` skips an empty hook). Chapter 3's win line follows the quest |
