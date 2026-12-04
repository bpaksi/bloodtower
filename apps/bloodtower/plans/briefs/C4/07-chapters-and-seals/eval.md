Keep it a checklist. Strict: a plausible wrong build must fail.

# Evals: C4 / 07-chapters-and-seals — Chapters 2 and 3 in play, the seal break and the seal lines

- Brief: ./plan.md
- Mockup: none
- Done-when: EV-01 … EV-08; survival evals last (EV-08).
- Amended 2026-12-02 (docs cleanup, Bob via Warden): EV-03 adds the chapter-3 order (no glyph or freed-skull picks on the last seal); EV-05 drops *Force it*. Approved by Bob 2026-12-04 (see ./approval.md).
- Amended 2026-12-04 (Bob, via Warden): EV-05's DEC-654 exemption for The Lock is withdrawn. The Lock offers *Turn the Signet* and a no-cost *Walk away* (DEC-654, DEC-674); the quest stays open. Approved by Bob 2026-12-04.

## Checks

### EV-01 — Chapter 2 opens after chapter 1
- Requirement: MEC-033.
- Method: unit
- How: (sim) win chapter 1.
- Pass evidence: chapter 2 card; Brynthia opens.
- Fails if: game ends.

### EV-02 — One seal per chapter win
- Requirement: DEC-303.
- Method: unit
- How: win chapters 1 and 2 with tower.
- Pass evidence: 2 seals broken.
- Fails if: other count.

### EV-03 — Seal line per chapter (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)
- Requirement: Q-C4-10. Chapter 3 is The Warden's Seal and plays live before the Tower (Bob, 2026-11-27, via Warden; DEC-303).
- Method: unit
- How: break the seal after chapters 1, 2 and 3, with the tower.
- Pass evidence: each plays its own key: `seal break ch1, Loremaster`, `seal break ch2, Loremaster`, `seal break ch3, Loremaster`. Chapter 3's break is the live seal break of The Warden's Seal, and Enter the Tower is not offered until that break has played. With `c4_end_after_chapter_3` on, the same break is followed straight by the C4 win scene and the end (C4/08 EV-07); the glyph and boon Reveal and the freed-skull picks do not play, and the Tower is not offered at all.
- Fails if: shared or missing key, chapter 3 is not live, the Tower is offered first, or a glyph Reveal or freed-skull pick shows after the chapter 3 seal.

### EV-04 — No seal without the tower
- Requirement: DEC-306.
- Method: unit
- How: no tower, win chapter 1.
- Pass evidence: no seal, no freed skulls.
- Fails if: seal step.

### EV-05 — The Lock needs the Signet (Amended 2026-11-27, Bob via Warden)
- Requirement: DEC-662, DEC-674. In a split party, only the group holding the Signet can open it.
- Method: unit
- How: (sim) reach The Lock without, then with, the Signet. Then two groups on the space: group A holds the Signet, group B does not.
- Pass evidence: without the Signet *Turn the Signet* is `enabled: false` with the reason `[COPY: needs the Warden's Signet]`; with it, The Lock is done. Group B's *Turn the Signet* stays disabled with that reason; group A's is enabled. The Lock offers exactly two options, *Turn the Signet* and *Walk away* (`walk-away`, label "Walk away"; Bob, 2026-12-04, via Warden). *Walk away* has no need, so it is enabled for every group, costs nothing, and leaves The Lock open: it is not in `done` and the group can take it again with the Signet (the leave effect #650 builds for Fall back, DEC-838). *Force it* is dropped (Bob, 2026-12-02, via Warden; DEC-674), and `packs/test/pack.yaml` has no `force-it` option.
- Fails if: The Lock opens without the Signet, group B can open it, no reason is given, a *Force it* option is offered, *Walk away* is missing or disabled, *Walk away* costs anything, or it finishes The Lock.
- Note: the reason text `[COPY: needs the Warden's Signet]` is the script's `needs the Warden's Signet` line. The Lock is not exempt from DEC-654's "at least one option with no need" line: *Walk away* is its need-free option (Bob, 2026-12-04, via Warden; DEC-654, DEC-674). With two options it also meets DEC-692's 2 to 3 minimum. Build order: this eval depends on #650's leave effect. Until that effect exists there is no safe encoding on main that leaves The Lock open: the only pack effect kinds are gold, item, flag and battle, and `runEffects` always finishes the quest after them (`leaveQuest` is a boolean no-op). `packs/test/pack.yaml` keeps a placeholder flag so the scene meets DEC-692; that flag still completes the quest today, like Fall back. #650 replaces it. Do not ship Walk away as a finish.

### EV-06 — Chapter 3 plays
- Requirement: DEC-662.
- Method: unit
- How: (sim) fixed seed; win chapter 2.
- Pass evidence: chapter 3 opens with the whole board; quests The Lock and The Last Stand are live; both done wins the chapter.
- Fails if: chapter 3 missing a quest, or won early.

### EV-07 — The boon applies, then the freed skulls
- Requirement: DEC-303, Q-C3-17.
- Method: unit
- How: tower; win chapter 1 with a fixture glyph whose boon is +1 move.
- Pass evidence: state shows the boon active (next roll +1) before the first freed-skull prompt; freed skulls = `seals.freed[1]` = 2.
- Fails if: no boon, or skulls before the boon.

## Survival evals (one per survival invariant in plan.md)

### EV-08 — Seal break survives Continue
- Requirement: DEC-675.
- Method: playwright
- How: quit after stamp, before seal; Continue.
- Pass evidence: seal break shows.
- Fails if: skipped.

## Assumptions surfaced

- Picks marked "(Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET)" are drafts; an eval tied to one changes if Bob picks otherwise.

## OPEN questions

- Resolved Q-C4-10 **[Bob taste call]**: Who speaks the seal-break line at each chapter win? Options: (a) the Loremaster, one line per chapter: `[COPY: seal break ch1, Loremaster = "The roads are clear, and a seal breaks like an old oath giving way. Ahead stands the Ruined Keep."]`, `[COPY: seal break ch2, Loremaster = "The Keep gives up its dead, and a second seal cracks. The Tower waits."]`, `[COPY: seal break ch3, Loremaster = "The last stand holds, and the third seal breaks. Only the Warden remains."]`; (b) the Narrator, one shared line "A seal breaks. The tower shudders.". Gamewright pick: (a) (Gamewright pick, approved by Bob 2026-10-31 6:16 PM ET).

> Note (Q-C4-10): the docs use pick (a), the Loremaster per chapter. If Bob picks (b), the Narrator line kept for it is: "A seal breaks. The tower shudders."
