# 0006 — A beat is a timeline, and who makes its media
Date: 2026-12-24 · Status: accepted, amended by [0007](0007-living-beats.md)

> [0007](0007-living-beats.md) adds moving effects, endings and Tower pieces. It also replaces three things here: how a near image of a stack moves, "CSS transforms only", and a beat never firing the Tower. Those lines are corrected below.

## Context
A beat in a pack is a `composite` (things at once) or a `chain` (things in order). Neither can say when a sound starts, how long a move lasts or where two pictures meet. Authors also edited one file at a time, away from the beat it belongs to.

Pictures, sounds and talking faces were made in three places: asset-studio, ArtDesign's own paid calls, and by hand.

This record covers `packages/pack-core`, `packages/stage-player`, `apps/artdesign` and `apps/bloodtower`. The plan is [milestone 25](https://github.com/bpaksi/bloodtower/milestone/25).

## Decision
Bob, 2026-12-23 and 2026-12-24.

### Who does what

| Part | Does | Does not |
| --- | --- | --- |
| **T3, or a web page by hand** | Makes pictures, stacks, voices, music and ambience from a prompt ArtDesign copies. Chooses references | Change a pack |
| **ArtDesign** | Copies prompts, takes results in, edits the beat, builds talking faces, reviews, approves, compiles | Make paid calls or hold a provider key |
| **GameFoundry** (optional) | Searches open art and museums, plays sounds, turns a recording into a mouth map with Rhubarb | Make pack media, or run an AI model |
| **Bloodtower's own player**, `packages/stage-player` | Plays every beat, on the TV and in ArtDesign | Make media |
| **asset-studio** | Gives Bloodtower the Keeper's `<TalkingAvatar>` and the cleaning of caption text | Play beats, or make images, sounds or avatars |

- Only the author's own pictures and public-domain or CC0 pieces may go with a prompt. The reference library is for looking only.
- Every result is a draft. Only Bob approves (DEC-384).

### The timeline
An asset of type `timeline` sits beside `composite` and `chain`, which keep playing as they do. A beat binding points at any of them, so bindings do not change. The first edit of an older beat on the beat desk turns it into a timeline that plays the same, with one exception: a first picture that crossfades from the beat before becomes `through-black` with the same length, because TL-5 has nothing for it to come from.

```json
{
  "type": "timeline",
  "durationMs": 30000,
  "clips": [
    { "id": "road", "track": "picture", "ref": "painting.ch1-the-roads", "startMs": 0, "durationMs": 15000,
      "in": { "kind": "through-black", "durationMs": 1000 } },
    { "id": "tomas", "track": "picture", "ref": "painting.tomas-close", "startMs": 14000, "durationMs": 16000,
      "in": { "kind": "crossfade", "durationMs": 1000 } },

    { "id": "road-move", "track": "camera", "picture": "road", "fit": true, "move": "drift-right", "strength": 1 },
    { "id": "tomas-move", "track": "camera", "picture": "tomas", "startMs": 16000, "durationMs": 8000,
      "move": "push-in", "strength": 0.5 },

    { "id": "line-1", "track": "dialogue", "caption": "cap.herald-1", "voice": "vo.herald-1", "startMs": 8000, "durationMs": 6000 },
    { "id": "line-2", "track": "dialogue", "caption": "cap.herald-2", "voice": "vo.herald-2", "startMs": 15600, "durationMs": 6600 },
    { "id": "line-3", "track": "dialogue", "caption": "cap.herald-3", "startMs": 22800, "durationMs": 6400 },
    { "id": "mouth-2", "track": "mouth", "follows": "line-2", "character": "tomas" },

    { "id": "wind", "track": "ambience", "ref": "amb.mild-wind", "startMs": 0, "durationMs": 30000, "fadeInMs": 1500, "fadeOutMs": 2000 },
    { "id": "crowd", "track": "ambience", "row": 1, "ref": "amb.far-crowd", "startMs": 14000, "durationMs": 16000 },
    { "id": "crow", "track": "effects", "ref": "snd.crow", "startMs": 3000, "durationMs": 1600 }
  ]
}
```

This example is the approved mockup, plus a second ambience.

| Track | What a clip holds, besides its `id` |
| --- | --- |
| `picture` | `ref`, `startMs`, `durationMs`, optional `in` (`kind`, and `durationMs` unless it is a `cut`) |
| `camera` | `picture`, `move`, `strength` (0 to 1, 1 when left out), optional `startMs` with `durationMs`, `fit`, and `travel`: one number for each image of a stack, in place of its own |
| `dialogue` | `startMs`, `durationMs`, and a `caption`, a `voice` or both |
| `mouth` | `follows`, `character`, optional `mood` |
| `ambience`, `music`, `effects` | `ref`, `startMs`, `durationMs`, optional `fadeInMs`, `fadeOutMs` |
| `tower` | `ref`, `startMs`, `durationMs` |

Any clip may have a `row`, counted from 0. A `ref` may be a pool, and then everything in it has to suit the track, so a pool of one kind always does.

- **Tracks:** `picture`, `camera` (shown as Movement), `dialogue`, `mouth`, `ambience`, `music`, `effects`, `tower`. None has to be there. One sound alone is a beat.
- **Rows:** ambience and effects may have more than one `row`, so two can play together. Every other track has one. Clips on one row do not overlap, except pictures during a transition, and then the movements of those two pictures may too.
- **Transitions** belong to the picture they lead into: `cut` (the default), `crossfade`, `through-black`, `flash`, `wipe`. Only the first picture may use `through-black` with nothing before it. With reduced motion, `flash` and `wipe` become a crossfade. A crossfade between two pictures that only touch starts from the last frame of the first. In a gap between two pictures the first one holds.
- **Movement** names its picture. With `fit`, or with no times at all, it lasts as long as that picture, and has no time of its own. Otherwise it has a start and a length, and the picture holds still before and after. Moves are `drift-right`, `drift-left`, `push-in`, `pull-out` and `rise`. A `camera` saved on an image still plays when no movement names that picture.
- **Dialogue** is voiced, or a caption alone when `voice` is left out. Both are complete. Whether a line should be voiced follows DEC-349.
- **A mouth** follows its line and has no time of its own. When a picture on show during the line has a place for that character's mouth, the mouth is drawn there and no portrait comes ([Talking faces](#talking-faces)). When the picture has no mouth place for that character, the player draws the character's portrait, in the clip's mood, and the mouth over the picture. The portrait comes when the line starts and stays until another mouth clip's line starts or the next beat, as a composite's speaker does.
- **Sound:** ambience and music repeat to fill their clip. A voice and an effect play once.
- **After the end** the last picture holds, unless the beat has another ending ([0007](0007-living-beats.md#endings)). Ambience and music that reach the end with no fade-out carry on until the next beat, as a chain's do today. A fade-out ends them, and everything else stops. A timeline with no picture leaves up the one before.
- **A Tower clip** is only reported by the player, which never drives the Tower itself. In the game the host plays it. ArtDesign plays it on the real Tower once Bob has pressed Connect ([0007](0007-living-beats.md#the-tower)).

### Parallax
An `image` may be a **stack** of 3 or 4 images laid over each other, back to front.

```json
"stack": [
  { "name": "Sky and keep",  "file": "assets/road~1.webp", "travel": 0.02 },
  { "name": "Mist",          "file": "assets/road~2.webp", "travel": 0.04, "drift": 0.012 },
  { "name": "Road",          "file": "assets/road~3.webp", "ground": { "top": 0.5, "far": 0.05, "near": 0.27 } },
  { "name": "Near trees",    "file": "assets/road~4.webp", "foot": 0.9 }
]
```

- A thing that stands on the ground moves with the ground at its foot, never faster. The road is a `ground` and the trees have a `foot`, and neither types a `travel` ([0007](0007-living-beats.md#standing-things)).

- All are the size of the painting, 1920 × 1080. The back is solid and the others have a transparent background. The painting itself stays as the image's `file`, for anywhere a stack cannot play.
- `travel` is how far that image crosses the screen over the whole movement at strength 1, end to end, as a share of its size along the way it moves: its width, or its height for `rise`. More time means slower.
- `drift` is for mist or cloud that sways by itself. It is the top speed of the sway, as a share of the width per second, and at most 0.1. The back never drifts.
- An image is drawn at most 1.35 times the screen, so it has a spare of 0.35 end to end, 0.175 past each edge. That is the most it may travel. A drifting image keeps 0.1 of the spare for its sway (0.05 each way), so it may travel 0.25, and it is drawn at least 1.1 times the screen even when nothing moves. An edge never shows.
- The images belong to one painting. When its `file` is replaced or sent back, the stack goes too, and its files are kept in `rejects`.
- A stack with a ground, and any picture with effects, is drawn by the graphics card ([0007](0007-living-beats.md#drawing)). Every other stack uses CSS transforms. Reduced motion holds the stack whole and still.
- Claude Opus takes a finished painting apart in T3. Nobody draws outlines in ArtDesign.

### Talking faces
- Talking is an option on each picture, a scene as well as a portrait, and off unless the author turns it on. This extends DEC-203, which described a full-screen portrait. A still with its words is a finished beat.
- The image holds the place, size and tilt of each character's mouth. A mouth has eight pictures. The mouth map belongs to one recording and sits beside it.
- One speaker's mouth moves at a time. On words another speaker says, it stays closed.

```json
"road-tomas":   { "kind": "image", "file": "…", "talks": { "tomas": {
                    "x": 0.41, "y": 0.36, "width": 0.05, "tilt": -4, "chin": 0.42, "mouths": "tomas-mouths" } } },
"tomas-mouths": { "kind": "mouth_set", "file": "…", "frames": 8 },
"vo-ask":       { "kind": "voice", "file": "…", "mouth_map": "assets/vo-ask.mouth.json", "parts": [
                    { "who": "tomas", "words": "“Is it far?”", "startMs": 0, "endMs": 1200 },
                    { "who": "narrator", "words": "he asks.", "spoken": "he asks…", "startMs": 1200, "endMs": 2300 } ] }
```

- **`talks`** is on an `image` or a `portrait`, by character. `x` and `y` are the middle of the mouth and `width` how wide it is drawn, as shares of the painting. `tilt` is in degrees, clockwise. Nothing of a mouth is drawn below `chin`. On a stack, `image` is the image it moves with, counted from 0 at the back, and nearer images cover it. `off` keeps the place and turns talking off. `check` means the picture changed since: the mouth stays closed until somebody looks.
- **`frames`** is how many pictures a mouth set holds, side by side: 8, or 4 when it is left out. In a set of eight, X and A show the first and B to H the rest in order. A set of four shows the nearest of its four.
- **`mouth_map`** is a JSON file: `sha256` and `seconds` of its recording, and `shapes`, each with its `shape`, `start` and `end` in seconds.
- **`parts`** say who says what in a recording. `words` are the story's, and `spoken` is how they sound where that differs. The compiler strips both and keeps `who` and the times. Parts with no times have not been heard yet, so nobody's mouth moves on them.
- **`still`** on a dialogue clip keeps every mouth closed on that line.
- In a scene a mouth moves only by its map. With no map it stays closed, and nothing is drawn over the painting. A portrait keeps its plain talking cycle.
- What belongs to a file goes with it. A new recording drops its `mouth_map` and the times of its `parts`. A new picture sets `check` on each of its `talks`. Old files are kept in `rejects`.

### Context and style
A beat binding has an optional `context` (what happens) and `style`. A pack has an optional `style`. A beat uses its own style, then its story's, then the base pack's. These are authoring words, and the compiler strips them.

### What the compiler refuses
Each is an error with its rule and a stable code, in a dev compile too. The `TL-` rules are also one pure function in pack-core, `timelineIssues`, so an editor shows the same words while a beat is still being made.

| Rule | Refused |
| --- | --- |
| ST-1 | A stack that is not 3 or 4 images |
| ST-2 | An image of a stack that is missing or cannot be read |
| ST-3 | An image of another size than the painting, or than the back when the painting has no file |
| ST-4 | A back that is see-through anywhere, or drifts |
| ST-5 | A nearer image with nothing see-through |
| ST-6 | A `travel` past the spare |
| TK-1 | A part with half its times, one that ends before it starts, or two that overlap |
| TK-2 | A `mouth_map` that is missing, cannot be read or belongs to another recording, or a part past the recording's end |
| TK-3 | A mouth of nobody in the pack, one with something else than a `mouth_set`, or one on a stack that does not say which of its images it is on |
| TL-1 | A timeline with no clips, or two clips with one `id` |
| TL-2 | An asset on a track that does not play its kind |
| TL-3 | Clips that overlap on one row, or pictures that overlap for longer than the transition |
| TL-4 | A second row on a track that has one |
| TL-5 | A first picture that comes in with a crossfade, a flash or a wipe |
| TL-6 | A mouth that follows no line |
| TL-7 | A movement with no picture, outside its picture, with half its times, or past a stack's spare |
| TL-8 | A clip past the end of the beat, fades longer than their clip, or a transition longer than its picture or still running when the next picture begins |
| TL-9 | A timeline inside a timeline, a chain or a composite. A pool may draw one |
| TL-10 | A line with no caption and no voice |

A PNG's pixels are read for ST-4 and ST-5. A WebP or an interlaced PNG goes by the transparency it declares, and a JPEG is always solid.

## Consequences
- pack-core gains the `timeline` type, the `stack` field and the words for context and style. Existing packs compile to the same output.
- stage-player plays a timeline from one clock. What shows depends only on the time, so jumping to a moment looks the same as playing to it. It moves from four mouth pictures to eight.
- The TV plays timelines, movements and parallax.
- ArtDesign's own Gemini and OpenAI calls and its AI helper are removed.
- Field names here are the contract. A slice that needs a different one changes this record in the same PR.
