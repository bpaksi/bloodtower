# 0006 — A beat is a timeline, and who makes its media
Date: 2026-12-24 · Status: accepted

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
| **asset-studio** | Plays: `<TalkingAvatar>`, `<Painting>` and the formats they read | Make images, sounds or avatars |

- Only the author's own pictures and public-domain or CC0 pieces may go with a prompt. The reference library is for looking only.
- Every result is a draft. Only Bob approves (DEC-384).

### The timeline
An asset of type `timeline` sits beside `composite` and `chain`, which keep playing as they do. A beat binding points at any of them, so bindings do not change. The first edit of an older beat on the beat desk turns it into a timeline that plays the same.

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

- **Tracks:** `picture`, `camera` (shown as Movement), `dialogue`, `mouth`, `ambience`, `music`, `effects`, `tower`. None has to be there. One sound alone is a beat.
- **Rows:** ambience and effects may have more than one `row`, so two can play together. Every other track has one. Clips on one row do not overlap, except pictures during a transition.
- **Transitions** belong to the picture they lead into: `cut` (the default), `crossfade`, `through-black`, `flash`, `wipe`. Only the first picture may use `through-black` with nothing before it. With reduced motion, `flash` and `wipe` become a crossfade.
- **Movement** names its picture. With `fit` it lasts as long as that picture, and has no time of its own. Otherwise it has a start and a length, and the picture holds still before and after. Moves are `drift-right`, `drift-left`, `push-in`, `pull-out` and `rise`. A `camera` saved on an image still plays when no movement names that picture.
- **Dialogue** is voiced, or a caption alone when `voice` is left out. Both are complete. Whether a line should be voiced follows DEC-349.
- **A mouth** follows its line and has no time of its own.
- **After the end** the last picture holds and the ambience carries on until the next beat. A timeline with no picture leaves up the one before.
- **A Tower clip** is only reported to the host. Playing a timeline never fires the Tower, in a preview or on the TV.

### Parallax
An `image` may be a **stack** of 3 or 4 images laid over each other, back to front.

```json
"stack": [
  { "name": "Sky and keep",  "file": "assets/road~1.webp", "travel": 0.02 },
  { "name": "Mist",          "file": "assets/road~2.webp", "travel": 0.06, "drift": 0.012 },
  { "name": "Road and logs", "file": "assets/road~3.webp", "travel": 0.10 },
  { "name": "Near trees",    "file": "assets/road~4.webp", "travel": 0.24 }
]
```

- All are the size of the painting, 1920 × 1080. The back is solid and the others have a transparent background. The painting itself stays as the image's `file`, for anywhere a stack cannot play.
- `travel` is how far that image crosses the screen over the whole movement, as a share of its width, at strength 1. More time means slower. `drift` is a share of the width per second, for mist or cloud that moves by itself.
- Each image is drawn a little larger than the screen, by at least its travel, so an edge never shows.
- CSS transforms only. Reduced motion holds the stack whole and still.
- Claude Opus takes a finished painting apart in T3. Nobody draws outlines in ArtDesign.

### Talking faces
- Talking is an option on each picture, a scene as well as a portrait, and off unless the author turns it on. This extends DEC-203, which described a full-screen portrait. A still with its words is a finished beat.
- The image holds the place, size and tilt of each character's mouth. A mouth has eight pictures. The mouth map belongs to one recording and sits beside it.
- One speaker's mouth moves at a time. On words another speaker says, it stays closed.

### Context and style
A beat binding has an optional `context` (what happens) and `style`. A pack has an optional `style`. A beat uses its own style, then its story's, then the base pack's. These are authoring words, and the compiler strips them.

## Consequences
- pack-core gains the `timeline` type, the `stack` field and the words for context and style. Existing packs compile to the same output.
- stage-player plays a timeline from one clock. What shows depends only on the time, so jumping to a moment looks the same as playing to it. It moves from four mouth pictures to eight.
- The TV plays timelines, movements and parallax.
- ArtDesign's own Gemini and OpenAI calls and its AI helper are removed.
- Field names here are the contract. A slice that needs a different one changes this record in the same PR.
