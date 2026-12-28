# `@dark-tower/stage-player`

The shared beat renderer. `<StagePlayer />` dresses one engine beat on four persistent channels — `backdrop`, `ambient`, `music` and `stage` — and is used the same way by Bloodtower's Story board (`/board`) and Artdesign's live previewer. It imports only the root of `@dark-tower/pack-core` (no Node APIs) and exports TypeScript source, so Next.js `transpilePackages` and Vitest read it directly.

```tsx
import { StagePlayer } from "@dark-tower/stage-player";
import "@dark-tower/stage-player/styles/stage-player.css";

// `library` is { assets, characters, resolveUrl } from a runtime pack; memoize it.
<StagePlayer library={library} beat={{ id: "building.enter", ref: resolved.ref }} onError={toast} />;
```

## Parts

| File | What |
| --- | --- |
| `plan.ts` | `planAsset` flattens an `atomic`, `composite`, `chain` or `pool` into ordered `StageStep`s. Nested chains inline; pools draw with `selectFromPool` (seed + `variant`). Missing refs and cycles come back as `issues`. The pack's `wait` transition is the stage's `hold`. |
| `controller.ts` | The pure playback controller: `startBeat`, `advance`, `voiceEnded`, `settle`, `bedGain`, `stepDwellMs`. |
| `portrait.ts` | `resolveSpeaker` (mood-aware portrait, mouth set and anchor, with fallback to the default slots through `resolveCharacterPresentation`) and `mouthFrame` (lip-sync frame). |
| `frame.ts` | `frameAt(timeline, ms)`: everything a timeline shows and sounds at one moment. Pure, so a jump looks like playing to it. |
| `motion.ts` | `posesAt`: where each image of a stack, or a flat picture, is at one moment. No pose shows an edge. |
| `cast.ts` | `castTimeline`: the file each clip plays, with its pools drawn. |
| `TimelinePlayer.tsx` | Plays one timeline from one clock. `<StagePlayer />` uses it for a beat that is a timeline, and ArtDesign's beat desk uses it alone. |
| `TalkingFace.tsx` | The Keeper's talking face: one portrait with a set of eight mouths (`mouth_set`) laid on it, by Rhubarb's timing. `avatar.ts` checks his files. It came from asset-studio (`talking-face.LICENSE`). |
| `caption.ts` | The words of a line without its `[pause N]` markers. |
| `StagePlayer.tsx` | The React component: timers, `<audio>` elements, volume ramps and the preview controls. |
| `styles/stage-player.css` | Layer layout and the crossfade/fade keyframes. |

## Rules it keeps

- **No blank flash.** A beat that resolves to zero assets, or whose steps carry no visual, keeps the current backdrop and beds. It clears only the stage (speaker and caption).
- **Scoped beds.** A bed remembers the beat that started it. An exit beat (`exits`, or by default `x.leave`/`x.exit` → `x.enter`) fades out the beds that beat started, unless it brings the same bed again. Re-binding the same bed keeps its first owner.
- **Transitions.** `cut` swaps at once; `crossfade` keeps the outgoing layer until `TRANSITION_MS`; `fade` goes through black; `hold` keeps the previous speaker, portrait and caption up and lays the new step over them (one-shot audio never replays).
- **Ducking.** `ambient` and `music` drop to `DUCK_GAIN` while a voice line plays and ramp back over `BED_FADE_MS` when it ends.
- **Lip-sync.** A picture's `talks` place a character's mouth on it: `TimelinePlayer` draws the mouth there, on its image of a stack, and brings no portrait. It moves only by the recording's `mouth_map`, on that character's own `parts`, and is not drawn while closed. A portrait with no place uses the older way: a sprite of full-portrait frames shown through the anchor image as a CSS mask, with a plain talking cycle when there is no map. A set holds eight mouths, or four when it does not say (`mouthFrameOfShape`).
- **Errors.** Every issue goes to `onError(message, code)`, or to `console.error` when no handler is given. The codes (`StageErrorCode`) cover a missing or bad asset (`STAGE_ASSET`), an unknown character (`STAGE_CHARACTER`), a voice with no file (`STAGE_VOICE_NO_FILE`), a picture that did not load (`STAGE_PICTURE`), a rejected `play()` such as a blocked autoplay (`STAGE_MEDIA_PLAY`), and a media `error` event on a voice, bed or sfx (`STAGE_MEDIA_ABORTED`, `_NETWORK`, `_DECODE`, `_SRC`, `_UNKNOWN`). A voice that fails ends its line: the beds come back up, the mouth closes and the chain moves on.
- **Tower.** Steps with a `tower_cue` call `onTowerCue`; the player never drives the tower itself.

## Timelines

[Decision 0006](../../design/decisions/0006-beat-timeline-and-media.md) says what a timeline is.

```tsx
<TimelinePlayer timeline={timeline} library={library} playing={playing} atMs={ms} onTime={setMs} />
```

- **Jumps.** A new `atMs` is a jump, except a time the player itself reported in the last second, so a host may keep what `onTime` says and pass it back. To ask for one time twice, pass an `atKey`: then only a change of the key jumps.
- **Edits.** An edited copy of the timeline, or a new library, restarts nothing that did not change. A beat made shorter than the time it is at ends there.
- **Pictures.** The first play waits for them, at most `PRELOAD_MS`. One that fails is `STAGE_PICTURE`, and a stack with an image missing shows its whole painting. An edit never waits.
- **Movements.** Each has a fixed start and end. A second one starts where the first ended, so the same slide twice stands still the second time. A saved `camera` plays when no movement names the picture. It moves each image of a stack by its share of the largest travel.
- **Sounds** follow the clock, and one more than `SOUND_DRIFT_MS` out is put right. One that cannot play is reported with its clip and the rest goes on. A voice that cannot play counts as a caption alone.
- **The next beat.** At its end or halfway, a timeline hands its picture and its beds to the channels (`controller.ts`), so whatever comes next starts from what was on show. The same file on both sides carries on from where it was.
- **Tower.** `onTowerCue` is told when play passes a Tower clip, and never on a jump over it.

## Pictures of a beat

`shots/` is the page `pnpm beat shots` opens ([commands](../../docs/sdlc.md#commands)): this player, standing still at each moment. No app loads it.

## Preview props

`controls` shows Mute, Step, Replay, Next variant and a Mood picker. `autoAdvance={false}` waits for Step. `mood` simulates a mood for every speaker (`""` = default), `variant` picks the pool draw, `muted` starts muted, and `beat.key` replays the same beat.
