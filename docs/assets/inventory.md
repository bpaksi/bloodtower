# Bloodtower asset inventory

Identification only. Nothing here makes, approves or changes any art, voice or text. Read from `bpaksi/bloodtower` main at `f1ddb6a` (2026-11-26).

## How to read this

**Needs** come from `apps/bloodtower/spec.md` (screens, D20), each pack's `pack.yaml` and script files, `apps/bloodtower/plans/briefs/C5/05-art-through-a1/approval.md` (the 43 Ruined Keep ids), `apps/bloodtower/plans/visuals-prompts.md` (delivered dialog frame and window mask), and asset ids or asset paths named in code (`apps/bloodtower/src`, tests excluded). For Dracula, `packs/dracula/pack.yaml` has no `assets:` list, so the picture needs come from `research/game-design/specs/dracula/D-06-art-and-vo.md` (111 ids) and the lines from `research/game-design/specs/dracula/D-06-vo-manifest.md` (255 lines). For the Ruined Keep, the `used by` column and the line text come from `research/game-design/specs/C5-05-ruined-keep-art.md` and `research/stories/ruined-keep/script.md`.

**Exists** is the files in `packs/*/assets/`, `apps/bloodtower/public/`, `apps/bloodtower/src/web/public/` and `assets/app-icon/`, plus the `status` on each `assets:` entry in `pack.yaml`.

**State** is one of these:
- **final**, **draft** or **placeholder**: the `status` declared in `pack.yaml`. For UI files, the status in their own manifest.
- **missing file**: something needs the asset, but no file exists and `pack.yaml` doesn't declare it.
- **not declared**: the file exists, but no `pack.yaml` entry or manifest gives it a status.

A placeholder that has no file is marked "(no file)".

**Blocked on** is one of these:
- **final text**: the words aren't final yet.
- **Bob's art hold**: drafts allowed for 1.0 — AI may make and render 1.0 art, voice and sound as drafts (status `draft`). Nothing becomes final until Bob ticks it in approval.md (C5-05, DEC-384). Dracula (1.2) stays on hold (see `apps/bloodtower/plans/catchup/design-freeze.md:23`).
- **nothing**.

**Paths that don't exist** (checked, not guessed):
- `packs/test/assets/index.json`. `approval.md:10` says its checklist has "one line per asset id in `packs/test/assets/index.json`", and `eval.md:36` and `:45` check against it.
- `packs/dracula/assets/index.json`.
- `packs/test/assets/grey-stair-04.png` and `packs/test/assets/grey-stair-04-glow.png`, still named in `apps/bloodtower/src/web/components/board/OpeningMoment.tsx` as the engine opening's motion still. The files are missing, so that moment shows unavailable. Declared, not removed: the engine still plays `OPENING_MOMENTS` (`grey-stair.01`–`.04`) after Begin.
- `packs/dracula` has no `assets:` block, and `packs/test` has no `quests.yaml`.

## Totals

| Pack | Total | Final | Draft | Placeholder | Missing file | Not declared |
|---|---|---|---|---|---|---|
| packs/base | 20 | 20 | 0 | 0 | 0 | 0 |
| packs/test (The Ruined Keep) | 63 | 52 | 0 | 5 | 2 | 4 |
| packs/dracula: pictures | 112 | 0 | 0 | 0 | 5 | 107 |
| packs/dracula: voice lines (D-06 manifest) | 255 | 0 | 0 | 0 | 255 | 0 |
| UI (app-level) | 13 file rows (55 files) + 2 code-only rows | 1 row (Keeper avatar, 14 files) | 0 | 0 | 0 | 12 rows |

Not counted above:
- the 152 Dracula mouth ids in `cast.yaml` (they wait for asset-studio 0.3, DEC-843; D-06:181)
- the 346 old-plot lines in `packs/dracula/script.yaml`, which D-06:254 says to retire
- the 17 deferred Long lines

---

## 1. Tables

### packs/base

| asset id | type | used by | state | blocked on |
|---|---|---|---|---|
| `portrait.hero-a` … `portrait.hero-f` (6) | portrait | Claim Heroes, the hunter roll and iPad cards (`PortraitCard.tsx`; `pack.yaml:17,27,37,47,57,67`) | final, 2048×2048 (`packs/base/assets/portrait.hero-{a..f}.webp`; `pack.yaml:96-101`; AI art 2026-11-26, marked final by #654) | nothing (names set by Bob 2026-12-03, #816: Halden, Tilda, Silas, Fenn, Calder, Rhian; art approved by Bob 2026-11-27, approval.md, base pack list) |
| seal boons `glyph-road`, `glyph-keep`, `glyph-warden` (3) | seal glyph and boon text | The seal-break Reveal and Set the table (#450, DEC-303, Q-C3-17; `seal_boons` at the end of `pack.yaml`). The board still draws one shared mark for every glyph (`SealBreak.tsx`; wiring the three files is code, not part of #899) | final glyph art (`packs/base/pack.yaml:113-115`, `assets/glyph-road.webp`, `glyph-keep.webp`, `glyph-warden.webp`, 2026-12-06, #899: procedural ink medallions, no AI model, 512×512 WebP with alpha, accent #d4543a); the boon text is final in `pack.yaml`, Loremaster's words accepted by Bob 2026-12-05, #898; all three still give "next roll +1 move"; art approved by Bob 2026-12-06, #899 comment | nothing |
| ~~`vo.hero-a` … `vo.hero-f` (6)~~ | voice line | retired from 1.0. **Ruled 2026-11-26 (Bob):** heroes are not voiced; only the Loremaster is (DEC-099). The asset entries are removed, and so are the heroes' `voice:` ids: `voice` is optional on the hero schema (ruling 28, #650 item 3, which supersedes #645) | retired (not counted) | nothing |
| `snd.listen-nothing` | effect | Tomb listen, no room (C5-05:108; engine default, DEC-618) | final (`packs/base/pack.yaml:97`, `packs/base/assets/snd.listen-nothing.m4a`, 2026-12-03, #660 v3: m4a AAC-LC mono 48 kHz, 2.5 s, ≈ −20 LUFS; deeper/broodier excerpt of the #659 `pg-music` bed only; marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:52 AM ET, approval.md, base pack listen sounds, #660) |
| `snd.listen-trap` | effect | Tomb listen, trap (C5-05:109) | final (`packs/base/pack.yaml:98`, `packs/base/assets/snd.listen-trap.m4a`, 2026-12-03, #660 v3: m4a AAC-LC mono 48 kHz, 2.5 s, ≈ −20 LUFS; the same shared `pg-music` bed plus one brief mid gust of wind; marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:52 AM ET, approval.md, base pack listen sounds, #660) |
| `snd.listen-battle` | effect | Tomb listen, battle (C5-05:110) | final (`packs/base/pack.yaml:99`, `packs/base/assets/snd.listen-battle.m4a`, 2026-12-03, #660 v3: m4a AAC-LC mono 48 kHz, 2.5 s, ≈ −20 LUFS; the same shared `pg-music` bed plus one brief mid rustle/shift; marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:52 AM ET, approval.md, base pack listen sounds, #660) |
| `snd.battle_start` | effect | The battle horn, SND-037 (CUE-010; DEC-616 beat 1), played once on the Story board at a battle's start when no tower is connected (`BattleScene.tsx` `HORN_ASSET_ID`, Q-C4-14) | final (`packs/base/pack.yaml:108`, `packs/base/assets/snd.battle_start.m4a`, 2026-11-30, m4a AAC-LC mono 48 kHz, 2.90 s source / 3.07 s packaged, ≈ −20 LUFS). Source: Wikimedia Commons [File:Carnyx.ogg](https://commons.wikimedia.org/wiki/File:Carnyx.ogg), a recording of a Celtic carnyx (war trumpet) played and uploaded by Kabuto 7, 6 May 2012, [CC BY-SA 3.0 Unported](https://creativecommons.org/licenses/by-sa/3.0/). The packed file is a CC BY-SA 3.0 adaptation: one blast trimmed (4.95–7.85 s of the original), light outdoor early-reflection reverb, mono 48 kHz, loudness-normalized to −20 LUFS. `assetIdSchema` allows `_`, so the id is declared as written | nothing for the asset: Bob ticked it in approval.md (base pack battle horn) on 2026-12-02 (#826). A code follow-up (#825) may still be needed so `/packs/base/by-id/snd.battle_start` can serve a `path:` pack entry (today `by-id` reads `assets/index.json`, which is not in the repo) |
| `vo.narrator.battle-round-won` | voice line | Battle narration, Round won beat (#671, #677; `COPY-battle-and-quest.md`). The beat waits for the audio to end instead of the 4 s fallback (Q-C4-17). Wiring is a kind:code follow-up | final (`packs/base/pack.yaml:106`, `packs/base/assets/vo.narrator.battle-round-won.m4a`, 2026-12-02, Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 5.55 s, ≈ −18 LUFS; marked final 2026-12-04). Spoken text and caption: "A clean strike. The foe gives ground." | nothing for the asset: Bob ticked it in approval.md (base pack battle narration) on 2026-12-04 9:45 AM ET (#875). A kind:code follow-up is still needed so the battle beats play the clips (and the schema note for text and speaker) |
| `vo.narrator.battle-round-lost` | voice line | Battle narration, Round lost beat (#671, #677; `COPY-battle-and-quest.md`). The beat waits for the audio to end instead of the 4 s fallback (Q-C4-17). Wiring is a kind:code follow-up | final (`packs/base/pack.yaml:107`, `packs/base/assets/vo.narrator.battle-round-lost.m4a`, 2026-12-02, Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 5.61 s, ≈ −18 LUFS; marked final 2026-12-04). Spoken text and caption: "The foe strikes back, and the blow lands." | nothing for the asset: Bob ticked it in approval.md (base pack battle narration) on 2026-12-04 9:45 AM ET (#875). A kind:code follow-up is still needed so the battle beats play the clips (and the schema note for text and speaker) |
| `vo.narrator.battle-victory` | voice line | Battle narration, Victory beat (#671, #677; `COPY-battle-and-quest.md`). The beat waits for the audio to end instead of the 4 s fallback (Q-C4-17). Wiring is a kind:code follow-up | final (`packs/base/pack.yaml:108`, `packs/base/assets/vo.narrator.battle-victory.m4a`, 2026-12-02, Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 5.48 s, ≈ −18 LUFS; marked final 2026-12-04). Spoken text and caption: "The foe falls. The field is yours." | nothing for the asset: Bob ticked it in approval.md (base pack battle narration) on 2026-12-04 9:45 AM ET (#875). A kind:code follow-up is still needed so the battle beats play the clips (and the schema note for text and speaker) |
| `vo.narrator.battle-reward` | voice line | Battle narration, Reward (gold only) beat (#671, #677; `COPY-battle-and-quest.md`). The beat waits for the audio to end instead of the 4 s fallback (Q-C4-17). Wiring is a kind:code follow-up | final (`packs/base/pack.yaml:109`, `packs/base/assets/vo.narrator.battle-reward.m4a`, 2026-12-02, Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 5.53 s, ≈ −18 LUFS; marked final 2026-12-04). Spoken text and caption: "You search the fallen and gather what coin they carried." | nothing for the asset: Bob ticked it in approval.md (base pack battle narration) on 2026-12-04 9:45 AM ET (#875). A kind:code follow-up is still needed so the battle beats play the clips (and the schema note for text and speaker) |
| `vo.narrator.battle-retreat` | voice line | Battle narration, Retreat result beat (#671, #677; `COPY-battle-and-quest.md`). The beat waits for the audio to end instead of the 4 s fallback (Q-C4-17). Wiring is a kind:code follow-up | final (`packs/base/pack.yaml:110`, `packs/base/assets/vo.narrator.battle-retreat.m4a`, 2026-12-02, Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 6.17 s, ≈ −18 LUFS; marked final 2026-12-04). Spoken text and caption: "You break away and fall back. It was not free." | nothing for the asset: Bob ticked it in approval.md (base pack battle narration) on 2026-12-04 9:45 AM ET (#875). A kind:code follow-up is still needed so the battle beats play the clips (and the schema note for text and speaker) |
| `vo.narrator.battle-fall` | voice line | Battle narration, Fall result beat (#671, #677; `COPY-battle-and-quest.md`). The beat waits for the audio to end instead of the 4 s fallback (Q-C4-17). Wiring is a kind:code follow-up | final (`packs/base/pack.yaml:111`, `packs/base/assets/vo.narrator.battle-fall.m4a`, 2026-12-02, Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 7.39 s, ≈ −18 LUFS; marked final 2026-12-04). Spoken text and caption: "Beaten, you drag yourselves clear. The foe takes its toll." | nothing for the asset: Bob ticked it in approval.md (base pack battle narration) on 2026-12-04 9:45 AM ET (#875). A kind:code follow-up is still needed so the battle beats play the clips (and the schema note for text and speaker) |

### packs/test: The Ruined Keep

The 43 ids from `approval.md:12-54`, then the assets that code needs.

| asset id | type | used by | state | blocked on |
|---|---|---|---|---|
| `place.village` | place | Building menu and place caption (`placeCaption.ts:7`) | final (`pack.yaml:208`, `assets/place-village.jpg`). Repainted in oil at 1920×1080 on 2026-11-26 (Gamewright ruling 3; Bob lifted the C5-05 §7 no-repaint hold), marked final by #654. | nothing (approved by Bob 2026-11-27, approval line 12, #654) |
| `place.bazaar` | place | Building menu and place caption (`placeCaption.ts:8`) | final (`pack.yaml:209`, `assets/place-bazaar.jpg`; recropped 2026-11-26 from 864×1152 to 16:9, DEC-347, then repainted in oil at 1920×1080 the same day with both lantern tops whole, Gamewright rulings 3 and 24; Bob lifted the no-repaint hold; marked final by #654) | nothing (approved by Bob 2026-11-27, approval line 13, #654) |
| `place.citadel` | place | Building menu and place caption (`placeCaption.ts:9`) | final (`pack.yaml:210`, `assets/place-citadel.jpg`). Repainted in oil at 1920×1080 on 2026-11-26 (Gamewright ruling 3; Bob lifted the C5-05 §7 no-repaint hold), marked final by #654. | nothing (approved by Bob 2026-11-27, approval line 14, #654) |
| `place.sanctuary` | place | Building menu and place caption (`placeCaption.ts:10`) | final (`pack.yaml:211`, `assets/place-sanctuary.jpg`). Repainted in oil at 1920×1080 on 2026-11-26 (Gamewright ruling 3; Bob lifted the C5-05 §7 no-repaint hold), marked final by #654. | nothing (approved by Bob 2026-11-27, approval line 15, #654) |
| `painting.ch1-the-roads` | painting | Chapter 1 card (C5-05:23) | final (`pack.yaml:213`, `assets/painting.ch1-the-roads.webp`, AI art 1920×1080, 2026-11-26; redone the same day per Gamewright ruling 12: keep small on the far hill in the upper third, felled trees, no cottages; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.ch2-the-keep` | painting | Chapter 2 card (C5-05:24) | final (`pack.yaml:214`, `assets/painting.ch2-the-keep.webp`, AI art 1920×1080, 2026-11-26; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.ch3-the-tower` | painting | Chapter 3 card (C5-05:25) | final (`pack.yaml:215`, `assets/painting.ch3-the-tower.webp`, AI art 1920×1080, 2026-11-26; redone the same day per ruling 13: iron-bound gate with the crest small in the middle distance, Tower in the 1981 silhouette; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `foe.level-1` | foe | Chapter 1 battles, The Ambush (C5-05:47) | final (`pack.yaml:229`, `assets/foe.level-1.webp`, AI art 1920×1080; first drafted 2026-11-26, redone with unique figures 2026-11-27; **repainted 2026-12-02 (#671)** after Bob's "level 1 and level 4 are too similar": the same three archers behind the felled log, now in a tight cool green-grey pine forest with no keep and no warm sky; three whole archers in the middle 960 px, shields blank) | nothing: Bob ticked the repaint on 2026-12-03 (`approval.md`), and `pack.yaml` declares it `final` (#654, #671) |
| `foe.level-2` | foe | Chapter 2 battles (C5-05:48) | final (`pack.yaml:230`, `assets/foe.level-2.webp`, AI art 1920×1080, 2026-11-26; redone the same day (rulings 15 and 5): two whole raiders in the middle 960 px, flankers cropped at the 8:9 edge, crests scraped off; marked final by #654) | nothing (approved by Bob 2026-11-27, PR #653, #654) |
| `foe.level-3` | foe | The Last Stand, Tower guards (C5-05:49) | final (`pack.yaml:231`, `assets/foe.level-3.webp`, AI art 1920×1080, 2026-11-26; redone the same day (ruling 15): the shield line with three whole guards in the middle 960 px, crest worn openly; marked final by #654) | nothing (approved by Bob 2026-11-27, PR #653, #654) |
| `foe.level-4` | foe | Capped battles (C5-05:50) | final (`pack.yaml:232`, `assets/foe.level-4.webp`, AI art 1920×1080; first drafted 2026-11-26, redone with unique figures 2026-11-27; **repainted 2026-12-02 (#671)** after Bob's "level 1 and level 4 are too similar": the same three oathsworn in dark plate, now at near-night under a soot sky with blood-red ember light and the Blood Tower (crystal-spire crown, red glow in the seams, as `painting.ch3-the-tower`) behind them in place of the plain watchtower; three guards in the middle 960 px, tower crest on the shields) | nothing: Bob ticked the repaint on 2026-12-03 (`approval.md`), and `pack.yaml` declares it `final` (#654, #671) |
| `foe.warden~phase-1` | foe | Boss screen, phase 1; also his only likeness (C5-05:58, 180) | final (`pack.yaml:233`, `assets/foe.warden~phase-1.webp`, AI art 1920×1080, 2026-11-26; redone the same day (rulings 16 and 18): old, bald, grey-bearded; head and sword inside the central 90%; marked final by #654) | nothing (approved by Bob 2026-11-27, PR #653, #654) |
| `foe.warden~phase-2` | foe | Boss screen, phase 2 (C5-05:59) | final (`pack.yaml:234`, `assets/foe.warden~phase-2.webp`, AI art 1920×1080, 2026-11-26; redone the same day (rulings 16–18): the same man; the Tower's call as cold grey-white light at the cracks, no green or blue; marked final by #654) | nothing (approved by Bob 2026-11-27, PR #653, #654) |
| `foe.warden~phase-3` | foe | Boss screen, phase 3 (C5-05:60) | final (`pack.yaml:235`, `assets/foe.warden~phase-3.webp`, AI art 1920×1080, 2026-11-26; redone the same day (rulings 16–18): the same man; the grey-white light strongest, no green or blue; marked final by #654) | nothing (approved by Bob 2026-11-27, PR #653, #654) |
| `foe.keep-garrison` | foe | The Barrow's guardian, inside the Tomb (C5-05:52) | final (`pack.yaml:236`, `assets/foe.keep-garrison.webp`, AI art 1920×1080, 2026-11-26; redone the same day (ruling 15): three whole dead soldiers in the middle 960 px, no torches; marked final by #654) | nothing (approved by Bob 2026-11-27, PR #653, #654) |
| `painting.keep-crypt~left-corridor` | painting | Tomb view half; also the Story board's Tower room view at a door and a trap (`TowerBoard.tsx`, #935) (C5-05:75, 190) | final (`pack.yaml:238`, `assets/painting.keep-crypt~left-corridor.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.keep-crypt~left-wall` | painting | Tomb view half (C5-05:76) | final (`pack.yaml:239`, `assets/painting.keep-crypt~left-wall.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.keep-crypt~ahead-corridor` | painting | Tomb view half (C5-05:75) | final (`pack.yaml:240`, `assets/painting.keep-crypt~ahead-corridor.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.keep-crypt~ahead-wall` | painting | Tomb view half (C5-05:76) | final (`pack.yaml:241`, `assets/painting.keep-crypt~ahead-wall.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.keep-crypt~right-corridor` | painting | Tomb view half (C5-05:75) | final (`pack.yaml:242`, `assets/painting.keep-crypt~right-corridor.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.keep-crypt~right-wall` | painting | Tomb view half (C5-05:76) | final (`pack.yaml:243`, `assets/painting.keep-crypt~right-wall.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.keep-sealed-door` | painting | The Lock scene (C5-05:26) | final (`pack.yaml:216`, `assets/painting.keep-sealed-door.webp`, AI art 1920×1080, 2026-11-26; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.trap-pit` | painting | Tomb trap, pit (C5-05:80) | final (`pack.yaml:244`, `assets/painting.trap-pit.webp`, AI art 1920×2160 (8:9), 2026-11-26; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.trap-falling-rocks` | painting | Tomb trap, rocks (C5-05:81) | final (`pack.yaml:245`, `assets/painting.trap-falling-rocks.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.tower-basement-map` | painting | Tower level map half, level 1 backdrop (`TowerBoard.tsx`, #935) (C5-05:93) | final (`pack.yaml:246`, `assets/painting.tower-basement-map.webp`, AI art 1920×2160 (8:9), 2026-11-26; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.tower-main-map` | painting | Tower level map half, level 2 backdrop (`TowerBoard.tsx`, #935) (C5-05:93) | final (`pack.yaml:247`, `assets/painting.tower-main-map.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.tower-top-map` | painting | Tower level map half, level 3 backdrop (`TowerBoard.tsx`, #935) (C5-05:93) | final (`pack.yaml:248`, `assets/painting.tower-top-map.webp`, AI art 1920×2160 (8:9), 2026-11-26, redo group 3; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.finale-win` | painting | Win scene, both endings (C5-05:27) | final (`pack.yaml:217`, `assets/painting.finale-win.webp`, AI art 1920×1080, 2026-11-26; redone the same day per ruling 14: whole shard, its light gone dim, neither ending shown; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.finale-loss` | painting | Loss scene, all three causes (C5-05:28) | final (`pack.yaml:218`, `assets/painting.finale-loss.webp`, AI art 1920×1080, 2026-11-26; marked final by #654) | nothing (approved by Bob 2026-11-27, #654) |
| `painting.seal-break-final` | painting | Final seal break board, chapter 3 (The Warden's Seal cracking; C4/08 EV-07, C4/13 `#final-seal`; Bob, 2026-12-04) | final (`pack.yaml` `assets[]` row, `assets/painting.seal-break-final.webp`, oil-painted 1920×1080, Illusionist 2026-12-04; Bob approved as final at 12:21 PM ET) | nothing (approved by Bob 2026-12-04 12:21 PM ET, C5/05 approval.md) |
| `chapter-card.01~vo-01` | voice line | Chapter 1 card (C5-05:156; script.md:37) | final (`pack.yaml:271`, `assets/chapter-card.01~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 6.71 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `chapter-card.02~vo-01` | voice line | Chapter 2 card (C5-05:157; script.md:83) | final (`pack.yaml:272`, `assets/chapter-card.02~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 9.81 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `chapter-card.03~vo-01` | voice line | Chapter 3 card (C5-05:158; script.md:129) | final (`pack.yaml:273`, `assets/chapter-card.03~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 10.32 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `chapter-win.01~vo-01` | voice line | Chapter 1 win (C5-05:159; script.md:70) | final (`pack.yaml:274`, `assets/chapter-win.01~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 12.83 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `chapter-win.03~vo-01` | voice line | Chapter 3 win (C5-05:162; script.md:160) | final (`pack.yaml:275`, `assets/chapter-win.03~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 10.68 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `seal-break.01~vo-01` | voice line | Seal break, ch 1; demo line (`demoLine.ts`) (C5-05:160) | final (`pack.yaml:268`, `assets/seal-break.01~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 12.79 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `seal-break.02~vo-01` | voice line | Seal break, ch 2 (C5-05:161; script.md:117) | final (`pack.yaml:276`, `assets/seal-break.02~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 10.00 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `seal-break.03~vo-01` | voice line | Seal break, ch 3 (C5-05:163; script.md:161) | final (`pack.yaml:277`, `assets/seal-break.03~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 10.19 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `finale-win.shattered~vo-01` | voice line | Win, the seal shattered (C5-05:164; script.md:183) | final (`pack.yaml:278`, `assets/finale-win.shattered~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 8.85 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `finale-win.oath~vo-01` | voice line | Win, the oath (C5-05:165; script.md:184) | final (`pack.yaml:279`, `assets/finale-win.oath~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 10.59 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `finale-loss.skulls~vo-01` | voice line | Loss, skulls (C5-05:174; script.md:186) | final (`pack.yaml:280`, `assets/finale-loss.skulls~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 13.64 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `finale-loss.corruption~vo-01` | voice line | Loss, corruption (C5-05:175; script.md:187) | final (`pack.yaml:281`, `assets/finale-loss.corruption~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 9.41 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `finale-loss.fallen-buildings~vo-01` | voice line | Loss, fallen buildings (C5-05:176; script.md:188) | final (`pack.yaml:282`, `assets/finale-loss.fallen-buildings~vo-01.m4a`, 2026-11-10 Gemini TTS Charon "slow, low, ominous storyteller", packed 2026-12-03, m4a AAC-LC mono 48 kHz, 11.06 s, ≈ −18 LUFS; marked final 2026-12-06) | nothing (approved by Bob 2026-12-06 10:14 AM ET, approval.md, #463) |
| `finale-loss.tower~vo-01` | voice line | Loss, every hero fallen inside the Tower (#459, DEC-956; `outcomeLine.ts`) | final (`packs/base/pack.yaml:117`, `assets/finale-loss.tower~vo-01.m4a`, 2026-12-06 Gemini TTS Charon "slow, low, ominous storyteller", m4a AAC-LC mono 48 kHz, 10.83 s, ≈ −18 LUFS; Loremaster's words accepted by Bob 2026-12-05, #898; the board's final caption is `OUTCOME_COPY.lossTower` in `views/outcome.ts`; approved by Bob 2026-12-06, #899 comment) | nothing |
| `lock.opening~vo-01` | voice line | The Lock opening (#850; script.md:138) | placeholder (no file) (`pack.yaml:271`) | Bob's tick in approval.md |
| `lock.walked-away~vo-01` | voice line | The Lock, after Walk away (Bob, 2026-12-04, DEC-654; Loremaster's line; script.md, The Lock; `QUEST_COPY.lock.outcome["walk-away"]`). Replaces `lock.fight-won~vo-01`, which went with Force it | placeholder (no file) (`pack.yaml`) | Bob's tick in approval.md |
| `last-stand.opening~vo-01` | voice line | The Last Stand opening (#850; script.md:152) | placeholder (no file) (`pack.yaml:273`) | Bob's tick in approval.md |
| `last-stand.fight-won~vo-01` | voice line | The Last Stand, won by Fight (Hold the line) (#850; script.md:155) | placeholder (no file) (`pack.yaml:274`) | Bob's tick in approval.md |
| `ambush.fight-won~vo-01` | voice line | The Ambush, won by Fight (#850; script.md:62) | placeholder (no file) (`pack.yaml:275`) | Bob's tick in approval.md |
| `painting.cover` | painting | Pick Story card and the demo line backdrop (`demoLine.ts:17`; `loadStories.ts` reads `cover:`; `ChapterCard.tsx` and `OutcomeScene.tsx` stand-ins, #650 item 5) | final (`pack.yaml` `assets[]` row, `assets/painting.cover.webp`; `cover:` at `pack.yaml:5` names the same file, Gamewright ruling 9; was `assets/cover.png`). Declared as a row since #650 item 4: `needs/build.ts` no longer derives a second copy from `cover:` when the row exists. Draft redone 2026-11-26 per ruling 10 by the CV-02 fallback: `cover.png` upscaled 3× (Lanczos) to 3840×2160, so it lines up exactly but fails CV-03 (not an upscale) | nothing for the row: Bob ticked it (approval line 54, 2026-11-27); a painted 4K master is still wanted |
| `glow.cover` | effect | Cover glow mask on Pick Story and the demo line (`demoLine.ts:18`; `needs/build.ts`) | final (`pack.yaml` `assets[]` row, `assets/glow.cover.webp`, #650 item 4). The A1 job builds it from `painting.cover`'s source, not from `cover.png` (ruling 9); the row is listed as skipped, not rendered on its own. Draft mask `assets/glow.cover.webp` (3840×2160, R=G=B lossless WebP) redone 2026-11-26 per ruling 11: the six window panes P1–P6 only (A1-art-specs §2), lanterns, doorway and keep at 0 | nothing: Bob ticked it (approval line 55, 2026-11-27) |
| `grey-stair-04.png` (no id) | painting | `OpeningMoment.tsx` motion still for the engine opening moment `grey-stair.04` | missing file (declared: MotionStill shows unavailable until the files land; not removed, because `OPENING_MOMENTS` still plays after Begin) | nothing |
| `grey-stair-04-glow.png` (no id) | effect | `OpeningMoment.tsx` glow mask for `grey-stair.04` | missing file (declared, as above) | nothing |
| `startup-ambient.m4a` | ambience | Startup mood (`tracks.ts:36`) | not declared (final; `packs/test/audio/startup-ambient.m4a`, synthetic Proving Ground loop restored from the #83 master, AAC-LC stereo 48 kHz, 96 s exact loop, -30 LUFS, no pack.yaml status field for `audio/`, packed 2026-12-03, marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:51 AM ET, approval.md, Ruined Keep ambience, #659) |
| `night1-ambient.m4a` | ambience | Night 1 mood (`tracks.ts:37`) | not declared (final; `packs/test/audio/night1-ambient.m4a`, synthetic Proving Ground loop restored from the #83 master, AAC-LC stereo 48 kHz, 100 s exact loop, -30 LUFS, no pack.yaml status field for `audio/`, packed 2026-12-03, marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:51 AM ET, approval.md, Ruined Keep ambience, #659) |
| `night2-ambient.m4a` | ambience | Night 2 mood (`tracks.ts:38`) | not declared (final; `packs/test/audio/night2-ambient.m4a`, synthetic Proving Ground loop restored from the #83 master, AAC-LC stereo 48 kHz, 90 s exact loop, -30 LUFS, no pack.yaml status field for `audio/`, packed 2026-12-03, marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:51 AM ET, approval.md, Ruined Keep ambience, #659) |
| `pg-music.m4a` | ambience | Waiting music (`tracks.ts:39`) | not declared (final; `packs/test/audio/pg-music.m4a`, synthetic Proving Ground loop restored from the #83 master, AAC-LC stereo 48 kHz, 150 s exact loop, -26 LUFS, no pack.yaml status field for `audio/`, packed 2026-12-03, marked final 2026-12-04) | nothing (approved by Bob 2026-12-04 8:51 AM ET, approval.md, Ruined Keep ambience, #659) |
| `painting.quest-herald` | painting | Quest scene, The Herald (ch 1, `pack.yaml:67`; `QuestScene.tsx`, UI-042). Script: Tomas the herald meets you at the well | final (`pack.yaml:221`, `assets/painting.quest-herald.webp`, AI art 1920×1080, 2026-11-30; reframed later the same day after Bob's further verdict: a closer shot centered on the well, Tomas large enough for face and clothing detail, the village cottages small and distant so their doors read through perspective) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). A kind:code follow-up (#825) so `QuestScene.tsx` shows the painting |
| `painting.quest-ambush` | painting | Quest scene, The Ambush (ch 1, `pack.yaml:68`; `QuestScene.tsx`). Script: felled trees block the forest road; men with bows; shields with the crest scratched off | final (`pack.yaml:222`, `assets/painting.quest-ambush.webp`, AI art 1920×1080, 2026-11-30) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). The `QuestScene.tsx` code change (#825) |
| `painting.quest-shrine` | painting | Quest scene, The Shrine (ch 2, `pack.yaml:82`; `QuestScene.tsx`). Script: a cracked roadside altar; the oath is suggested as worn grooves only (no readable text; shrine can be done before The Barrow, so no whole Warden crest) | final (`pack.yaml:223`, `assets/painting.quest-shrine.webp`, AI art 1920×1080, 2026-11-30; first generation had baked letters and was discarded) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). The `QuestScene.tsx` code change (#825) |
| `painting.quest-last-stand` | painting | Quest scene, The Last Stand (ch 3, `pack.yaml:104`; `QuestScene.tsx`). Script: sworn guard in a line on the Grass Sea, crest worn openly | final (`pack.yaml:224`, `assets/painting.quest-last-stand.webp`, AI art 1920×1080, 2026-11-30; redone the same day after Bob's 12:48 PM ET verdict: seven distinct figures in age, build, face, armor, weapon and pose, no clones) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). The `QuestScene.tsx` code change (#825) |
| The Lock quest painting (no new id) | painting | Quest scene, The Lock (ch 3, `pack.yaml:103`) | covered: reuses `painting.keep-sealed-door` (final, `pack.yaml:216`), which C5-05 §1 already maps to The Lock (DEC-662, DEC-674) | the code change to show it in `QuestScene.tsx` |
| The Barrow quest painting (no new id) | painting | The Barrow (ch 2, `pack.yaml:81`, `quest_type: tomb`, no `scene:`) | not needed: a Tomb quest has no plain scene, so it never reaches `QuestScene`; it runs the Tomb, which uses the six `painting.keep-crypt~*` finals above | nothing |
| `item.tomas-map` | item | Item Reveal card (UI-036; `QuestScene.tsx`), Tomas's Map, from The Herald, Take the job (`pack.yaml:181`, DEC-461). UI-036 names no pixel size | final (`pack.yaml:225`, `assets/item.tomas-map.webp`, AI art 1024×1024, 2026-11-30) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). The Reveal code change (#825) |
| `item.signet` | item | Item Reveal card, The Warden's Signet, from The Barrow (`pack.yaml:185`, DEC-674). The Barrow is a Tomb, which doesn't reach `QuestScene`, so the code follow-up settles where this Reveal shows | final (`pack.yaml:226`, `assets/item.signet.webp`, AI art 1024×1024, 2026-11-30) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). The Reveal code change (#825) |
| `item.oath-blade` | item | Item Reveal card, The oath-blade, from the Shrine, Pray at the altar (`pack.yaml:190`, DEC-673) | final (`pack.yaml:227`, `assets/item.oath-blade.webp`, AI art 1024×1024, 2026-11-30) | nothing for the asset: Bob ticked it in approval.md on 2026-12-02 (#826). The Reveal code change (#825) |

### packs/dracula: The Count of Vellmoor (`playable: false`, `pack.yaml:15`)

Pictures: the 111 ids in D-06, plus the old cover file. None is declared, since `pack.yaml` has no `assets:` block.

| asset id | type | used by | state | blocked on |
|---|---|---|---|---|
| `painting.opening` | painting | `opening.01`–`.06` (D-06:72) | not declared | Bob's art hold |
| `painting.ch1-the-mists` | painting | `chapter-card.01` (D-06:73) | not declared | Bob's art hold |
| `painting.n1-lantern-and-bell` | painting | `n1-lantern-and-bell` (D-06:74) | not declared | Bob's art hold |
| `painting.n1-burgomasters-house` | painting | `n1-burgomasters-house` (D-06:75) | not declared | Bob's art hold |
| `painting.n1-long-night` | painting | `n1-long-night` (D-06:76) | not declared | Bob's art hold |
| `painting.n1-fortune-reading` | painting | `n1-fortune-reading` (D-06:77) | not declared | Bob's art hold |
| `painting.vellmoor-map` | painting | The opening and the Reading (map half) (D-06:78) | not declared | Bob's art hold |
| `item.come-home-letter` | picture | The Reveal at `n1-burgomasters-house` (D-06:79) | not declared | Bob's art hold |
| `foe.level-1` | foe | Chapter 1 battles, the Long Night's Hold (D-06:80) | not declared | Bob's art hold |
| `place.village` | place | Building menu (UI-043), every turn (D-06:81) | not declared | Bob's art hold |
| `place.bazaar` | place | Building menu (UI-043), every turn (D-06:82) | not declared | Bob's art hold |
| `place.citadel` | place | Building menu (UI-043), every turn (D-06:83) | not declared | Bob's art hold |
| `place.sanctuary` | place | Building menu (UI-043), every turn (D-06:84) | not declared | Bob's art hold |
| `painting.ch2-the-hunt` | painting | `chapter-card.02` (D-06:90) | not declared | Bob's art hold |
| `painting.ch3-the-truth` | painting | `chapter-card.03` (D-06:91) | not declared | Bob's art hold |
| `painting.n23-sergius-blade` | painting | `n23-sergius-blade` opening (D-06:92) | not declared | Bob's art hold |
| `painting.n23-catacombs-of-saint-ysolde` | painting | `n23-catacombs-of-saint-ysolde` opening (D-06:93) | not declared | Bob's art hold |
| `painting.n4-finding-the-tome` | painting | `n4-finding-the-tome` (D-06:94) | not declared | Bob's art hold |
| `painting.blade-tomb~left-corridor` | painting | Tomb view half (DEC-583) (D-06:95) | not declared | Bob's art hold |
| `painting.blade-tomb~ahead-corridor` | painting | Tomb view half (DEC-583) (D-06:96) | not declared | Bob's art hold |
| `painting.blade-tomb~right-corridor` | painting | Tomb view half (DEC-583) (D-06:97) | not declared | Bob's art hold |
| `painting.blade-tomb~left-wall` | painting | Tomb view half (DEC-583) (D-06:98) | not declared | Bob's art hold |
| `painting.blade-tomb~ahead-wall` | painting | Tomb view half (DEC-583) (D-06:99) | not declared | Bob's art hold |
| `painting.blade-tomb~right-wall` | painting | Tomb view half (DEC-583) (D-06:100) | not declared | Bob's art hold |
| `painting.ysolde-catacombs~left-corridor` | painting | Tomb view half (DEC-583) (D-06:101) | not declared | Bob's art hold |
| `painting.ysolde-catacombs~ahead-corridor` | painting | Tomb view half (DEC-583) (D-06:102) | not declared | Bob's art hold |
| `painting.ysolde-catacombs~right-corridor` | painting | Tomb view half (DEC-583) (D-06:103) | not declared | Bob's art hold |
| `painting.ysolde-catacombs~left-wall` | painting | Tomb view half (DEC-583) (D-06:104) | not declared | Bob's art hold |
| `painting.ysolde-catacombs~ahead-wall` | painting | Tomb view half (DEC-583) (D-06:105) | not declared | Bob's art hold |
| `painting.ysolde-catacombs~right-wall` | painting | Tomb view half (DEC-583) (D-06:106) | not declared | Bob's art hold |
| `painting.trap-pit` | painting | Tomb trap (DEC-606) (D-06:107) | not declared | Bob's art hold |
| `painting.trap-falling-rocks` | painting | Tomb trap (DEC-606) (D-06:108) | not declared | Bob's art hold |
| `foe.level-2` | foe | Chapter 2 battles (D-06:109) | not declared | Bob's art hold |
| `foe.level-3` | foe | Chapter 3 battles, the castle guards' fallback (D-06:110) | not declared | Bob's art hold |
| `foe.werewolf` | foe | The blade's Tomb guardian (D-06:111) | not declared | Bob's art hold |
| `foe.catacomb-wights` | foe | The Catacombs' guardian (D-06:112) | not declared | Bob's art hold |
| `foe.vampire-spawn` | foe | Chapter 3 battles (D-06:113) | not declared | Bob's art hold |
| `foe.count~silhouette` | foe | Strike skirmishes (Fight), chapters 2 and 3 (D-06:114) | not declared | Bob's art hold |
| `painting.count-strike~replace-a-hero` | painting | The strike scene for the goal (D-04 §4) (D-06:115) | not declared | Bob's art hold |
| `painting.count-strike~win-lenka` | painting | The strike scene for the goal (D-04 §4) (D-06:116) | not declared | Bob's art hold |
| `painting.count-strike~destroy-the-blade` | painting | The strike scene for the goal (D-04 §4) (D-06:117) | not declared | Bob's art hold |
| `painting.count-strike~darkness` | painting | The strike scene for the goal (D-04 §4) (D-06:118) | not declared | Bob's art hold |
| `painting.count-takes-lenka` | painting | `count-takes-lenka` (D-06:119) | not declared | Bob's art hold |
| `painting.nx-pressed-flower` | painting | `nx-pressed-flower` (D-06:120) | not declared | Bob's art hold |
| `painting.nx-midnight-procession` | painting | `nx-midnight-procession` (D-06:121) | not declared | Bob's art hold |
| `item.sergiu-blade` | picture | Reveal (UI-036) (D-06:122) | not declared | Bob's art hold |
| `item.lantern-of-saint-ysolde` | picture | Reveal (UI-036) (D-06:123) | not declared | Bob's art hold |
| `item.ludmila-tome` | picture | Reveal (UI-036) (D-06:124) | missing file | Bob's art hold (not rendered) |
| `item.holy-water` | picture | Reveal (UI-036) (D-06:125) | not declared | Bob's art hold |
| `item.host` | picture | Reveal (UI-036) (D-06:126) | not declared | Bob's art hold |
| `item.pressed-flower` | picture | Reveal (UI-036) (D-06:127) | not declared | Bob's art hold |
| `painting.ch4-the-castle` | painting | `chapter-card.04` (D-06:133) | not declared | Bob's art hold |
| `painting.n5-drawbridge` | painting | `n5-drawbridge` (D-06:134) | not declared | Bob's art hold |
| `painting.tower-opening` | painting | `tower-opening` (D-06:135) | not declared | Bob's art hold |
| `painting.castle-basement-map` | painting | Castle map half (C5-07) (D-06:136) | not declared | Bob's art hold |
| `painting.castle-main-map` | painting | Castle map half (C5-07) (D-06:137) | not declared | Bob's art hold |
| `painting.castle-tower-map` | painting | Castle map half (C5-07) (D-06:138) | not declared | Bob's art hold |
| `painting.castle-halls~left-corridor` | painting | Dealt castle rooms' view half (D-06:139) | not declared | Bob's art hold |
| `painting.castle-halls~ahead-corridor` | painting | Dealt castle rooms' view half (D-06:140) | not declared | Bob's art hold |
| `painting.castle-halls~right-corridor` | painting | Dealt castle rooms' view half (D-06:141) | not declared | Bob's art hold |
| `painting.castle-halls~left-wall` | painting | Dealt castle rooms' view half (D-06:142) | not declared | Bob's art hold |
| `painting.castle-halls~ahead-wall` | painting | Dealt castle rooms' view half (D-06:143) | not declared | Bob's art hold |
| `painting.castle-halls~right-wall` | painting | Dealt castle rooms' view half (D-06:144) | not declared | Bob's art hold |
| `painting.n5-flooded-room` | painting | Fixed castle room view (D-02 §5) (D-06:145) | not declared | Bob's art hold |
| `painting.n5-the-swap` | painting | Fixed castle room view (D-02 §5) (D-06:146) | not declared | Bob's art hold |
| `painting.n5-banquet` | painting | Fixed castle room view (D-02 §5) (D-06:147) | not declared | Bob's art hold |
| `painting.n5-portrait-gallery` | painting | Fixed castle room view (D-02 §5) (D-06:148) | not declared | Bob's art hold |
| `painting.n5-heart-of-sorrow` | painting | Fixed castle room view (D-02 §5) (D-06:149) | not declared | Bob's art hold |
| `painting.lair~family-crypt` | painting | `n5-final-confrontation~family-crypt`, the boss room (D-06:150) | not declared | Bob's art hold |
| `painting.lair~ludmilas-chapel` | painting | `n5-final-confrontation~ludmilas-chapel`, the boss room (D-06:151) | missing file | Bob's art hold (not rendered) |
| `painting.lair~the-height` | painting | `n5-final-confrontation~the-height`, the boss room (D-06:152) | not declared | Bob's art hold |
| `painting.lair~his-study` | painting | `n5-final-confrontation~his-study`, the boss room (D-06:153) | not declared | Bob's art hold |
| `foe.level-4` | foe | Hard-mode and capped battles (D-06:154) | not declared | Bob's art hold |
| `foe.drowned-dead` | foe | The Flooded Room's guard (D-06:155) | not declared | Bob's art hold |
| `foe.banquet-statues` | foe | The Banquet's guard (D-06:156) | not declared | Bob's art hold |
| `foe.wight-double` | foe | The Swap's guard (D-06:157) | not declared | Bob's art hold |
| `foe.heart-of-sorrow` | foe | The Heart of Sorrow, level 4 (DEC-879) (D-06:158) | not declared | Bob's art hold |
| `foe.count~phase-1` | foe | The boss battle in the lair (C5-08) (D-06:159) | not declared | Bob's art hold |
| `foe.count~phase-2` | foe | The boss battle in the lair (C5-08) (D-06:160) | not declared | Bob's art hold |
| `foe.count~phase-3` | foe | The boss battle in the lair (C5-08) (D-06:161) | not declared | Bob's art hold |
| `painting.finale-win~rescued` | painting | `finale-win.rescued` (D-06:162) | not declared | Bob's art hold |
| `painting.finale-win~lenka-lost` | painting | `finale-win.lenka-lost` (D-06:163) | not declared | Bob's art hold |
| `painting.finale-loss~turned` | painting | `finale-loss.turned` (D-06:164) | not declared | Bob's art hold |
| `painting.finale-loss~valley-falls` | painting | `finale-loss.valley-falls` (D-06:165) | not declared | Bob's art hold |
| `painting.finale-loss~houses-fall` | painting | `finale-loss.houses-fall` (D-06:166) | not declared | Bob's art hold |
| `painting.cover` | painting | Story picker and pack cover (D-06:167) | not declared | Bob's art hold |
| `glow.cover` | effect | Story picker (D-06:168) | not declared | Bob's art hold |
| `painting.n1-open-grave` | painting | `n1-open-grave` (Standard) (D-06:174) | not declared | Bob's art hold |
| `painting.n2-burgomasters-funeral` | painting | `n2-burgomasters-funeral` (Standard) (D-06:175) | not declared | Bob's art hold |
| `painting.n3-fly-eaters-cell` | painting | `n3-fly-eaters-cell` (Standard) (D-06:176) | not declared | Bob's art hold |
| `painting.n4-earth-boxes` | painting | `n4-earth-boxes` (Standard) (D-06:177) | not declared | Bob's art hold |
| `item.funeral-nail` | picture | The Funeral's Reveal: the nail, a Ward item (D-02 G-12; Standard) (D-06:178) | not declared | Bob's art hold |
| `item.oskar-riddle` | picture | The Open Grave's Reveal (Standard) (D-06:179) | not declared | Bob's art hold |
| `portrait.lenka` | portrait | Speaker portrait for voiced lines (D-06:185) | not declared | Bob's art hold |
| `portrait.lenka~revealed` | portrait | Her voiced lines after the reveal (D-06:186) | not declared | Bob's art hold |
| `portrait.agnes` | portrait | Speaker portrait for voiced lines (D-06:187) | not declared | Bob's art hold |
| `portrait.wren` | portrait | Speaker portrait for voiced lines (D-06:188) | not declared | Bob's art hold |
| `portrait.emeric` | portrait | Speaker portrait for voiced lines (D-06:189) | not declared | Bob's art hold |
| `portrait.vadoma` | portrait | Speaker portrait for voiced lines (D-06:190) | not declared | Bob's art hold |
| `portrait.hanne` | portrait | Speaker portrait for voiced lines (D-06:191) | not declared | Bob's art hold |
| `portrait.jakob` | portrait | Speaker portrait for voiced lines (D-06:192) | not declared | Bob's art hold |
| `portrait.marta` | portrait | Speaker portrait for voiced lines (D-06:193) | missing file | Bob's art hold (not rendered) |
| `portrait.andrei` | portrait | Speaker portrait for voiced lines (D-06:194) | not declared | Bob's art hold |
| `portrait.anton` | portrait | Speaker portrait for voiced lines (D-06:195) | not declared | Bob's art hold |
| `portrait.oskar` | portrait | Speaker portrait for voiced lines (D-06:196) | not declared | Bob's art hold |
| `portrait.dorka` | portrait | Speaker portrait for voiced lines (D-06:197) | not declared | Bob's art hold |
| `portrait.ursula` | portrait | Speaker portrait for voiced lines (D-06:198) | not declared | Bob's art hold |
| `portrait.jozef` | portrait | Speaker portrait for voiced lines (D-06:199) | not declared | Bob's art hold |
| `portrait.gerhardt` | portrait | Speaker portrait for voiced lines (D-06:200) | not declared | Bob's art hold |
| `portrait.ludmila` | portrait | Her voiced line (D-06:206) | missing file | Bob's art hold (on hold in D-06) |
| `painting.n5-lift` | painting | Tower level room 1 (D-06:207) | missing file | Bob's art hold (on hold in D-06) |
| ~~`cover.png` (old file, no id)~~ | painting | retired (#649, 2026-12-03): `packs/test/assets/cover.png` is deleted. Pick Story (`loadStories.ts`), `ChapterCard.tsx` and `OutcomeScene.tsx` now read the `cover:` file, `painting.cover.webp` (#650 item 5); nothing outside `apps/bloodtower/plans/` names it. It was the composition reference (A1-art-specs §1) and the source of the draft upscale; git history keeps it | retired (not counted) | nothing |

Other Dracula needs, grouped:

| asset id | type | used by | state | blocked on |
|---|---|---|---|---|
| D-06 manifest group 1, `opening.*` and `chapter-card.0[1-4]~vo-01` (10) | voice line | Opening and chapter cards (D-06-vo-manifest:5) | missing file | final text (DRAFT, DEC-785 / OPEN RULING 6) |
| Group 2, `finale-win.*` and `finale-loss.*` (23) | voice line | Endings (manifest:20) | missing file | final text |
| Group 3, system moments: `seal-break`, `chapter-win`, `count-strike`, `count-takes-lenka`, `count-withdraws`, `tower-opening` and 9 `enc-*` (28) | voice line | System moments (manifest:48) | missing file | final text |
| Group 4, new scenes: `n1-long-night`, `n5-banquet`, `n5-castle-moment`, `n5-heart-of-sorrow`, `n5-the-swap` (39) | voice line | New scenes (manifest:81) | missing file | final text |
| Group 5, the 15 rewritten scenes `n1-*` … `nx-*` (148) | voice line | Scene moments (manifest:125) | missing file | final text |
| Group 6, D-04 copy: `traitor.*` (7) | voice line | Traitor moments (manifest:278) | missing file | final text |
| `m.<cast>.{rest,mbp,cons_ee,eh_ae,ah,oh_er,oo_w,fv}` (152 = 19 portrait ids × 8) | portrait (mouths) | Talking avatars (`cast.yaml`, every entry) | missing file | Bob's art hold (mouths wait for asset-studio 0.3, D-06:181) |
| `por.<cast>` (19 ids in `cast.yaml`) | portrait | Speaker portraits | not declared. 14 match a `portrait.<cast>.webp` file in name only. `por.count`, `por.ilka`, `por.ludmila`, `por.marta` and `por.narrator` have no file | Bob's art hold |

### UI (app-level, not in a pack)

Screens are from spec.md D20 (`spec.md:35`): splash, tower-connect, pick-story, party-join (Claim Heroes), begin, play, quit. Paths are under `apps/bloodtower/public/` unless noted.

| asset id (path) | type | used by | state | blocked on |
|---|---|---|---|---|
| `landing/hero.webp` | picture | Title and landing, board backdrop, Tower Connect still (`title-screen.css:24`, `board.css:1068,2722`, `StartupBoard.tsx:191`) | not declared | nothing |
| `landing/intro.mp4`, `landing/intro.vtt` | video + captions | Landing page intro movie popover (`introMovie.ts:5-6`, `TitleScreen.tsx`) | not declared | nothing |
| `landing/window-mask/window-mask.png` | UI | Landing window glow mask (`boardWindowMask.ts:6`) | not declared | nothing |
| `landing/window-mask/window-glow-{a,b,c,d}.png` (4) | effect | Landing window flicker (`boardWindowMask.ts:21-24`, `TitleScreen.tsx`) | not declared | nothing |
| `landing/window-mask/window-silhouette.svg` | effect | Landing tower window cloaked silhouette (`introMovie.ts:7`, `TitleScreen.tsx`) | not declared | nothing |
| `landing/bats/bat-{a,b}-sheet.webp` (2), `landing/bats/tower-mask.png`, `landing/bats.json` | effect | Landing ink bats: two 7-frame sprite sheets (192×144), the tower cut-out so a bat passes behind the tower, and the flight paths in hero coordinates (`inkBats.ts`, `InkBats.tsx`, `TitleScreen.tsx`, #877). $0, drawn locally from `hero.webp`, no paid gens | final (approved by Bob, 2026-12-04, 12:44 PM ET) | nothing |
| `board/dialog-frame/dialog-frame.svg` | UI | Every centred board dialog (`board.css:1910`; `DialogFrame.tsx:232`) | not declared | nothing |
| `board/dialog-frame/dialog-parchment.webp` | UI | Dialog parchment tile (`board.css:1918`) | not declared | nothing |
| `ipad/corners/corner-{tl,tr,bl,br}.png` (4) | UI | iPad screen corners, 480×480 @3x drawn at a fixed 160 pt; the lower two hold the ? and gear medallion rings (CU/18, ART-080 rev 2026-11-29; `IpadCorners.tsx:19`) | not declared (art approved by Bob, via Warden, 2026-11-29 9:40 AM ET) | nothing |
| `ipad/b-engraved-ipad-move-map.jpg` | UI | Tests only (a mock reference, `ipadCorners.test.ts:11`) | not declared | nothing |
| `audio/signature/signature-bed.m4a` | ambience | From landing through Sound and Pick Game (`tracks.ts:21`) | not declared | nothing |
| `audio/signature/motif-sting.m4a` | effect | First board click, and the voice test clip (`tracks.ts:23`) | not declared | nothing |
| `audio/signature/motif-soft.m4a` | effect | A game is chosen (`tracks.ts:25`) | not declared | nothing |
| `avatars/keeper/` (portrait, anchor, 8 mouths, 3 lines `ts-keeper-001..003`) (13 + manifest) | portrait and voice line | Keeper scene at `grey-stair.03` (`keeperLines.ts`, `OpeningMoment.tsx`); `portrait.png` also on the title screen (`TitleScreen.tsx:101`). Declared: `packs/test` has no grey-stair moment entry, but the engine still plays `grey-stair.03` as opening moment 3 after Begin (`OPENING_MOMENTS`, `KEEPER_MOMENT_ID`), so the hook stays. | final (`manifest.json` `"status": "approved"`) | nothing |
| `src/web/public/fonts/*.ttf` (6), plus the same 6 in `src/web/app/fonts/` | UI | Board and iPad type (`styles/game-tokens.css:4-24`; `app/fonts.ts:10-11`) | not declared | nothing |
| `assets/app-icon/*` (13, repo root) | UI | not wired into the web app; retained as the install/app-icon set (Lite CI-scope path in `scripts/ci-scope.mjs`; `docs/sdlc.md` Lite). Declared: keep the files; do not invent web wiring. | not declared (explicitly retained) | nothing |
| Hunter portrait frame fallback | UI | `PortraitCard.tsx` draws an initial when there's no file (none of the base heroes since the 2026-11-26 drafts) | n/a (code) | nothing |
| "Visual unavailable." plate | UI | `VisualLayer.tsx`, for any still or clip the board can't draw | n/a (code) | every missing painting above |

---

## 2. Voice lines whose text isn't final (Loremaster first)

- ~~**packs/base, `vo.hero-a` … `vo.hero-f` (6)**~~ **Ruled 2026-11-26 (Bob):** no hero voices in 1.0; only the Loremaster is voiced (DEC-099, DEC-349). The six `line` entries are removed from `packs/base/pack.yaml`, so nothing goes to Loremaster here.
- **packs/test (Ruined Keep): no voice line text is unfinished.** All 13 Loremaster lines were accepted by Bob on 2026-11-06 (`research/stories/ruined-keep/script.md:9`), and all 13 are now `line` placeholders in `packs/test/pack.yaml:242-256` (no files yet). The tagline (line 8) and the chapter 2 and 3 start narration (lines 79 and 93) were filled on 2026-11-27 from Loremaster drafts Bob accepted (7:21 AM ET). The other five were filled from `script.md` on 2026-11-26: `leave-the-shrine` is "Rest at the altar" (line 139, DEC-837), `rally-the-guard` is "Fall back" (line 164, DEC-838), and the item labels are Tomas's Map (line 182, DEC-461/672), The Warden's Signet (line 186, DEC-674) and The oath-blade (line 191, DEC-673). Heal-to-full, leave-and-stay-open, and the Map and oath-blade bonuses are encoded since #650 item 6; see §4.4.
  - #850 added 5 placeholder lines. Four are accepted `script.md` text. The fifth is now `lock.walked-away~vo-01` ("The gate stays shut. Whatever fits that hollow, you don't have it yet."), Loremaster's line for The Lock's Walk away (Bob, 2026-12-04); it replaced the reserve line `lock.fight-won~vo-01` when Force it left the pack.
- ~~**The Tower loss line (1):** `finale-loss.tower~vo-01` and its caption (`OUTCOME_COPY.lossTower`).~~ Done: Loremaster's words, accepted by Bob 2026-12-05 (#898). The voice was made as a draft on 2026-12-06 (#899); Bob approved it that day (#899 comment) and it is `final`.
- ~~**packs/base, the seal boons (3):** `seal_boons` in `packs/base/pack.yaml`.~~ Done: Loremaster's boon text, accepted by Bob 2026-12-05 (#898). The glyph art was made as drafts on 2026-12-06 (#899); Bob approved it that day (#899 comment) and it is `final`.
- **packs/dracula, every line (255 in groups 1–6):** the manifest says "Every line is DRAFT (DEC-867)", pending DEC-785 / OPEN RULING 6 (`D-06-vo-manifest.md:3`; each `script/group*.md:3`).
  - group 1: opening and chapter cards, 10 lines
  - group 2: endings, 23 lines
  - group 3: system moments, 28 lines
  - group 4: new scenes, 39 lines
  - group 5: the 15 rewrites, 148 lines
  - group 6: D-04 copy, 7 lines
  - Still to write (`D-06-vo-manifest.md:314-316`): `n5-flooded-room` (an opening, `.foe-first` and `.won`), the `traitor.marta-unmasked~vo-01` rewrite (D-06:249), and splits for the 44 captions over 120 characters (D-06:248).
  - Deferred: group 7, Long, 17 lines (manifest:290).
  - To retire: the 346 old-plot lines in `packs/dracula/script.yaml` (D-06:254).

**Count of non-final voice lines: 255** (all Dracula; the 6 base hero lines were retired 2026-11-26). That excludes the 17 deferred Long lines, the 3 lines not yet written, and the 346 old lines to retire.

---

## 3. Suggested plan issues

1. ~~**Ruined Keep pack copy: the placeholders left.**~~ Done: the tagline and the chapter 2 and 3 start narration were filled on 2026-11-27 from Loremaster drafts Bob accepted; the options `leave-the-shrine` and `rally-the-guard` and the three item labels were filled from script.md on 2026-11-26. kind:story. Touches: `research/stories/ruined-keep/script.md`, `packs/test/pack.yaml`.
1a. ~~**Ruined Keep scene effects the pack cannot express.**~~ Done (#650 item 6): heal every present hero to full (DEC-837), leave at no cost with the quest still open (DEC-838), and the Map and oath-blade combat bonuses (DEC-461, DEC-673) are encoded in `packs/test/pack.yaml`. kind:code.
2. **Ruined Keep story paintings.** Ids: `painting.ch1-the-roads`, `painting.ch2-the-keep`, `painting.ch3-the-tower`, `painting.keep-sealed-door`, `painting.finale-win`, `painting.finale-loss`, `painting.cover` and `glow.cover`. kind:art. Touches: `packs/test/assets/`, `packs/test/assets/index.json` (new), `packs/test/pack.yaml`, `approval.md`. **Approved and marked `final` (#654, #650 item 4):** all eight are declared `final` (`pack.yaml:213-220`). Redo group 1 (2026-11-26, Gamewright rulings 9–14): `cover:` now points at `painting.cover.webp`, the cover is the `cover.png` upscale (CV-02 fallback), the glow mask is panes only, and ch1, ch3 and finale-win are redone. Left: `index.json` (made by `assets:pack`, not run), and the 4K drift size if these slots drift.
3. **Ruined Keep foes.** Ids: `foe.level-1`…`4`, `foe.warden~phase-1`…`3`, `foe.keep-garrison`. kind:art. Touches: `packs/test/assets/`, `index.json`, `pack.yaml`. **Approved and marked `final` (#654, #671):** all eight declared `final` (`pack.yaml:229-236`); all eight redone 2026-11-26 for Gamewright rulings 5 and 15–19 (redo group 2), and the five group foes again on 2026-11-27 with unique figures; `foe.level-1` and `foe.level-4` repainted 2026-12-02 (#671) and approved by Bob on 2026-12-03. The battle's foe panel shows `foe.level-1`…`4` by the foe's level (2026-11-30). Left: `index.json` (made by `assets:pack`, not run).
4. **Ruined Keep Tomb, traps and Tower maps.** Ids: `painting.keep-crypt~{left,ahead,right}-{corridor,wall}` (6), `painting.trap-pit`, `painting.trap-falling-rocks`, `painting.tower-{basement,main,top}-map`. kind:art. Touches: `packs/test/assets/`, `index.json`, `pack.yaml`, and `apps/bloodtower/src/assets/needs/build.ts`, which needs an 8:9 profile (C5-05:196). **Approved and marked `final` (#654):** all eleven declared `final` at 1920×2160 (`pack.yaml:238-248`); the six crypt sections share one painted edge strip so any mix joins. Redo group 3 (2026-11-26, Gamewright rulings 20–23): the six crypt sections, `painting.trap-falling-rocks`, `painting.tower-top-map` and `painting.tower-main-map` redone; the joint is one shared stone pier, the three views differ, there are no wall torches, the top map is a top-down plan with no trapdoor, the main map has no floor grid, and the rockfall shows no people. `painting.trap-pit` and `painting.tower-basement-map` are unchanged. Left: `index.json`. The 8:9 `view-half` profile (1920×2160) is in `needs/build.ts` since #650 item 1 (ruling 7), and these eleven ids use it.
5. **Ruined Keep Loremaster voice (13 lines).** Ids: `chapter-card.{01,02,03}~vo-01`, `chapter-win.{01,03}~vo-01`, `seal-break.{01,02,03}~vo-01`, `finale-win.{shattered,oath}~vo-01`, `finale-loss.{skulls,corruption,fallen-buildings}~vo-01` (`packs/test/pack.yaml:268-282`). **Drafts packed 2026-12-03** (#463): Gemini TTS Charon "slow, low, ominous storyteller" takes from 2026-11-10, m4a AAC-LC mono 48 kHz, ≈ −18 LUFS. **Ticked and marked `final` 2026-12-06:** Bob approved all 13 as final in chat with Warden at 10:14 AM ET ("all"); they are ticked in `approval.md` and declared `final` in `packs/test/pack.yaml`. Left: `index.json` (made by `assets:pack`, not committed). kind:art. Touches: `packs/test/assets/`, `index.json`, `pack.yaml`, `approval.md`, this file.
6. **Ruined Keep place stills: import through A1 step 6 and Bob's ticks.** Ids: `place.{village,bazaar,citadel,sanctuary}`. **Approved and marked `final` (#654):** Bob ticked all four in `approval.md:12-15` on 2026-11-27 and `packs/test/pack.yaml:208-211` declares them `final`. `place-bazaar.jpg` was recropped to 16:9 at 1920×1080 on 2026-11-26 (DEC-347; crop of the original's rows 370–856, upscaled 2.22×). All four were then repainted in oil at 1920×1080 on 2026-11-26 (Gamewright ruling 3; Bob lifted the C5-05 §7 no-repaint hold). kind:art. Touches: `packs/test/pack.yaml:208-211`, `approval.md:12-15`.
7. **Ruined Keep ambience.** Ids: `startup-ambient.m4a`, `night1-ambient.m4a`, `night2-ambient.m4a`, `pg-music.m4a`. kind:art. Touches: `packs/test/audio/`, `apps/bloodtower/src/web/lib/audio/tracks.ts:33-40`, `approval.md` (Ruined Keep ambience list). **Drafts packed 2026-12-03 (#659):** the four files are in `packs/test/audio/`, restored from the Proving Ground v2 masters (fully synthetic, no samples, no third-party material, $0). They were in the repo from #83 and dropped by the C1 step 9 host switch-over (#206). Frame counts match `tracks.ts:36-39` (96 s, 100 s, 90 s, 150 s at 48 kHz). **Ticked and marked final 2026-12-04:** Bob approved all four as final in chat at 8:51 AM ET ("Approve all four Ruined Keep ambience tracks as final and close #659.") and they are ticked in `approval.md`. They stay in this file's Not declared count because `audio/` has no pack.yaml status field.
8. **Base pack hero portraits.** Ids: `portrait.hero-a`…`f`. kind:art. Touches: `packs/base/assets/` (new), `packs/base/pack.yaml:96-101`. **Approved and marked `final` (#654):** all six declared `final` at 2048×2048 (`pack.yaml:96-101`), head and shoulders facing the viewer. **Names set by Bob 2026-12-03 (#816):** Halden (fighter), Tilda (healer), Silas (magic-user), Fenn (scout), Calder (ranger), Rhian (bard), first-name only, in `packs/base/pack.yaml`.
9. ~~**Base pack hero voice lines: rule on them or retire them.**~~ Done: ruled 2026-11-26 (Bob), retired from 1.0 (DEC-099). Left over: the hero schema's required `voice` field (`apps/bloodtower/src/protocols/pack-v2/base.ts`), a code change for a later PR.
10. **Base pack listen sounds.** Ids: `snd.listen-nothing`, `snd.listen-trap`, `snd.listen-battle`. kind:art. Touches: `packs/base/assets/`, `packs/base/pack.yaml`, `approval.md` (base pack listen sounds). **Placeholders made 2026-11-27** (Gamewright ruling 30, approved by Bob), then redone the same day with a shared cavern music motif. **Updated 2026-12-03 (#660 v3, Bob approved packing these drafts):** packed as drafts on a shared deeper/broodier excerpt of the #659 `pg-music` loop (120.500–123.000 s, G-minor pad, warm darker EQ; m4a AAC-LC mono 48 kHz, 2.5 s, ≈ −20 LUFS). nothing is the bed only; trap adds one brief mid gust of wind; battle adds one brief mid rustle/shift. Start and end of trap and battle are pure bed. **Ticked and marked `final` 2026-12-04:** Bob approved all three as final in chat at 8:52 AM ET (“Approve all 3 #660 v3 listen sounds as final.”) and they are ticked in `approval.md` and declared `final` in `packs/base/pack.yaml` (`pack.yaml:97-99`). DEC-618 on main already matches the v3 content (updated 2026-12-03). Left: `index.json` (made by `assets:pack`, not committed).
11. **Dracula script: finish the drafts.** Ids: D-06 manifest groups 1–6 (255 lines), `n5-flooded-room` lines, `traitor.marta-unmasked~vo-01`, and the 44 over-long captions. Then rewrite `packs/dracula/script.yaml` and retire its old ids. kind:story. Touches: `research/game-design/specs/dracula/script/`, `D-06-vo-manifest.md`, `packs/dracula/script.yaml`, `packs/dracula/cast.yaml`.
12. **Dracula pictures: declare and approve the 106 rendered files.** Ids: every D-06 id that has a file (section 1). kind:art. Touches: `packs/dracula/pack.yaml` (an `assets:` block, or `assets/index.json`), `packs/dracula/assets/`.
13. **Dracula missing pictures.** Ids: `item.ludmila-tome`, `painting.lair~ludmilas-chapel`, `portrait.marta`. The ones on hold are `portrait.ludmila` and `painting.n5-lift`. kind:art. Touches: `packs/dracula/assets/`.
14. **Dracula cover swap.** Ids: `painting.cover`, `glow.cover`, and the old `cover.png`. kind:art. Touches: `packs/dracula/pack.yaml:6`, `packs/dracula/assets/cover.png`.
15. **Dracula cast portrait ids and mouths.** Ids: the 19 `por.*` and 152 `m.*` in `cast.yaml`, to rename to `portrait.*` and to drop `por.count` and `por.narrator`. kind:story (cast), with the mouths later as kind:art. Touches: `packs/dracula/cast.yaml`.
16. ~~**UI leftovers: clean-up and status.**~~ Done 2026-12-02 (#646, #661):
    - `OpeningMoment.tsx` still names `grey-stair-04*` and keeps the Keeper hook; both are declared. The engine still plays `OPENING_MOMENTS` after Begin, so the wiring was not removed. The `.04` files are missing and MotionStill shows unavailable.
    - unused files removed: `dialog-frame.png` and `@2x`, `window-mask.svg`, `window-mask-{a..d}`, `-sections`, `window-glow.png` (READMEs updated)
    - `assets/app-icon/` declared retained (not wired into the web app; no new wiring)
    - `visuals-prompts.md` lines 13–38 now record the delivered dialog frame and window mask, and mark steps 1–11 merged

    kind:art. Touches: `apps/bloodtower/public/`, `apps/bloodtower/src/web/components/board/OpeningMoment.tsx`, `apps/bloodtower/plans/visuals-prompts.md`.

17. **Ruined Keep quest paintings and quest item art** (#694). Ids: `painting.quest-{herald,ambush,shrine,last-stand}` (4, 1920×1080) and `item.{tomas-map,signet,oath-blade}` (3, 1024×1024; UI-036 names no pixel size). The Lock reuses `painting.keep-sealed-door`; The Barrow is a Tomb and needs no quest painting. **Drafts made 2026-11-30:** all seven declared `draft` in `packs/test/pack.yaml:221-227` with files under `packs/test/assets/`. **Redone the same day after Bob's 12:48 PM ET verdict:** `painting.quest-herald` (later reframed as a closer well-centered shot: Tomas large in the foreground, cottages small and distant) and `painting.quest-last-stand` (seven distinct figures, no clones). Ambush, Shrine, and the three item stills were kept. **Ticked:** Bob approved all seven in `approval.md` on 2026-12-02 (#826), and `pack.yaml` declares them `final`. kind:art. Touches: `packs/test/assets/`, `packs/test/pack.yaml`, this file. Left: a kind:code follow-up (#825) so `QuestScene.tsx` shows the quest painting (and `painting.keep-sealed-door` for The Lock) and the item art in place of the two placeholders.

18. **Base pack battle horn** (#671, SND-037). Id: `snd.battle_start`. **Draft made 2026-11-30, redone the same day after Bob's 12:48 PM ET verdict** (the first ffmpeg synth was too futuristic). **Ticked:** Bob approved it in `approval.md` on 2026-12-02 (#826), and it is declared `final` in `packs/base/pack.yaml:107` (`packs/base/assets/snd.battle_start.m4a`, AAC-LC mono 48 kHz, ≈ −20 LUFS). Source is Wikimedia Commons `File:Carnyx.ogg` (Kabuto 7, 2012), [CC BY-SA 3.0 Unported](https://creativecommons.org/licenses/by-sa/3.0/); the packed file is a CC BY-SA 3.0 adaptation (one blast trimmed, light outdoor reverb, loudness-normalized). `assetIdSchema` allows `_`, so the id did not need renaming. Left: `index.json` (made by `assets:pack`, not run), and a kind:code follow-up (#825) if `/packs/base/by-id/` still cannot serve a `path:` pack entry. Touches: `packs/base/assets/`, `packs/base/pack.yaml`, this file.

19. **Base pack battle narration clips** (#671, #677, #875). Ids: `vo.narrator.battle-{round-won,round-lost,victory,reward,retreat,fall}` (6). **Drafts made 2026-12-02**, Gemini TTS Charon (the Loremaster's voice, C5-05), text verbatim from `packs/base/COPY-battle-and-quest.md`, packed as `draft` in `packs/base/assets/` (AAC-LC mono 48 kHz, ≈ −18 LUFS, 5.5–7.4 s). **Not made:** `vo.narrator.battle-card-taken` (a 1.1 draft only; no card is drawn in 1.0) and the reward card art `AST-B19`, `AST-B20`, `AST-B21` (they wait for 1.1 by Bob's gold-only ruling of 2026-11-30). The same packing PR repaints `foe.level-1` and `foe.level-4` (item 3) and renames the four 1.0 foes in `engine/loops/battle/foes.ts` to match the paintings (Bob, 2026-12-03): Road Raiders (Humanoid, Melee), Moor Raiders (Humanoid, Stealth), Sworn Guard (Humanoid, Melee), Tower Oathsworn (Humanoid, Magic). **Ticked and marked `final` 2026-12-04:** Bob approved all six as final in chat at 9:45 AM ET (“all 6 approved”) and they are ticked in `approval.md` and declared `final` in `packs/base/pack.yaml` (`pack.yaml:106-111`). Left: a kind:code swap so the battle beats play the clips (and the schema note for text and speaker). Left: `index.json` (made by `assets:pack`, not committed). Touches: `packs/base/assets/`, `packs/base/pack.yaml`, `apps/bloodtower/plans/briefs/C5/05-art-through-a1/approval.md`, this file.

---

## 4. Where sources disagree

1. **Ruined Keep places: "final" vs not approved.** **Ruled 2026-11-26 (Bob):** they are drafts that come in through A1 step 6, each ticked by Bob (DEC-388, approval.md). `packs/test/pack.yaml:228-221` now declares them `draft`.
   - Before: `packs/test/pack.yaml:228-221` declared all four `place.*` as `status: final`.
   - `approval.md:12-15` leaves them unticked.
   - `C5-05-ruined-keep-art.md:204` says A1 step 6 imports them "as drafts for Bob's approval".
2. **The checklist's index doesn't exist.**
   - `approval.md:10` and `eval.md:36,45` check against `packs/test/assets/index.json`, which isn't in the repo. No Dracula `index.json` exists either.
   - C5-05:10 and D-06:28 say shipped files go with an `index.json`.
3. **Approval names 1 id that pack.yaml doesn't declare** (26 before the 2026-11-26 drafts): `painting.cover`, set only by `cover:`. `approval.md:16-40` lists 25 paintings and foes; `packs/test/pack.yaml` now declares all 25 (paintings `:213-218`, foes `:220-227`, Tomb, traps and maps `:229-239`, drafts). It also declares the 4 places and all 13 Loremaster lines (`:208-256`). **Resolved by #650 item 4:** `painting.cover` and `glow.cover` are now declared `assets[]` rows, and `cover:` (`:5`) still points at `assets/painting.cover.webp` (ruling 9); `needs/build.ts` skips the derived copy when the row exists.
4. **Pack placeholders and unmatched effects.** All eight `[COPY: …]` strings in `packs/test/pack.yaml` are filled. The tagline and the chapter 2 and 3 start narration (lines 8, 79 and 93) were filled on 2026-11-27 from Loremaster drafts Bob accepted. The other five were filled from script.md on 2026-11-26: `leave-the-shrine` is "Rest at the altar" (`:139`, DEC-837), `rally-the-guard` is "Fall back" (`:164`, DEC-838), and the item labels are Tomas's Map (`:182`, DEC-461/672), The Warden's Signet (`:186`, DEC-674) and The oath-blade (`:191`, DEC-673). Since #650 item 6 the pack also expresses heal-every-present-hero-to-full (DEC-837, the `heal-full` effect), leave-at-no-cost with the quest still open (DEC-838, the `leave` effect), and the Map and oath-blade combat bonuses (DEC-461, DEC-673, the item `bonus` field). The oath-blade adds against the foe id `warden`, The Warden's foe entry (`engine/loops/battle/foes.ts`), whose battle is built (#460); the board does not draw `foe.warden~phase-1`…`3` in it yet (#467). The Signet is already a story item with no engine effect (DEC-674).
5. **Code names files that no pack has.**
   - `OpeningMoment.tsx` still names `/packs/test/assets/grey-stair-04.png` and `-glow.png` for the engine opening's motion still (declared 2026-12-02, #661). The files are missing, so that moment shows unavailable. The Keeper hook on `grey-stair.03` stays, because the engine still plays `OPENING_MOMENTS` after Begin.
   - `packs/test` has no `grey-stair` moment entry, though `spec.md:19` (D4) and `:36` (D21) still describe one, and `protocols/opening.ts` still sequences `grey-stair.01`–`.04` after Begin.
6. ~~**visuals-prompts.md says "missing"; the files exist.**~~ Done 2026-12-02 (#661): `visuals-prompts.md` records the dialog frame and window mask as delivered (#90) and marks steps 1–11 merged. The code still uses `DialogFrame.tsx` and `boardWindowMask.ts`, with no `ILLUSIONIST_PLACEHOLDER_*` comments.
7. **Dracula cast ids vs file ids.**
   - `packs/dracula/cast.yaml` uses `por.<cast>` (19 ids, e.g. line 30), but the files and D-06 use `portrait.<cast>`.
   - `cast.yaml:30,37` gives the Count `por.count`, but D-06:36 says "There is no `portrait.count`".
   - `cast.yaml:121` gives the narrator `por.narrator`, but C5-05:13 and `needs/build.ts` (`LOREMASTER_IDS`) say the Loremaster has no portrait.
   - `por.ilka` (`cast.yaml:72`) has no D-06 entry and no file.
   - D-06:232 and :251 say `andrei` has no cast entry, but `cast.yaml` has one (the `- id: andrei` entry).
8. **Dracula cover.**
   - `packs/dracula/pack.yaml:6` still points at the old `assets/cover.png`.
   - D-06:44 says the oil `painting.cover` and `glow.cover` (both present as `.webp`) replace that sepia file (DEC-893).
9. **Lenka's face.** D-06:37-40 (DEC-892, Gamewright under delegation) shows her face from chapter 1 and says "This replaces Bob's Oct 16 hidden-until-reveal lock". Both `portrait.lenka` and `portrait.lenka~revealed` files exist. **Ruled 2026-11-26 (Bob):** DEC-892 is confirmed. Her face shows, hooded, from chapter 1, and the reveal changes it (DEC-852).
10. **The Dracula pack contents are out of date.**
    - `packs/dracula/script.yaml` has 346 old-plot lines.
    - D-06-vo-manifest has 255 new DRAFT lines, and D-06:254 says to retire the old ids.
    - `research/game-design/specs/dracula/inventory.md` says script.yaml has "710 lines" and cast.yaml "27 ids". Today script.yaml has 346 voice lines over 1076 file lines, and cast.yaml has 25 ids.
11. **Base listen sounds.** C5-05:104-118 (SD-01) puts `snd.listen-*` in `packs/base/assets/`. **Fixed 2026-11-27:** `packs/base/pack.yaml` declares them and `packs/base/assets/` has the three m4a files (ruling 30). **Updated 2026-12-03 (#660 v3):** the three files were replaced with the shared `pg-music`-bed drafts. **Ticked and marked `final` 2026-12-04.**
12. **Files that nothing references:**
    - `public/ipad/b-engraved-ipad-move-map.jpg` (tests only)
    - the root `assets/app-icon/*`, declared retained (not wired into the web app; Lite CI-scope only)
    - `packs/dracula/assets/cover.png`, once the cover swap in item 8 lands
    - Removed 2026-12-02 (#661): unused `dialog-frame.png` and `@2x.png`, `window-mask.svg`, `window-mask-{a,b,c,d}.png`, `window-mask-sections.png` and `window-glow.png`
13. **Ruined Keep place sizes.** C5-05:204 notes that `place-bazaar.jpg` is portrait 864×1152 while the other three are 1280×720. D-06:26 proposes 1920×1080 for places. **Ruled 2026-11-26 (Bob):** the Bazaar is recropped to 16:9 at 1920×1080 on import, A1 step 6 (DEC-347). **Done 2026-11-26:** `place-bazaar.jpg` is now 1920×1080, the same 16:9 as the other three (which stay 1280×720).
