import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePrState, recentMergedFilter } from "./bt-build-state.mjs";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);

describe("bt-build-state parsePrState (#927)", () => {
  it("extracts reviews, attempts, round records, closeout, and after-merge status", () => {
    const state = parsePrState(
      [
        { body: `bt-build: Review A attempt 1 for head ${HEAD}, task command` },
        { body: `Review A (Grok Bot), head ${HEAD}, verdict APPROVE\n\nLooks good.` },
        { body: `Review B (Claude on Hammer), head ${HEAD}, verdict APPROVE` },
        { body: `bt-build: fix round for head ${HEAD}, thread t-123` },
        { body: `bt-build: closeout ready: head ${HEAD}, follow-ups none, cleaned nothing` },
        { body: `plan-run: after merge: follow-ups none` },
        { body: `## Eval table\nHead SHA: ${HEAD}\n| EV-01 | pass | ok |` },
      ],
      HEAD,
    );

    assert.deepEqual(state.reviews, {
      "Review A": { who: "Grok Bot", verdict: "APPROVE" },
      "Review B": { who: "Claude on Hammer", verdict: "APPROVE" },
    });
    assert.equal(state.reviewA.posted, true);
    assert.equal(state.reviewA.canDispatch, false);
    assert.deepEqual(state.roundRecord, { kind: "fix", thread: "t-123" });
    assert.equal(state.closeoutMatchesHead, true);
    assert.equal(state.afterMergePosted, true);
    assert.equal(state.evalTableCount, 1);
  });

  it("ignores quoted record lines that are not the first line and tracks retry_by_bob", () => {
    const state = parsePrState(
      [
        { body: `Note:\nbt-build: Review A attempt 1 for head ${HEAD}, task fake` },
        { body: `bt-build: Review A attempt 1 for head ${HEAD}, task t1` },
        { body: `bt-build: Review A unavailable for head ${HEAD}: timeout` },
        { body: `bt-build: Review A retry by Bob for head ${HEAD}` },
        { body: `bt-build: closeout ready: head ${OLD}, follow-ups none` },
      ],
      HEAD,
    );

    assert.equal(state.reviewA.attempts.length, 1);
    assert.equal(state.reviewA.latestRecord?.type, "retry_by_bob");
    assert.equal(state.reviewA.canDispatch, true);
    assert.equal(state.closeoutMatchesHead, false);
    assert.equal(state.closeoutHead, OLD);
  });
});

describe("bt-build-state recentMergedFilter (#917/#927)", () => {
  it("formats merged:>=YYYY-MM-DD relative to now", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    assert.equal(recentMergedFilter(7, now), "merged:>=2026-12-01");
  });

  it("rejects invalid day counts", () => {
    assert.throws(() => recentMergedFilter(0), /invalid days/);
  });
});
