# Running the e2e tests locally

The Playwright suite lives in `src/e2e/`. It has four projects: `phone` (390×844), `ipad` (820×1180) and `desktop` (1440×900), all Chromium, plus `webkit` (only `join-hydration.spec.ts`). The config builds the web export, starts the host with `MOCK=1` on the e2e port (4788, or the worktree's port in `.wt.json`) and runs the specs against it.

First time only: `pnpm -F bloodtower-e2e e2e:install` (Chromium and WebKit).

All commands below run from `apps/bloodtower`. Anything after `pnpm e2e` is passed to `playwright test`.

## Pick what to run

| Goal | Command |
|---|---|
| Everything | `pnpm e2e` |
| One spec | `pnpm e2e c3-quest` |
| One test by title | `pnpm e2e -g "EV-06"` |
| One viewport | `pnpm e2e --project=ipad` |
| Spec and viewport | `pnpm e2e c3-quest --project=ipad` |
| Re-run only last failures | `pnpm e2e --last-failed` |
| List tests without running | `pnpm e2e --list` |

Narrowing first is the biggest speed-up. The full suite runs every spec on up to three projects.

## Watch it run

Playwright is headless by default. Pick one of these:

| Mode | Command | What you get |
|---|---|---|
| Headed | `pnpm e2e c3-quest --project=ipad --headed` | A real browser window opens for each test |
| Headed, one at a time | `pnpm e2e c3-quest --project=ipad --headed --workers=1` | One window, in order. Easiest to follow |
| UI mode | `pnpm e2e --ui` | Test list, timeline, DOM snapshots, rewind, re-run one test. Best for exploring and debugging |
| Inspector | `pnpm e2e c3-quest --project=ipad --debug` | Headed, one worker, pauses on the first action. Step with the Inspector. Sets `PWDEBUG=1` |
| Trace viewer | `pnpm exec playwright show-trace test-results/<test>/trace.zip` | Replay a failure after the fact (traces are kept on failure) |
| HTML report | `pnpm -F bloodtower-e2e exec playwright show-report` | Last run's results (`src/e2e/playwright-report`) |

## Slow it down

`E2E_SLOWMO=<ms>` makes Chromium pause that long after every browser action (click, fill, navigation). It is read by `src/e2e/playwright.config.ts`, defaults to 0 and is never set in CI.

```bash
E2E_SLOWMO=500 pnpm e2e c3-quest --project=ipad --headed --workers=1
```

- 250 ms: easy to follow, still quick
- 500–1000 ms: you can read each screen
- Specs that start their own host (acceptance and `startAcceptanceHost` specs) pick this up too, because it sits on the shared launch options.
- Waits inside the specs (`untilScreen`, `act`) still resolve as soon as the screen appears. SlowMo adds time between actions; it doesn't loosen any timeout. If a slow run times out, raise the test timeout with `--timeout=120000`.
- To stop at one point, put `await page.pause()` in a spec while you debug. Don't commit it.

## Speed it up

| Lever | Command |
|---|---|
| More parallel workers | `pnpm e2e --workers=6` (default is half your CPU cores) |
| Skip the rebuild | Build once, then `E2E_PREBUILT=1 pnpm e2e …`. Rebuild with `pnpm build` after code changes, or specs run against a stale export |
| One project only | `--project=desktop` (or `ipad`, `phone`). It cuts the run by about two thirds |
| Fail fast | `--max-failures=1` |
| Mimic one CI shard | `pnpm e2e --shard=1/4` (CI uses four, with `PWTEST_SHARD_WEIGHTS`) |

Don't combine `--headed` with a high worker count: you get a pile of windows.

## Tips

- Playwright starts its own server and refuses to reuse one (`reuseExistingServer: false`). If port 4788 is taken, a stale run is still alive. Find it with `lsof -i :4788` and kill that PID. Don't `pkill -f "next dev"`; it also kills your dev servers.
- In a `pnpm wt` worktree the e2e port and data folder come from `.wt.json`, so runs in separate worktrees don't clash.
- The e2e SQLite folder is wiped at the start of each run.
- Screenshots, videos and traces for failures go to `src/e2e/test-results/`.
