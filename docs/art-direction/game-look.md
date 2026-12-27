# Bloodtower: game look (art direction)

Goal: the Story board and iPads must feel like a **video game built from a 1978 rulebook**, not a website or a business app.
Touchstones: stills like the 1978–79 AD&D *Player's Handbook* / *DMG* ink plates; clips like Bakshi's 1978 *Lord of the Rings* (rotoscoped, painted backgrounds, heavy shadow); the 1981 Dark Tower ink slides as bookends.

Files in this folder:

| File | What |
| --- | --- |
| `moodboard.png` *(archived)* | Existing art + palette swatches + font samples — moved out of the repo to Bob's backup folder (`/Users/bobpaksi/Library/CloudStorage/OneDrive-Personal/Backups/BloodTower/docs/art-direction/moodboard.png`) |
| `mocks/story-board-v4.1.html` | **Locked Story board reference** (v4.1, §4b): open it in a browser; `?state=`, `?groups=`, `?ids=1` pick what it shows |
| `mocks/story-board-1920x1080.png` *(archived)* | Earlier Story board mock (before v4.1; layout superseded by §4b) — moved to Bob's backup folder (`.../docs/art-direction/mocks/story-board-1920x1080.png`) |
| `mocks/ipad-2048x1536.png` *(archived)* | iPad mock (one hunter tab) — moved to Bob's backup folder (`.../docs/art-direction/mocks/ipad-2048x1536.png`) |
| `mocks/story-board.html`, `mocks/ipad.html`, `mocks/moodboard.html` | Static HTML/CSS source of the above (uses the real kit art by relative path) |
| `mocks/render.py` | Playwright (python) renderer for the three PNGs |
| `tokens.css` | Drop-in CSS tokens, frames and keyframes for Wright |
| `fonts/fetch-fonts.sh` | Downloads the font files (not committed; `.ttf` is gitignored) |

Rebuild the PNGs: `docs/art-direction/fonts/fetch-fonts.sh && cd docs/art-direction/mocks && python3 render.py` (needs `pip install playwright==1.* && playwright install chromium`).
Note: the 1981 tower slide is the tracked file `apps/burgomaster-funeral-poc/assets/shared/dt1981/slides/tower.png`. That path is not gitignored. The 1981 reference images and recordings are kept out of the repo, in Bob's backup folder (see `research/dark-tower-1981/SOURCES.md`).

## 1. Fonts (all free, SIL Open Font License 1.1, from github.com/google/fonts `ofl/`)

The copyright notice and the OFL text ship beside the `.ttf` files (`OFL-*.txt` in each fonts folder). See [docs/licensing.md](../licensing.md).

| Role | Family | Exact file | Use |
| --- | --- | --- | --- |
| Body, captions, VO subtitles | Cormorant Garamond | Upstream `CormorantGaramond[wght].ttf`, `CormorantGaramond-Italic[wght].ttf` (variable 300–700). `fetch-fonts.sh` saves `CormorantGaramond-VF.ttf` and `CormorantGaramond-Italic-VF.ttf`, and `tokens.css` loads those. | Captions italic 500; body roman 500. Never below 28 px on the Story board (TV rule, §4a) or on iPad. |
| Titles, hunter names, choice verbs | Cormorant SC | `CormorantSC-Bold.ttf` | Small caps, tracking 0.04–0.08em. |
| Labels, stats, tabs, kickers | IM Fell English SC | `IMFeENsc28P.ttf` (roman `IMFeENrm28P.ttf` as fallback body) | Letterpress grit; tracking 0.12–0.3em. Replaces every sans-serif label. |
| Drop caps / seals only | UnifrakturMaguntia | `UnifrakturMaguntia-Book.ttf` | One initial per page, wax-seal glyphs. Never for words. |

In Next.js load them with `next/font/local`, `display: "swap"`, and expose them as the CSS variables in `tokens.css`. `fetch-fonts.sh` writes the files under `docs/art-direction/fonts/`; copy those into the app's own `public/fonts/`. No Google Fonts CDN at runtime (the table runs offline).

## 2. Palette

| Token | Hex | Role |
| --- | --- | --- |
| `--bt-void` | `#0b0806` | Background behind everything (candle-lit dark, never pure black) |
| `--bt-soot` | `#1a1310` | Inked panel fill |
| `--bt-umber` | `#3b2a1e` | Panel outer rule, inactive tab |
| `--bt-iron-gall` | `#2a1d14` | Ink on parchment (text, rules) |
| `--bt-parchment` | `#e9d9b4` | Page |
| `--bt-parchment-dark` | `#c9b182` | Foxed page edge, muted labels on dark |
| `--bt-vellum-shadow` | `#8a6f47` | Hatching, ornaments on parchment |
| `--bt-candle` | `#f5c451` | Highlight, gold rules, "choice waiting" glow, `<mark>` in captions |
| `--bt-flame` | `#e8892b` | Hover/press warmth, flame core |
| `--bt-blood` | `#8e1b1b` | Rubrication (kickers, drop caps), wax-seal badges, danger |
| `--bt-verdigris` | `#4f7a6a` | Rare: holy / ward effects only |
| `--bt-bone` | `#f3ead2` | Text on dark |

Ratio: ~70% void/soot, ~20% parchment, ~10% candle + blood. Candle yellow is precious: only the current choice, the active speaker word, and waiting badges.
Art treatment in UI: `filter: sepia(.2–.55) contrast(1.05–1.15)` so AI art sits in the same ink-and-age family.

## 3. Frames

- **Parchment page** (`.bt-parchment`): radial parchment gradient + SVG grain + low-frequency "foxing" noise, burned **inset** edge. Holds narration, findings, rules text. Kicker in blood small caps, title in Cormorant SC, a `❦ ❦ ❦` ornament line, then justified text with a blood Fraktur drop cap.
- **Inked panel** (`.bt-panel`): soot fill + grain, 3px **double** candle rule, 1px umber outline offset 5px, a `❦` fleuron at two opposite corners. Holds portraits, choices, inventory.
- **Ornate border** for art: 2px iron-gall rule + 1px outline offset 4–6px (a "plate" in a book). Art never touches a frame edge without it.
- **Cartouche hunter card** (Story board roll): parchment, clipped corners (`clip-path` octagon, 22px chamfer), inner hairline rule, round double-ringed portrait medallion, name in Cormorant SC, epithet italic, status in IM Fell SC. Acting hunter = blood inner rule. Display only. Absent hunter = sepia + 0.62 brightness.
- **Wax-seal badge**: 50–54px circle, red radial gradient, candle letter or `!`, candle glow. Used for "choice waiting" on iPad tabs only (the Story board shows the public word `Choosing` instead).
- **Bookmark-ribbon tabs** (iPad): one per hunter, ribbon notch at the bottom (`clip-path`), active tab is parchment and 16px longer.
- Corners are square or chamfered. `border-radius` only for medallions and seals.

## 4. Layouts

- **Story board (1920x1080, TV, display only; V2-1, V2-8, PRD-2)**: no buttons, no hover, no choices, no host controls, nothing to touch. Private content never appears on it, and never the deed a hunter picked (SC-2, R3-6). Its zones are the v4.1 layout in §4b, which replaces the earlier header / roll / story / acting-hunter layout.
  - **Cut scenes play full-screen**: the whole board ink-fades to void (1200 ms), clip plays edge-to-edge with letterbox in `--bt-void`, captions centred bottom in Cormorant Garamond italic 44px bone with candle `<mark>`; the board returns with a page turn.
- **iPad (2048x1536)**: top ribbon tabs, one per hunter, wax seal when a choice is waiting. Left: parchment "What You Found" page (stamped "For Wren Alone" on privates). Right: "Choose Thy Deed" choice panels (illustrated thumb + verb + italic line), satchel panel, the device half of the next-step prompt (highlighted when it is this hunter's turn), and host/utility controls: Replay last, Story log, Pause (Begin, Continue and Won/Lost appear in the same slot when the step calls for them; V2-2, V2-5, V2-6). All choices and host controls live on iPads/phones only.

## 4a. TV-distance type rule (Story board)

The Story board is read from the couch on a TV at 1920x1080. Every glyph, including labels, kickers and captions, is **≥ 28 px**. In the v4.1 layout (§4b) the ledger and status strip are compact, so their numbers sit at that same floor; elsewhere a key number standing on its own (item counts, rolls) stays **≥ 48 px**. Body weight 500, no light weights, high contrast (bone or candle on soot, iron-gall on parchment; never blood text on soot). Check: view a screenshot at 25% size; if a word can't be read, it is too small. iPad: body ≥ 28 CSS px too (at the 2048x1536 mock scale that is 56 mock px for body; the current iPad mock is a layout sketch, not a type spec).

## 4b. Story board layout v4.1 (locked, #1034)

Bob locked this layout on 2026-12-11 and ruled the open points on 2026-12-12 ([#1034](https://github.com/bpaksi/bloodtower/issues/1034)). The reference is [`mocks/story-board-v4.1.html`](mocks/story-board-v4.1.html); its art, names and numbers are placeholders.

### Geometry

All sizes are for the **1920x1080 reference stage**. On another viewport the stage scales by `min(width / 1920, height / 1080)` and stays centred, with the backdrop filling the rest: 0.75 at 1440x900 (art 984x553.5, lantern 45x96.75), 0.667 at 720p. Frame, rails, lantern and flourish scale; **type scales up with the stage but never below 28 px**. Nothing clips or overflows.

| Zone | Position and size (reference px) |
| --- | --- |
| Status strip | x 290, y 14, 1340 x 58 |
| Frame (dark bronze, 14 px rule) | x 290, y 86, 1340 x 766 outside |
| Art | **1312 x 738** (16:9, about 68.3% of the width), inside the frame |
| Caption band | x 290, y 862, 1340 x 120 |
| Side rails | 262 wide, 14 in from each edge, top at y 86 (level with the frame) |
| Lantern | **60 x 129**, 24 from the left, 18 from the bottom |
| Bottom-right flourish | 130 x 90, 20 from the right and bottom |

The art is never overlaid by a caption and never shrunk to make room.

### Backdrop and frame

A faded map with fog, and darker corners. No red circles on the map and no circles on the bottom corners. The center art (`StageLayer`, pack-v3) sits inside the dark-bronze frame.

| Token | Hex | Role |
| --- | --- | --- |
| `--bt-bronze` | `#6b4a26` | Frame, rail and strip rules, lantern body |
| `--bt-bronze-hi` | `#a9814a` | Lit edge of the frame, flourish, pill rule |
| `--bt-bronze-dark` | `#2b1c0e` | Shadow side of the frame, dividers |

The rest is §2: `--bt-void` behind, `--bt-soot` panel fill, `--bt-bone` text, `--bt-parchment-dark` labels and `unavailable`, `--bt-candle` chapter title and HP, `--bt-flame` corruption, `--bt-blood` the `Out` pill. These three bronze tokens are not in `tokens.css` yet.

### Status strip and side-border ledger

- **Strip** (global only): chapter title, day/clock phase, seals, quest progress and the shared party purse (DEC-911 / DEC-944).
- **Rails** hold the group stats, top-aligned, so the lantern and flourish stay clear:

| Groups | Left rail | Right rail |
| --- | --- | --- |
| 1 | the group | empty |
| 2 | one group | one group |
| 3 | the largest (2-hero) group | the two 1-hero groups, stacked |
| 4 | two groups | two groups |

- Each hero shows name, HP and corruption pips (`✠`; `✠ none` for zero). Long names wrap.
- **`Out`**: only when `hp === 0`. The slot is dimmed and a small crimson pill with a bronze rule reads `Out` in place of HP. This pill is the one exception to the no-pills rule in §7.
- **Unknown** HP or corruption reads `unavailable`, never `0`.
- Items are not in the ledger; they stay in Gear → Current Party.

### Caption band

Captions and hints go in the band below the frame: **2 lines at most**, Cormorant Garamond italic, ≥ 28 px (34 px at 1920x1080). `OutcomeVote`'s `last-choice.line` shows as two rows of ≤ 120 characters each, over the same approved audio clip.

### Lantern and flourish

- The lantern is bottom-left, **lit** with a strong flicker and an idle flare at random times. The flare is not tied to game state.
- **Extinguished** (dark glass, no glow) on a loss. Lit on `OutcomeVote` and a win.
- `prefers-reduced-motion: reduce`: a steady warm glow, no flicker and no flare.
- The art is a Base-pack lantern (lit and extinguished); until it lands, a drawn SVG/CSS lantern stands in.
- The bottom-right corner keeps a plain flourish.

### Screen shell

| Screens | Shell |
| --- | --- |
| Startup | `BoardBackdrop` |
| Move, place, Battle, Tomb, Tower, ChapterCard, SealBreak, Pause, Gear | v4.1: backdrop, frame, strip, rails, caption band, lantern |
| `OutcomeVote`, Win, Loss | v4.1 frame, caption band and lantern; **strip and rails hidden** |

Tomb (map + view), Tower (level map + view) and Battle (foe + beats) render inside the 1312x738 art area.

`SHOW_ASSET_IDS=1`: the asset id label sits **top-right**, clear of the lantern. It is debug chrome, outside the 28 px rule.

## 5. Motion

| Motion | Duration | Easing | Notes |
| --- | --- | --- | --- |
| Ink-in reveal (text, art, panels) | 900 ms (art 1200 ms) | `cubic-bezier(.22,.61,.36,1)` | Left-to-right `clip-path` wipe + blur 6px→0 + contrast 2.2→1. Stagger children 80 ms. |
| Candlelight in paintings and the TV lantern | No loop | Smooth and uneven | Wavers, and gutters now and then; never an even sine. It lights the stone round it (Bob, 2026-12-24, [decision 0007](../../design/decisions/0007-living-beats.md)). |
| Candle flicker on small glows (buttons, seals, title glow) | 3.7 s loop | `steps(1,end)` | Opacity 0.86–1 at irregular stops; never smooth sine. |
| Page turn (scene change, tab change) | 700 ms | `cubic-bezier(.65,0,.35,1)` | `rotateY(-180deg)` from left spine with `perspective: 2000px`; shade gradient sweeps across. |
| Badge pulse (choice waiting) | 2.4 s loop | ease-in-out | Candle glow 0→14px. Stops the instant the choice is locked. |
| Cut-scene enter/exit | 1200 ms | ease-in / ease-out | Fade through `--bt-void`, never a white flash. |
| Choice press (iPad/phone only) | 120 ms down, 260 ms up | ease-out | Scale .98 + flame inner glow, like pressing a seal. The Story board has no press states. |

Respect `prefers-reduced-motion`: replace wipes/turns with 300 ms opacity fades (`tokens.css` does this for `.bt-ink-in`); no flicker and no badge pulse.

## 6. Sound UI hints

All UI sounds sit around −20 LUFS, under VO (lines currently measure ≈ −18 LUFS integrated; the 1981 kit is −16 LUFS). Short, dry, physical:
- Story board: no UI sounds of its own, only shared cues. iPad: tap = faint quill scratch; choice lock: wax-seal press thud + soft candle whoosh.
- Tab / scene change: parchment page turn (≤ 400 ms).
- Choice waiting badge appears: single low bell or the 1981-style square-wave blip, once (no repeat nagging).
- Ink-in reveal: optional brush hiss under 300 ms. Cut scene start: candles gutter (`audio/sfx/candle-gutter.wav`), then music.
- Never: clicks, pops, system "ding", notification chimes, success "ta-da".

## 7. Avoid (reads as website / business app)

- Flat white or grey cards, `border-radius: 8–16px`, pill buttons, chips.
- Sans-serif anything (system UI, Inter, Roboto, Helvetica) incl. buttons, tabs, badges, numbers.
- Outer drop shadows / elevation (`box-shadow: 0 4px 12px …`); use inset burn, outlines and glows only.
- Material/iOS icons, hamburger menus, chevrons, toggles, checkbox UIs, toasts, spinners (use a guttering candle).
- Blue links, focus rings in browser blue (use candle outline), pure `#000`/`#fff`.
- Gradients that look glossy, glassmorphism, blur panels.
- Dense data tables, "Submit/Cancel/OK" wording (write "Nail the Lid", "Keep Watch", "Choose Thy Deed").
- Linear easing, bouncy springs, slide-in drawers.
- Percent/progress bars; show time as a burning candle and wounds as ✠ marks.

## 8. Implementation notes for Wright

- Import `docs/art-direction/tokens.css` once at the root layout. Its `@font-face` urls are relative to that file (`fonts/…`, the names `fetch-fonts.sh` writes, not the upstream bracket names). In the app, load those same files with `next/font/local` and map them to `--bt-font-*`.
- Primitives to build as components: `<Parchment>`, `<InkPanel>`, `<Plate>` (framed art), `<Cartouche hunter acting status corruption>` (display only), `<WaxSeal>`, `<RibbonTabs>`, `<ChoiceCard verb line art hot>` (iPad only), `<NextStepPrompt>`, `<StatusZone label value>`, `<DropCapParagraph>`, `<CutScene src captions>`.
- Keyframes `bt-ink-in`, `bt-candle`, `bt-badge` are in `tokens.css`; page turn: add a `bt-page-turn` keyframe with the values in §5.
- Textures are inline SVG data URIs (`--bt-grain`, `--bt-foxing`), so no extra image files. Keep them as background layers, not `<img>`.
- Biome: tokens use kebab-case custom properties; no `!important`.
- Captions: wrap the currently spoken word or key noun in `<mark>`; CSS turns it candle yellow.
- Mock sizes are 1:1 CSS px (Story board 1920x1080; iPad 2048x1536 = iPad at 2x, so halve px values when building for 1024x768 CSS viewport).
