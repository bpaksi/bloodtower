# Bloodtower asset inventory (retired for packs)

> **Retired (#957, 2026-12-10):** Manual pack asset tracking in this file is retired.
> Real game packs now live in their own **pack-v3** Git LFS repositories and are authored, reviewed, and compiled in **Gamefoundry** (`apps/gamefoundry`):
>
> - [`bpaksi/bloodtower-pack-base`](https://github.com/bpaksi/bloodtower-pack-base) (`~/Development/Personal/BloodTower-Packs/bloodtower-pack-base`)
> - [`bpaksi/bloodtower-pack-ruined-keep`](https://github.com/bpaksi/bloodtower-pack-ruined-keep) (`~/Development/Personal/BloodTower-Packs/bloodtower-pack-ruined-keep`)
> - [`bpaksi/bloodtower-pack-dracula`](https://github.com/bpaksi/bloodtower-pack-dracula) (`~/Development/Personal/BloodTower-Packs/bloodtower-pack-dracula`)
>
> Only the minimal synthetic test fixture (`packs/fixture/`) remains in `bpaksi/bloodtower` for CI and Playwright e2e tests.
>
> Asset review states (`draft` / `final`), prompts, redo notes, and missing-media checks are now tracked directly inside each pack's `pack.json` and surfaced by Gamefoundry and `@dark-tower/pack-core`.

## App-level UI assets (in `bpaksi/bloodtower`)

App-level UI chrome, fonts, and app icons remain in `bpaksi/bloodtower`:

- `apps/bloodtower/src/web/public/` — Board/iPad chrome, Keeper avatar, and UI masks
- `assets/app-icon/` — App icon masters
- `docs/art-direction/` — Bloodtower web UI/CSS/typography design system (`game-look.md`, `tokens.css`, `moodboard.png`, `fonts/`, `mocks/`)
