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

Beats come from the Engine Beat Registry in `@dark-tower/pack-core`. Source packs hold no beat bindings yet, so each beat is a read-only `base` row with status `missing`.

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
| `app/api/*` | Route handlers: `compile`, `entry` (save), `story-action` (extend/override), `media` |
| `components/Foundry.tsx` | Client UI: switcher, Compile, filters, list, inspector |
| `lib/rows.ts`, `lib/view.ts` | Pure row model, filtering and grouping (client-safe) |
| `lib/server/` | Node-only: config, pack loading, writes with the read-only base guard, the compiler call |

Client components import only the root of `@dark-tower/pack-core` and pure `lib/` modules; the compiler subpath is imported in `lib/server/compile.ts` only.
