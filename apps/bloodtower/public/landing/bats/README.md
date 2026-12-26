# Ink bats (Illusionist asset `ink-bats`, #877)

Approved as final by Bob, 2026-12-04, 12:44 PM ET. $0: drawn locally (pen-and-ink look, matching the painted bats in `hero.webp`), no paid generations.

Drawn by every beat with a bats effect ([`living/bats.ts`](../../../../../packages/stage-player/src/living/bats.ts)): the landing page and the TV's idle background, and any story's own beat. The flight paths are in `../bats.json`, in shares of `../hero.webp` (x = px / 1920, y = px / 1080, y down). A painting whose sky is elsewhere needs its own paths.

| File | What |
|---|---|
| `bat-a-sheet.webp` | Bat A, the larger one. 1344×144, 7 frames of 192×144 in one row, with alpha. Frames 0-5 are the flap loop (0.75 s at 8 fps), frame 6 is a glide. The body centre is at frame pixel (96, 78) in every frame. |
| `bat-b-sheet.webp` | Bat B, smaller with rounder wings. Same layout. |

Lossless PNG masters of the sheets and the generator scripts are not kept in the repo. The WebP sheets are what runs.
