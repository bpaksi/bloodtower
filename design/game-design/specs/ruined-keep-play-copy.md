# Ruined Keep play-time copy (#1390)

**Draft for Bob.** DEC-1039, DEC-1041 and DEC-1042. Words only. Playback belongs to later code issues. Captions stay at most 120 code points (DEC-576). Never name or count heroes (DEC-834). Never name or hint at the Warden in a line that can appear before The Barrow (DEC-984). Places are named in words (DEC-189). First-move wording stays provisional until #1310.

Players see The Barrow as **The Keep Below** (DEC-1050). These notes keep the old name for the quest `barrow`.

The same lines live as draft captions in the Ruined Keep `pack.json`, and the rumours live in `rumours.detours`.

## Objective ladder

The TV shows one current objective. The iPad hints at the same step.

| Stage | Pack caption | Words |
| --- | --- | --- |
| Hear Tomas | `copy.objective.hear-tomas` | Hear Tomas at the well in Egan's End. |
| Clear the forest road | `copy.objective.muted-forest` | Clear the forest road at Muted Forest. |
| The Keep Below | `copy.objective.barrow` | Enter Inner Kinghills and descend into The Keep Below. |
| The Lock | `copy.objective.lock` | Unlock The Lock at Howling Desert. |
| The Tower | `copy.objective.tower` | Climb the Dark Tower. |

### Side objectives

At most one side objective shows, with its live days remaining: the one with the fewest days left (DEC-1051). Check the Board lists them all.

| Job | Pack caption | Words |
| --- | --- | --- |
| Sunken Grain Cache | `copy.side.grain-cache` | The Sunken Grain Cache at Utar's Barrows. |
| The Shrine | `copy.side.shrine` | The Shrine at Greater Tombstones. |
| The Last Stand | `copy.side.last-stand` | The Last Stand on the Grass Sea. |

### Ultimate Goal

| When | Pack caption | Words |
| --- | --- | --- |
| Before The Barrow | `copy.goal.before-barrow` | Bring Greyford's winter grain home before spring. |
| After The Barrow | `copy.goal.after-barrow` | Stop the Warden and free Greyford's grain. |

## What you know

Check the Board keeps this trail across Continue. Add one bullet when that site is completed. No early Warden clue.

| After | Pack caption | Words |
| --- | --- | --- |
| The Herald | `copy.clue.herald` | The stolen carts held Greyford's winter grain. Raiders wait at Muted Forest. |
| The Ambush | `copy.clue.ambush` | Split wheel-ruts run to Inner Kinghills and to a stash at Utar's Barrows. |
| The Sunken Grain Cache | `copy.clue.grain-cache` | The tally ledger still bears an unbroken seal. Someone pays to hoard the grain. |
| The Barrow | `copy.clue.barrow` | The Warden, the keep's lost lord, serves the Tower. He holds the sealed grain in The Keep Below. |
| The Shrine | `copy.clue.shrine` | The old oath named a guardian. The shard still holds Greyford's dead asleep. |

## Setup copy

Draft for #1310. Setup marks only Egan's End. The other quest markers, Dungeon tokens, Foe tokens and the Adversary token stay beside the Board.

| Slot | Words |
| --- | --- |
| Heroes | Stand the party together on Egan's End (North). |
| Marker | Put 1 quest marker on Egan's End (North). Keep 2 quest markers beside the Board. |
| Pieces beside the Board | Keep the Dungeon tokens, Foe tokens and the Adversary token beside the Board. |
| Done | Done: this game is set |

Lists A and B, the Tower question, and the Done labels stay as in `ruined-keep-setup-words.md` until Bob settles #1310.

## Board-piece prompts

| When | Pack caption | Words |
| --- | --- | --- |
| Finish The Herald | `copy.piece.herald-foe` | Put a Foe token on Muted Forest (North). |
| Chapter 1 clue | `copy.piece.chapter-1-dungeons` | Put a Dungeon token on Inner Kinghills (East) and one on Utar's Barrows (East). |
| Finish The Barrow | `copy.piece.barrow-unlock` | Put quest markers on Greater Tombstones (East) and Howling Desert (South). |
| Finish The Barrow | `copy.piece.barrow-foe` | Put a Foe token on the Grass Sea (West). |
| Finish The Barrow | `copy.piece.barrow-adversary` | Put the Adversary token at the Tower edge. |
| Site finished | `copy.piece.remove-done` | Take the piece off {place}. That job is done. |
| Job expired | `copy.piece.remove-expired` | Take the piece off {place}. The days ran out. |
| First Tower entry | `copy.piece.remove-tower` | Take the piece off {place}. You entered the Tower, and that job is closed. |

## Day countdown and miss penalties

| Slot | Pack caption | Words |
| --- | --- | --- |
| Live window | `copy.timer.days-left` | {days} days left. |
| Last day | `copy.timer.last-day` | Last day. Finish this job before nightfall. |
| Cache missed | `copy.penalty.grain-cache` | The cache is lost. Add 1 skull to Egan's End. |
| Shrine missed | `copy.penalty.shrine` | Whatever lay under the shrine's altar is gone. Add 1 skull to Greater Tombstones. |
| Last Stand missed | `copy.penalty.last-stand` | The sworn guard reinforces the Tower. Drop 1 more skull into it with the night's skulls. |

## Rumours

`rumours.detours` points at an open side job. The Cache line can appear before The Barrow and never names the Warden. The Shrine line is for after The Barrow. The Last Stand line names the Grass Sea.

| Key | Words |
| --- | --- |
| `grain-cache` | A carter mutters that sealed sacks still sit under Utar's Barrows. |
| `shrine` | A pilgrim speaks of a cracked shrine at Greater Tombstones. |
| `last-stand` | Riders say a sworn guard waits on the Grass Sea. Break them if you dare. |
| `fallback` | A stranger leans close, then shakes their head. The roads hold no fresh word. |
