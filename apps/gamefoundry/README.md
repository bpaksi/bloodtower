# Gamefoundry

The pack, character, story and asset authoring app (issue #951). It replaces `story-workbench`; `apps/game-workbench` stays as it is.

```sh
pnpm --dir apps/gamefoundry dev     # http://localhost:4799
pnpm --dir apps/gamefoundry build && pnpm --dir apps/gamefoundry start
pnpm --dir apps/gamefoundry test
```

## Modes

- **`base`**: opens the base pack read/write. Every row edits the base pack's `pack.json`.
- **`story`**: opens a story pack with its base mounted underneath, **read-only**. Inherited base rows open in a read-only inspector with **Extend in this story** (an `extend` override, or for a pool an appending story pool), **Override in this story** (a `replace` override holding a copy of the base value) and **Switch to `base` to edit**. The server refuses any write to an inherited row (`GF_BASE_READONLY`), and story mode never writes the base pack.

Pick the pack with the switcher, or `?pack=<id>` in the URL.

## The list

One dense table across Characters, Assets, Beats and Quests: inline thumbnail or audio player, kind (`atomic` / `pool` / `composite` / `chain`, or `character` / `beat` / `quest`), character and mood, variant count (`0` / `1` / `N`), origin (`base`, `extended`, `overridden`, `story`) and status (`missing`, `draft`, `final`). Filter by section, origin, status and kind; search; group by section, origin, status, kind or character.

Beats come from the Engine Beat Registry in `@dark-tower/pack-core`. A beat row counts its bindings (see `gamefoundry.json` below); its origin is `story` when the open story binds it.

## Focus editors

Clicking a row opens its focus editor (issue #953). Every editor saves through the server, which validates the whole pack against the pack-v3 Source schema before an atomic write, and keeps the base read-only in story mode (`GF_BASE_READONLY`). Each editor has a live `<StagePlayer />` preview with a **Cycle variant / Test mood** bar, playing the unsaved draft. **Raw JSON** stays available for every pack row.

| Row | Editor |
| --- | --- |
| Character | Name and profile (`race`, `age`, `height`, `weight`, `coloring`, `attire`, `accent`, `cadence`, `motivation`, `notes`), base voice, and the **Mood × asset** matrix: portrait, mouths and anchor pools plus delivery (style, pace, pitch) per mood. A cell is `own` or falls back to default; in story mode it is marked `inherited` (same as base) or `story`. An `extend` override stores only the fields you touched. |
| Image / portrait / mouth set | Mouth-anchor drag overlay (normalized 0..1 and pixels; arrow keys nudge, Save), takes (current file plus `rejects`; Use, Add take), review status with **Approve** (a direct author action only, DEC-384), prompt and seed with history, lore. |
| Voice / sfx / ambient / music | Waveform and integrated loudness (BS.1770, LUFS) decoded in the browser, shown as unavailable when it cannot be measured, spoken text, TTS delivery style (`prompt`) and seed history, inline audition, takes. |
| Pool | 0/1/N variant strip: add, reorder, disable and enable, draw mode. A story pool that appends edits only its own refs. |
| Composite / chain | Timeline lanes (Visuals, Voice, SFX, Ambient/music beds, Tower cues, Transitions), the layer form or step list (ref, transition, duration, order) and beds. |
| Beat | The Beat Registry template (`when`, pacing, channels, expected kinds, base default), bindings per layer, a binding form limited to the beat's modifiers among `space`, `building_type`, `kingdom`, `terrain`, `first_visit`, `chapter` (no `venue`), and the resolved fallback chain (story → base, most specific first) for a test context. |

### `gamefoundry.json`

Pack-v3 has no field yet for mouth-anchor points, prompt/seed history, disabled pool variants or beat bindings, so Gamefoundry keeps them in a sidecar next to each pack's `pack.json`. It is validated on open and before every atomic write (`GF_AUTHORING_INVALID`), story mode writes only the story's sidecar, and the compiler does not read it. Disabling a variant takes it out of the pool's `refs` in `pack.json` and remembers it in the sidecar.

## Compile

**Compile** runs `@dark-tower/pack-core/compiler` on the server (dev mode) and writes the open pack to `<PACKS_DIR>/<pack id>/`. Errors block the write and warnings do not; both show inline with their rule and code.

## Configuration

| Env | Default | What |
| --- | --- | --- |
| `GAMEFOUNDRY_PACKS_ROOT` | `~/Development/Personal/BloodTower-Packs` | Source packs, one `bloodtower-pack-*` folder with a `pack.json` each |
| `GAMEFOUNDRY_BASE_DIR` | (none) | The base pack folder, when it lives outside the packs root |
| `GAMEFOUNDRY_PACK` | `base` | The pack opened when the URL names none |
| `PACKS_DIR` | `~/BloodTower/packs` | Where Compile writes runtime packs |

## Layout

| Path | What |
| --- | --- |
| `app/page.tsx` | Server page: opens the pack and builds the rows |
| `app/api/*` | Route handlers: `compile`, `entry` (save), `story-action` (extend/override), `authoring` (sidecar edits), `media` |
| `components/Foundry.tsx` | Client UI: switcher, Compile, filters, list |
| `components/editors/` | The focus editors and the `<StagePlayer />` preview |
| `lib/rows.ts`, `lib/view.ts` | Pure row model, filtering and grouping (client-safe) |
| `lib/authoring.ts`, `lib/character.ts`, `lib/edit-target.ts`, `lib/timeline.ts`, `lib/audio.ts`, `lib/stage.ts` | Pure editor models: sidecar and binding validation, mood matrix, override shapes, lanes, loudness, the stage library |
| `lib/server/` | Node-only: config, pack loading, writes with the read-only base guard, the compiler call |

Client components import only the root of `@dark-tower/pack-core` and pure `lib/` modules; the compiler subpath is imported in `lib/server/compile.ts` only.
