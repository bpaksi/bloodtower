# Copyright, artwork, and attribution

Bloodtower is an unofficial fan-made game built around the physical *Return to Dark Tower* tower. *Return to Dark Tower* is © Restoration Games. This project pays homage to that game and to the tower on the table. It does not copy Restoration Games' artwork, card faces, board scans, rulebook pages, app screens, music, or sound.

This file is the licence record for the bloodtower repo. Each story pack keeps its own inventory:

- [bloodtower-pack-base ARTWORK.md](https://github.com/bpaksi/bloodtower-pack-base/blob/main/ARTWORK.md)
- [bloodtower-pack-ruined-keep ARTWORK.md](https://github.com/bpaksi/bloodtower-pack-ruined-keep/blob/main/ARTWORK.md)
- [bloodtower-pack-dracula ARTWORK.md](https://github.com/bpaksi/bloodtower-pack-dracula/blob/main/ARTWORK.md)

Probe date: 2026-12-26. Current trees only, plus a check of git history.

## Rule

No unlicensed material belongs in this repo or in the three pack repos. A picture, sound, font, or clip is allowed only when it is one of:

1. **Original Bloodtower work**, made for this project.
2. **Open source or public domain**, with the licence recorded and the credit the licence asks for.
3. **A placeholder** that is not artwork (the tiny 38 B / 86 B stand-in files).

*Return to Dark Tower* reference photos, scans, and recordings stay out of the repo. Design cards already say this (DEC-478, AREA-113). `.gitignore` blocks the old research media paths.

ArtDesign may send a prompt only the author's own pictures and public-domain or CC0 pieces. CC BY and other attribution licences are refused as prompt references.

## What the current trees hold

### The three packs

| Pack | Media files | Original | Open source | Placeholder |
|---|---|---|---|---|
| `bloodtower-pack-base` | 72 | 60 | 0 | 12 |
| `bloodtower-pack-ruined-keep` | 79 | 73 | 0 | 6 |
| `bloodtower-pack-dracula` | 109 | 109 | 0 | 0 |

No pack has a `gamefoundry.json` sidecar, so no GameArt import is recorded. Image metadata holds no camera EXIF, no Restoration Games strings, and no stock-library credits. The word "Copyright" that appears in some WebP files is the Artifex sRGB ICC profile, not an artwork credit.

Visual checks of the landing painting, hero portraits, terrain, lantern, glyphs, Keeper, Ruined Keep cover and scenes, Dracula cover and scenes, workshop road, app icon, iPad corners, and parchment tile show original Bloodtower work in the project's own look. They are not photographs of the commercial board or cards.

Placeholders are listed in each pack README. They are empty stand-ins, not third-party art.

Bram Stoker's 1897 novel *Dracula* is in the public domain. Restoration Games' board-game treatment of Dracula is not. The Dracula pack's pictures are original Bloodtower paintings, not scans of that product.

### This repo

| Material | Where | Class | Attribution |
|---|---|---|---|
| Fixture and workshop pack media | `packs/fixture/`, `packs/workshop/` | Original Bloodtower work, or placeholders / short test tones | None required |
| App icon | `assets/app-icon/` | Original | None required |
| iPad corners, dialog frame, parchment tile | `apps/bloodtower/public/` | Original Illusionist work | None required |
| Landing intro movie | `apps/bloodtower/public/landing/intro.mp4` | Original Bloodtower intro; captions in `intro.vtt` | None required |
| UI fonts | three copies under `apps/bloodtower/` | Open source, SIL OFL 1.1 | Copyright notice and OFL text beside the font files |
| Talking-face code | `packages/stage-player/src/talking-face.LICENSE` | MIT, asset-studio contributors | Licence file kept with the code |
| Tower library | `ultimatedarktower` 7.1.2 (dependency, not vendored art) | MIT, Chris Zeller | Keep the MIT notice with distributions of that library |

The repo currently holds **no open-source artwork**. The only open-source creative files in the tree are the OFL fonts.

## How to attribute licensed material

Use the licence that actually applies. Do not invent a credit line.

### SIL Open Font License 1.1 (the fonts we ship)

The OFL lets us bundle the fonts with the game. Each copy of the Font Software must keep the copyright notice and the OFL text. Those files now sit beside the `.ttf` files:

- Cormorant Garamond and Cormorant SC: Copyright 2015 the Cormorant Project Authors
- IM Fell English and IM Fell English SC: Copyright (c) 2010 Igino Marini
- UnifrakturMaguntia: Copyright (c) 2010 j. 'mach' wust, with Reserved Font Name UnifrakturMaguntia; Copyright (c) 2009 Peter Wiegel

Do not sell the fonts by themselves. Do not rename a modified UnifrakturMaguntia to the reserved name. Pages drawn with the fonts are not themselves under the OFL.

OFL FAQ: embedding or bundling can rely on the font's own metadata, but keeping the OFL text with the files is the recommended practice. This repo now does that.

### MIT (code we use)

Keep the copyright notice and the MIT permission text with copies of the software. `talking-face.LICENSE` already does this for the talking-face code. `ultimatedarktower` ships its own MIT `LICENSE` in the package.

### Creative Commons and public domain (none in the packs today)

If a later file is open-source art or sound, record it in that pack's `ARTWORK.md` and in this file before it ships.

CC BY 4.0 attribution, in a reasonable form for this repo:

- Creator name, and any copyright notice they supplied
- A notice that the work is under CC BY 4.0, with a link to the licence
- A link to the source, where practicable
- A note if we changed the file
- The warranty disclaimer if they supplied one

Title is good practice. TASL (Title, Author, Source, Licence) is the usual checklist; CC BY 4.0 also asks for the extra notices above.

CC0 and public domain do not legally require credit. Credit them anyway in `ARTWORK.md`.

ArtDesign still refuses CC BY as a prompt reference, even when the file itself could be used in a pack with credit. Prompt references stay limited to original, CC0, or public-domain pictures.

### Original Bloodtower work

No third-party credit is required. Pack inventories still list every file as original so a later reader can see that nothing was left unclassified.

## Git history (not in the current tree)

The current checkout does not contain these files. `origin/main` history still does, from before archive commit #943:

- `research/return-to-dark-tower/assets/board-top-down.webp` and `IMG_*.HEIC` photos of the commercial game
- GamingTrend and items PDFs under that research folder
- `research/stories/fellowship/assets/gandalf-1.mp3` and `deckard-cain.mp3`
- `docs/art-direction/moodboard.png`

Those blobs are unlicensed reference material. They are not in HEAD. Removing them from history needs a rewrite and a force push, which this repo forbids without Bob. Until Bob rules on a history purge, treat a full clone as still carrying those old objects.

## What this probe did not do

- Frame-by-frame decode of `intro.mp4` (no ffmpeg on this machine). Container tags show an x264 encode; captions are original Blood Tower lines.
- A listen of every voice and music file. File tags hold no third-party copyright strings; pack prompts name Gemini TTS and original beds.
- A ruling on rewriting git history.
