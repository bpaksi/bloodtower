# Complete base beats

Recorded 2026-12-29 from Bob's session with Claude. The work is tracked in the GitHub milestone `Plan: Complete base beats`.

## What a complete base beat is

- It uses the Tower: lights, and a sound when something happens.
- It has parallax (layered pictures; a camera drift alone does not count) and glow.
- Every line of dialogue shows at least a caption. This holds for all beats.

Each beat should push what v1.0 can do. Missing or inconsistent assets are made and tracked as issues.

## Rulings

- Approval (draft and final) is removed entirely. The workflow is: build in ArtDesign, play test, comment on beats, repeat. This is the first piece of work (#1489).
- The landing, TV and intro screens need no Tower cues.
- Moments with no base beat are in scope.
- The 1981 "Classic 8-bit" sounds are not required.
- The Tower's sounds are its built-in ones. Dungeon-type sounds are kept for dungeons.
- When the game drags, the Tower plays an idle sound now and then (#1486).

## Tower sound table

Picked from the sound cards' descriptions, not yet heard on the Tower. Swap any after play testing.

| Moment | Sound |
| --- | --- |
| Village | 15 Tomas (wooden knocks) |
| Citadel | 89 Tower All Glyphs (trumpets) |
| Sanctuary | 18 Zaida (singing bowl) |
| Bazaar | 9 Gleb (coins) |
| Leaving a building | 105 Tower Disconnect |
| Arriving | lights only |
| Arriving in the far north | 101 Tower Idle 2 |
| Dungeon corridor | 56 Dungeon Footsteps |
| Threshold | 10 Grigor |
| Signet | 16 Vasa |
| Leaving a dungeon | 94 Tower Connected |
| Listen: quiet / trap / danger | 100 / 17 / 13 |
| Traps | 109 Rotate Exit |
| Tower door: basement / main / summit | 110 / 109 / 90 |
| Tower stairs | 56 Dungeon Footsteps |
| Battle lost | 97 Tower Gloat 2 |
| Boss appears / falls | the boss's own spawn sound / 88 Quest Complete |
| Chapter opens / closes | 107 Month Started / 106 Month Ended |
| Seal breaks | 112 Tower Seal |
| Finale: approach / choice / ending | 92 / 104 / 88 |

The game already makes a sound for a new day, entering a dungeon, the tower shrine, and battle start and victory. The host leaves that engine sound out when the beat has any Tower clip, lights only included (`leavesOut` in `apps/bloodtower/src/server/core/stageTower.ts`). So #1490 must either put the same sound in each of those timelines or change that rule. A battle hit beat uses lights only.
