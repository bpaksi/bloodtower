---
name: bt-build
description: Start a batch of Bloodtower plan issues building, unattended, with Bloodtower's defaults. A short front door to plan-run. Use when Bob says "bt-build", "build the next batch", "build #445 #446", "start building", or "build N issues".
argument-hint: "[#n #n … | N] [--both] [--max N] [--until-done]"
---

# bt-build

A front door to the `plan-run` skill with Bloodtower's answers filled in, so starting a batch is one line. You are the plan-run coordinator: read [../plan-run/SKILL.md](../plan-run/SKILL.md) and follow it. This file sets the intake defaults and two overrides, [Reviewers](#reviewers) and [Closeout at `plan:ready`](#closeout-at-planready); everything else (validation, dispatch, review loop, rounds, escalations) is plan-run's.

## Arguments

| Bob types | Batch |
| --- | --- |
| `bt-build` | Every issue in plan.py's `dispatch` list right now. |
| `bt-build 3` | A batch of 3. Start issues only from plan.py's `dispatch` list, on each pass, until 3 have started. `dispatch` is already cut to the cap and has overlapping issues held out, so never start a ready issue that isn't in it. |
| `bt-build #445 #446` | Those issues only. plan.py has no issue filter: on each pass, start the ones that are in `dispatch` and report the rest with their status (`held_for_overlap`, blocked, hitl, running). A held issue starts on a later pass once it shows up in `dispatch`. |
| `--both` | Balance across Hammer and Anvil. Default: Hammer only. |
| `--max N` | Concurrency cap passed to plan.py as `--max-running N`. Default: 2. |
| `--until-done` | Keep starting newly ready issues until the plan is done. Default: stop after this batch merges or escalates. |

The milestone is the newest open `Plan:` milestone; plan.py picks it.

## Intake

Run plan-run's step 1 (plan.py) first. If it fails, stop as plan-run says.

Then do plan-run's step 0 with these answers already given, and tell Bob them in one short list:

1. Run boundary: from the arguments above.
2. Machines: Hammer only, unless `--both`.
3. Open decisions: run the Gamewright brief check as plan-run says. **Ask Bob only if it, or your own read of the batch's issues and briefs, finds a gap a child would have to guess at.** Put each question against its issue number. If there are none, don't ask: say "no open decisions" and start.
4. Blockers: name any `plan:hitl` issue, sign-in or missing tool in the batch, skip those issues, and start the rest without asking.

So `bt-build` with nothing open to decide asks no questions at all.

## Reviewers

Review B and Low reviews run on **Gemini 4 Neon** through Antigravity (Bob, 2026-11-30), in place of plan-run's Claude reviewer. This overrides plan-run step 2 item 6 ("on Hammer, dispatch Claude Code tasks") for reviewers only. Everything else about them is plan-run's ("Dispatching a reviewer"): the brief, one reviewer per head, the retry, and the fix-check in rounds 2 and 3. Implementation children, fix rounds and the Review A task stay on Claude.

**Choosing the model.** Call `orchestrator_capabilities` once at intake (and with the machine's `environmentId` for a linked machine). Take the provider instance whose `driverKind` is `antigravity` and its model labelled "Gemini 4 Neon" (today `providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`), and use the ids it returns. If no such provider or model is offered, or it says it can't run a child task, say so in the start report and use plan-run's Claude reviewer for the session.

**Dispatching.** Build the `delegate_task` call exactly as plan-run's "Dispatching a reviewer" does, then set `target.providerInstanceId` and `target.model` to the ids above. Keep every other field plan-run sets: `role`, `mode`, `isolation`, the title, and on a linked machine `target.environmentId` and `target.projectId`. If that call fails on a linked machine, try this machine once, as plan-run says, still on Neon.

**The brief.** plan-run's reviewer brief as written, with two changes:
- Its header line is `Review B (Gemini Neon on <machine>), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>` (or `Low review (Gemini Neon on <machine>), …`) and its last line names Neon the same way.
- Add: "You run in Antigravity. Where this brief names Claude Code tools, use the matching tools from GEMINI.md's tool mapping (Read → `read_file`, Write → `write_file`). For Grep, which the mapping doesn't list, use Antigravity's own file search."

**Approval stalls.** Foundry's Hammer allowlist covers Claude only, so a Neon reviewer there may stop for approval on its commands. A stalled child neither finishes nor wakes you, and you can't see the stall directly: `task_status` reports only `workState` and `summary`, and plan-run forbids calling it on a running child, so don't. Go by what's missing instead.
- Say once in the start report that a Neon review may wait on Bob's approval in its own thread.
- **A missing review.** When you're woken for a PR (a CI result, a comment, a review), and that head's CI has finished and every other review it needs has posted, but its Review B or Low review comment hasn't (read the PR's comments with `gh pr view <pr> --json comments`), tell Bob: "Review <B|Low> for PR #<pr>, head <sha>, hasn't posted. It may be waiting for your approval in <reviewer thread link>." Say it once per head. You can't tell a stalled reviewer from a slow one, so don't call it stalled, and don't cancel it or switch it to Claude.
- **Fix rounds don't wait for it.** If that head has findings (from Review A or a failing CI), start the fix round with them and say the Neon review hadn't posted. When the fix round pushes a new head, cancel the old head's reviewer with `task_cancel`, since its head is out of date, and dispatch a new one for the new head. If a review for the old head posts anyway, carry its findings that still apply to the new head into the next fix round, and count it toward nothing else.
- **Nothing to fix.** For a `kind:config` or `kind:art` PR the Low review is the only review, so with green CI there is nothing to start: the PR waits on Bob's approval in the reviewer's thread. Say so in your report.
- A head is never `plan:ready` without its Review B or Low review approving that head.

## Closeout at `plan:ready`

Bob can merge days after a PR is ready, and plan-run does its closeout only after the merge, so follow-ups and stale worktrees waited on the next coordinator session (8 PRs merged 2026-11-24/25, #621–#636, were only reconciled on 2026-11-30). In Bloodtower the closeout runs when the PR becomes ready instead.

This overrides these parts of plan-run step 5 ("When a watched PR changes"):
- **"After a merge" item 1, the "Done when" ticks**, and **item 2, "Filing follow-ups"**: done at `plan:ready`.
- **"After a merge" item 3, "Clean up"**: done at `plan:ready`; at the merge it only re-checks.
- **The "Green, mergeable … approved" bullet**: it gains the closeout below.
- **The "Closed without merging" bullet**: it also closes the follow-ups filed from the PR.

Everything else in "After a merge" stays at the merge: closing the issue, removing its `plan:*` labels, `unwatch_pull_request`, the `plan-run: done in PR #<pr>` comment, the remote-branch note, and the `plan-run: after merge` comment that "Reconcile first" looks for.

### When you swap `plan:in-progress` for `plan:ready`

Do this without asking, right after the swap and before you tell Bob the PR is ready:

1. **File the follow-ups.** Collect them as "After a merge" item 2 says (the PR body's `## Follow-ups`, each review's `Follow-ups:` list and unfixed findings, doable `## Not verified` items, and the "Done when" boxes step 2 leaves unticked), drop what an open plan issue already covers, and file the rest the same way: PLAN-FORMAT.md format, grouped by kind and area, labelled, in this plan's milestone. Each new issue's What to build starts with the line `From PR #<pr>, pending merge.` That line is how the later steps find the issues filed from a PR.
2. **Tick the "Done when" boxes** the PR meets on this head (its Test evidence, the approved reviews), as "After a merge" item 1 says. Leave a box unticked if the PR doesn't show it, or if only the merge can show it, and file it as a follow-up in step 1.
3. **Clean up** on the machine that built the PR, with "After a merge" item 3's tests unchanged: remove the child's worktree under `<home>/.plan-worktrees/<repo>/<name>` only if it's clean and fully pushed, then delete the local `plan/<n>-…` branch (and the `t3/*` branch the child started on) only if no worktree has it checked out and its tip equals the PR's `headRefOid`. Leave anything that fails a test and name it in the comment. On a linked machine, use a short `delegate_task` there (no isolation, the repo's project). Leave T3's own worktrees and the remote branch alone. Removing these is safe while the PR is open: the worktree path comes from the branch name, so a later fix or update round recreates it from the remote branch (plan-run's "Fix round" row, `git worktree add <W> -B <pr-branch> origin/<pr-branch>`).
4. **Comment on the PR:** `bt-build: closeout ready: follow-ups <#a, #b | none>, cleaned <what was removed | nothing>`, plus anything left for Bob.

Run it again each time the PR comes back to `plan:ready` on a new head (step 1 then files only what's new; see below).

### A new head after `plan:ready`

A fix round from Bob's review, or an update round, can push a new head after the closeout; the PR goes back to `plan:in-progress` as plan-run says. When the new head is pushed, read the PR body again and compare its `## Follow-ups` (and any new review `Follow-ups:` lists) with the open issues whose body says `From PR #<pr>, pending merge`:
- an item with no issue: file one as in step 1;
- an issue whose item the new head dropped or did: close it with `gh issue close <n> --comment "PR #<pr> head <sha> no longer needs this."`.

Leave the ticks on the original issue as they are until the next closeout re-checks them. When the head is green and approved again, run the closeout again.

### At the merge

Run plan-run's "After a merge" with the parts above already done. Before item 2, read the PR's last `bt-build: closeout ready` comment. If no later head was pushed after it, file only follow-ups posted since (a late review comment). If there's no closeout comment (it was ready before this override, or the coordinator lost track), run items 1–3 in full as plan-run says. Item 3 still runs, since a later round may have recreated the worktree. Then post the `plan-run: after merge` comment, which "Reconcile first" needs either way. Its follow-ups list names the issues filed at `plan:ready` and any added since.

### Closed without merging

As well as plan-run's "Closed without merging" bullet: close every open issue whose body says `From PR #<pr>, pending merge`, each with `gh issue close <n> --comment "PR #<pr> closed without merging, so this follow-up is dropped. Reopen it if the work comes back."`. Untick the "Done when" boxes the closeout ticked on the plan issue, since nothing merged. Name the closed issues in your report.

## Report

When you start: the batch, the machine for each issue, the cap, and any skipped issues with the reason. When the batch ends: plan-run's final report, plus the issues now ready for the next `bt-build`.
