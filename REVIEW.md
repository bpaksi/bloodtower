# Review guide

These are the passes a Bloodtower reviewer runs: Review B and Low reviews by a non-author coding agent (AGENTS.md, "Who does what"), and the `adversary-bugs` instructions a reviewer may follow. A reviewer runs them against this file, the app's `spec.md` and the issue or plan step the PR implements, and then attacks the change further. Every "Important" here is a finding that earns `REQUEST_CHANGES`. A reviewer reads and reports. It never edits or pushes.

Which PRs get which review, what a round is, and the merge rule are AGENTS.md's (Agentic SDLC, "Rules"); `plan-run` (or `bt-build`) runs them for `Plan:` milestone PRs, and [docs/sdlc.md](docs/sdlc.md) §4 has the Bloodtower detail.

## Passes, in order

1. **Bugs.** Wrong logic, unhandled errors, races, leaked resources (sockets, timers, processes), and tests that cannot fail.
2. **Physical-action safety** (tower apps). Each of these is Important:
   - a path from the UI to the tower that bypasses the command executor
   - a message type or parameter that can carry raw bytes to the tower
   - a physical action that runs automatically: on connect, on reconnect, on restore, or as a retry
   - mechanics available before calibration
   - an unknown or stale value shown as current, or as zero
3. **Spec and plan compliance.** The diff does what the issue or plan step says and no more. Any deviation is recorded in the plan or spec in the same branch. Decision-log entries (D1…) are respected.
4. **Repo rules.** No imports across app folders. Dependencies are exact pins. `ultimatedarktower` and `scripts/pinned-versions.json` are unchanged. No edits under `apps/*/intent/`: check the diff itself, because the hook that guards intent reads shell commands only on a best-effort basis. No secrets.

## What earns REQUEST_CHANGES, and the report

These follow [docs/sdlc.md](docs/sdlc.md) §4, "What earns `REQUEST_CHANGES`". Where an older habit and that section differ, the section wins.

- **Must fix.** Only what §4 lists: a regression against `main`; a `Done when` item not met, or not proven by a test that can fail; a broken standing rule (pass 2 above, privacy, a message-type rule, an unknown shown as zero, an edit to intent, an error eaten or hidden); a change outside the `Touches` or an undeclared dependency change. An "Important" in the passes above is a must-fix finding.
- **Doesn't hold the merge.** Nits (at most 5, most useful first; none in a Low review), spec holes for Bob or Gamewright, and follow-ups under a last heading `Follow-ups:`.
- **Report.** One PR comment whose first line is AGENTS.md's header for the review level, for example `Review B (Claude on Hammer), head <full sha>, verdict <APPROVE|REQUEST_CHANGES>`; `REQUEST_CHANGES` when any must-fix finding is open. Then findings with file, line, what breaks and how to reproduce. [.claude/agents/adversary-bugs.md](.claude/agents/adversary-bugs.md), "Post on the PR", has the full format. Say what was not reviewed, and why.

Older PRs end their reviews with `Blocking: none` or `Blocking: <count>`. That line is retired: Bob merges when CI is green and every review the matrix requires is APPROVE on the same head, for plan PRs and for any other PR.

A finding needs evidence from the code. If something is only a suspicion, say so and label it a question, not a finding.
