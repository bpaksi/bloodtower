# 0007 — A beat keeps moving, chooses its ending, and plays the Tower
Date: 2026-12-24 · Status: accepted

## Context
[0006](0006-beat-timeline-and-media.md) made a beat a timeline of pictures, movement, words and sound. Its paintings only slide. The candlelight, mist and bats on the landing page are separate code that no author can change, a beat can only end by standing still, and a Tower clip is a word that nothing plays.

Bob tried living effects on four paintings on 2026-12-24 and approved the look. The demo is in [design/mockups/living-beats](../mockups/living-beats/README.md). The plan is [milestone 26](https://github.com/bpaksi/bloodtower/milestone/26).

This record amends 0006. Where the two differ, this one holds.

## Bob's rulings

All are from 2026-12-24.

| Question | Ruling |
| --- | --- |
| Are the landing page, the info movie and the TV background beats? | Yes, in the base game only: "the game isn't chosen before these are displayed", so a story cannot override them |
| What happens at the end of a beat? | Hold, Loop, or Go to another beat |
| Which effects? | Candlelight, mist, fire, sparks, water and a figure in a window: "Tower is great", "fire is great", "Tavern; just awesome", "water effect is the best" |
| May candlelight be smooth? | Yes, in paintings and the TV lantern. Small glows on buttons and seals stay stepped |
| How often does the figure pass? | Every 1:20 |
| Does the info movie get new narration? | Yes, with new copy. The tower speaks. Bob makes it in ArtDesign once that can do it, not now |
| Is the campfire on the forest road part of a story? | No. The effect goes in the toolbox |
| Which beat is everything built and tested on? | The campfire: "That will allow everything to be built and tested" |
| Can a beat play the Tower? | Yes, its lights and sounds, "as a single unit [to] build out the entire immersive feel of the story" |
| May ArtDesign control the real Tower? | Yes, after Bob presses Connect |
| When does ArtDesign calibrate? | "when the Tower is connected once" |
| What if no Tower is connected? | "all editing is possible but play back gracefully skips (just like game)" |
| May a beat turn the drums? | Yes, after lights and sounds work |
| What about asset-studio? | Stop using it, then archive it |

## Decision

### Effects you see
A timeline has one more track, `visual`. The sound track is still called `effects`.

```json
{ "id": "far-mist", "track": "visual", "kind": "mist", "picture": "road", "over": 0,
  "place": { "x": 0, "y": 0.3, "width": 1, "height": 0.48 }, "color": "#6b6254" },
{ "id": "fire", "track": "visual", "kind": "fire", "picture": "road", "row": 1, "over": 1,
  "foot": 0.8, "art": "painting.campfire", "place": { "x": 0.399, "y": 0.366, "width": 0.203, "height": 0.556 } }
```

| Field | Meaning |
| --- | --- |
| `kind` | `light`, `mist`, `fire`, `sparks`, `water`, `figure` or `bats` |
| `picture` | The picture clip it belongs to. It moves with that picture |
| `over` | The image of a stack it is drawn in front of, counted from 0 at the back. Left out, it is the last image, so the effect is in front of everything |
| `mask` | An image that is white where the effect shows |
| `place` | A box inside the painting, from its top left corner, each number a share of its width or height |
| `foot` | Where a placed fire or sparks stand on the ground. Left out, it is the bottom of `place` |
| `strength` | 0 is the untouched painting, 1 is the approved look, 2 is the most |
| `speed` | 1 is the approved speed |
| `startMs`, `durationMs` | Both or neither. With neither it lasts as long as its picture |
| `row` | Two effects on one picture at once are on two rows. In front of the same image, a higher row is drawn over a lower one |

| Kind | Needs | Also takes | What it does |
| --- | --- | --- | --- |
| `light` | a `mask` or a `place` | | Candlelight wavers smoothly and unevenly, gutters now and then, and lights the stone round it |
| `mist` | | `mask`, `place`, `color` | Drifts and curls, and picks up nearby firelight |
| `fire` | a `place` | `mask`, `art` | The painted flames climb and sway, light what is round them and give off smoke. With `art`, a fire cut from another painting is placed here. Without it, the fire already in the painting moves |
| `sparks` | a `place` | | Rise from the bottom of the place and fade |
| `water` | a `mask` | `place` | Ripples and glints. Only masked water moves, so nothing smears along a shore |
| `figure` | a `mask` and a `place` | `everyMs`, `atMs` | A hooded figure crosses behind the glass, never over the bars, once every 80 seconds. `atMs` asks for one pass at that time in the beat |
| `bats` | | `everyMs` | Cross now and then |

An effect moves with the image it is in front of. In front of a ground:

- A fire with `art`, and sparks, stand. The whole effect travels as far as the ground does at its `foot`.
- Everything else lies on the painting, and moves row by row as the ground does. Bats fly, so they travel `far`.

A mask is an image asset with `mask_of`, the id of its painting. It is the size of that painting, like the glow masks of DEC-401. When the painting is replaced or sent back, the mask's file goes to `rejects` too, since it was cut from the old one. Until there is a new mask, a dev compile leaves the mask and its effects out with a warning, and a release is refused.

### Standing things
A stack moves like real ground. This replaces images that each slide flat by their own amount, where a near tree slid over the road.

```json
"stack": [
  { "name": "Sky and wood", "file": "art/road-back.webp", "travel": 0.04 },
  { "name": "Road", "file": "art/road-ground.webp", "ground": { "top": 0.5, "far": 0.04, "near": 0.26 } },
  { "name": "Trunks", "file": "art/road-trunks.webp", "foot": 0.63 },
  { "name": "Stumps", "file": "art/road-stumps.webp", "foot": 0.9 }
]
```

- **Ground** travels `far` at the height `top` and above, and `near` at the bottom edge. Between them each row moves a little more than the one above it.
- **A standing image** has a `foot`: the height where it touches the ground, from 0 at the top to 1 at the bottom. It travels as far as the ground does there, so its foot stays on one spot. That travel is worked out and not typed. A typed one that differs is refused.
- An image that is neither, such as the sky, keeps its own `travel`. It may never move faster than the ground it stands on, because a thing that stands on the ground has a foot.
- Things that stand at different depths are different images.

### Drawing
A picture with effects or a ground is drawn by the graphics card. Every other picture is drawn as before.

- What shows depends only on the time, so a jump lands on the same picture.
- Reduced motion holds one still frame.
- When frames are slow, sharpness drops in steps down to 1280 × 720, and then effects are left out. Far too slow for a few seconds, as without a graphics card, they are left out sooner.
- When the graphics card cannot be used, the plain painting shows and the reason is logged with its code.

### Endings

| `ending` | At the end |
| --- | --- |
| left out, or `{ "kind": "hold" }` | The camera stops. The effects and the ambience go on |
| `{ "kind": "loop" }` | The beat starts again, with no flash and no gap in the ambience |
| `{ "kind": "go-to", "beat": "<timeline id>" }` | That beat plays and follows its own ending. An optional `in` is the transition into it |

A beat the game starts always wins over a loop or a go-to.

### The Tower
A `tower_cue` asset may say what the Tower does, in `tower`:

```json
{ "kind": "lights", "lights": { "doorway": [{ "position": "north", "level": "top", "style": "flicker" }] } }
{ "kind": "lights", "sequence": "twinkle" }
{ "kind": "sound", "sound": 74 }
{ "kind": "drums", "top": "north", "bottom": "east" }
```

- **Lights** have a style (off, on, breathe, breatheFast, breathe50percent, flicker) for any of the 24, or are one built-in sequence. They hold until the next light clip or the end of the clip, and then the lights from before the beat come back.
- **A sound** has no known length and no end signal, so its clip marks a start only.
- **A drum move** names the side each drum ends on. A drum it does not name stays where it is: the host fills in the side that drum was last on. When the host does not know that side, it skips the move and logs why.
- Lights, sounds and drum moves each have a row of their own, so a sound and a light can start together.
- An old `cue` word stays valid and stands for a named piece.
- Raw bytes, calibration, seals and skulls cannot be written.

**Who plays it:**

- In the game the host sends a beat's Tower clips through `command{capabilityId, params}`. The TV never drives the Tower. Connecting and calibrating stay as they are.
- ArtDesign plays a beat on the real Tower once Bob has pressed Connect. That one press connects and calibrates, once for that connection.
- With no Tower, editing works in full and playing skips the Tower clips, as in the game.

This replaces "never fires the Tower, in a preview or on the TV" in 0006.

### Backgrounds and intro of the game's own pages
- Five ids in the Beat Registry are the base pack's alone: four backgrounds — `shell.landing` (the landing page), and `shell.waiting`, `shell.connected` and `shell.idle` (the TV's startup screens with no Tower, as it connects, and after) — plus `shell.intro` (the full-screen info movie played from **Play intro** on the landing page). The pages play them from the base pack, whatever story is on. The engine never fires them.
- In a browser without a graphics card the four backgrounds are their painting alone, still from the start.
- `shell.connected` ends with a Go to the idle beat, so the player does the change and no page times it.
- The four backgrounds hold pictures and effects only. A page with no such beat, or with a base pack it cannot read, shows a warning state and logs why. It always opens.
- `shell.intro` may also carry voiced lines, captions, music, ambience and sound effects, but never a `tower` clip, and its ending must either hold or go to `shell.landing` (never loop). While `shell.intro` is unbound or any piece it reaches is still a draft, missing a file, or an empty mask, the landing page falls back to the legacy intro movie.

### asset-studio
Bloodtower stops using asset-studio, and then the repository is archived. Until that work is done, 0006's row for it describes what is still in use.

### What the compiler refuses
These add to the rules in 0006.

| Rule | Refused |
| --- | --- |
| ST-7 | A foot in a stack with no ground, a second ground, a ground or standing image that drifts, or a ground whose far edge moves more than its near one |
| ST-8 | A standing or ground image, on its stack or in a movement, with a travel that differs from the ground's |
| EF-1 | An effect on a picture that is not in the beat |
| EF-2 | An effect outside its picture's time, or with half its times |
| EF-3 | An effect in front of an image the picture does not have |
| EF-4 | A mask or a fire that is not an image, a mask of another painting, a mask on a pool of pictures, or a base pack's mask on a painting the story replaced |
| EF-5 | An effect without the mask or place its kind needs, or with a foot it cannot use |
| EF-6 | A mask of another size than its painting |
| EF-7 | A mask with no picture yet. In dev this is a warning, and its effects are left out |
| EN-1 | A next beat that does not exist, or is not a timeline |
| EN-2 | A loop, or a ring of beats that only go to each other, that is shorter than a second in all |
| TW-1 | A light, sequence, sound or side the Tower does not have, a sequence the Tower's own list holds back, no light at all, or one light named twice |
| TW-5 | A Tower clip whose pool mixes lights, sounds and drum moves, since each has its own row |
| BG-1 | A story that binds one of the game's base-only beats (`shell.landing`, `shell.waiting`, `shell.connected`, `shell.idle`, `shell.intro`), or that changes, removes or adds to an asset one of them shows |
| BG-2 | A base-only beat bound twice, with a flag, or to anything but one timeline with a picture; for the four backgrounds, a pool or any clip other than `picture`, `camera` or `visual` in it or a beat it leads to; for `shell.intro`, any `tower` clip or any ending that loops instead of holding or going to `shell.landing` |

Three are warnings and block nothing: TW-2, a sound within 1.5 seconds of the one before it, TW-3, lights that change while a drum turns, and TW-4, an old `cue` word that stands for no piece.

## Consequences
- pack-core gains the `visual` track, `ending`, `mask_of`, `ground`, `foot` and `tower`. All are optional, and existing packs compile to the same output.
- stage-player gains a second way to draw a picture. Beats with no effects and no ground play exactly as before.
- The landing page's and the TV background's own flicker, mist and bat code is removed once beats replace it.
- Field names here are the contract. A slice that needs a different one changes this record in the same PR.
