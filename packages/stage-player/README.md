# `@dark-tower/stage-player`

The shared beat renderer. `<StagePlayer />` dresses one engine beat on four persistent channels — `backdrop`, `ambient`, `music` and `stage` — and is used the same way by Bloodtower's Story board (`/board`) and Gamefoundry's live previewer. It imports only the root of `@dark-tower/pack-core` (no Node APIs) and exports TypeScript source, so Next.js `transpilePackages` and Vitest read it directly.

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
| `StagePlayer.tsx` | The React component: timers, `<audio>` elements, volume ramps and the preview controls. |
| `styles/stage-player.css` | Layer layout and the crossfade/fade keyframes. |

## Rules it keeps

- **No blank flash.** A beat that resolves to zero assets, or whose steps carry no visual, keeps the current backdrop and beds. It clears only the stage (speaker and caption).
- **Scoped beds.** A bed remembers the beat that started it. An exit beat (`exits`, or by default `x.leave`/`x.exit` → `x.enter`) fades out the beds that beat started, unless it brings the same bed again. Re-binding the same bed keeps its first owner.
- **Transitions.** `cut` swaps at once; `crossfade` keeps the outgoing layer until `TRANSITION_MS`; `fade` goes through black; `hold` keeps the previous speaker, portrait and caption up and lays the new step over them (one-shot audio never replays).
- **Ducking.** `ambient` and `music` drop to `DUCK_GAIN` while a voice line plays and ramp back over `BED_FADE_MS` when it ends.
- **Lip-sync.** The mouth set is a horizontal sprite of `MOUTH_FRAMES` full-portrait frames, shown through the anchor image as a CSS mask. While a voice plays the mouth runs a talking cycle (`mouthFrame` also takes a 0..1 voice level for a future analyser).
- **Errors.** Every issue goes to `onError(message, code)`, or to `console.error` when no handler is given. The codes (`StageErrorCode`) cover a missing or bad asset (`STAGE_ASSET`), an unknown character (`STAGE_CHARACTER`), a voice with no file (`STAGE_VOICE_NO_FILE`), a rejected `play()` such as a blocked autoplay (`STAGE_MEDIA_PLAY`), and a media `error` event on a voice, bed or sfx (`STAGE_MEDIA_ABORTED`, `_NETWORK`, `_DECODE`, `_SRC`, `_UNKNOWN`). A voice that fails ends its line: the beds come back up, the mouth closes and the chain moves on.
- **Tower.** Steps with a `tower_cue` call `onTowerCue`; the player never drives the tower itself.

## Preview props

`controls` shows Mute, Step, Replay, Next variant and a Mood picker. `autoAdvance={false}` waits for Step. `mood` simulates a mood for every speaker (`""` = default), `variant` picks the pool draw, `muted` starts muted, and `beat.key` replays the same beat.
