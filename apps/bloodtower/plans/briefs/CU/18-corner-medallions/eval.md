Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: CU / 18-corner-medallions — iPad corner medallions: ? and gear in the lower corners

- Brief: ./plan.md
- Mockup: ./mockup.html
- Risk: Med

Units: CSS px at the iPad viewports (1 px = 1 pt). W, H = viewport width and height. L = lift = max(0, inset − 14), where inset is the value of `--bt-safe-bottom`. All Playwright checks run in `src/e2e/tests/cu18-corner-medallions.spec.ts` at 768×1024 and 1024×768 unless named, on /join and on the Citadel building menu (as `c3-building.spec.ts` reaches it). Tolerance ±1 px unless named.

## Checks

### EV-01 — The corner PNGs are the approved art
- Requirement: ART-080 rev (Bob, 2026-11-29 9:40 AM ET): four corners from ./art/, same names as today.
- Method: unit
- How: `ipadCorners.test.ts`: sha256 of each `public/ipad/corners/corner-{tl,tr,bl,br}.png` vs the file of the same name in `plans/briefs/CU/18-corner-medallions/art/`; read PNG size; render `IpadCorners`.
- Pass evidence: all four hashes equal; each 480×480 RGBA; markup has exactly four `data-ipad-corner` spans with `/ipad/corners/corner-<c>.png`; no `glyph-` image anywhere in `public/ipad/`.
- Fails if: the old 512×512 corners stay, a corner is swapped (lower art in a top corner), a rosette draft ships, or glyph PNGs are added.

### EV-02 — Corners are a fixed 160 px, never scaled
- Requirement: ART-080: 160 × 160 pt in both orientations, never scaled by orientation.
- Method: playwright
- How: at 768×1024, 1024×768, 744×1133 and 1366×1024 read each `[data-ipad-corner]` boundingBox and `getComputedStyle(documentElement).getPropertyValue('--bt-ipad-corner')`; unit: `globals.css` source.
- Pass evidence: every corner box is 160×160 at every viewport; tl at (0,0), tr at (W−160,0), bl at (0,H−160−L), br at (W−160,H−160−L) with L = 0; `--bt-ipad-corner` resolves to 160px; `globals.css` has no `clamp(` or `vw` in the `--bt-ipad-corner` line.
- Fails if: the clamp stays (169 px at 768 wide, 200 px at 1024 wide), the corners use a % or vw size, or they differ by orientation.

### EV-03 — Hit boxes: 64 × 64, centred 44 px from side and bottom
- Requirement: UI-032: 64 × 64 pt hit box; ART-080: medallion centre 44 pt from side and bottom.
- Method: playwright
- How: boundingBox of `footer.bt-bar--bottom [data-action="help"]` and `[data-action="menu"]`, inset 0, both viewports.
- Pass evidence: help box = x 12, y H−76, 64×64; menu box = x W−76, y H−76, 64×64; both inside the viewport; `elementFromPoint(44, H−44)` is the help button or inside it, `elementFromPoint(W−44, H−44)` is the menu button or inside it.
- Fails if: the buttons keep the old 6.5rem width, sit in the bar's flow instead of the medallions, are centred on the corner box (80,80) or the art's canvas, or the corner art is on top and eats the tap.

### EV-04 — The disc is a 60 px circle centred in the hit box
- Requirement: UI-032: 60 pt circle; ART-080: the app draws the disc in the 52 pt hole under the 4 pt ring.
- Method: playwright
- How: read `[data-medallion]` inside each button: boundingBox, `border-radius`, `clip-path`; read the button's `clip-path`.
- Pass evidence: each disc is 60×60 (±1), its centre equals its hit box centre (±1); `border-radius` resolves to 50% (30px); `clip-path` is `none` on disc and button; no `border-style: double` on these two buttons.
- Fails if: the disc is square or chamfered (the shared `bt-ghost` polygon), 64 or 44 px, or off-centre from the art's hole.

### EV-05 — Order, labels and glyphs unchanged
- Requirement: UI-032, DEC-930: ? and gear stay the first and last controls of the bar; labels "Help" and "Menu".
- Method: playwright
- How: list the buttons of `footer.bt-bar--bottom` in DOM order on /join, Pick story and the Citadel menu; read `aria-label`, text and children.
- Pass evidence: DOM order is `help`, `back`, `replay`, `menu`; both medallion buttons are direct children of the footer; help `aria-label` "Help", text "?"; menu `aria-label` "Menu" with the inline SVG gear and no text; no `img` inside either; neither sits inside `[data-ipad-corners]`.
- Fails if: the ? or gear move into `IpadCorners` (out of the bar), the order changes, a label is lost, or a glyph PNG replaces the text or SVG.

### EV-06 — At least 16 px clear of Back and Replay
- Requirement: UI-032: at least 16 pt between each hit box and Back.
- Method: playwright
- How: both viewports, with and without a Back offer: boxes of help, back, replay, menu.
- Pass evidence: `back.left − help.right ≥ 16` and `menu.left − replay.right ≥ 16`; the Back/Replay pair's centre x within 8 px of W/2 (CU/06 EV-02 still holds).
- Fails if: Back or Replay overlaps or crowds a medallion, or the pair is pushed off-centre by the new layout.

### EV-07 — Rotating keeps everything in place
- Requirement: ART-080: same size in portrait and landscape.
- Method: playwright
- How: on the Citadel menu at 768×1024, `setViewportSize(1024, 768)`, then back; re-read EV-02 to EV-04 boxes after each turn, with the Menu open across one turn.
- Pass evidence: after each turn every EV-02, EV-03 and EV-04 value holds for the new W and H; the Menu stays open and Menu `aria-expanded` stays true across the turn.
- Fails if: the boxes keep the old orientation's numbers, the corners rescale, or a turn closes or reopens the Menu.

### EV-08 — Pressed: one tone darker with an inner shadow, about 100 ms
- Requirement: UI-032: pressed, one tone darker, soft inner shadow, about 100 ms.
- Method: playwright
- How: read the idle disc `background-color` and `box-shadow`; `mouse.move` to the help centre, `mouse.down`, read again; move the mouse off the button, `mouse.up`, read after 250 ms. Same for menu. Read the disc's `transition-duration`.
- Pass evidence: pressed relative luminance is at least 8% below idle; pressed `box-shadow` contains `inset`, idle has no `inset`; 250 ms after release (no dialog opened) the disc is back to the idle values; `transition-duration` ≤ 0.15s.
- Fails if: there is no pressed look, it is lighter, it only changes the glyph, it has no inner shadow, or it sticks after a cancelled press.

### EV-09 — Open: pressed tone while help or Menu is up
- Requirement: UI-032: open state stays at the pressed tone while the help sheet or Menu is up.
- Method: playwright
- How: click help; read help `aria-expanded` and disc `background-color` while `[data-help]` is visible; Close; read again. Same for menu with `[data-menu]`.
- Pass evidence: while open, `aria-expanded="true"` and the disc colour equals EV-08's pressed colour and the other medallion is idle; after Close, `aria-expanded="false"` and the idle colour.
- Fails if: Help has no `aria-expanded`, the open disc is idle, the open look stays after Close, or both medallions show open.

### EV-10 — Focus ring for keyboard only
- Requirement: UI-032: focus, a thin ink ring just outside the medallion.
- Method: playwright
- How: press Tab until help has focus; read the disc's (or button's) `outline-style`, `outline-width`, `outline-offset`; then click help with the mouse, Close, read again.
- Pass evidence: on keyboard focus, `outline-style` is not `none`, width 1 to 3 px, offset ≥ 1 px (ring sits outside the 60 px disc); after a mouse click, no outline.
- Fails if: focus shows nothing, the ring is drawn inside the disc, or a mouse tap leaves a ring.

### EV-11 — Disabled is greyed, never hidden
- Requirement: DEC-227, ART-080: disabled, about 40% ink, greyed and never hidden.
- Method: playwright
- How: `page.evaluate` sets `disabled` on the help and menu buttons; read boxes, `visibility`, `display`, effective opacity of the glyph.
- Pass evidence: both still visible, boxes equal EV-03's, effective glyph opacity 0.35 to 0.45, a click sends nothing and opens nothing.
- Fails if: a disabled medallion disappears, leaves a gap, moves, or stays full ink.

### EV-12 — The bar rule meets the lower flourishes
- Requirement: DEC-706, ART-080: the bottom bar's top rule runs into the lower corners' filigree.
- Method: playwright
- How: read the rule (`.bt-bottom-bar::before`) left, right, top in page coordinates (as `ipad-parchment-shell.spec.ts` does), both viewports.
- Pass evidence: rule y within 2 px of H−44; rule left end between x 74 and 146; right end between W−146 and W−74 (it overlaps the flourish tip at about 146 px and does not cross a disc); `ipad-parchment-shell.spec.ts` no longer asserts `ruleLeft >= blRight`.
- Fails if: the rule still stops at the corner box (160 px), crosses the medallion, or sits at the bar's old top edge.

### EV-13 — Face ID lift from the safe-area inset
- Requirement: UI-032, ART-080: where the bottom inset is over 14 pt, both lower corners lift by the difference.
- Method: playwright
- How: set `--bt-safe-bottom` on `:root` to 0, 14, 20 and 34px; read bl, br, help, menu and rule boxes. Unit: `globals.css` source.
- Pass evidence: L = 0, 0, 6, 20 for the four insets; bl/br bottom = H−L; help/menu box y = H−76−L; rule y = H−44−L (±2); upper corners never move; `globals.css` defines `--bt-safe-bottom: env(safe-area-inset-bottom` once and no other rule reads `env(safe-area-inset-bottom)` directly.
- Fails if: the lift is the whole inset (20, not 6), only the buttons or only the art lift, the lift ignores the 14 pt allowance, or some rule reads `env()` directly and skips the var.

### EV-14 — Body content stays clear of the bar and lower corners
- Requirement: UI-032: body content keeps about 72 pt clear above the bar; DEC-706: nothing else under a corner.
- Method: playwright
- How: on /join, Pick story and the Citadel menu, both viewports, insets 0 and 20: read `.bt-scroll` bottom and the boxes of every visible `button, input, select, a, [role=button]` outside the footer and dialogs.
- Pass evidence: `.bt-scroll` bottom ≤ H−72−L; no listed control box intersects bl, br or either hit box.
- Fails if: a Continue or list row slides under a medallion, or the scroll area runs to the bar.

### EV-15 — The upper corners hold nothing
- Requirement: DEC-706: the upper corners hold no button, medallion or rosette.
- Method: playwright
- How: same screens; `[data-ipad-corner="tl"]` and `"tr"` children and text; `elementFromPoint` at (20,20), (80,80), (140,140) and the mirrored points; boxes of all controls as EV-14.
- Pass evidence: tl and tr have no children and empty text; no point hits a `button, a, input, [data-action]` or anything inside one; no control box intersects the top 160×160 squares.
- Fails if: a header control, Menu or medallion is placed top left or right, or a control sits under an upper corner.

### EV-16 — Help and Menu still work and send nothing
- Requirement: UI-032; CU/06 EV-04 (Close, ? and gear send no act).
- Method: playwright
- How: tap the medallion centres (44, H−44) and (W−44, H−44) with `page.mouse.click`; listen on the websocket.
- Pass evidence: the first tap opens `[data-help]` with the screen's help line; its Close closes it; the second opens `[data-menu]`; its Close closes it; no websocket frame is sent by any of these taps.
- Fails if: the tap lands on the corner art, a medallion opens the wrong sheet, or a medallion sends an act.

### EV-17 — Screenshot matches the mockup
- Requirement: DEC-706, ART-080, UI-032 as drawn in ./mockup.html (Bob, 2026-11-29 9:40 AM ET).
- Method: screenshot
- How: screenshot the Citadel building menu at 768×1024 and 1024×768, and the help medallion idle, pressed (mouse down), open and focused; compare side by side with ./mockup.html `#portrait`, `#landscape` and `#states`.
- Pass evidence: all images attached; in each: four corners at the screen corners, ? medallion lower left, gear medallion lower right, the rule joining both flourishes, plain upper corners with no rosette, Back and Replay centred; the four states match `#states` in order. Body text is a stand-in in the mock and is not compared.
- Fails if: any named element is missing, swapped or a different size from the mock.

## Survival evals (one per survival invariant in plan.md)

### EV-18 — Continue keeps corners and medallions, closed and idle
- Requirement: plan.md survival invariants 1 and 2.
- Method: playwright
- How: reach the Citadel menu with the Menu open, restart the host, Continue on the iPad (as CU/06 EV-07).
- Pass evidence: on the first screen after Continue, EV-02 to EV-04 values hold; order as EV-05; no `[data-menu]` or `[data-help]`; both `aria-expanded="false"`, both discs idle; game not paused.
- Fails if: the Menu or its open tone comes back, the corners revert to the clamp size, or a medallion is missing.

### EV-19 — An iPad reload keeps the layout and opens nothing
- Requirement: plan.md survival invariants 1 and 2 (restore).
- Method: playwright
- How: mid-game with the help sheet open and `--bt-safe-bottom` at 20px, reload the iPad page; set the inset again after load.
- Pass evidence: after reload, EV-03 and EV-13 values hold for inset 20 (L = 6); no `[data-help]`; help `aria-expanded="false"`, disc idle.
- Fails if: help reopens, the open tone sticks, or the lift is lost after reload.

## Assumptions surfaced

- 1 CSS px = 1 pt on iPad Safari at device width → none (standard).
- Playwright cannot set `env(safe-area-inset-bottom)`; the lift reads one var, `--bt-safe-bottom`, that the test sets → Gamewright ruling (EV-13).
- "About 72 pt clear above the bar" is read as `.bt-scroll` ending 72 pt above the screen bottom (just under the 74 pt medallion top) → Gamewright ruling (EV-14).
- One @3x PNG per corner under today's names; no `image-set` → Gamewright ruling (plan.md).
- ? and gear glyphs are the app's text and SVG, not Illusionist's glyph PNGs → Gamewright ruling (plan.md).
- If a screen on main already puts a control under an upper corner, fixing its padding is in scope (`globals.css` `.bt-scroll`, `.bt-pinned`) → none.
- Back and Replay sitting on the rule line is pinned only by EV-17 (the mock), not by a number → none.
- Nothing in the app disables ? or the gear today; EV-11 forces it → none.
