## After the merge

The closeout ran at `plan:ready`, and the `after-merge` job in `.github/workflows/merge-policy.yml` writes the merge's records (`scripts/after-merge.mjs`). Dispatch no after-merge or cleanup task for them.

### Record the threads as you dispatch

Each `delegate_task` result gives the child's thread id (`childThreadId`). For each PR keep a list of every thread that worked on it, with the machine's `environmentId` for a linked machine:
- the implementation child;
- every fix-round and update-round thread (a new `delegate_task`'s thread; a round sent with `t3_thread_send` reuses a thread already on the list);
- every reviewer thread: each Review A task and each Review B or Low reviewer, including a retry and a reviewer cancelled for an out-of-date head;
- the preflight and cleanup tasks for that PR's machine aren't on it, and neither is a Review A or Grok Low review you ran as a command.

**If you lost the list** (a new coordinator session, or reconcile finds a merge), rebuild it with `t3_thread_list` on this machine and on each linked machine (with its `environmentId`), passing `settled: false` and following `cursor` until the last page. Keep only subagent threads (`relationshipToParent: "subagent"`) that either have this PR linked or are titled `#<n> …`, `Review A (Grok Bot) PR #<pr>`, `Review B PR #<pr>` or `Review Low PR #<pr>` (each with or without a ` (round N)` suffix), or are a fix or update round naming the PR, or are named in a `bt-build: fix round` or `bt-build: update round` record on it ([the fix-round test](review-a.md#the-fix-round-test)). Never keep a coordinator or other top-level thread, this one or an earlier one: a coordinator that watched the PR has it linked too. Leave out any thread you can't tie to this PR.

### When a PR merges

1. `unwatch_pull_request` (the watch is this thread's), then the [owner check](../SKILL.md#one-coordinator-per-plan). If it stops you, do nothing more for this PR.
2. Read the PR's comments and take the first that holds:
   - **`plan-run: after merge`**: the records are written. Only step 5 is left.
   - **`merge-record:`**: the workflow closed out the issues but left the rest to you, and says why. Do steps 3 and 4.
   - **Neither, merged under 10 minutes ago:** the job may still be running. Skip steps 3 and 4 and do step 5 now: nothing may wake you again, so never wait for the job. Look for its record on any later wake; Reconcile first catches a PR it never handled.
   - **Neither, older:** the job failed or never ran. Say so in your report, and do steps 3 and 4.
3. [At the merge](closeout.md#at-the-merge): follow-ups, then **the issue** (each one the PR closes): if it's still open, comment "PR #<pr> merged." and report that it needs closing; remove each `plan:*` label it still has; comment `plan-run: done in PR #<pr>, merged head <sha>` unless that comment is there. Then **cleanup** on the build machine: remove worktree `<W>` only if `git -C <W> status --porcelain` and `git -C <W> log @{u}..` both print nothing; `git branch -D <branch>` only for a branch no worktree has checked out whose `git rev-parse` equals the PR's final head. On a linked machine use a short Sonnet `delegate_task`, only if there is something to remove.
4. Comment on the PR: `plan-run: after merge: follow-ups <issues filed | none>, cleaned <what was removed | nothing>`, with `Not filed:` and anything for Bob below it.
5. Whatever step 2 found, settle each recorded thread yourself with `t3_thread_organize`, action `settle`. Then plan-run's "Merged" bullet: the update-round check and step 1.

**Reconcile first** does the same for each merged PR with no `plan-run: after merge` comment, with the thread list rebuilt from `t3_thread_list`, before "Read the plan".

**Closed without merging.** Do the owner check before the steps in [Closed without merging](closeout.md#closed-without-merging), and settle the PR's threads afterwards.
