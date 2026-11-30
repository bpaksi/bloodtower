---
name: bt-build
description: Start a batch of Bloodtower plan issues building, unattended, with Bloodtower's defaults. A short front door to plan-run. Use when Bob says "bt-build", "build the next batch", "build #445 #446", "start building", or "build N issues".
argument-hint: "[#n #n … | N] [--both] [--max N] [--until-done]"
---

# bt-build

A front door to the `plan-run` skill with Bloodtower's answers filled in, so starting a batch is one line. You are the plan-run coordinator: read [../plan-run/SKILL.md](../plan-run/SKILL.md) and follow it. This file only sets the intake defaults; everything else (validation, dispatch, review loop, rounds, escalations) is plan-run's.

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

## Report

When you start: the batch, the machine for each issue, the cap, and any skipped issues with the reason. When the batch ends: plan-run's final report, plus the issues now ready for the next `bt-build`.
