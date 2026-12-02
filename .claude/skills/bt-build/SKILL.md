---
name: bt-build
description: Start a batch of Bloodtower plan issues building, unattended, with Bloodtower's defaults. A short front door to plan-run. Use when Bob says "bt-build", "build the next batch", "build #445 #446", "start building", or "build N issues".
argument-hint: "[#n #n … | N] [--both] [--max N] [--until-done] | --reconcile-only"
---

# bt-build

A front door to the `plan-run` skill with Bloodtower's answers filled in, so starting a batch is one line. You are the plan-run coordinator: read [../plan-run/SKILL.md](../plan-run/SKILL.md) and follow it. This file sets the intake defaults and these overrides: [One coordinator per plan](#one-coordinator-per-plan), [Link every PR to its thread](#link-every-pr-to-its-thread), [The after-merge task](#the-after-merge-task), [Review A after green CI](#review-a-after-green-ci), [The fix-round test](#the-fix-round-test), [Reviewers](#reviewers), [Update rounds for behind PRs](#update-rounds-for-behind-prs), [The blocker bar](#the-blocker-bar), [Finding provenance](#finding-provenance), [Closeout at `plan:ready`](#closeout-at-planready) and [Reconcile only](#reconcile-only); everything else (validation, dispatch, review loop, rounds, escalations) is plan-run's.

## Arguments

| Bob types | Batch |
| --- | --- |
| `bt-build` | Every issue in plan.py's `dispatch` list right now. |
| `bt-build 3` | A batch of 3. Start issues only from plan.py's `dispatch` list, on each pass, until 3 have started. `dispatch` is already cut to the cap and has overlapping issues held out, so never start a ready issue that isn't in it. |
| `bt-build #445 #446` | Those issues only. plan.py has no issue filter: on each pass, start the ones that are in `dispatch` and report the rest with their status (`held_for_overlap`, blocked, hitl, running). A held issue starts on a later pass once it shows up in `dispatch`. |
| `--both` | Balance across Hammer and Anvil. Default: Hammer only. |
| `--max N` | Concurrency cap passed to plan.py as `--max-running N`. Default: 2. |
| `--until-done` | Keep starting newly ready issues until the plan is done. Default: stop after this batch merges or escalates. |
| `bt-build --reconcile-only` | No batch. Reconcile merges and closes no coordinator handled, leave a one-line report, and stop. Dispatches, claims and watches nothing. Takes no other argument. See [Reconcile only](#reconcile-only); the daily Haiku task on Hammer runs it. |

The milestone is the newest open `Plan:` milestone; plan.py picks it.

## Intake

Run plan-run's step 1 (plan.py) first. If it fails, stop as plan-run says.

Then do plan-run's step 0 with these answers already given, and tell Bob them in one short list:

1. Run boundary: from the arguments above.
2. Machines: Hammer only, unless `--both`.
3. Open decisions: run the Gamewright brief check as plan-run says. **Ask Bob only if it, or your own read of the batch's issues and briefs, finds a gap a child would have to guess at.** Put each question against its issue number. If there are none, don't ask: say "no open decisions" and start.
4. Blockers: name any `plan:hitl` issue, sign-in or missing tool in the batch, skip those issues, and start the rest without asking.

So `bt-build` with nothing open to decide asks no questions at all.

## One coordinator per plan

One coordinator thread owns a plan from claim to merge. Two coordinators each running "After a merge" for the same PR posted it twice (#656 got two `plan-run: after merge` comments). This tightens plan-run's "One coordinator per plan" check (step 1) and its claim (step 3, item 1):

- **The claim names the coordinator thread.** Use plan-run's claim comment as written, `plan-run: claimed by <coordinator id> for <machine>`, with this thread's id as `<coordinator id>`, the same in every claim this session. A coordinator launched through a linked environment uses its launch id, as plan-run says.
- **The owner of an issue** is the coordinator named in its newest `plan-run: claimed by` comment (`gh issue view <n> --json comments`). Only the owner dispatches fix rounds, update rounds and reviewers for its PR, runs its closeout and its after-merge task, and posts `plan-run: after merge` on it.
- **A claim you don't own.** If you find one, on a running issue (plan-run step 1) or on a merged PR's issue (a wake-up, or "Reconcile first"), tell Bob: "Issue #<n> (PR #<pr>) is claimed by coordinator <id>, not this one (<my id>)." Then, as plan-run step 1 says, **dispatch nothing** in this plan (no new issues, rounds, reviewers or after-merge tasks) until Bob says which coordinator owns it. Meanwhile leave that issue and its PR alone: post nothing on either and settle none of its threads. If Bob says this one owns it, comment a fresh claim on each such issue (`plan-run: claimed by <my id> for <machine>, taking over from <id>`) and go on. A `--reconcile-only` run follows [its own ownership rules](#ownership) instead.
- **The duplicate-comment guard.** Before changing anything for a merged PR (the issue's labels and comments, the cleanup, the `plan-run: after merge` comment, settling), whoever does it (you, or the after-merge task below) reads the PR's comments and the issue's comments again. Change nothing and post nothing if the PR already has a comment starting `plan-run: after merge` (report "already handled"), or if the issue's newest claim names another coordinator (report it as above).

## Link every PR to its thread

No plan thread had a linked PR (`pullRequests: []` on all 60 recent threads, 2026-11-30), so T3 can't tie a merge to the threads that made it. This overrides one sentence of plan-run's child brief, "Use T3's pull_request_create; if it's missing or refused, use `gh pr create` and then link_pull_request with the PR's URL." Send this in its place:

```text
Open the PR with T3's pull_request_create; if it's missing or refused, use
`gh pr create`. Either way, your very next call is link_pull_request with the
PR's full URL (https://github.com/<owner>/<repo>/pull/<pr>), so T3 ties the PR
to this thread. If link_pull_request is missing or fails, say so in your last
line.
```

Fix rounds and update rounds started as a new `delegate_task` get the same paragraph, worded for a PR that already exists: "Before you push, call link_pull_request with the PR's full URL." A round continued with `t3_thread_send` in the author's thread needs nothing: the link stays. If a child's last line says linking failed, say so in your report; the after-merge task still finds its threads from your record (below).

## The after-merge task

With the closeout done at `plan:ready`, almost nothing is left at the merge, so a short Haiku task does it and settles the PR's threads, and the coordinator's own context stays free for the next dispatch. This overrides who runs [At the merge](#at-the-merge) for the common case.

### Record the threads as you dispatch

Each `delegate_task` result gives the child's thread id (`childThreadId`). For each PR keep a list of every thread that worked on it, with the machine's `environmentId` for a linked machine:
- the implementation child;
- every fix-round and update-round thread (a new `delegate_task`'s thread; a round sent with `t3_thread_send` reuses a thread already on the list);
- every reviewer thread: each Review A task and each Review B or Low reviewer, including a retry and a reviewer cancelled for an out-of-date head;
- the preflight and cleanup tasks for that PR's machine aren't on it.

**If you lost the list** (a new coordinator session, or reconcile finds a merge), rebuild it with `t3_thread_list` on this machine and on each linked machine (with its `environmentId`), passing `settled: false` and following `cursor` until the last page. Keep only subagent threads (`relationshipToParent: "subagent"`) that either have this PR linked or are titled `#<n> …`, `Review A (Grok Bot) PR #<pr>`, `Review B PR #<pr>` or `Review Low PR #<pr>` (each with or without a ` (round N)` suffix), or are a fix or update round naming the PR, or are named in a `bt-build: fix round` or `bt-build: update round` record on it ([the fix-round test](#the-fix-round-test)). Never keep a coordinator or other top-level thread, this one or an earlier one: a coordinator that watched the PR has it linked too. Leave out any thread you can't tie to this PR.

### When a PR merges

1. **The coordinator, first:** `unwatch_pull_request` (the watch is this thread's), then the [owner check and the duplicate-comment guard](#one-coordinator-per-plan). If either stops you, do nothing more for this PR. Then the follow-ups, as [At the merge](#at-the-merge) says:
   - **Same head** as the last `bt-build: closeout ready` comment: file the follow-ups posted since that comment (a late review), as plan-run's "After a merge" item 2 does.
   - **Different head, or no closeout comment:** run plan-run's "After a merge" items 1 and 2 in full yourself, and leave the task's step 3 out of the brief.
2. **Cleanup on a linked build machine.** If the PR was built on a linked machine, run "After a merge" item 3 there yourself first, with a short `delegate_task` (no isolation, the repo's project), as the closeout's step 3 does, and wait for its result; settle that cleanup task's thread when it's done. Then leave the task's step 4 out of the brief and put what it removed in step 5's `cleaned`.
3. **Dispatch** the task on **this machine** (the coordinator's), so the thread ids and `environmentId`s you recorded are valid for its settling: `delegate_task` with `role: "implementation"`, `mode: "async"`, no isolation, the repo's project, `title: "After merge PR #<pr>"`, `target.driverKind: "claudeAgent"` and `target.model: "claude-haiku-5-5"` (Claude, never Antigravity). It doesn't take a label or count toward the cap.
4. **When it finishes**, read its result with `task_status`. Report its last line, any thread it couldn't settle, and anything it left for Bob. If it posted nothing and didn't report another coordinator's claim or an existing comment, run its steps yourself. Settle the task's own thread (`t3_thread_organize`, action `settle`). Then go on with plan-run's "Merged" bullet: the update-round check and step 1.

After-merge brief:

```text
PR #<pr> in <owner/repo> closes plan issue #<n>. The coordinator (<coordinator
id>) expects it merged at head <final headRefOid>. Pass `--repo <owner/repo>`
to every gh command. Run one command per tool call: no `&&`, `;`, pipes, `cat`
or heredocs. Write files with the Write tool, outside the checkout. Don't edit
the checkout, switch branches, commit, push, merge or watch anything.

1. Read, changing nothing yet:
   `gh pr view <pr> --json state,mergedAt,headRefOid,comments`, then
   `gh issue view <n> --json state,labels,comments`.
   If state isn't MERGED, or headRefOid isn't the head above, stop and report it.
2. The guard: if the PR already has a comment starting `plan-run: after merge`,
   or the issue's newest comment starting `plan-run: claimed by` names a
   coordinator other than <coordinator id>, stop here: change nothing, post
   nothing, settle nothing, and report which.
3. The issue: if it's still open, comment "PR #<pr> merged." on it and report
   that it needs closing. Remove every plan:* label it still has
   (`gh issue edit <n> --remove-label <label>`, one per call). Comment on it:
   `plan-run: done in PR #<pr>, merged head <sha>`.
4. Re-check cleanup on this machine. Worktree <W>: if it exists, and
   `git -C <W> status --porcelain` prints nothing, and `git -C <W> log @{u}..`
   prints nothing, run `git worktree remove <W>`. Branches <plan/… and t3/…>: for
   each that `git worktree list` doesn't show checked out and whose
   `git rev-parse <branch>` equals the head above, run `git branch -D <branch>`.
   Leave anything else and name it.
5. Comment on the PR: `plan-run: after merge: follow-ups <follow-ups list>,
   cleaned <what step 4 removed, or: <given> | nothing>`, plus <anything for
   Bob, such as the remote branch>.
6. Settle each of these threads with t3_thread_organize, action "settle":
   <threadId [environmentId], one per line: the implementation child, each fix
   and update round, each reviewer>. Don't settle any other thread, and never
   the coordinator's. If one fails, go on and name it.
End with: after merge PR #<pr>: <posted | already handled | claimed by <id>>,
settled <n> of <m> threads<, failed: ids>.
```

Fill in `<W>` and the branches as the closeout's step 3 names them, and the follow-ups list from the closeout comment plus any you filed since (item 1). Leave out step 3 when you ran items 1 and 2 yourself, and step 4 when the cleanup ran on a linked machine (item 2). Steps 1 and 2 always stay: the guard needs both reads.

**Reconcile first.** plan-run reconciles before it reads the plan, so labels and follow-ups are in place before plan.py decides what to dispatch. So in reconcile, don't dispatch this task: for each merged PR with no `plan-run: after merge` comment, do item 1 and item 2 above, then run the brief's steps yourself, with the thread list rebuilt from `t3_thread_list`. Only then go on to "Read the plan".

**Closed without merging.** Do the owner check before the steps in [Closed without merging](#closed-without-merging), and settle the PR's threads afterwards as the brief's step 6 does: T3 settles a linked thread only on a merge.

## Review A after green CI

Review A and Review B have different jobs. Review A (Grok) asks **does it match the design?**: the brief, the eval rows, and the DEC, card and PRD ids the issue cites, as [docs/review-a.md](../../../docs/review-a.md) says. Review B asks **can it break?** ([Reviewers](#reviewers)). CI covers the build and the tests, so Review A waits for it. Evidence: on #669 Grok approved while Review B found the DEC-928 solo pick missing and the verifier found 6 failing evals, and three Review A tasks ran for one head.

This overrides when plan-run dispatches Review A: step 4 item 2 ("Send both at once; neither waits for CI"), and in step 5 the fix-round bullet ("When the fix round finishes with a new head, dispatch Review A …") and the update-round bullet ("Then dispatch Review A and the reviewer …"). Review B and Low reviews still go out at once for each new head, as plan-run says.

**Only `kind:code`.** Everything in this section applies only to `kind:code` PRs, the one kind AGENTS.md's review matrix gives Review A. Never dispatch a Review A task for any other kind: a `kind:config` or `kind:art` PR gets one Low review and no Grok, and test-only, docs-only, design and story PRs get no review. Such a PR reaches `plan:ready` with green CI and the reviews its kind needs (an approving Low review on its head, or none), with no Review A.

**Read CI yourself, on every wake.** Don't count on the PR watcher to wake you when CI finishes: on a machine whose token can't read check runs it never sees CI (plan-run step 5, "Reading CI"). So each time you're woken for a `kind:code` PR, whatever woke you (a comment, a review, a finished child task, a message), first read CI with `gh run list --branch <pr branch> --json name,status,conclusion,headSha`, counting only runs whose `headSha` is the PR's current head. Do the same when that head's Review B task finishes: read its result with `task_status`, then read CI, so a head whose CI went green while Review B ran gets its Review A then.

**When a head's CI has finished:**
- **Green:** dispatch Review A for that head, after the duplicate check below.
- **Red:** no Review A for that head. Its failing jobs are findings: plan-run's "Failing checks" bullet applies as written. If the failure is one it re-runs (only e2e failed, in no spec the PR added or changed), re-run it once and treat the head as still running until the re-run finishes; don't start a fix round yet. If the re-run turns the head green, it's a green head: dispatch Review A and wait for it before any fix round, even if Review B already posted `REQUEST_CHANGES`, so the head's findings go into one round. Otherwise (no re-run allowed, or the re-run failed too), start the fix round with the failing job names and any Review B findings already posted for that head; don't wait for a Review A that won't come. The fix round's new head gets Review A once its own CI is green.
- **Still running:** dispatch nothing for Review A yet. You read CI again on the next wake. If no child task for this PR is still running (its Review B has finished), nothing else may wake you, so tell Bob once per head: "CI for PR #<pr>, head <sha>, is still running and this machine's PR watcher may not see it finish. Review A goes out on the next wake-up; send this thread any message to wake it." Don't poll, sleep or loop to wait.

**Rounds.** Every head a fix round pushes is a round, red or green, as plan-run's "Rounds" says. A red head counts whether or not its Review B posted, including one whose Review B was cancelled for an out-of-date head ([Reviewers](#reviewers), "A missing review"); its failing jobs were its review. A `kind:code` head is never `plan:ready` without a Review A APPROVE on it, so only a green head can get there.

**The attempt record lives on the PR.** A new coordinator session has none of the last one's memory, so every Review A attempt and every final outcome is a PR comment, and the record is rebuilt from those comments:
- `bt-build: Review A attempt <1|2|bob> for head <full sha>, task <task id>`: posted right after each Review A `delegate_task` call returns, before you end your turn. `1` is the first dispatch for that head, `2` its one retry, `bob` a dispatch [Bob asked for](#bobs-retry). A `bob` attempt is also posted **before** its dispatch, with `task pending` in place of the task id, so a session that ends mid-dispatch still leaves it; the line with the task id follows when the call returns.
- `bt-build: blocker bar: Review A head <full sha>: sent back to restate or drop, task <task id>`: the head's one [send-back](#the-send-back) (the `restate` attempt), posted the same way.
- `bt-build: Review A unavailable for head <full sha>: <error>`: posted once when that head's Review A becomes final without a Review A comment ([below](#when-review-a-cant-be-had)).
- `bt-build: Review A retry by Bob for head <full sha>`: posted when Bob asks for a retry ([Bob's retry](#bobs-retry)).

**A record is a comment's first line.** Every line above is the first line of a comment of its own, and the rebuild reads a comment as a record only when its **first line** starts with the record text. A comment that quotes a record line further down (a review that cites one, a coordinator note) is not a record. The four kinds differ in their first words, so none is read as another: `bt-build: Review A attempt …` / `bt-build: Review A unavailable …` / `bt-build: Review A retry by Bob …` (Review A's attempts and outcome), `bt-build: blocker bar: …` (the send-back and weak blockers, either review), `bt-build: fix round …` / `bt-build: update round …` (a round started for a head, read only by [the fix-round test](#the-fix-round-test)), and `bt-build: Review <B|Low> unavailable …` (a Review B or Low review that couldn't be had; see [Reviewers](#reviewers), "A missing review", "Rebuilding it in a new session", for how it is rebuilt). Review A's rebuild reads only the first group and the `sent back` line for Review A; it never reads a `Review B` or `Review Low` line. A `sent back` line is the send-back record for all three review kinds, told apart by the review name in it (`Review A`, `Review B`, `Low review`): [Resuming a send-back](#resuming-a-send-back) rebuilds it, and a record for one review is never read as another's.

**Rebuild it** at the start of each session, before the first Review A dispatch for any open `kind:code` PR in the plan, and whenever you've lost track of one. Use only these reads, as [If you lost the list](#record-the-threads-as-you-dispatch) does: `gh pr view <pr> --repo <owner/repo> --json headRefOid,comments`, and `t3_thread_list` on Hammer (with its `environmentId` when Hammer is linked) and on this machine, passing `settled: false` and following `cursor` until the last page. For the PR's current head:
- a comment whose first line starts with `Review A (Grok Bot), head <that sha>`: posted, done, except that [the blocker bar](#the-blocker-bar) may still send it back once: when there's no `sent back` line for Review A on that head yet, check the newest such review's blockers as that section says, and when there is one, resume it as [Resuming a send-back](#resuming-a-send-back) says;
- the newest comment for that head whose first line starts with `bt-build: Review A` (an `attempt`, `unavailable` or `retry by Bob` record) decides, and the newest record wins, so a `retry by Bob` after an older `unavailable` is read as the retry:
  - it starts `bt-build: Review A unavailable for head <that sha>`: final. If that head has no choice made yet, the session that wrote the comment ended before it, and you make the choice now: see [Resuming after an `unavailable` record](#resuming-after-an-unavailable-record);
  - it is `retry by Bob`: one `bob` attempt is allowed;
  - otherwise (it is an `attempt`, or there is no record) count the comments whose first line starts with `bt-build: Review A attempt` for that head: none means dispatch the first, `1` alone means one retry is still allowed, `2` or `bob` means final once that task has finished. A `bob` attempt whose newest line still says `task pending` has no task id to wait on: it has finished unless the next bullet finds a running thread created after that line;
- a subagent thread titled `Review A (Grok Bot) PR #<pr>` (with or without ` (round N)`) that isn't settled and is still running is an unfinished attempt: dispatch nothing for the PR while it runs. Its finish may not wake this session, so if nothing else will, tell Bob once per head, as for CI above. This title is also how the rebuild finds a task dispatched just before a session ended, since the attempt comment can only be posted after `delegate_task` returns; so keep the title exactly as plan-run sets it.

An attempt line with no posted Review A and no running thread is an attempt that finished without posting. Read `task_status` on the task id in the attempt comment first, and carry on from what it says as [When a Review A task finishes](#when-a-review-a-task-finishes) does: a `round_cap` or `stale_head` there is terminal and spends no retry. Use "no result" as the error only when `task_status` gives none. For a `bob` attempt still at `task pending` there is no id to read: the error is "dispatch not confirmed" (the session ended before `delegate_task` returned, so a `bob` attempt that never started can't be told from one that finished without posting), and the head is final, as for any finished `bob` attempt. Bias to Bob over a second request: he can ask for another retry.

**No duplicate Review A.** Right before each Review A dispatch:
1. Run `gh pr view <pr> --repo <owner/repo> --json headRefOid,comments`. If `headRefOid` isn't the head you're dispatching for, dispatch nothing: the newer head gets its own turn.
2. Dispatch nothing if any comment's first line starts with `Review A (Grok Bot), head <that full sha>`, if a Review A task for that head hasn't finished (your dispatch record, or a running thread found by the rebuild), or if that head's Review A is final (the record, or a PR comment whose first line starts with `bt-build: Review A unavailable`, says so). [Bob's retry](#bobs-retry) is the one exception to "final". The [send-back](#the-send-back) is the one exception to "already posted": dispatch it even though a Review A comment for that head is there, but only if no `bt-build: blocker bar: Review A head <that sha>: sent back` comment is. "Final" here means a head with no Review A comment and no more attempts allowed. A head whose Review A has posted is never final for the send-back, even after a retry (attempt `2` or `bob`) that posted it: the attempt count and the send-back are separate.
3. Otherwise dispatch, record the task id against the head, and post the `bt-build: Review A attempt` comment before you end your turn, so the next wake-up or session sees it. For a `bob` attempt, first post `bt-build: Review A attempt bob for head <full sha>, task pending`, then dispatch, then post the line again with `task <task id>` (the newest line wins). Once the pending line is up, the head's newest record is an `attempt`, not `retry by Bob`, so no later rebuild allows a second `bob` attempt, even if this session ends before the dispatch returns.

**A dispatch that fails.** If the Review A `delegate_task` call itself fails (Hammer offline or unreachable, the call refused, no task id returned), no task will ever finish, so don't wait for one: treat it as a terminal error, post no attempt comment after the failure, and take [When Review A can't be had](#when-review-a-cant-be-had) with the `delegate_task` error. A `bob` attempt's `task pending` line is already up: leave it. It then means an attempt that never started, and the `unavailable` comment you post next is newer, so that one decides. plan-run's "Dispatching Review A on Hammer" says to tell Bob; that message is the one below.

### When a Review A task finishes

Read its result with `task_status` and record the outcome against the head:
- **Posted** (`posted` or `already_posted`, or a comment whose first line starts with `Review A (Grok Bot), head <that sha>` is on the PR): done; [the blocker bar](#the-blocker-bar) reads its blockers. For a send-back task, `already_posted` with no new Review A comment since the `sent back` line means it didn't post.
- **A send-back task that didn't post** (any error, including `round_cap`): no retry; take the send-back's `needs-owner` path ([The send-back](#the-send-back), step 3).
- **A terminal error:** `round_cap`, `stale_head`, or Hammer offline or without `ask-grok`. That head's Review A is final: dispatch no other for it, except [Bob's retry](#bobs-retry). For `stale_head`, the PR has a newer head, which gets its own turn; nothing else to do (no `unavailable` comment).
- **Finished without posting for any other reason** (a second `timeout` inside the task, another error, no result): after attempt `1`, dispatch **one** retry (attempt `2`) for that head, through the duplicate check above. After attempt `2` or `bob`, that head's Review A is final.

### When Review A can't be had

For the current head (a terminal error other than `stale_head`, a failed dispatch (above), or the retry also failed): post `bt-build: Review A unavailable for head <full sha>: <error>` and tell Bob once per head: "Review A for PR #<pr>, head <sha>, can't be had: <error from the task result or the delegate_task call>." Then **wait for that head's Review B** to post (or for its retry to finish, as plan-run says: every review posted or its retry finished) before choosing; if it's still running, its finish wakes you. Then:
- If the head has other findings (Review B blockers or failing checks), start the fix round with them as usual; the new head gets its own Review A once its CI is green. If this head is round 3, plan-run's `needs-owner` applies instead of a fix round: add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: Review A unavailable for head <full sha>: needs-owner: round 3 has findings and no Review A. Bob decides how to finish it.`, with the findings listed below that first line, and `unwatch_pull_request`. That first line is the record that the choice was made, so a new session reads "Made" ([below](#resuming-after-an-unavailable-record)) even if Bob removes the label.
- If it has none (CI green and Review B approved that head), don't mark it `plan:ready` and don't start a round: add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: Review A unavailable for head <full sha>: needs-owner: Bob decides whether to merge without it or ask for a retry.`, and `unwatch_pull_request`.
- If Review B couldn't be had either ([Reviewers](#reviewers), "A missing review": its retry also finished without posting), take the `needs-owner` path and name both in the comment.

### Resuming after an `unavailable` record

The `unavailable` comment is posted before the wait for Review B, so a session can end between it and the choice above, and the PR would stay `plan:in-progress` with nothing to wake it. A new session that rebuilds the record and finds `bt-build: Review A unavailable for head <sha>` as the head's newest Review A record (the head is still the PR's current head) checks whether the choice was made:
- **Made** if any of these holds: the PR or the issue has `needs-owner`; a comment whose first line starts with `bt-build: Review A unavailable for head <sha>: needs-owner:` is **newer than the newest Review A `unavailable` comment for that head that isn't a `needs-owner` one** (a comment whose first line starts `bt-build: Review A unavailable for head <sha>`; Review B and Low `unavailable` comments don't count here, they have their own test. An older `needs-owner` one belongs to an earlier `unavailable`, before a retry by Bob, and is stale); or a fix round for the PR is running ([the fix-round test](#the-fix-round-test)). Nothing more to do.
- **Not made** (none holds): run the choice now, from "then **wait for that head's Review B**" in [When Review A can't be had](#when-review-a-cant-be-had): read CI and Review B for this head and take the fix round or the `needs-owner` path. **Don't post a second `unavailable` comment and don't repeat the message to Bob**: the record already exists. The `needs-owner` comment you post then is itself an `unavailable`-prefixed record, so the head stays final.

A head whose Review B or Low review is unavailable has the same gap: see [Reviewers](#reviewers), "A missing review", "Rebuilding it in a new session".

### The fix-round test

A thread's title doesn't say whether it is a fix round. plan-run sends a fix round to the author's own thread with `t3_thread_send` when it can, so the original developer thread may be a fix round or may only be the author still finishing its first head, and how plan-run titles threads isn't this file's to rely on. So the coordinator records each round it starts on the PR, and the test reads that record, never a title (titles only rule reviewers out). This adds to plan-run step 5's fix-round and update-round bullets.

- **The record.** Right **before** you start a fix or update round for a head (the `t3_thread_send` or the `delegate_task`), post a comment whose first line is `bt-build: fix round for head <full sha>, thread <thread id | new>` (`update round` for an update round): the thread's id when you send to a thread you already have, `new` for a new `delegate_task`. Posting it before the dispatch means a session that ends mid-dispatch still leaves it. When a `new` dispatch returns, post the line again with the child's thread id, before you end your turn. It is a record like the others, read only by its first line, and the newest one for a head wins. An update you run yourself with `gh pr update-branch` dispatches no thread and posts no record ([Update rounds for behind PRs](#update-rounds-for-behind-prs)).
- **The reads.** The test reads `t3_thread_list` on Hammer, on this machine and on the PR's build machine (the `for <machine>` in the issue's claim), with the `environmentId` of each linked one, passing `settled: false` and following `cursor` until the last page. A round runs on the author's machine and thread ids are unique across machines, so the record names no environment. Make them for every PR the test runs on, whatever its kind. A `kind:config` or `kind:art` PR has no Review A rebuild, so when this wake hasn't read the thread lists yet, read them now; never answer "not running" without them.
- **The test.** A fix round for the PR is running when the PR's current head has such a record and its thread is running in those reads: for `thread <id>`, that thread is running; for `thread new`, a running subagent thread tied to the PR (as [If you lost the list](#record-the-threads-as-you-dispatch) ties them) has a `createdAt` after the record and isn't titled as a reviewer (`Review A (Grok Bot) PR #<pr>`, `Review B PR #<pr>` or `Review Low PR #<pr>`, with or without ` (round N)`). A reviewer thread is never named in the record, and the author's first thread was created before it, so neither is taken for a fix round.
- **A record with no running thread**: the round finished without pushing a new head, died, or was never dispatched because the session ended first. It isn't running, so the test says no and the caller runs its choice again.
- **A PR from before the record.** A PR opened before PR #796 merged (2026-12-02T00:26:58Z) may have a fix round that posted no record. If such a PR has no fix-round or update-round record for any head, make the reads once before you start a fix round on it, and in the test: a running subagent thread tied to the PR that isn't titled as a reviewer counts as its fix round. Its finish may not wake this session, so if nothing else will, tell Bob once per head, as for CI above. No such thread: not running. If that thread never finishes, Bob is the exit: once he stops it, the reads no longer show it running and the caller runs its choice.

Used by [Resuming after an `unavailable` record](#resuming-after-an-unavailable-record), [Reviewers](#reviewers) ("Rebuilding it in a new session") and [Resuming a send-back](#resuming-a-send-back).

### Bob's retry

The one exception to "final": when Bob asks for a Review A retry for a head (in this thread or as a PR comment), post `bt-build: Review A retry by Bob for head <full sha>`, remove `needs-owner` if the PR has it (Bob may have already), put the issue back to `plan:in-progress`, `watch_pull_request`, and dispatch one `bob` attempt through the duplicate check, posting its `task pending` attempt line before the dispatch (step 3). If it finishes without posting, the head is final again with no automatic retry; take the can't-be-had path once more. Nothing else clears a final head.

### The Review A task brief

plan-run's ("Dispatching Review A on Hammer"), with three additions:
- In round 2 or 3, when no earlier head of this PR has a Review A (no `Review A (Grok Bot), head <sha>` comment for any earlier head, whether those heads were red or their Review A was unavailable): "No earlier head had a Review A, so review the whole PR, as in round 1 (docs/review-a.md, "Rounds 2 and 3")."
- After the first paragraph: "Review A checks the change against the design, as docs/review-a.md in the repo says: the brief, the eval rows, and the DEC, card and PRD ids the issue cites. CI for this head is green."
- In the older-foundry fallback, the request text also says: "Follow docs/review-a.md at the PR head. Earlier open findings from Review B, which you don't repeat: <paste them, or none>." `ask-grok review` sends docs/review-a.md and both reviews' earlier findings itself once bpaksi/foundry#71 lands.

## Reviewers

Review B and Low reviews run on **Claude Sonnet 5.5** (Bob, 2026-12-01), in place of the Gemini 4 Neon reviewers of 2026-11-30. Everything else about them is plan-run's ("Dispatching a reviewer"): the brief, one reviewer per head, the retry, and the fix-check in rounds 2 and 3. Implementation children, fix rounds and the Review A task stay on Claude too.

**Why not Neon.** Neon reviewers stopped for Bob's approval on every command. A `delegate_task` child inherits the coordinator's runtime mode (`auto`); Antigravity has no `auto` mode (only `approval-required`, `auto-accept-edits` and `full-access`), so a Neon child falls back to asking. Hammer's Foundry allowlist covers Claude only, and T3 refuses a child mode broader than its parent's (`runtime_mode_escalation_denied`), so the coordinator can't give Neon `full-access` either.

**What brings Neon back.** An Antigravity allowlist on Hammer (foundry repo, Bob), or a coordinator thread that itself runs at `full-access`. Until Bob says one of those is in place, never dispatch a reviewer on Antigravity.

**Dispatching.** Build the `delegate_task` call exactly as plan-run's "Dispatching a reviewer" does, with `target.driverKind: "claudeAgent"` and `target.model: "claude-sonnet-5-5"`. Keep every other field plan-run sets: `role`, `mode`, `isolation`, the title, and on a linked machine `target.environmentId` and `target.projectId`. If that call fails on a linked machine, try this machine once, as plan-run says, still on Sonnet. If Sonnet 5.5 isn't offered (`orchestrator_capabilities`), say so in the start report and use plan-run's default Claude reviewer.

**The brief.** plan-run's reviewer brief as written, with these changes:
- Its header line stays plan-run's: `Review B (Claude on <machine>), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>` (or `Low review (Claude on <machine>), …`).
- **The "can it break" focus.** Replace "Check it against the issue's "Done when" list and AGENTS.md. Look for correctness bugs, missing tests for changed behavior, scope creep, and placeholder art, voice or dialogue the PR doesn't list under Follow-ups." with:

  ```text
  Your question is: can it break? Read REVIEW.md and attack the change:
  bugs and wrong logic; races and ordering (two devices, a late or repeated
  message, a reconnect); the restore and Continue paths (a saved session
  reloaded mid-step, a page refresh, a server restart); error handling under
  decision 0003 (research/decisions/0003-error-logging.md: no error eaten,
  hidden, or kept from the person whose action caused it); tower safety
  (AGENTS.md "Tower safety"); and tests that can't fail. Also flag placeholder
  art, voice or dialogue the PR doesn't list under Follow-ups.
  <SCOPE LINE>
  ```

  `<SCOPE LINE>` is one of these, never both:
  - **Review B** (`kind:code`): "Review A (Grok) checks the design match (the brief, eval rows and design ids) and CI runs the build and tests, so don't spend this review on "Done when" conformance or on re-running checks."
  - **Low review** (`kind:config`, `kind:art`): "No Review A runs on this kind, so also check the issue's "Done when" list. CI runs the build and tests, so don't re-run checks."
- **The blocker bar.** Replace "Use REQUEST_CHANGES only for problems that must be fixed before merge." with:

  ```text
  A finding blocks (REQUEST_CHANGES) only if it gives all three:
  1. one reason from docs/sdlc.md §4, "What earns REQUEST_CHANGES": a
     regression against `main`; a `Done when` item that is not met, or not
     proven by a test that can fail; a broken standing rule (tower safety,
     privacy, D7-style message rules, unknown shown as zero, an error eaten,
     hidden or not shown to the person whose action caused it, in code the PR
     adds or changes); a change outside `Touches` or an unflagged dependency
     change;
  2. a file and line at the PR head;
  3. a concrete failure case: the input, state or step, and what goes wrong.
  Write each blocker as `- [<reason>] <file>:<line>: <failure case>` under a
  `Blockers:` heading (`Blockers: none` if there are none). Anything else goes
  under `Non-blocking:` (nits at most 5) or `Follow-ups:`. Use REQUEST_CHANGES
  only when the Blockers list isn't empty. Your verdict line is final: the
  coordinator never reads REQUEST_CHANGES as APPROVE. If none of your blockers
  gives all three, it sends the review back to you once to restate or drop
  them, and then to Bob.
  ```
- **Rounds 2 and 3.** For a Review B only (a Low review has no Review A), in the fix-check paragraph, after "Earlier findings: <paste them>.", add: "Review A's open findings on the last reviewed head, which Review A re-checks and you don't repeat: <paste them, or none>." Paste the reviewer's own earlier findings as before.

**A missing review.** A Claude reviewer on Hammer runs under its allowlist, so a review that hasn't posted is a slow or failed reviewer, not one waiting on Bob. Don't call `task_status` on a running child (plan-run forbids it); go by its result when it finishes.
- **Still running.** When you're woken for a PR and that head's CI has finished and every other review it needs has posted (a red head gets no Review A), but its Review B or Low review comment hasn't (read the PR's comments with `gh pr view <pr> --json comments`), the reviewer is still working. Dispatch nothing for it; its finish wakes you.
- **Finished without posting.** plan-run's retry applies: send one more reviewer for that head and wait for it. (A [send-back](#the-send-back) task that finishes without posting isn't this retry: it takes the send-back's own `needs-owner` path.) If the retry also finishes without posting, don't send a third: that head's review is final without a comment. Post `bt-build: Review <B|Low> unavailable for head <full sha>: <the task results>` on the PR (the record that this head is final, so a new session sends no third), and tell Bob once per head: "Review <B|Low> for PR #<pr>, head <sha>, couldn't be had: <the task results>." Then wait until CI for that head has finished and every other review it needs has either posted or is final. A Review A that is still running or retrying is neither: wait for it (its finish wakes you), as [When Review A can't be had](#when-review-a-cant-be-had) waits for Review B. A Review A with a `bt-build: Review A unavailable` record for the head is final. Then:
  - If the head has findings (Review A blockers that meet [the blocker bar](#the-blocker-bar), or failing checks), start the fix round with them, as "Fix rounds don't wait for it" says below. The new head gets its own review. If this head is round 3, plan-run's `needs-owner` applies instead of a fix round: add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: Review <B|Low> unavailable for head <full sha>: needs-owner: round 3 has findings and no Review <B|Low>. Bob decides how to finish it.`, with the findings listed below that first line, and `unwatch_pull_request`. That first line makes the comment the record that the choice was made, so if Bob removes the label, a new session still reads "Made" and doesn't run the choice again. Review A blockers that miss the bar are handled as [the blocker bar](#the-blocker-bar) says, not as findings here.
  - If it has none, don't mark it `plan:ready` and don't start a round: add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: Review <B|Low> unavailable for head <full sha>: needs-owner: Bob decides whether to merge without it or ask for another review.`, and `unwatch_pull_request`. Without this the PR would stay `plan:in-progress`, hold a cap slot, and nothing would wake the coordinator. If Review A is unavailable for the same head too, post one `needs-owner` comment naming both, as [When Review A can't be had](#when-review-a-cant-be-had) says.
- **Rebuilding it in a new session.** At the start of each session, on each wake for an open PR, and right before any Review B or Low dispatch (first reviewer, retry, or plan-run's "dispatch a fresh one"), read the PR's comments with `gh pr view <pr> --repo <owner/repo> --json headRefOid,comments` and look for a comment whose **first line** starts with `bt-build: Review <B|Low> unavailable for head <current head sha>`. It is a record like Review A's ([the attempt record](#review-a-after-green-ci)), read only by its first line. When it's there, that head's review is final: **dispatch no reviewer of that kind for that head**, whatever plan-run says, so a new session never sends a third. Then check whether the choice above was made:
  - **Made** if any of these holds: the PR or the issue has `needs-owner`; a comment whose first line starts `bt-build: Review <B|Low> unavailable for head <that sha>: needs-owner:` is newer than the newest `unavailable` comment for that head **of the same review kind** that isn't a `needs-owner` one (for Review B, a comment whose first line starts `bt-build: Review B unavailable for head <that sha>`; for a Low review, `bt-build: Review Low unavailable for head <that sha>`; Review A's `unavailable` comments never count here); or a fix round for the PR is running ([the fix-round test](#the-fix-round-test), with the `t3_thread_list` reads it names; a Low-review PR has no Review A rebuild that makes them, so make them here, for Review B and Low PRs alike, before you judge "Not made"). Nothing more to do.
  - **Not made** (the session that posted the record ended before `needs-owner` or the fix round was applied): run the choice now, from "Then wait until CI for that head has finished" above, reading CI and the other review for this head. **Don't post a second `unavailable` comment and don't repeat the message to Bob**: the record already exists. The `needs-owner` comment you post then is itself an `unavailable`-prefixed record, so the head stays final.
- **Fix rounds don't wait for it.** If that head has findings (from Review A or a failing CI), start the fix round with them and say the review hadn't posted. When the fix round pushes a new head, cancel the old head's reviewer with `task_cancel`, since its head is out of date, and dispatch a new one for the new head. If a review for the old head posts anyway, carry its findings that still apply to the new head into the next fix round, and count it toward nothing else.
- A head is never `plan:ready` without its Review B or Low review approving that head.

**Never ready before its review.** Never tell Bob a reviewed PR is ready, or list it as waiting to merge, before its required review (Review A and Review B for `kind:code`, the Low review for `kind:config` and `kind:art`) has posted and approved its current head. Until then, report it as waiting on that review, by name. This holds in every report: the start and end reports, a wake-up's report, and a list of PRs.

## Update rounds for behind PRs

plan-run's update-round bullet covers a PR that is `CONFLICTING`. This adds the PR that is only **behind** `main`. Branch protection needs an up-to-date branch, and the merge-policy workflow's auto-merge doesn't update one (docs/sdlc.md, "Auto-merge"), so a behind PR that would merge by itself sits there until someone updates it.

- **When.** In the same check as plan-run's update round (after any plan PR merges, and on each wake for a PR you own), read `gh pr view <pr> --repo <owner/repo> --json mergeable,mergeStateStatus,labels,headRefOid`. A PR is behind when `mergeStateStatus` is `BEHIND` and `mergeable` isn't `CONFLICTING`; a conflicting one gets plan-run's update round, never this.
- **Which.** Only PRs that would merge without Bob: `merge:auto`, and `merge:trial` while the trial is on (`MERGE_TRIAL_END` set and not past, AGENTS.md "Auto-merge trial"). Leave `merge:bob` PRs, and `merge:trial` PRs while the trial is off or over, for Bob: he merges them and updates them when he does, so updating them early only costs a re-review. Update a PR only when it is otherwise ready (CI green and every review its kind needs APPROVE on the current head), so each update costs at most one more review of each kind.
- **How.** Run `gh pr update-branch <pr> --repo <owner/repo>` yourself. It merges `main` into the PR branch on GitHub (a merge, never a rebase), so no thread is dispatched: post no `bt-build: update round` record, since [the fix-round test](#the-fix-round-test) reads that record to find a running thread and this round has none. It finishes in the call; nothing is left running to resume. If it fails because the merge conflicts, it's plan-run's update round, sent to the author with its record as usual. Any other failure: tell Bob the PR and the error, and don't retry it.
- **One at a time**, with or without reviews, since every merge puts the others behind again and each update re-runs CI: update the oldest ready one, and the next once that one merges, closes, or can't merge without a fix round, its author's update round or Bob (`REQUEST_CHANGES`, red CI, a conflict, a failed update, `needs-owner`). Waiting for the new head's CI and reviews isn't a reason to move on. Update the next one in the same wake you see it.

**The new head loses head-pinned approvals.** A review counts only on the head it names, and the classifier reads the reviews on the current head (`scripts/merge-policy.mjs`). So the update's head drops:
- a `merge:trial` PR to `merge:bob`, since the trial needs Review A and Review B APPROVE on the head;
- a draft-art `merge:auto` PR to `merge:bob`, since draft art is auto only with an approving Low review on the head;
- nothing else: a `merge:auto` PR with no review (docs, tests, design, pack text) stays auto, and GitHub merges it once `check` is green on the new head. Its issue keeps `plan:ready` unless CI goes red, and it needs no new closeout: [At the merge](#at-the-merge) handles the different head.

The merge-policy label job turns auto-merge off when the tier drops, and back on when a review comment brings it back to auto or trial.

**The coordinator re-dispatches those reviews for the new head.** Otherwise the PR stays `merge:bob` and waits for Bob for no reason. For these PRs (the first two above), treat the new head as plan-run's update round does: the issue goes back from `plan:ready` to `plan:in-progress`, and the reviews go out as fix-checks on the change since the last reviewed head, which is only the merge of `main`. A `kind:code` trial PR gets Review A after the new head's CI is green ([Review A after green CI](#review-a-after-green-ci)) and Review B at once ([Reviewers](#reviewers)); an art PR gets its Low review at once, and never Grok. Cancel any reviewer still running for the old head. Every rule on reviews holds for the new head as for any other: the duplicate check, the attempt records, the one retry, and the `unavailable` path.

**Not a round.** A head that only merges `main` doesn't count as a review round (AGENTS.md), so it keeps the round number of the last reviewed head, and a round-3 PR can still be updated. Findings its reviews raise go into a fix round as usual, which is the next round; at round 3 they make it `needs-owner` as plan-run says. When the new head is green and approved, run the closeout again ([A new head after `plan:ready`](#a-new-head-after-planready)).

## The blocker bar

Both reviews hold every blocker to the same bar ([docs/review-a.md](../../../docs/review-a.md#the-blocker-bar) for Review A, [the brief](#reviewers) for Review B and Low): one reason from [docs/sdlc.md](../../../docs/sdlc.md) §4, "What earns `REQUEST_CHANGES`", a file and line, and a concrete failure case. This adds to plan-run step 5's "Findings from Review A, Review B or a Low review" bullet and to its rule that a `REQUEST_CHANGES` verdict is findings.

**The verdict line is the reviewer's** (Bob, 2026-12-01, #735). A review counts as approved only when its own first line says `verdict APPROVE` for the current head, as plan-run and AGENTS.md say and `scripts/merge-policy.mjs` reads. The coordinator never counts a `REQUEST_CHANGES` review as APPROVE, whatever its blockers look like. A weak blocker goes back to the reviewer who wrote it instead.

When a review on the current head says `REQUEST_CHANGES`, check each of its blockers before you gather the head's findings:
- **Meets the bar** (all three): a finding for the fix round, as plan-run says.
- **Misses any of the three** (a weak blocker): not a finding for the fix round. Post one PR comment per review listing them: `bt-build: blocker bar: <Review A | Review B | Low review> head <full sha>: weak blocker: <short finding> (no <reason | file:line | failure case>)`, one line per finding, and handle them by the case below. The comment's first line is a record like the others: if one for that review and head is already on the PR, post none (a new session re-checks a review it already checked).

Then, once every review the head needs has posted (or its retry has finished, as plan-run says):
- **Some blockers meet the bar, or the head has other findings** (another review's bar-meeting blockers, failing checks): start the fix round with the bar-meeting findings only. Send no send-back for this head, since a fix round replaces it anyway. In the next head's request to the same reviewer (its fix-check, or Review A's round 2 or 3 task), paste the weak blockers under "Earlier blockers that missed the bar: restate each with a docs/sdlc.md §4 reason, a file:line at this head and a failure case, or drop it." That is their one send-back **for the old head**, and the request is where it is made: the coordinator posts no `sent back` line for it, since the old head is gone. A new session finds the weak blockers in the previous head's `bt-build: blocker bar: <review> head <old sha>: weak blocker:` comments, so paste them from there. A weak blocker the reviewer drops or doesn't restate is a follow-up for the closeout. The new head's own review is held to the bar fresh, see [A next head's send-back](#a-next-heads-send-back). If this head is round 3, plan-run's `needs-owner` applies as usual; list the weak blockers in the comment for Bob.
- **None of a review's blockers meets the bar, and the head has no other findings:** send that review back **once** to the same reviewer for the same head, as [The send-back](#the-send-back) says. Don't mark the PR `plan:ready` and don't start a fix round while it runs.

In rounds 2 and 3, each reviewer's request carries the other reviewer's open findings on the last reviewed head, so neither repeats them: Review B's in the Review A task ([above](#review-a-after-green-ci)), Review A's in the Review B brief ([Reviewers](#reviewers)). A finding both reviews raise goes into the fix round once. A weak blocker isn't an open finding for this purpose; it goes only to the reviewer that wrote it.

### The send-back

A send-back is a new reviewer task for the **same head**, for the same reviewer: a new Review A task for Review A, or a new Review B or Low reviewer on Claude Sonnet ([Reviewers](#reviewers)) for those. It isn't a round (the head doesn't change), and it's separate from the head's reviewer retry: the retry is for a reviewer that finished **without** posting, the send-back for one that posted weak blockers. Each review gets at most one send-back per head. For Review A it is a second Grok request for one head, the one exception to AGENTS.md's "one request per PR head" until AGENTS.md says so (that line is forgekit-synced, so Bob changes it upstream); if `ask-grok` refuses it, that is a send-back that didn't post, below. If the send-back's `delegate_task` call itself fails, try it once more (on this machine, for a linked one, as plan-run says); if that fails too, take the `needs-owner` path in step 3.

1. Post `bt-build: blocker bar: <Review A | Review B | Low review> head <full sha>: sent back to restate or drop, task pending` **before** you call `delegate_task`, so a session that ends mid-dispatch still leaves the record. When the call returns, post the same line again with `task <task id>` in place of `task pending`, before you end your turn (the newest `sent back` line wins). A new session reads these lines to know the send-back was used (for Review A, it also counts as that head's `restate` attempt in [the attempt record](#review-a-after-green-ci)). If the dispatch fails twice, the `needs-owner` path below takes it from here.
2. The task is the reviewer's normal one (plan-run's reviewer brief with [Reviewers](#reviewers)' changes, or [the Review A task brief](#the-review-a-task-brief)) for the same head, with this paragraph added:

   ```text
   This is a send-back for head <full sha>. Your review of this head
   (<comment URL>) said REQUEST_CHANGES, but none of its blockers gave all
   three parts of the blocker bar. Its blockers were:
   <paste each weak blocker, with what it lacked: reason, file:line or failure case>
   Restate each one with a docs/sdlc.md §4 reason, a file and line at this head,
   and a concrete failure case, or drop it (move it to Non-blocking or
   Follow-ups). Then post a new review of this head with the usual header line,
   naming the same reviewer as the earlier review: <the who of that review>.
   Its verdict is yours: APPROVE if no blocker is left, REQUEST_CHANGES if one is.
   ```

   `<the who of that review>` is the `<who>` from the header of the review being sent back, R1 in [Resuming a send-back](#resuming-a-send-back) (`Grok Bot` for Review A, for example `Claude on Hammer` for Review B or Low), copied as it is, even when the send-back runs on another machine. [Resuming a send-back](#resuming-a-send-back) finds the send-back's review by that name.
3. When the new review posts, it replaces the earlier one for that head (the newest review of that kind under R1's `<who>` for the head counts, as in [Resuming a send-back](#resuming-a-send-back)):
   - **`APPROVE`:** that review is approved for this head. Carry the dropped blockers as follow-ups (the closeout files them).
   - **`REQUEST_CHANGES` with at least one blocker that meets the bar:** start the fix round with the bar-meeting ones, as above.
   - **`REQUEST_CHANGES` with still no blocker that meets the bar**, or the send-back task **finished without posting:** don't send it back again. Add `needs-owner` to the PR and the issue, remove `plan:in-progress`, comment `bt-build: blocker bar: <review> head <full sha>: needs-owner: REQUEST_CHANGES with no blocker that meets the bar after one send-back. Bob decides whether to merge over it, fix it, or ask for another review.`, `unwatch_pull_request`, and tell Bob with the review's link.

### Resuming a send-back

A send-back is dispatched and then waited for, so a session can end with the task running, or with a task that died without posting, and the PR would stay `plan:in-progress` with nothing to wake it. The record is the `sent back` comment of step 1, for all three review kinds, read by its first line only ([the attempt record](#review-a-after-green-ci)). For Review B and Low this is the send-back's rebuild; their `unavailable` record has its own ([Reviewers](#reviewers), "A missing review", "Rebuilding it in a new session"). Review A's attempt count never reads it.

At the start of each session and on each wake for an open PR, for the PR's current head and each review kind (`Review A`, `Review B`, `Low review`) whose newest `bt-build: blocker bar: <review> head <that sha>: sent back` comment exists, take the first case that holds. R1 is the review the send-back is for: the earliest review of that kind for that head written by a reviewer the coordinator dispatched (Grok Bot for Review A; for Review B and Low, a `<who>` that names a coding agent, such as `Claude on Hammer`, never Bob). Count only comments whose `authorAssociation` is `OWNER`, `MEMBER` or `COLLABORATOR`, as `scripts/merge-policy.mjs` does, so a stranger's look-alike header is never read; someone with that access signing as a coding agent is an accepted risk, since the classifier would count that line too. The send-back's reviewer is "the reviewer" below, and R1 names it: the `<who>` in R1's header (AGENTS.md's `Review B (<who>), head …`). The reviewer's review comments are the ones whose first line starts with its full header for that head: `Review A (Grok Bot), head <that sha>`, `Review B (<R1's who>), head <that sha>` or `Low review (<R1's who>), head <that sha>`. A review of the same kind that names someone else, such as Bob's own `Low review (Bob), head …`, isn't the reviewer's and none of the cases below reads it. That is safe because the only reviews that name R1's `<who>` for the head are ones the coordinator dispatched for it: plan-run's retry runs only when the first reviewer didn't post, so R1 is either the first reviewer's or the retry's, and the send-back's brief repeats R1's `<who>` (step 2 of [the send-back](#the-send-back)). For Review A the kind is enough: only Grok Bot writes a `Review A (` header. A send-back whose review names another `<who>` anyway (one sent before the brief said to repeat it, from another machine) isn't found by case 2; with its `sent back` comment on the head it ends in case 4's `needs-owner`, the safe side, not in a second send-back. **Every case below compares against R1** (the weak review that caused the send-back), never against a `sent back` comment's own time. A `sent back` line can be posted late (a recovery, below) or twice (`task pending`, then `task <id>`), but R1 exists before the send-back does, so it is the one anchor that is always earlier than the send-back's review and thread.
1. **Already decided:** the PR or the issue has `needs-owner` or `plan:ready`, a comment whose first line starts with `bt-build: blocker bar: <review> head <that sha>: needs-owner:` is newer than R1, or a fix round for the PR is running ([the fix-round test](#the-fix-round-test)). Nothing more to do.
2. **It posted:** the reviewer has a review comment for that head newer than R1. Take step 3 of [the send-back](#the-send-back) on the **newest** one (approved, a fix round, or `needs-owner`). Never send it back again. A review of the same kind by someone else, such as Bob's own `Low review (Bob)`, doesn't count here: it isn't the send-back's review, so it neither approves nor stops the send-back. It is Bob's (or that reviewer's) to act on, and Bob merges as he sees fit.
3. **It's running:** a subagent thread for the reviewer (`Review A (Grok Bot) PR #<pr>`, `Review B PR #<pr>` or `Review Low PR #<pr>`, with or without ` (round N)`) that isn't settled, is still running, and whose `createdAt` is after R1. Titles carry no head sha, so match by title plus R1: an older head's reviewer, and this head's own first reviewer or its retry, started before R1 posted and are not the send-back. Dispatch nothing, and don't start the fix round: its finish wakes this session, and if nothing else will, tell Bob once per head, as for CI above.
4. **It didn't post:** none of the above. Read `task_status` on the task id in the `sent back` comment for the error (use "no result" only when it gives none; for `task pending` or `task unknown` there is no id to read, so the error is "dispatch not confirmed": the session ended before `delegate_task` returned, and a finished thread may be settled and out of the listing, so a send-back that never started can't be told from one that finished without posting), and take step 3's `needs-owner` path with it. Don't send it back again and don't dispatch a retry: a send-back that finishes without posting has no retry. Bias to Bob over a second request.

**A send-back with no `sent back` comment** (a session that ended before step 1's first line, or a PR from before this rule). A finished send-back thread may be settled and out of the listing, so read the review comments first. When R1 is `REQUEST_CHANGES` with no blocker that meets the bar, and no `sent back` comment is on the head:
- **The reviewer has a later review** (two or more of its reviews for the head, counted by R1's `<who>` as above, so another reviewer's review of the same kind isn't counted): the send-back already happened. Post `bt-build: blocker bar: <review> head <that sha>: sent back to restate or drop, task unknown`, then take the cases above. They compare against R1, not against this new line, so case 2 decides on the newest review.
- **No later review, and the listing shows a reviewer thread for that review created after R1:** it was dispatched and not yet recorded. Post the same line with that thread's id as the task, and the cases above decide: case 3 if it's still running, case 4 if it finished without posting.
- **Neither:** the send-back was never dispatched, so [the blocker bar](#the-blocker-bar) dispatches it as usual.

Walk, record lost and the send-back's task finished while the session was gone: (a) it posted `APPROVE`: two reviews, R1 weak, so the line is posted, case 2 finds the second review newer than R1, and step 3 approves it; (b) it posted `REQUEST_CHANGES` with a bar-meeting blocker: the same, and step 3 starts the fix round; (c) it posted another weak `REQUEST_CHANGES`: the same, and step 3 goes to `needs-owner`; (d) it's still running: one review, a thread created after R1, so the line is posted with that thread's id and case 3 waits for it. Never dispatch a second one in (a) to (d).

A `sent back` comment for an older head is history, not a record for the current head. A head the send-back never reached (no `sent back` comment, no second review, no such thread) takes [the blocker bar](#the-blocker-bar) as usual.

### A next head's send-back

When a head's weak blockers were carried into the next head's request ([the blocker bar](#the-blocker-bar), first case), that was the old head's one send-back. The new head is a new head: its reviews get the bar fresh, and **each review can get its own send-back for it**, under the same rules as any head. If the reviewer posts weak blockers again on the new head, whether new ones or the carried ones restated without a reason, file:line or failure case, and no other review has findings, send that review back once for that head. A second weak `REQUEST_CHANGES` on the same head goes to `needs-owner`, as step 3 says. This can't loop: every send-back sits inside a head, and a fix round that makes a new head is a round, so [round 3](#the-blocker-bar) still ends in plan-run's `needs-owner`.

### A send-back when the head is replaced

A send-back task is a reviewer for one head. If a new head arrives while it runs (a fix or update round, or a push by Bob), cancel it with `task_cancel`, as for any reviewer of an out-of-date head ([Reviewers](#reviewers), "Fix rounds don't wait for it"), and dispatch the new head's review as usual. If its review posts anyway, the weak blockers it restates are carried into the next fix round only if they meet the bar and still apply; everything else counts toward nothing. The old head's `sent back` comment stays as history.

## Finding provenance

The two-week reviewer verdict (#706) needs to know what each reviewer adds, so every PR's Round log records each finding with who found it and what became of it, and `pnpm review:score` counts them over merged PRs. The table is the one in [.github/pull_request_template.md](../../../.github/pull_request_template.md):

```text
| Round | Head | Finding | Found by | Outcome | Tests added |
```

One row per finding. `Found by` names every source that raised it: `A`, `B`, `Low`, `CI`, `verifier` or `Bob`, comma-separated (`A, B` when both reviews raised it). `Outcome` is `fixed`, `dismissed: not a bug` or `follow-up` (`follow-up #<issue>` once filed). A round with no findings has one row with `—` in Finding, Found by and Outcome. In `pnpm review:score`, a finding counts toward its reviewer's "Found by nobody else" only when it is `fixed` or `follow-up`; a `dismissed: not a bug` finding shows in the Dismissed column instead (Bob, #751).

This adds to plan-run step 5's fix-round message ("to update the PR body's Test evidence and Round log").

**In every fix-round message**, send this with the findings:

```text
In the PR body's Round log, add one row per finding you were sent, in the
template's table: | Round | Head | Finding | Found by | Outcome | Tests added |.
Round and Head are the round and head the finding was raised on. Found by
names every source that raised it: A, B, Low, CI, verifier or Bob,
comma-separated ("A, B" when both reviews raised it). Outcome is fixed,
dismissed: not a bug (say why in Finding), or follow-up. One row for each
finding, even when one commit fixes several. If the PR body still has the old
"Findings fixed (reviewer)" table, replace it with the new one and carry its
rows across.
```

Tag each finding you paste with its source (`[A]`, `[B]`, `[Low]`, `[CI]`, `[verifier]`, `[Bob]`), and a finding both reviews raised once, with both tags, so the author can fill `Found by` without guessing. A weak blocker ([the blocker bar](#the-blocker-bar)) isn't sent to the fix round; it goes back to its reviewer, and if the reviewer drops it, the closeout files it as a follow-up. Don't add a row for it.

**Before the next review.** When a fix round finishes with a new head, read the PR body (`gh pr view <pr> --json body`) before you dispatch any reviewer for that head. Check that the Round log has a row for every finding you sent that round, each with `Found by` and `Outcome` filled (`dismissed: not a bug` counts as filled). If any is missing, send the author one short message naming the missing findings and dispatch the reviewers once the body is filled; a body edit makes no new head and no new round. If it's still missing after that message, dispatch anyway and say so in your report.

## Closeout at `plan:ready`

Bob can merge days after a PR is ready, and plan-run does its closeout only after the merge, so follow-ups and stale worktrees waited on the next coordinator session (8 PRs merged 2026-11-24/25, #621–#636, were only reconciled on 2026-11-30). In Bloodtower the closeout runs when the PR becomes ready instead.

This overrides these parts of plan-run step 5 ("When a watched PR changes"):
- **"After a merge" item 1, the "Done when" ticks**, and **item 2, "Filing follow-ups"**: done at `plan:ready`.
- **"After a merge" item 3, "Clean up"**: done at `plan:ready`; at the merge it only re-checks.
- **The "Green, mergeable … approved" bullet**: it gains the closeout below.
- **The "Closed without merging" bullet**: it also removes `plan:ready`, closes the follow-ups filed from the PR, and adds `plan:blocked` so the issue isn't dispatched again until Bob says so.
- **The fix-round and update-round messages**: they also say the worktree may have been removed (step 3 below).
- **"Reconcile first"**: it also catches a `plan:ready` PR that closed without merging between sessions ([below](#closed-without-merging)).

Everything else in "After a merge" stays at the merge: closing the issue, removing its `plan:*` labels, `unwatch_pull_request`, the `plan-run: done in PR #<pr>` comment, the remote-branch note, and the `plan-run: after merge` comment that "Reconcile first" looks for.

### When you swap `plan:in-progress` for `plan:ready`

Swap only once every required review has approved the current head ([Never ready before its review](#reviewers)). Do this without asking, right after the swap and before you tell Bob the PR is ready:

1. **File the follow-ups.** Collect them from the four sources "After a merge" item 2 names: the PR body's `## Follow-ups`; each review's `Follow-ups:` list and any finding the Round log shows as neither fixed nor `dismissed: not a bug` (a dismissed finding is settled, not a follow-up); the `## Not verified` items someone can actually do; and the "Done when" boxes step 2 leaves unticked. Drop what an open plan issue already covers, and file the rest the same way: PLAN-FORMAT.md format, grouped by kind and area, labelled, in this plan's milestone. Two additions for a follow-up filed before the merge:
   - Its What to build starts with the line `From PR #<pr>, pending merge.` That line is how the later steps find the issues filed from a PR.
   - Its `Depends on:` line includes the plan issue (`#<n>`, the one the PR closes), so plan.py holds it as waiting until the PR merges and closes `#<n>`. Otherwise a follow-up whose `Touches` doesn't overlap the PR is dispatchable at once and would build on `origin/main` without the PR's code.
2. **Tick the "Done when" boxes** the PR meets on this head (its Test evidence, the approved reviews), as "After a merge" item 1 says. Leave a box unticked if the PR doesn't show it, or if only the merge can show it, and file it as a follow-up in step 1.
3. **Clean up** on the machine that built the PR, with "After a merge" item 3's tests unchanged: remove the child's worktree under `<home>/.plan-worktrees/<repo>/<name>` only if it's clean and fully pushed, then delete the local `plan/<n>-…` branch (and the `t3/*` branch the child started on) only if no worktree has it checked out and its tip equals the PR's `headRefOid`. Leave anything that fails a test and name it in the comment. On a linked machine, use a short `delegate_task` there (no isolation, the repo's project). Leave T3's own worktrees and the remote branch alone. Removing these is safe while the PR is open: the worktree path comes from the branch name, so a later fix or update round recreates it from the remote branch (plan-run's "Fix round" row, `git worktree add <W> -B <pr-branch> origin/<pr-branch>`).
4. **Comment on the PR:** `bt-build: closeout ready: head <full headRefOid>, follow-ups <#a, #b | none>, cleaned <what was removed | nothing>`, plus anything left for Bob. The head is what "At the merge" compares against.

Run it again each time the PR comes back to `plan:ready` on a new head (step 1 then files only what's new; see below).

### A fix or update round after the closeout

A fix round (from Bob's review or a late finding) or an update round can follow the closeout. plan-run continues the author's own thread with `t3_thread_send` when it can, and that thread last saw its worktree in place. So whenever the closeout's step 3 removed the worktree or branch, add to the fix-round or update-round message:

```text
The coordinator removed your worktree <W> and local branch <pr-branch> when
the PR was marked ready. Before anything else run `git fetch origin`. If <W>
doesn't exist, recreate it with `git worktree add <W> -B <pr-branch>
origin/<pr-branch>`, cd into it and work there. If it exists, cd into it, stop
and report if `git status --porcelain --untracked-files=no` isn't empty, and
otherwise run `git switch <pr-branch>`, then `git merge --ff-only
origin/<pr-branch>`.
```

`<W>` is the literal path from step 3. This is plan-run's "Fix round" row written out, so a fresh `delegate_task` round that already follows that row needs nothing extra. On a T3-isolated round (worktree isolation on this machine), say instead: "Your local branch may be gone; `gh pr checkout <pr>` restores it from the remote."

### A new head after `plan:ready`

The new head sends the PR back to `plan:in-progress` as plan-run says, except a no-review PR you only [updated](#update-rounds-for-behind-prs). When the new head is pushed, collect its follow-ups again from the same four sources as step 1 (the PR body's `## Follow-ups`; review `Follow-ups:` lists and unfixed findings, including reviews of the new head; doable `## Not verified` items; and the plan issue's "Done when" boxes the PR no longer shows). Compare them with the open issues whose body says `From PR #<pr>, pending merge`:
- an item with no issue: file one as in step 1;
- an issue whose item the new head dropped or did: close it with `gh issue close <n> --comment "PR #<pr> head <sha> no longer needs this."`.

Leave the ticks on the original issue as they are until the next closeout re-checks them. When the head is green and approved again, run the closeout again; its comment names the new head.

### At the merge

Run plan-run's "After a merge" with the parts above already done. Before item 2, read the PR's last `bt-build: closeout ready` comment and compare its `head` with the PR's final `headRefOid`:
- **Same head:** items 1 and 2 are done. File only follow-ups posted since the comment (a late review comment).
- **Different head** (a later head was pushed and merged without a new closeout), **or no closeout comment** (it was ready before this override, or the coordinator lost track): run items 1 and 2 in full as plan-run says, on the final head. Drop what the earlier closeout already filed, and close any of its `pending merge` issues the final head no longer needs, as in "A new head after `plan:ready`".

Item 3 always runs, since a later round may have recreated the worktree. Then post the `plan-run: after merge` comment, which "Reconcile first" needs either way. Its follow-ups list names the issues filed at `plan:ready` and any added since. [The after-merge task](#the-after-merge-task) does the issue close-out, item 3 (unless the PR was built on a linked machine) and this comment, behind the [duplicate-comment guard](#one-coordinator-per-plan), and settles the PR's threads.

### Closed without merging

As well as plan-run's "Closed without merging" bullet:
- Remove `plan:ready` from the plan issue too (plan-run only removes `plan:in-progress`). Otherwise plan.py keeps it as awaiting merge and holds every overlapping issue.
- Close every open issue whose body says `From PR #<pr>, pending merge`, each with `gh issue close <n> --comment "PR #<pr> closed without merging, so this follow-up is dropped. Reopen it if the work comes back."`.
- Untick the "Done when" boxes the closeout ticked on the plan issue, since nothing merged.
- **Keep it out of dispatch until Bob says so.** plan-run's bullet says not to dispatch the issue again unless Bob says so. But once `plan:in-progress` and `plan:ready` are off, the issue is plain open with no `plan:*` label, and plan.py's `status_of` reports that as `ready`, so the next pass would put it in `dispatch`. A comment alone doesn't change that. So add `plan:blocked` to the plan issue (plan.py reports it as `blocked-on-owner` and never dispatches it) and comment: `PR #<pr> closed without merging. plan:blocked until Bob says whether to build this again: remove plan:blocked to let plan-run dispatch it, or close the issue to drop it.` Only Bob removes that label, as plan-run's "Only Bob … resolves `plan:blocked`" says.
- Name the closed issues, and the plan issue now `plan:blocked`, in your report.

**Between sessions.** In plan-run's "Reconcile first", after its step 4, also check every open plan issue that still has `plan:ready`:
1. Run `gh pr list --state closed --limit 50 --json number,state,closedAt,closingIssuesReferences` once, and keep each PR with `state` `CLOSED` (not `MERGED`) that closes one of those issues. `closedAt` is there for [reconcile-only](#ownership)'s 6-hour check, so it needs no `gh pr view` per PR.
2. Run `gh pr list --state open --limit 100 --json number,closingIssuesReferences` once. An issue can have an earlier closed PR and a newer open one. **Skip any issue that an open PR still closes**: it's that open PR's issue now, and the closed one changes nothing (leave its labels, ticks and follow-ups as they are).
3. For each issue left, run the steps above, including `plan:blocked` and its comment. An issue can have more than one closed-unmerged PR in the list. Close the `From PR #<pr>, pending merge` follow-ups of **each** of them, using that PR's number in the close comment. Do the issue-level steps (remove `plan:ready`, untick the boxes, `plan:blocked`) once, and write the `plan:blocked` comment once naming only the closed PRs this pass handled (`PR #<a> and #<b> closed without merging. …`): the newest closed PR, plus any older one that still had an open `pending merge` follow-up. Leave out an older closed PR from an earlier pass (Bob unblocked the issue, a rebuilt PR closed again) whose follow-ups were already closed, even though it is still in the 50-PR list. Report each PR and the issue in reconcile's list.

## Reconcile only

`bt-build --reconcile-only` is a safety net for merges and closes that no coordinator saw: a PR Bob merged while no session was watching it, or a coordinator that stopped before its after-merge task posted. A daily Haiku task on Hammer runs it ([below](#the-daily-task)). Bob or a coordinator can also run it by hand.

It runs plan-run's "Reconcile first" with this file's reconcile additions, then stops. It skips [Intake](#intake) (nothing to ask), "Read the plan" beyond reconcile's own `plan.py --full`, and everything after: **no dispatch** (no issues, fix or update rounds, reviewers, after-merge tasks or cleanup tasks), **no claim comments**, no `watch_pull_request` or `unwatch_pull_request`, and no questions to Bob. Everything it changes, it changes itself, in this thread.

### Ownership

A reconcile-only run has its own thread id and never owns an issue: it doesn't claim one, and it never posts a `plan-run: claimed by` comment. It acts for the issue's owner (the coordinator named in the newest claim), only where that owner has visibly left the PR alone:

- **Leave a fresh one to its owner.** Read the current time once with `date -u +%Y-%m-%dT%H:%M:%SZ` and skip a PR that merged or closed less than 6 hours before it (`mergedAt`, or `closedAt` for a closed one, which the between-sessions list already has). If any of an issue's closed-unmerged PRs closed less than 6 hours ago, leave the whole issue for its owner. Its owner's wake-up and after-merge task normally finish within minutes. Report it under `left for owner`, as the issue with its PRs and `owner <owner id>`.
- **Leave one whose owner is still live.** If the newest claim names a coordinator, find its thread. The claim's `for <machine>` names the build machine, not the coordinator's, so look everywhere: `t3_thread_read` with that id on this machine, then, if it isn't found, `t3_environment_links` and `t3_thread_read` with each linked machine's `environmentId`. The owner is **live** if its thread exists on any machine and isn't settled or archived, whatever it's doing: running, idle, or waiting on a PR watch. Skip the PR and report it under `left for owner`, as the issue with its PRs and `owner <owner id>`, the same as the 6-hour rule above.
  - Go on only if the thread is settled or archived, or no machine has it.
  - A linked machine that's offline or refuses the read counts as not having it. Name that machine in the report's `for Bob`. If its coordinator comes back and runs its own after-merge, the duplicate-comment guard stops it, since this run's comment is already there.
  - No claim at all: go on, and write `no claim` as the owner.
- **The duplicate-comment guard still applies**, and the run reads the PR's and the issue's comments again right before its first change for that PR: if a comment starting `plan-run: after merge` is there by then, change nothing for it and report `already handled`.
- There is no "claimed by another coordinator" stop here, since every claim is another coordinator's. That stop is for a live coordinator meeting a rival one; this run has already checked that the owner isn't live.

Its comments name it, so the owner can tell: the after-merge comment is `plan-run: after merge (reconcile-only <this thread id>, for <owner id | no claim>): follow-ups …, cleaned …`. It still starts with `plan-run: after merge`, so the guard and "Reconcile first" see it as handled.

### What it does

For each merged PR in the plan that has no `plan-run: after merge` comment and passes the ownership checks, do the after-merge work in-line, as [Reconcile first](#the-after-merge-task) above says, never as an async task. Each write below happens once, in the step that names it:

1. **Follow-ups and ticks.** Compare the last `bt-build: closeout ready` comment's head with the PR's `headRefOid`, as [At the merge](#at-the-merge) says.
   - Same head: file only follow-ups posted since that comment.
   - Different head or no closeout comment: from plan-run's "After a merge" item 1, only tick the "Done when" boxes. Then run item 2 in full (file the follow-ups), and close any `pending merge` follow-up the final head no longer needs. Item 1's other parts (the still-open comment, the labels, the `plan-run: done` comment) are step 2's, and its `unwatch_pull_request` doesn't apply: this run watches nothing.
2. **The issue**, as the after-merge brief's step 3, in every case: if it's still open, comment "PR #<pr> merged." and report that it needs closing; remove each `plan:*` label it still has; comment `plan-run: done in PR #<pr>, merged head <sha>`.
3. **Cleanup on this machine**, as the brief's step 4, with its tests unchanged. Worktrees and branches on another machine are left alone: this run starts no task there. Name them in the after-merge comment for Bob or the next coordinator.
4. **The after-merge comment** on the PR, in the form above.
5. **Settle the PR's threads**: rebuild the list with `t3_thread_list` as [If you lost the list](#record-the-threads-as-you-dispatch) says (on this machine and each linked one), and settle each with `t3_thread_organize`, action `settle`. Never settle a coordinator or other top-level thread, or this run's own thread.

Then the rest of reconcile: plan-run's step 4 (stray `plan:*` labels on closed issues, except an issue whose PR this run left for its owner, skipped for a refused command or put under `for Bob`: leave its labels as they are), the [between-sessions](#closed-without-merging) check for `plan:ready` PRs closed without merging (with the same ownership checks, skipping any issue an open PR still closes, adding `plan:blocked` and its comment so the issue waits for Bob, and settling the PR's threads afterwards), and plan-run's step 5, the asset check, filing any uncovered groups.

**Commands.** A scheduled run has no one to approve a command, so use only these, one per call, with `--repo <owner/repo>` on every `gh` command: `date -u +%Y-%m-%dT%H:%M:%SZ`, `python3 .claude/skills/plan-run/plan.py --full`, `gh pr list`, `gh pr view`, `gh issue view`, `gh issue list`, `gh issue edit`, `gh issue comment`, `gh issue close`, `gh issue create`, `gh pr comment`, `git worktree list`, `git -C <W> status --porcelain`, `git -C <W> log @{u}..`, `git rev-parse <branch>`, `git worktree remove <W>`, `git branch -D <branch>`. No `gh api`, no pipes, `&&`, `;`, `cat` or heredocs. Write comment and issue bodies with the Write tool to files outside the checkout and pass them with `--body-file`. If a command is refused or stops for approval, don't work around it: skip that PR's remaining steps and name the command in the report.

**When it stops.** If anything would need a decision (a `needs-owner` PR, an issue that contradicts itself, a claim comment with no coordinator id it can make out), change nothing for that PR and put it in the report under `for Bob`. Never dispatch to get past it.

### The report

End with exactly one line:

```text
bt-build reconcile-only <YYYY-MM-DD>: reconciled <PR #a, #b | none>; issues filed <#c, #d | none>; threads settled <n>; closed unmerged <PR #e | none>; left for owner <issue #g (PR #f, #h, owner <owner id>) | none>; for Bob <short note | none>
```

`left for owner` names each issue left to its owner with every PR of it this run skipped, since the 6-hour rule leaves the whole issue, not one PR. Inside the parentheses the PRs and `owner <owner id>` are separated by `, `; two issues are separated by `, ` too (`issue #g (…), issue #i (…)`). Only the fields themselves are separated by `;`.

When every list is empty and nothing was settled, end with `bt-build reconcile-only <YYYY-MM-DD>: nothing to do` instead.

### The daily task

Bob or a coordinator creates it once (this file doesn't create it). `schedule_task` has no model or thread field, so the model comes from the thread the call is made in, which `bindToCurrentThread` binds the task to. Make the call only from a top-level thread running **on Hammer, in the bloodtower project**, never from Anvil or another machine:

1. Open that thread on Hammer, and in it set Haiku: `t3_thread_configure` with `modelSelection: {"model": "claude-haiku-5-5"}` (the Claude provider; take the exact `instanceId` from `orchestrator_capabilities`).
2. From the same thread, call:

```json
schedule_task({
  "title": "Daily reconcile (bt-build --reconcile-only)",
  "prompt": "/bt-build --reconcile-only",
  "schedule": { "type": "fixed_time", "timeOfDay": "06:00" },
  "bindToCurrentThread": true,
  "freshSession": true,
  "enabled": true
})
```

`fixed_time` with no `weekdays` runs every day; 06:00 is Hammer's local time, before Bob's day starts. `bindToCurrentThread` keeps every run in that Haiku thread, so the reports collect in one place, and `freshSession` starts each run with an empty context. Don't add `projectId` or `environmentId`: the bound thread already fixes the machine and project. Check with `t3_thread_configure` (no `modelSelection`) that the thread still reads `claude-haiku-5-5`, and report the next run time the tool returns.

## Report

When you start: the batch, the machine for each issue, the cap, and any skipped issues with the reason. When the batch ends: plan-run's final report, plus the issues now ready for the next `bt-build`.
