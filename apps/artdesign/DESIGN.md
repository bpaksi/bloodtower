# Artdesign design: Quiet Studio

Quiet Studio is the approved design system and information architecture for Artdesign: a calm, dark, game-centric studio. The author picks a game thing (a beat, a character, a place), sees it on a stage and edits it in an inspector.

It is the target for the [Plan: Artdesign Quiet Studio UI](https://github.com/bpaksi/bloodtower/milestone/9) slices, #1046 to #1049. The app's behaviour today is described in [README.md](README.md).

## Approved mockups

Stitch project [`10481576064631006815`](https://stitch.google.com/projects/10481576064631006815). Its three reference screens:

| Screen | ID | Guides |
| --- | --- | --- |
| Artdesign — Characters & NPCs Studio | `30a6b3b732db4ea29545704d53b0c183` | Characters & NPCs editor (#1047) |
| Artdesign — Locations Studio | `cd6b574ffcc448048428621f7d56d3a4` | Locations, Foes & Bosses, Items & Relics editors (#1048) |
| Artdesign — Beats & Scenes Studio | `c998b3802d6a46f6ac58a87ee7e0c82b` | Beats & Scenes, Audio & Tower editors (#1049) |

The project's fourth item is a generated village painting, not a reference screen.

This file fixes the values listed below. For anything it doesn't give (type sizes, text colours, status colours, spacing), follow the screens.

## Principles

- **Game first.** The navigation and editors are named after game things, not file kinds.
- **Quiet.** Generous whitespace, hairlines rather than boxes of colour, and one restrained accent. Integrations show as small status pills and contextual actions, not banners.
- **One stage, one inspector, one save.** The thing being edited is always visible in the centre, its fields are in the right inspector, and there is one place to save.

## Tokens

The palette is functional and dark only.

| Role | Value | Use |
| --- | --- | --- |
| Canvas | `#111214` | App background and the Center Stage |
| Panel | `#17191C` | Top bar, sidebar, inspector, drawer and modals |
| Hairline | `#272A30`, 1px | Every divider and panel edge |
| Accent | `#5E6AD2` | Used sparingly: selection, the active tab, the primary action |
| Status | Semantic tones | Status only, never decoration. Each state reads as a distinct tone plus its word, so colour is never the only signal |

### Typography

| Family | Use |
| --- | --- |
| `Inter` | All interface text |
| `JetBrains Mono` | Machine values: coordinates, keyframe `X` / `Y` / `Zoom`, IDs and readouts |

### Spacing and fixed dimensions

Padding and whitespace are generous: give content room instead of packing more onto a screen.

| Part | Size |
| --- | --- |
| Top bar height | 48px |
| Left sidebar width | 260px |
| Right inspector width | 360px |
| Center Stage | Fluid: the remaining width |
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
- **Right inspector:** underline tabs, tailored to the item's type, with a single sticky **`Discard / Save`** footer. Every edit saves through it, including mouth-anchor drags and arrow-key nudges. Nothing auto-saves.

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
- **Tabs:** tailored visual tabs, battle and taunt audio, and `Used in Beats`.
- Lip-sync appears only when the foe has a speaking character entry.

### Items & Relics

- **Stage:** the item art preview.
- **Tabs:** lore and caption, discovery SFX, `Media & Takes`, `Used in Beats`.

### Audio & Tower

- **Stage:** the waveform with a BS.1770 LUFS loudness readout, inline audition, the pool variant strip and the tower cue preview.
- A loudness that can't be measured shows as unavailable, never as zero.

### All Assets

The raw list of every entry, for work the game buckets don't cover.

## Gamefoundry

Gamefoundry helps in context and stays out of the way.

- **Status:** one quiet pill in the top bar.
- **Pack-wide work:** in the slide-over Studio drawer.
- **One asset's work:** inside `Media & Takes`:
  - a clean takes strip, and **Redo** with a note;
  - **Upload / Drop**;
  - **Browse GameArt**: a gallery modal over `/api/art/*` with one-click use as a draft, keeping attribution;
  - **Pull from Concept Lab**;
  - **Render take** (`asset-studio` or AI mode);
  - **Draft prompt**, a quiet AI helper button.
- **Offline:** when Gamefoundry is off, the GameArt and AI actions are hidden cleanly. That is not an error.
- **Approve to final (DEC-384):** always an explicit action by the author, with a confirmation. Render, redo, drop-in, GameArt, Concept Lab and the AI helper only ever make drafts, and nothing approves automatically.

The existing safeguards stay as [README.md](README.md) describes them: a paid render asks first, and story mode keeps the base pack read-only.
