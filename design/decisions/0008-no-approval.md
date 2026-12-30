# 0008 — No approval step for media
Date: 2026-12-29 · Status: accepted

## Context
Every new take, redo and Tower cue was a `draft` that only Bob could approve to `final` in ArtDesign (DEC-384), and a release refused drafts. Bob's actual loop is: build in ArtDesign, prove it by play testing, comment on beats, repeat. Approval added a second pass over work that play testing already judges.

## Decision
Bob, 2026-12-29: remove approval entirely (DEC-1053).

- Packs hold no approval status. Nothing writes `status`. The pack format still accepts it on older packs and ignores it.
- A release refuses what is missing or broken, never something because nobody approved it.
- ArtDesign's states are **missing** and **ready**.
- `redo` and `rejects` stay: they are how a take is sent back.
- A paid request still needs a yes. **Publish** is still Bob's button.

## Consequences
- Whatever is on a pack's `main` is what the game plays. A mistake is found by playing, and undone with a new take or a new commit.
- A dev compile marks a piece with no file `missing: true`; a beat that reaches one shows as unfinished, and the landing page falls back to the legacy intro movie.
- The pack check's "new media with no status" guard and its `--since` comparison are gone. `--since` is accepted and ignored.
- This replaces the approval parts of [0006](0006-beat-timeline-and-media.md) and [0007](0007-living-beats.md).
