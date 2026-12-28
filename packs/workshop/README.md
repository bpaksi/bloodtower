# Workshop pack

The campfire beat is what every living-beats slice is built and tested on ([decision 0007](../../design/decisions/0007-living-beats.md)). A second draft beat, `village-ambush`, is a glow and parallax prototype. The pack is part of no story and the game never offers it: it is a base pack that no story extends, and nothing in setup compiles it.

## Artwork licence

This workshop holds **no** *Return to Dark Tower* pictures or sound, and **no** open-source artwork. Every file is original Bloodtower work: copies or cuts from the story packs, or generated workshop drafts. The inventory is [../ARTWORK.md](../ARTWORK.md).

| When | Picture and sound | Tower |
| --- | --- | --- |
| 0 s | The forest road at night, still. Fire, sparks and mist move. Fire and wind are heard | |
| 3 s | | The Shadow Wolves sound, and the doorway lights flicker |
| 6 s | The camera pans across the trees | |
| 16 s | Hold: the camera stops, and the fire, mist and sound go on | The lights go back |

- Every picture and sound is a draft. The campfire painting comes from the Ruined Keep pack, the fire from the Dracula pack and the wind from the base pack. The village-ambush pictures were generated for this workshop.
- **The fire sound is synthesized**, not recorded: `sources/campfire-sound.mjs` makes the 60 s loop from noise, at -30 LUFS, and it comes out the same every time. To change it, edit the script, run the two commands at its top, then `pnpm beat add packs/workshop amb.campfire --file campfire.m4a`.
- The trunks and the stumps stand at different depths, so they are two images. The village stack is sky, ground, raiders and foreground.

## Check it

```sh
pnpm pack:check packs/workshop --drafts   # drafts and missing media are warnings
pnpm beat show packs/workshop
```

Without `--drafts` the check refuses it, as it should: a release holds no drafts.

## Open it in ArtDesign

From the repo root:

```sh
ARTDESIGN_BASE_DIR="$PWD/packs/workshop" ARTDESIGN_PACK=workshop ARTDESIGN_AUTO_COMPILE=0 pnpm --dir apps/artdesign dev
```

`ARTDESIGN_BASE_DIR` takes the place of any base folder already set there, so use this for the workshop only. `ARTDESIGN_AUTO_COMPILE=0` keeps a save from compiling the pack into the game's packs folder. Without it nothing breaks: the game lists stories, and this is not one.
