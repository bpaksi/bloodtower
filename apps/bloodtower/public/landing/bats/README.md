# Ink bats for the title page (Illusionist asset `ink-bats`, #877)

Approved as final by Bob, 2026-12-04, 12:44 PM ET. $0: drawn locally (pen-and-ink look, matching the painted bats in `hero.webp`), no paid generations.

Used by `src/web/components/title/InkBats.tsx` (`inkBats.ts` has the maths). The flight paths are in `../bats.json`, in hero coordinates (x = hero px / 1920, y = hero px / 1080, y down), so a repaint of `hero.webp` moves the data and not the code.

| File | What |
|---|---|
| `bat-a-sheet.webp` | Bat A, the larger one. 1344×144, 7 frames of 192×144 in one row, with alpha. Frames 0-5 are the flap loop (0.75 s at 8 fps), frame 6 is a glide. The body centre is at frame pixel (96, 78) in every frame. |
| `bat-b-sheet.webp` | Bat B, smaller with rounder wings. Same layout. |
| `tower-mask.png` | 1920×1080 gray + alpha, tower opaque. The title page draws a copy of the hero through it, above the bats, so a bat can pass behind the tower. Aligned with `hero.webp`. |

Lossless PNG masters of the sheets and the generator scripts are not kept in the repo (the same as `window-mask/`, whose tooling copies were removed). The WebP sheets are what runs.
