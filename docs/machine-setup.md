# Machine setup

What a machine that builds Bloodtower (Anvil, Hammer) sets up outside the repo.

## `BLOODTOWER_HOME`

One environment variable, from which every local default path comes (#994). Set it in the shell profile of a machine that wants the layout below. Leave it unset to keep today's defaults; Hammer leaves it unset.

On Anvil (Bob, 2026-12-11): `export BLOODTOWER_HOME=~/Development/Personal/BloodTower`.

```
$BLOODTOWER_HOME/
  bloodtower/                main checkout (layout only; nothing reads this path)
  work/                      pnpm wt worktrees
  packs-src/                 bloodtower-pack-base, -ruined-keep, -dracula
  packs/                     compiled runtime packs
  asset-studio/  asset-studio-work/
  data/                      the main checkout's SQLite folder
```

| Path | Set | Unset (as before) | Wins over it |
| --- | --- | --- | --- |
| `pnpm wt` worktrees | `$BLOODTOWER_HOME/work/<branch>` | `../BloodTower-work/<branch>` | — |
| Bloodtower packs | `$BLOODTOWER_HOME/packs` | `~/BloodTower/packs` | `PACKS_DIR`, then `.wt.json` `packsDir` |
| Bloodtower SQLite (main checkout) | `$BLOODTOWER_HOME/data` | `apps/bloodtower/data` | `DATA_DIR`, then `.wt.json` `dataDir` |
| `simulate.ts --tuning-pass` packs | `$BLOODTOWER_HOME/packs` if it holds `test/manifest.json` | `~/BloodTower/packs` likewise | `--packs-dir` |
| Gamefoundry packs root | `$BLOODTOWER_HOME/packs-src` | `~/Development/Personal/BloodTower-Packs` | `GAMEFOUNDRY_PACKS_ROOT` |
| Gamefoundry compiled packs | `$BLOODTOWER_HOME/packs` | `~/BloodTower/packs` | `PACKS_DIR` |
| asset-studio work folder | `$BLOODTOWER_HOME/asset-studio-work` (layout only) | unchanged | pass `--work-folder` to `pnpm assets:*` |

A blank value counts as unset, a leading `~` is expanded, a relative path is read from the current folder, and a trailing slash is dropped. Nothing creates these folders; make the ones you use.

## T3 project scripts

T3 worktrees have no `.wt.json` of their own unless the project's create script writes one, and without it every T3 worktree runs e2e on port 4788 and parallel builds collide (#996). Set these two scripts on the Bloodtower project in T3, on Hammer and on Anvil. Bob or a full-access thread sets them after this lands.

```json
[
  {
    "id": "worktree-create",
    "name": "Worktree setup",
    "command": "node scripts/t3-worktree-create.mjs",
    "runOnWorktreeCreate": true,
    "runOnSettle": false,
    "stopOnSettle": false,
    "async": false
  },
  {
    "id": "worktree-settle",
    "name": "Worktree settle",
    "command": "node scripts/t3-worktree-settle.mjs",
    "runOnWorktreeCreate": false,
    "runOnSettle": true,
    "stopOnSettle": false,
    "async": false
  }
]
```

- **Create** (`pnpm t3:worktree-create`) runs in the new worktree. It writes `.wt.json` with the worktree's own ports and SQLite folder (`.wt-data/`), from the same offset pool as `pnpm wt`: it counts the `.wt.json` of every worktree `git worktree list` shows plus those under the `pnpm wt` folder, and skips an offset whose ports are a main checkout's. Then it runs `pnpm install --frozen-lockfile`. It leaves an existing `.wt.json` as it is and does nothing in the main checkout. It runs before anything else in the worktree, so it is not async. The file it writes carries `"kind": "t3"`, so `worktree-guard` does not treat the T3 worktree as a `pnpm wt` step worktree: T3 threads can still write their memory and remove a child's worktree.
- **Settle** (`pnpm t3:worktree-settle`) stops the servers the worktree started, and nothing else: for each port in its `.wt.json` it stops the listener only when that process's cwd is inside the worktree. A port held by another process is left alone, and with no `.wt.json` it does nothing and exits 0. It needs `lsof`. It exits non-zero only when it could not stop one of its own servers.

The commands call `node` directly so they run before `pnpm install`.
