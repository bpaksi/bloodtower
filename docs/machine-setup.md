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
  data/                      the main checkout's SQLite folder
```

| Path | Set | Unset (as before) | Wins over it |
| --- | --- | --- | --- |
| `pnpm wt` worktrees | `$BLOODTOWER_HOME/work/<branch>` | `../BloodTower-work/<branch>` | — |
| Bloodtower packs | `$BLOODTOWER_HOME/packs` | `~/BloodTower/packs` | `PACKS_DIR`, then `.wt.json` `packsDir` |
| Bloodtower SQLite (main checkout) | `$BLOODTOWER_HOME/data` | `apps/bloodtower/data` | `DATA_DIR`, then `.wt.json` `dataDir` |
| `simulate.ts --tuning-pass` packs | `$BLOODTOWER_HOME/packs` if it holds `test/manifest.json` | `~/BloodTower/packs` likewise | `--packs-dir` |
| artdesign packs root | `$BLOODTOWER_HOME/packs-src` | `~/Development/Personal/BloodTower-Packs` | `ARTDESIGN_PACKS_ROOT` |
| artdesign compiled packs | `$BLOODTOWER_HOME/packs` | `~/BloodTower/packs` | `PACKS_DIR` |

A blank value counts as unset, a leading `~` is expanded, a relative path is read from the current folder, and a trailing slash is dropped. Only `pnpm setup:machine` (below) creates these folders; otherwise make the ones you use.

## `pnpm setup:machine`

Brings a machine to a ready game-testing table under the layout above (#995). Safe to rerun.

```sh
pnpm setup:machine --root ~/BloodTower --dry-run   # print every step, change nothing
pnpm setup:machine --root ~/BloodTower
pnpm setup:machine                                  # uses $BLOODTOWER_HOME
```

The root is `--root` when given, else `$BLOODTOWER_HOME`, read with the rules above. With neither, it changes nothing and exits non-zero.

Before you run it: Node 22.13 or newer, pnpm 10, and git-lfs with `git lfs install` run once (so git reads the packs' media as clean). To publish packs from ArtDesign, git also needs a name and an email (`git config --global user.name`, `user.email`) and a sign-in to GitHub that works without asking. With the `gh` command signed in, ArtDesign shows the result of GitHub's check.

**Reading the result.** Each step ends in one line, and the last lines repeat them with the verdict:

| Colour | Step | Verdict | What it means |
| --- | --- | --- | --- |
| Green | `✓ Repos: OK` | `SUCCESS` | All went well |
| Yellow | `! Repos: 1 left as it was` | `DONE, but 1 repo(s) were not updated.` | A repo was skipped. The list above the result says why. Warnings, a pack's too, are also yellow |
| Red | `✗ Packs: FAILED, 1 error(s)` | `FAILED with 1 error(s).` | Something failed, and the command exits non-zero |

Run from `<root>/bloodtower` itself, it never updates that folder: it skips its pull and its `pnpm install`, and says so in yellow. That is fine when you ran `git pull --ff-only && pnpm install` there first.

Steps:

1. **Tools.** Node, pnpm and git-lfs. A missing one, or one that is there but fails to run (its real error is shown), stops the run before anything changes. An older Node is a warning.
2. **Folders.** Makes `work/`, `data/`, `packs-src/` and `packs/` when missing; leaves existing ones alone.
3. **Repos.** Clones `bpaksi/bloodtower` into `bloodtower/` and the three `bpaksi/bloodtower-pack-*` repos into `packs-src/`, then runs `git lfs pull` in each pack repo. A repo already there is fetched and, when clean and only behind, fast-forwarded. It is never reset, checked out or merged. It is skipped and reported when it has uncommitted or untracked changes, unpushed commits, a branch with no upstream, a detached HEAD or a diverged branch, when it is not the expected repo, or when it is the checkout the command runs from. The dry run applies the same rules against the upstream as last fetched. A git error in one repo is reported and that repo is skipped; the run goes on. A clone that fails after making its folder removes that folder.
4. **Install.** `pnpm install --frozen-lockfile` in `bloodtower/`.
5. **Packs.** Release-compiles base, ruined-keep and dracula with pack-core's `compilePack` into `packs/<pack id>/`. A pack that fails (a draft asset, missing media) is reported and the others still compile. A skipped pack repo is not compiled (nor are the stories when the base repo is skipped), so its compiled pack stays as it was.
6. **Env template.** Writes `bloodtower.env.example` with `BLOODTOWER_HOME`, `PACKS_DIR` and `ARTDESIGN_PACKS_ROOT` pointing under the root, plus `GAMEFOUNDRY_URL='http://127.0.0.1:8000'` (the optional Gamefoundry service, below), only when the file is missing. Values are single-quoted, so a root with a space works in a shell profile. Paths and a local URL only; it never holds a secret. The file is an example to copy lines from: nothing reads it. It holds this machine's own paths, so leave it in the root and out of git. In `bloodtower/` it would count as an untracked change, and the repo would be skipped. The command never overwrites an existing file: on a machine that already has one, rename `GAMEFOUNDRY_PACKS_ROOT` to `ARTDESIGN_PACKS_ROOT`, add `GAMEFOUNDRY_URL='http://127.0.0.1:8000'` and delete the `PACK_STUDIO_RENDERER` line, by hand.
7. **Table.** Warns when port 4787 (Bloodtower), 3000 (the web page in `pnpm dev`) or 4799 (artdesign, `apps/artdesign`) is busy, or when `bloodtower/` has no build yet. Then prints how to start Bloodtower and artdesign (`pnpm --dir apps/artdesign dev`), and what the TV (`/board`) and the iPads (`/join`) open.

It exits non-zero for no root, a missing or broken tool, a failed clone, fetch, git query, `git lfs pull`, install or release compile. Skipped repos and warnings do not fail it. The end of the output lists every skipped repo with its reason and every error again. A rerun with nothing new upstream and nothing skipped ends with "Nothing changed." A port that cannot be checked (EACCES, say) is a warning with its error, not "busy". `--root` needs a folder: `--root --dry-run` is refused.

### No renderer

Nothing here makes a picture or a sound (#1273). ArtDesign takes a file you bring. Nothing reads `PACK_STUDIO_RENDERER` any more, so a machine that sets it can drop that line, and an `asset-studio/` folder from an earlier run can go.

### Gamefoundry (optional Docker service)

Gamefoundry is a separate Docker service, kept as a sibling checkout at `~/Development/Personal/gamefoundry`, outside `$BLOODTOWER_HOME`. `setup:machine` never clones, builds or starts it, and does not check its port (8000). Clone and start it yourself when you want it; `GAMEFOUNDRY_URL` (default `http://127.0.0.1:8000`) tells artdesign where to reach it.

### Moving an existing machine into the layout

1. Pick the root and run `pnpm setup:machine --root <root> --dry-run` to see what it would do.
2. Move each existing clone to its layout folder (`<root>/bloodtower`, `<root>/packs-src/bloodtower-pack-*`) with `mv`, or leave it where it is and let the command clone fresh copies. Commit and push your work first: a moved clone with local work is skipped, never touched. After moving a checkout that has worktrees, run `git worktree repair` in it.
3. Move compiled packs into `<root>/packs/` or let the command compile them; move the main checkout's SQLite folder (`apps/bloodtower/data`) to `<root>/data` to keep saved games.
4. Run `pnpm setup:machine --root <root>`, then copy the lines of `<root>/bloodtower.env.example` you want into the shell profile, `BLOODTOWER_HOME` first.
5. `pnpm wt` worktrees under the old `../BloodTower-work` keep working from there; new ones go to `<root>/work`.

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
