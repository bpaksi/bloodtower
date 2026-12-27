# Artdesign design: Quiet Studio

Quiet Studio is the approved design system and information architecture for Artdesign: a calm, dark, game-centric studio. The author picks a game thing (a beat, a character, a place), sees it on a stage and edits it in an inspector.

It is the target for the [Plan: Artdesign Quiet Studio UI](https://github.com/bpaksi/bloodtower/milestone/9) slices, #1046 to #1049. The app's behaviour today is described in [README.md](README.md).

## The beat desk

Approved by Bob on 2026-12-24, for the [Plan: ArtDesign — Beat desk](https://github.com/bpaksi/bloodtower/milestone/25). It replaced the easel of [#1237](https://github.com/bpaksi/bloodtower/issues/1237). The format it edits is [decision 0006](../../design/decisions/0006-beat-timeline-and-media.md).

The approved mockup is [docs/mockups/beat-desk.html](docs/mockups/beat-desk.html). Open it in a browser. Simple shapes stand in for the paintings, because this repository is public. Where the mockup and this text differ, this text wins.

> "A beat is a composite of both layers and time. with transitions between … I see it more like a video editing tool." (Bob, 2026-12-24)

- **A beat is the thing you open.** All beats show in story order, and one opens on the desk.
- **What happens, the style and the dialogue stay in view** on the left, whatever else is open. Dialogue belongs to the story, so it is read here and not rewritten.
- **The middle is the TV.** The picture shows the moment under the playhead, with the timeline below it.
- **The right panel holds one piece.** Edit, Research, Make, Takes and Details act on the chosen picture, movement, line, mouth or sound, never on the whole beat.
- **Every panel is docked and resizes**, by mouse and by keyboard. Nothing floats over the work.
- **A piece no beat plays**, such as a hero's face, gets the same desk without a timeline. The piece fills the middle. Edit is there only for a picture that has been made, to say who talks in it. A sound has none.
- **Every way to a piece leads to the same place.** An old link, a list or the wall opens a piece on the first beat that plays it.
- **One header, the same everywhere:** the way back, the name, what is left to do, Publish, the Tower's state and GameFoundry's.

### The timeline

- **A row shows only when something is on it.** What the story still needs counts: a line with no recording keeps its row and says it is missing. **Add layer** offers the rest, and a second row of ambience or effects.
- **Each row adds its own kind** at the playhead. Pieces move, trim, split and come off, with undo.
- **Transitions sit where two pictures meet**, on the picture row. A cut has a mark to choose too.
- **Movement has its own row and its own time.** It starts out as long as its picture and follows it. A stack shows parallax, and a flat picture says that it moves as one.
- **Mouths fill in by themselves** from the lines and pictures. A mouth shows its four parts: position, mouth pictures, voice and mouth map. Each line says why its mouth moves or stays still.

### Effects you see, and the end

An effect belongs to one picture and has a row under it. It starts as long as its picture. The panel shows only what the kind takes, and **a change shows while the beat plays**: the playhead goes on, and one drag of a slider is one step to undo. A place is a box on the painting, moved by mouse or arrow keys. A mask is a piece of its own, with Make, Takes and approval like any picture, and it is shown in red over its painting. What stands on the ground moves with the ground and says so.

A **foe layer** belongs to one picture too, and is opened from it like a transition (#1435; Bob's ruling 5a on #1405, 2026-12-27). It has no row of its own, because it lasts as long as its picture. The foe is moved on the live TV, so its shadow, its light and the images nearer than it are always seen. Which foe and which room the TV shows is only for looking: it makes no step to undo and is never saved, and a stand-in is called one.

**When it ends** stands on the ruler, where the beat ends: Hold, Loop or Go to, with beats by title. **See the ending** plays the last two seconds and three more. The playhead never leaves the beat.

### Flags from play

What a player flagged in the game stands where the work is done: a number on the beat's card, a mark on the ruler at its moment, and its words in the right panel. **Done** puts it away and it can be brought back. A flag never vanishes without a word: one whose beat is shorter, or gone, or was never known says so.

### The Tower and the TV

**Publish** stands in the header first, with the number of changes that are not on GitHub (#1358). Its panel is a list by the pieces' own names, never of files or commits, and what needs the author stands first: no status, then now final. A piece that changed here and on GitHub is shown twice, side by side, and nothing is published until each has a choice. Git's own words are under Details.

**Tower** stands in the header before GameFoundry, with its state in words. Its panel connects it, sets the TV delay and the volume, and tests the delay. Nothing physical happens without a press there or on Play. Without a Tower, the Tower row says "Skipped: no Tower connected" and the beat plays as before. The Tower has two rows, **Tower lights** and **Tower sounds**, so neither hides the other. A light clip is chosen on an unrolled Tower that also shows what the beat lights at the playhead; a pattern whose movement ArtDesign does not know is named, never invented. A sound is chosen from all of them, with the author's note before an AI's words, and an unknown length reads "Not timed", never zero. **Try it on the Tower** sends one clip at one press. **Full screen**, beside Play, opens the beat alone in its own window: black around it, no controls and no pointer while it plays, and nothing written over the picture.

### Two steps, always the same

Research and Make work alike: **copy the prompt**, run it in T3 or take it to a web page, then **paste what comes back**. The prompt can be read first. A picture made by hand can come and go through a folder of its own instead, and then nothing is pasted back. ArtDesign makes no paid call, and nothing enters the pack until the author uses it.

### Rulings

| Question | Ruling (Bob, 2026-12-24) |
| --- | --- |
| Where do context and style live? | In the pack |
| Should ArtDesign make paid calls itself? | No |
| Must every picture talk? | No, "it should be an option". A still with written words is fine |
| Which transitions? | Cut, crossfade, through black, flash, wipe |
| Are all rows always there? | No, only the ones in use |
| Where do parallax images come from? | A stack of 3 or 4, taken apart from a finished picture by Claude Opus |
| How long does parallax last? | As long as its picture, unless changed |

## The wall

Approved by Bob on 2026-12-23 ([#1237](https://github.com/bpaksi/bloodtower/issues/1237)). Every piece of a pack as its artwork and voices, one step from the list of beats. The studio shell and the editors below are what **Details** opens.

The measure: a solo designer sits down, enters a creative flow and makes a finished piece without thinking like a software engineer.

- **Story order, plain names.** Only a piece that needs the author carries a mark, and the next one leads. The dense list stays one search away.
- **Machine words stay in Details.** IDs, inheritance, compile and raw data are closed until asked for. `e2e/journey.spec.ts` takes an empty beat to approved, with GameFoundry and without it, and fails on an ID, a path, a code or JSON on screen. An error keeps its code after its sentence (decision 0003).
- **No interface colour.** Hue belongs to the art. Status is the one exception, and each state also has its word. The accent stays for focus rings.
- **Sound is a piece too**, with its words or its waveform where the picture would be. Takes play at their own level, because that is what an approval is for. Played equally loud, louder takes are turned down, never up. A take that cannot be measured says so and still plays.
- **GameFoundry has no console.** It appears as references and sounds, where the work needs them. When it stops, the pinned references, the words and every take stay.
- **Say what is true.** A stand-in never reads as finished, a simulated answer is labelled, and a preview says when it differs from what players see.

| Question | Ruling (Bob, 2026-12-23) |
| --- | --- |
| What is the project's reference library for? | Looking only. An item is never copied into a pack or sent to a paid provider |
| Does a story's painting win over the place's own picture in live play? | Yes, on a scene's first arrival. The game change is its own Bloodtower issue |

## Solo workspace

Start with the open pack and its work. Offer Resume only for an existing row, group waiting drafts by owner, and keep the library searchable. The home inspector lists release blockers with a time of check. A local preview can succeed while release still has blockers.

Let the work fill the center. In a narrow window put the stage first. Keep search visible and tuck additional filters behind one disclosure. Draft review uses a stable viewing area, a choice of light and dark backgrounds and one explicit decision per take. Preserve the way back to the story.

Keep failures beside the affected take. Lead with the action that recovers it, and disclose diagnostic codes on demand. Connect external services only after a request for assistance or references.

## Approved mockups

Stitch project [`10481576064631006815`](https://stitch.google.com/projects/10481576064631006815). Its three reference screens:

| Screen | ID | Guides |
| --- | --- | --- |
| Artdesign — Characters & NPCs Studio | `30a6b3b732db4ea29545704d53b0c183` | Characters & NPCs editor (#1047) |
| Artdesign — Locations Studio | `cd6b574ffcc448048428621f7d56d3a4` | Locations, Foes & Bosses, Items & Relics editors (#1048) |
| Artdesign — Beats & Scenes Studio | `c998b3802d6a46f6ac58a87ee7e0c82b` | Beats & Scenes, Audio & Tower editors (#1049) |

The project's fourth item is a generated village painting, not a reference screen.

The token values below come from #1045 and from the project's design system, **Quiet Studio** (`657c28b6afb140669266bdaa4ec8b003`), as [recorded on #1045](https://github.com/bpaksi/bloodtower/issues/1045#issuecomment-7651791049). Where the two differ, #1045 wins. For layout detail this file doesn't give, follow the screens.

## Principles

- **Game first.** The navigation and editors are named after game things, not file kinds.
- **Quiet.** Generous whitespace, hairlines rather than boxes of colour, and one restrained accent. Integrations show as small status pills and contextual actions, not banners.
- **One stage, one inspector, one save.** The thing being edited is always visible in the centre, its fields are in the right inspector, and there is one place to save.

## Tokens

The palette is functional and dark only.

### Surfaces and accent

| Role | Value | Use |
| --- | --- | --- |
| Canvas | `#111214` | App background, the Center Stage and input fields |
| Panel | `#17191C` | Top bar, sidebar, inspector, cards, drawer, menus and modals |
| Hairline | `#272A30`, 1px | Every divider, panel edge and control border |
| Hover border | `#3A3E47` | Secondary button on hover |
| Row hover | `#1F2227` | List and tree rows on hover |
| Accent | `#5E6AD2` | Used sparingly: selection, the active tab, the primary action, focus rings |
| Accent hover | `#6E79DC` | Primary action on hover |
| Accent pressed | `#4E59B8` | Primary action while pressed |
| Selected row | `rgba(94, 106, 210, 0.14)` | With a 2px accent left indicator or accent text |
| Active chip | `rgba(94, 106, 210, 0.12)` | With a 1px accent border |
| Floating shadow | `0 8px 24px rgba(0, 0, 0, 0.45)` | Menus, dropdowns and popovers only |

### Text

| Role | Value | Use |
| --- | --- | --- |
| Primary | `#F2F4F8` | Body text, headings, button labels |
| Secondary | `#9BA1A6` | Secondary labels, ghost and icon buttons |
| Muted | `#686E76` | Disabled text, inactive icons, axis prefixes (`X`, `Y`) |

### Status

Status tones are for status only, never decoration. Each state reads as its tone plus its word, so colour is never the only signal.

| State | Value | Design system token |
| --- | --- | --- |
| `missing`, errors | `#FFB4AB` | `error` |
| `draft` | `#FFB867` | `tertiary` |
| `final`, success | `#4CB782` | None: the design system defines no success colour |

### Typography

`Inter` carries all interface text. `JetBrains Mono` is for coordinates, dimensions, percentages, hex codes and numeric input values, with `font-variant-numeric: tabular-nums` so numbers don't jitter while scrubbing.

| Token | Family | Size / line height | Weight | Letter spacing |
| --- | --- | --- | --- | --- |
| `headline-lg` | Inter | 28px / 36px | 600 | -0.02em |
| `headline-md` | Inter | 22px / 28px | 600 | -0.015em |
| `headline-sm` | Inter | 18px / 24px | 600 | -0.01em |
| `title-md` | Inter | 15px / 20px | 600 | -0.005em |
| `title-sm` | Inter | 13px / 18px | 600 | normal |
| `body-md` | Inter | 14px / 22px | 400 | normal |
| `body-sm` | Inter | 13px / 20px | 400 | normal |
| `label-md` | Inter | 12px / 16px | 500 | 0.01em |
| `label-sm` | Inter | 11px / 14px | 500 | 0.02em |
| `mono-md` | JetBrains Mono | 13px / 18px | 400 | normal |
| `mono-sm` | JetBrains Mono | 11px / 16px | 400 | normal |

### Spacing

Padding and whitespace are generous: give content room instead of packing more onto a screen.

| Token | Value | Use |
| --- | --- | --- |
| `space-xs` | 4px | A label and its input, toolbar icons |
| `space-sm` | 8px | Controls within a group, row side padding |
| `space-md` | 16px | Panel and card padding, button side padding |
| `space-lg` | 24px | Between property groups |
| `space-xl` | 32px | The largest step |
| `gutter` | 16px | Grid gutters in modals, asset browsers and pack settings |
| `margin` | 24px | Outer margins of those grids |

### Corner radii

| Token | Value | Use |
| --- | --- | --- |
| `sm` | 2px | Smallest step |
| `DEFAULT` | 4px | Buttons, inputs, checkboxes, chips |
| `md` | 6px | Intermediate step |
| `lg` | 8px | Cards, inspector groups, floating menus |
| `xl` | 12px | Modals |
| `full` | 9999px | Fully round |

### Fixed dimensions

| Part | Size |
| --- | --- |
| Top bar height | 48px |
| Left sidebar width | 260px |
| Right inspector width | 360px |
| Center Stage | Fluid: the remaining width |
| List and tree row height | 32px to 36px |
| Checkbox and radio | 16px |
| Hairline | 1px |

## Studio shell

A 3-column desktop layout under a top bar.

```
┌───────────────────────────────────────────────────────────────┐
│ Top bar 48px: pack · Gamefoundry · Compile · Missing (N)      │
├──────────────┬──────────────────────────────┬─────────────────┤
│ Sidebar      │ Center Stage Canvas          │ Inspector       │
│ 260px        │ fluid                        │ 360px, tabbed   │
│ buckets and  │ live preview and transport   │                 │
│ item list    │                              │ Discard / Save  │
└──────────────┴──────────────────────────────┴─────────────────┘
```

- **Top bar:** the pack switcher, a quiet **Gamefoundry** status pill, a quiet **Compile** status pill, and the **`Missing (N)`** button.
- **Studio drawer:** `Missing (N)` opens a slide-over drawer holding Needs, batch Render, Art Direction and Drop-in. It replaces the permanent Studio banner.
- **Left sidebar:** the game buckets and the item list.
- **Center Stage Canvas:** the live preview of the selected item, with its transport controls centred.
- **Right inspector:** underline tabs, tailored to the item's type, with a single sticky **`Discard / Save`** footer. Every edit saves through it, including mouth-anchor drags and arrow-key nudges. Nothing auto-saves here. On the desk, a mouth placed on a picture is saved when you choose **Done**, and turning talking on or off is saved at once, because the place belongs to the picture and not to the beat (#1279).

## Game buckets

The sidebar lists these in order:

1. **Beats & Scenes**
2. **Characters & NPCs**
3. **Foes & Bosses**
4. **Locations**
5. **Items & Relics**
6. **Audio & Tower**
7. (divider)
8. **All Assets**

A pure, client-side classifier fills them from existing pack-v3 fields and ID prefixes. The pack schema does not change (ruling: Bob, 2026-12-12).

| Bucket | Holds |
| --- | --- |
| Beats & Scenes | beats, quests, `seq.*`, `painting.*` |
| Characters & NPCs | characters, `por.*`, `portrait.*` |
| Foes & Bosses | `foe.*`, `boss.*` |
| Locations | `place.*`, `bd.*` |
| Items & Relics | `item.*` |
| Audio & Tower | `mus.*`, `snd.*`, `amb.*`, `cue.*`, `pool.*` |
| All Assets | Everything, including what is in another bucket. The raw power-user view |

## Editors

Each type has its own Center Stage and inspector tabs. A control that means nothing for a type is not shown.

### Beats & Scenes

- **Stage:** an always-visible 16:9 live `<StagePlayer />` with a centred transport bar: `Replay`, `Cycle Variant`, and a compact test context selector (location, chapter, first visit).
- **Tabs:**
  - `Stage & Bindings`: a clean slot card per channel: Visual, Speaker & Dialog (with an inline, editable line preview), Ambient/Music Bed, SFX, Tower Cue.
  - `Context & Fallbacks`
  - `Timing`

### Characters & NPCs

- **Stage:** an always-visible framed live portrait with a toggleable **Mouth Anchor** crosshair (drag, or nudge with the arrow keys), a quiet monospace readout (`x · y` and px), and a centred transport bar: `Test Mood`, `Audition Voice`, `Mouth Anchor`.
- **Tabs:**
  - `Identity & Voice`
  - `Moods & Lip-Sync`: mood pills (`Default`, the character's moods, `+ Add Mood`), thumbnail pickers for Portrait and Mouth Set (not comma-separated ID fields), and voice delivery (style, pace, pitch).
  - `Dialog`: every line the character speaks, with its text, mood and delivery overrides, waveform, audition and takes.
  - `Media & Takes`
  - `Used in Beats`: every beat that references the character, with a one-click jump to the beat and back.

### Locations

- **Stage:** the framed 16:9 painting with an interactive **Camera Pan/Zoom** overlay (Start and End crop frames and the motion path), `Play Motion`, a duration readout and a `Glow Mask` toggle.
- **Tabs:**
  - `Visual & Motion`: the camera move toggle, duration, Start and End keyframe cards with monospace `X` / `Y` / `Zoom`, and `+ Add Keyframe`.
  - `Audio Beds`: ambient and music bed pickers.
  - `Media & Takes`
  - `Used in Beats`
- **No lip-sync.** A location has no mouth-anchor or lip-sync control anywhere.

### Foes & Bosses

- **Stage:** the visual canvas, with camera and glow.
- **Tabs:**
  - `Visual & Motion`: the camera move and glow.
  - `Battle & Taunt Audio`
  - `Moods & Lip-Sync`: shown only when the foe has a speaking character entry. Without one there is no lip-sync control.
  - `Media & Takes`
  - `Used in Beats`

### Items & Relics

- **Stage:** the item art preview.
- **Tabs:**
  - `Lore & Caption`
  - `Discovery SFX`
  - `Media & Takes`
  - `Used in Beats`

### Audio & Tower

- **Stage:** the waveform with a BS.1770 LUFS loudness readout and inline audition.
- **Tabs:**
  - `Variants`: the pool variant strip, for pools only.
  - `Tower Cue`: the tower cue preview, for cues only.
  - `Media & Takes`
- A loudness that can't be measured shows as unavailable, never as zero.

### All Assets

The raw list of every entry, for work the game buckets don't cover.

## Gamefoundry

Gamefoundry helps in context and stays out of the way.

- **Status:** one quiet pill in the top bar.
- **Pack-wide work:** in the slide-over Studio drawer.
- **One piece's work:** on the desk, in Research, Make and Takes. Details keeps **Redo** with a note, and **Browse GameArt**, a gallery modal over `/api/art/*` with one-click use as a draft, keeping attribution.
- **Offline:** when Gamefoundry is off, the GameArt actions are hidden cleanly. That is not an error.
- **Approve to final (DEC-384):** always an explicit action by the author, with a confirmation. A new take, redo, drop-in and GameArt only ever make drafts, and nothing approves automatically.

The existing safeguards stay as [README.md](README.md) describes them: story mode keeps the base pack read-only.
