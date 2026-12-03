# iPad corner frame (DEC-233 theme B)

Engraved manuscript corners for the iPad shell (`/join` and `/device`). Bob locked theme B on 2026-10-25. The Story board does not use this frame. `/board` keeps `public/board/dialog-frame/`.

Served at `/ipad/b-engraved-ipad-move-map.jpg`. The file lives in `apps/bloodtower/public/ipad/` and is linked into the Next public folder by `apps/bloodtower/src/web/public/ipad -> ../../../public/ipad`. `serveStatic` also falls back to this folder for `/ipad/`, the same way `/landing/` and `/audio/` do.

The JPEG is the weekend mock, copied unchanged from `docs/ui-mocks/weekend-w1/b-engraved-ipad-move-map.jpg` (864×1152, sha256 `92625a3660c9bffe189c66ca13636b75b9c56e2c7b890bd3ca4c7f8488dc4f6f`). There are no sliced corner pieces. The parchment is painted into the page, so this file is not a `border-image` source. The shell no longer uses the JPEG (#592): it was the source of the mock text that bled into the corners. It stays here as the reference.

## ART-080 engraved corner PNGs

Drawn engraved corners with transparent backgrounds (ART-080 / DEC-233 theme B / DEC-706), not crops of the mock. Files: `corners/corner-{tl,tr,bl,br}.png` (480×480 RGBA, @3x for a fixed 160 pt corner; one file per corner, no `image-set`). They are Illusionist's final CU/18 art (Bob, via Warden, 2026-11-29 9:40 AM ET), copied unchanged from `plans/briefs/CU/18-corner-medallions/art/`. The upper corners are plain filigree; the lower corners hold the ring of the ? (left) and gear (right) medallions, whose disc and glyph the app draws (`ChromeBar.tsx`). `IpadCorners.tsx` draws the corners on the full parchment page that `.bt-device` paints (#592).

