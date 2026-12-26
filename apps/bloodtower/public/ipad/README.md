# iPad corner frame (DEC-233 theme B)

Engraved manuscript corners for the iPad shell (`/join` and `/device`). Bob locked theme B on 2026-10-25. The Story board does not use this frame. `/board` keeps `public/board/dialog-frame/`.

The earlier weekend mock JPEG (`b-engraved-ipad-move-map.jpg`) was unused since #592 and was removed in #1361.

## ART-080 engraved corner PNGs

Drawn engraved corners with transparent backgrounds (ART-080 / DEC-233 theme B / DEC-706), not crops of the mock. Files: `corners/corner-{tl,tr,bl,br}.png` (480×480 RGBA, @3x for a fixed 160 pt corner; one file per corner, no `image-set`). They are Illusionist's final CU/18 art (Bob, via Warden, 2026-11-29 9:40 AM ET), copied unchanged from `plans/briefs/CU/18-corner-medallions/art/`. The upper corners are plain filigree; the lower corners hold the ring of the ? (left) and gear (right) medallions, whose disc and glyph the app draws (`ChromeBar.tsx`). `IpadCorners.tsx` draws the corners on the full parchment page that `.bt-device` paints (#592).

