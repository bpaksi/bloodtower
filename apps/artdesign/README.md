# Artdesign

The pack, character, story and asset authoring app (issue #951). It replaces `story-workbench`; `apps/game-workbench` stays as it is.

```sh
pnpm --dir apps/artdesign dev     # http://localhost:4799
pnpm --dir apps/artdesign build && pnpm --dir apps/artdesign start
pnpm --dir apps/artdesign test
```

## Who makes what

Bob's rulings of 2026-12-23 and 2026-12-24, recorded in [decision 0006](../../design/decisions/0006-beat-timeline-and-media.md). Built in [milestone 25](https://github.com/bpaksi/bloodtower/milestone/25).

- **T3, or a web page by hand,** makes the pictures, voices, music and ambience, from a prompt ArtDesign copies.
- **ArtDesign** takes them in, builds talking faces, and is where a pack is edited, reviewed, approved and compiled. It makes no paid calls and holds no provider key.
- **GameFoundry** is optional. It finds references and sounds, and turns a recording into a mouth map. It makes no pack media.
- **Bloodtower's own player**, `packages/stage-player`, plays every beat, on the TV and in ArtDesign. The Keeper's talking face is in there too.

**Parallax** is a picture made of 3 or 4 images laid over each other, all 1920 × 1080: a solid back, and nearer ones with a transparent background. Each travels its own distance while a movement on the timeline plays, so the near ones pass faster. What stands on the ground moves with the ground at its foot, never faster (decision 0007). It lasts as long as its picture unless changed, and reduced motion holds it still. The files, fields and limits are in decision 0006.

## The workspace

A pack opens as **its beats**: every moment the story shows something, once, under a plain name, with what is missing or still a draft. The header keeps the way back, the name and GameFoundry's state on every screen. **See every piece** opens the wall; a pack with no beats starts there.

A beat opens on **the desk**. Its look and rules are in [DESIGN.md](DESIGN.md), under "The beat desk".

- **Left:** what happens, the style and the dialogue. A style is saved for this beat, or for the whole story. The words of a line are read here and changed in the story.
- **Middle:** the TV over the timeline, with one row for each kind of piece in use. Drag a piece to move it and its ends to trim it. By keyboard, the arrow keys move the chosen piece, Shift with an arrow moves its end, Alt with an arrow its start, and Delete removes it. Space plays.
- **Right:** the chosen piece and its tools.

A beat saved as a chain or a scene opens as pieces over time, and looking at it writes nothing. The first **Save the beat** stores it as a timeline (`lib/server/beat.ts`), and undo goes back past a save. A copy of unsaved work stays in the browser until it is saved or discarded. If the pack changed meanwhile, the save is refused and nothing is replaced. Panel sizes are kept on this computer.

**A foe layer** (issue #1435) says how the foe of a fight stands in a picture: where its feet are, its height, its shadow and the light of the room on it. Add it with **Add layer** or from the picture's **Edit**. **Move it on the TV** puts two handles on the live picture, for the mouse and the arrow keys. It is saved as the clip's `foeSlot` (`packages/pack-core/src/visual.ts`), and what is not set there keeps the schema's numbers. **Foe on the TV** and **Room on the TV** choose what to look at, and never change the beat. For a Tomb, Cave or Tower the pack has no picture of, the desk draws a plain room and says that it is a stand-in. The rooms and foes are found by the words `foe`, `tomb`, `cave` and `tower` in an asset's id (`lib/foe-preview.ts`). **Full screen** shows the picture without a foe. By hand, `foeSlot` can be written in the raw JSON of the beat.

**The wall** shows the pack's artwork and voices in story order, under plain names. Only a piece that needs you carries a mark, and the next one leads. `/` finds a piece, the arrow keys walk the wall, and the full list is one step away.

A picture or a sound opens on the first beat that plays it, chosen on the timeline. A link such as `?pack=base&row=assets:bd.dawn` does the same. **A piece no beat plays**, such as a hero's face, has the desk to itself: the piece in the middle, and its tools without a timeline. What is neither, such as a pool or a tower cue, opens in Details.

The tools of a piece:

| Tool | What it is for |
| --- | --- |
| **Edit** | When it starts and how long it lasts, its transition, its movement, who speaks, and who talks in the picture. A picture no beat plays has only who talks in it, and a sound no beat plays has no Edit |
| **Research** | References and open sounds, and the voice of a line. See [Research for a piece](#research-for-a-piece) |
| **Make** | The words for the piece, the prompt to copy, and the way back in for what was made. See [Making a piece](#making-a-piece) |
| **Takes** | Everything made or brought in. **Compare** lays two pictures in one frame, sliding or side by side. A sound keeps its moment when you change takes, and **Play every take equally loud** turns louder ones down to the quietest. Favourites and notes are kept on this computer |
| **Details** | The focus editors, IDs, inheritance, the camera move the picture has everywhere, glow masks, redo and raw JSON |

**Use as draft** and **Approve as final** are the only two actions that change the pack's picture or recording, and each asks first. Only what you have seen, or could hear, can be approved, and only by you (DEC-384). A mouth set comes in under **Make**, like a picture, and **Missing (N)** still takes files by name. A save says in one line how the pack stands; **See the report** opens the compile report.

What stays on this computer lives in `.artdesign`: `candidates` (takes), `boards` (pins), `marks` (favourites and notes), `making` and `runs` (copied prompts and their results) and `look-only`. None of it is in a pack or in git.

## Shadow studies

A painting can carry two shadows over it, **Hungry** and **Furious** (#1137, DEC-997). **Watching** is the painting alone. Open a painting's **Details** and press **Shadow studies**.

- Drag a point of the outline, or focus it and use the arrow keys, with Shift for bigger steps. **Add point** and **Remove point** change the outline (3 to 32 points). **Edge softness** and **Opacity** set the rest.
- Each mood has its own **Undo**, **Reset** (back to the saved shape, or the starting one) and **Save**. Saving one leaves the other and the painting as they are.
- The shapes are kept in the pack's `gamefoundry.json` under `shadows`, as `<asset id>/<mood>`, with the revision of the painting they were drawn on. The compiler does not read them. A checkout older than this refuses a sidecar that has them.
- When the painting changes, each shadow says so and is not edited or saved until you press **Use this shape on the new painting**.
- **Export all three** (#1138) needs both shadows saved on the painting as it is now, and a 16:9 painting. It makes three PNGs of the painting's own size: Watching as it is, and each shadow laid straight over the painting, never over another shadow. Nothing is cropped or stretched, and no pixel outside a shadow changes. They are kept on this computer in ArtDesign's work folder, under `shadow-exports`, and each export replaces the last.
- Compare them side by side, or step **Calmer** and **Darker** in one frame. **Download** saves one as an ordinary picture. For `bd.egans-end`, **Preview on the TV** shows the chosen one in Bloodtower's frame. Exporting puts nothing in the pack: to use one, bring the downloaded file in as a take and press **Use as draft**.

## Getting and publishing a pack

There are no pull requests for packs and no git commands (issue #1358). Each pack folder is a clone of its repository on GitHub, on the branch `main`.

**Opening a pack** gets the newest version of it, and of the base under a story, when nothing in the folder is unpublished. The page does not wait for that. Without a connection, or with unpublished work, the folder stays as it is and **Publish** says so.

**Publish**, in the header, shows how many changes are not on GitHub. Its panel lists them by piece: first media with no status, which the game takes for final, then what is newly final. The button there commits exactly that list and pushes it to `main`. An unsaved edit on the page is not in it. Files that are not part of a pack, such as `.DS_Store`, stay behind and are named.

- **Somebody else published first:** their changes are brought in, piece by piece. A piece changed on both sides is a question with both versions side by side. A piece is its entry and its files together, so an approval never lands on another picture. Both versions stay in the history. A beat somebody added stays behind the beats it was put behind, because the game reads the order; when no order suits both sides, that is a question too.
- **Before the push** the whole pack is compiled as a check. A draft is fine. A mistake, or new media of yours with no status, stops it.
- **When something fails**, the work is still in the folder and in the list, and **Publish** continues where it stopped. Nothing is ever forced.
- **An update that a crash interrupted** is finished the next time the pack opens. When a file in its way may hold your work, nothing is touched until you press **Keep a copy and finish**. The copies are in `.artdesign-kept`, beside the pack folders.
- **After it** GitHub checks the published version, and the panel shows the result when the `gh` command is signed in on this computer.

A mistake is undone with a new change. The code is in `lib/server/sync.ts` and `publish.ts`, over `pack-folder.ts` (git) and `pack-changes.ts` (pieces). Only the Publish route may import `publish.ts`.

| Code | What it means |
|---|---|
| `GF_SYNC_FOLDER` | The folder is not a plain clone on `main`, another program is using its git, or a file of yours that was never published stands where the newer version brings one |
| `GF_SYNC_BUSY` | An update of the pack is still running |
| `GF_SYNC_KEPT` | An interrupted update met a file that may hold your work, or kept a copy of it |
| `GF_SYNC_OFFLINE` | GitHub cannot be reached |
| `GF_SYNC_REFUSED` | GitHub does not accept the sign-in or the change |
| `GF_SYNC_LFS` | A picture or a sound could not go through Git LFS |
| `GF_SYNC_IDENTITY` | Git has no name or email here |
| `GF_SYNC_STALE` | Something was saved while the pack was being published |
| `GF_SYNC_CHECK` | The pack has a mistake, or media with no status |
| `GF_SYNC` | Git failed in another way; its words are under Details |

## Lists, reviews and repairs

Open a pack to see **Needs review**, **Browse all assets** and, after the first selection, **Resume**. The browser remembers one row per pack. A link with `?pack=base&row=assets:board.lantern` opens that item directly. Search stays visible. Open **Filters** for grouping, origin and status.

**Preview updated** means a local development compile succeeded. **Release** returns to the latest local release check. **Check again** reads the saved pack and its base using the compiler’s release rules without copying media or writing a manifest. Blockers are grouped by owning pack. A successful check describes the saved files at that time. Pack history compares HEAD with the last fetched origin/main. Another machine sees a change only after it is published.

**Needs art** marks a picture or portrait that is still one flat colour, and whatever shows it. The home page lists them and **Release** names the count beside its result, because the compiler takes any file with no status as final. ArtDesign reads the pixels only: the mark changes no pack, status or release rule. Masks (`glow.*` and the assets a character's `anchor` slots name) are flat by design and left out. A picture it cannot open is listed with `GF_MEDIA_READ`.

Open a draft group or a draft blocker to review one take at a time. Inherited drafts open in the owning pack. Use Left and Right to flip between takes, change the background to inspect transparent edges, and press Escape to return. **Approve to final** confirms one take. If the file changes, reload and review it again. No review action publishes a pack.

**A picture or recording that will not open** says why in one sentence with one action (issue #1241), and opens again after the repair with no page reload:

| Cause | Action |
|---|---|
| The file is missing | **Look again** |
| git-lfs never downloaded it | **Download it** runs `git lfs pull` for that one file, only on your click |
| The file is damaged, empty or a picture cut short | **Check again** |
| ArtDesign itself has stopped | **Reconnect** |

**Details** has the code, the address and the browser's own message. A thumbnail in a list or a picker shows only a short mark; open the piece for the action. The live preview still reports its own failures as `GF_STAGE`.

Gamefoundry stays idle during local work. Choose **Browse GameArt** then **Search** for references. If the catalog is offline, restart the local service and choose **Retry**. Importing a reference is a separate draft action.

## Modes

- **`base`**: opens the base pack read/write. Every row edits the base pack's `pack.json`.
- **`story`**: opens a story pack with its base mounted underneath, **read-only**. Inherited base rows open in a read-only inspector with **Extend in this story** (an `extend` override, or for a pool an appending story pool), **Override in this story** (a `replace` override holding a copy of the base value) and **Switch to `base` to edit**. The server refuses any write to an inherited row (`GF_BASE_READONLY`), and story mode never writes the base pack.

Pick the pack with the switcher, or `?pack=<id>` in the URL.

## The list

One dense table across Characters, Assets, Beats and Quests: inline thumbnail or audio player, kind (`atomic` / `pool` / `composite` / `chain`, or `character` / `beat` / `quest`), character and mood, variant count (`0` / `1` / `N`), origin (`base`, `extended`, `overridden`, `story`) and status (`missing`, `draft`, `final`). Filter by section, origin, status and kind; search; group by section, origin, status, kind or character.

Beats come from the Engine Beat Registry in `@dark-tower/pack-core`. A beat row counts its bindings (from each layer's `pack.json` `beats`, see below); its origin is `story` when the open story binds it.

## Focus editors

Clicking a row opens what you can do with it (issue #1307). A picture or a sound opens on the desk: in its beat when one plays it, or by itself when none does. Its focus editor (issue #953) is then under **Details**. A character with a portrait opens on that portrait, and every other row opens its focus editor. Every editor saves through the server, which validates the whole pack against the pack-v3 Source schema before an atomic write, and keeps the base read-only in story mode (`GF_BASE_READONLY`). Each editor has a live `<StagePlayer />` preview with a **Cycle variant / Test mood** bar, playing the unsaved draft. **Raw JSON** stays available for every pack row.

**Unsaved work** (issue #1240) is kept in this browser while you type, so a reload, a crash or a closed tab does not lose it. Open the piece again and it offers **Restore** or **Discard this copy**. If the piece was saved again since, **See what changed** shows both versions first. Saving or discarding removes the copy, and work open in another tab is not offered until that tab closes. **Raw JSON** and the art direction field are not kept.

**Two tabs, or a file changed on disk** (issue #1239): every save says what it was opened with. If the stored piece changed since, edits to different fields are merged. An edit to the same field is refused (`GF_EDIT_CONFLICT`): your words stay in the editor, and you choose between **Keep mine** and loading the newer version. A take and its status count as one field, as do a pool's variants and weights. Briefs, mouth anchors, art direction and bindings are single values, so any newer one is a conflict. An editor remembers what its unsaved edits started from, so a page reload under it does not hide a newer version.

| Row | Editor |
| --- | --- |
| Character | Name and profile (`race`, `age`, `height`, `weight`, `coloring`, `attire`, `accent`, `cadence`, `motivation`, `notes`), base voice, and the **Mood × asset** matrix: portrait, mouths and anchor pools plus delivery (style, pace, pitch) per mood. A cell is `own` or falls back to default; in story mode it is marked `inherited` (same as base) or `story`. An `extend` override stores only the fields you touched. |
| Image / portrait / mouth set | Mouth-anchor drag overlay (normalized 0..1 and pixels; arrow keys nudge, Save), takes (current file plus `rejects`; Use, Add take), review status with **Approve** (a direct author action only, DEC-384), prompt and seed with history, lore. |
| Voice / sfx / ambient / music | Waveform and integrated loudness (BS.1770, LUFS) decoded in the browser, shown as unavailable when it cannot be measured, spoken text, TTS delivery style (`prompt`) and seed history, inline audition, takes. |
| Pool | 0/1/N variant strip: add, reorder, disable and enable, draw mode. A story pool that appends edits only its own refs. |
| Composite / chain | Timeline lanes (Visuals, Voice, SFX, Ambient/music beds, Tower cues, Transitions), the layer form or step list (ref, transition, duration, order) and beds. |
| Beat | The Beat Registry template (`when`, pacing, channels, expected kinds, base default), bindings per layer, a binding form limited to the beat's modifiers among `space`, `building_type`, `kingdom`, `terrain`, `first_visit`, `chapter` (no `venue`), and the resolved fallback chain (story → base, most specific first) for a test context. |

### Beat bindings

Beat bindings live in each pack's `pack.json` `beats` (#969), so a compile carries them into the runtime pack's `beats.story` / `beats.base`. Saving a binding writes `pack.json` (validated against the pack-v3 schema); fields the editor does not show (`notes`, a `flag` guard, weights for unchanged refs) are kept. Packs authored before #969 may still hold bindings in `gamefoundry.json`: they are read as a fallback (a `pack.json` binding with the same id wins), and editing one moves it to `pack.json`.

### `gamefoundry.json`

Pack-v3 has no field for mouth-anchor points, prompt/seed history, disabled pool variants, the pack's art direction or drop-in tags, so Artdesign keeps them in a sidecar next to each pack's `pack.json`. It is validated on open and before every atomic write (`GF_AUTHORING_INVALID`), story mode writes only the story's sidecar, and the compiler does not read it. Disabling a variant takes it out of the pool's `refs` in `pack.json` and remembers it in the sidecar.

## Compile

**Compile** runs `@dark-tower/pack-core/compiler` on the server (dev mode) and writes the open pack to `<PACKS_DIR>/<pack id>/`. Errors block the write and warnings do not; both show inline with their rule and code.

**Compile on save**: every save (row, sidecar, story action, approve, redo, take, drop-in) then compiles the open pack the same way. The compiler is incremental: it copies only changed media. The Studio bar shows the last result; compile errors show as the compile report, and a compiler that cannot run shows its error code. It never undoes the save. `ARTDESIGN_AUTO_COMPILE=0` switches it off.

## Studio

The **Studio** panel under the top bar runs `@dark-tower/pack-core/studio` on the server:

- **Needs**: what the open pack still lacks (a story reports only its own assets).
- **Add files**: name each file after its asset (`keep-bg.png`) and add several at once. Each becomes that asset's new **draft**; a voice line may bring its `<asset id>.line.json`. A file whose name fits no asset is listed as skipped, and a final asset is never replaced from here.
- **Redo** (in the row's Studio section): a note; the current take moves to `rejects` and the asset becomes a draft. A final asset needs **Redo a final asset** ticked.
- **Approve to final** (in the row's Studio section): DEC-384. Only the author approves, with a confirm dialog; the route (`/api/studio/approve`) refuses anything without `confirm: "final"`. A new take, redo and drop-in only ever make drafts, and none of their modules imports the approve module (`lib/server/guardrail.test.ts`).
- **Drop in**: drop images or audio (or pick files). Each file gets a suggested id and kind from the file name; review id, kind, character, mood, tags and caption, then **Add as draft**. Tags go in `gamefoundry.json`.

In story mode the studio writes only the story pack: redoing, approving or adding to a base row is refused (`GF_BASE_READONLY`).

### One asset at a time

The row's Studio section (also reached from a beat's bound asset with **Open**) has:

- **Add a take**, for a mouth set: one file you bring, through `/api/studio/take`. A picture or a sound comes in through **Make** or **Takes**. ArtDesign runs no other program to make one (decision 0006, #1273). The take is a **draft** and the earlier file moves to `rejects`. A final asset needs **Replace a final asset** ticked. A file is refused, with nothing written, when it is from the reference library, over 50 MB, the wrong type for the asset, or not what its name says.
- **Glow mask** (picture and portrait rows): the mask `masters/glow.<entry>.png` (a PNG of the picture's size), listed as the draft image asset `glow.<entry>`. Attach your own, or put it there and choose **Use hand-placed mask** (`AS-GLOW-2` when there is none).

A picture that gets another file loses its stack, because those images were cut from the earlier painting. Their files are kept in `rejects`.

### Talking avatar

The character editor's **Talking avatar** section adds draft takes of a mood's portrait and mouth set, and picks a voice line for the preview to speak. The audio editor picks the line's speaker, and the beat editor auditions composites as they are bound.

A voice take may bring its lip-sync timing, a `line.json` (`lineId`, `text`, `audio`, `cues`, `words`, `captionTiming`). It is kept beside the take as `<take>.line.json`; an invalid one refuses the take (`PS-LINE-1`). With timing the preview's mouth follows the audio, and without it the mouth runs a talking cycle. The point set on a portrait's mouth-anchor overlay places the mouth when the character has no anchor mask. Both are Artdesign's preview only: the compiler does not copy `line.json` or the point into runtime packs.

### Camera moves

An `image` asset's editor has **Camera move**: 2 to 8 keyframes (`at` 0..1, the point `x`, `y`, `zoom` 1..4) over a duration. The preview plays the move as you edit; **Save camera move** writes `camera` on the asset in `pack.json`, and the compiler carries it into the runtime pack. `<StagePlayer />` plays it on a backdrop only when the host passes `cameraMoves` (Artdesign's preview does; the Bloodtower board does not yet, DEC-898), and holds the first keyframe under reduced motion.

## GameArt

**Browse GameArt** in the beat, image, audio and character editors searches Gamefoundry's catalog (`GAMEFOUNDRY_URL`, `/api/art/*`) by keyword, type and tags, with picture and sound previews. **Add as draft** copies one downloaded file into the open pack as a **draft** asset (only the story in story mode), and records its catalog id, author, licences, credit line and source URL under `tags.<id>.source` in `gamefoundry.json`. A beat can bind the new asset, a character can put it in a mood slot, and the image and audio editors can add it to a pool that holds the current asset.

The browser only talks to Artdesign: previews go through `/api/gameart/media`, and the server fetches only from the Gamefoundry origin, on paths it builds itself, with redirects refused. When Gamefoundry is stopped the panel says GameArt is off, with no error.

## Research for a piece

On a picture, ambience, music or an effect, **Research** finds something to work toward or to use. Copy the prompt, run it in T3 on Haiku, and **Paste picks** with the block it prints. Only the ids and the reasons are read from the block. Titles, licences and pictures come from GameFoundry, and a link in a paste is never opened.

You can also search by hand: open art and museums, your packs, and the reference library, which is for looking only. Nothing is kept until you **Pin** a picture or **Add** a sound. A sound can be heard under the beat first. Added, it is a draft on the timeline, and it enters the pack with its credit when you save the beat. With GameFoundry stopped, pins and your packs still work.

## Making a piece

ArtDesign makes nothing itself: it asks no AI provider, holds no key and has no paid button (#1301). On any piece, **Make** writes the prompt, and you take it somewhere.

1. Write what to make. It starts as the piece's saved prompt. **Save these words** keeps your change in the pack.
2. For a picture, choose one image or a stack of 3 or 4. For a stack, say what each image holds.
3. Choose where: **T3**, where the `beat-make` skill makes it, or **a web page, by hand**.
4. Tick what goes with it. Only your own pictures and public domain or CC0 pieces can be ticked, and the server checks again. A picture with no recorded source is yours to answer for, so it starts unticked. A library picture never goes.
5. **Copy the prompt.** Then **Paste takes** with the block T3 prints, or choose the file you saved.

Each take is checked alone, so one bad file does not lose the good ones. Takes wait under **Takes**, on this computer, until **Use as draft** puts one in the pack. Only you can then approve it as final.

A copied prompt gets a folder, `$BLOODTOWER_HOME/.artdesign/making/<run>`, and a block can name only files in it. A folder is cleared after 30 days when everything offered in it was pasted. Any other is listed at the foot of **Make** and never deleted, since it may hold a sound you paid for.

#### Pictures by hand, in folders

Making pictures on a web page, you can keep them as folders. Under **Make**, open **Keep pictures in folders instead** and choose a pictures folder, once. It is kept in `$BLOODTOWER_HOME/.artdesign/pictures.json`, not in this repo. It has to be outside the packs and any git repository.

```
<pictures folder>/<pack>/<beat>/<piece>/
  prompt.txt        only the words to paste
  attach/           only the pictures to send with it
  results/          save here, with any file name
```

- **Write its folder** writes the prompt and what goes with it. A changed prompt becomes `prompt 2.txt`, and its pictures go in `attach 2/`. The old ones stay.
- **By mood** writes `1 watching.txt`, `2 hungry.txt` and `3 furious.txt`, and a folder in `results/` for each. The pack holds one picture for a piece, so only one of them can be in use.
- A picture in `results/` is a take of its piece when you open the beat or press **Refresh**. One that may still be saving or syncing waits for the next look.
- **Use a folder you made** gives a piece a folder with the same layout. ArtDesign never writes into a folder no piece has.
- **Folders for missing pictures**, on the first page for a pack and under **What's left** for a beat, writes one for each picture that is not there yet. It sends only public domain and CC0 pictures, and ones you ticked.
- ArtDesign only adds files here. It never changes, renames or deletes one, and the 30-day clearing does not touch them.

On a line and a sound, dropping, pasting or choosing a file works the same way. An effect comes in under **Takes**, since nothing here or in T3 makes one.

A stacked picture lists its images, front to back, under **Edit**. Each can be hidden on the desk to look behind it, replaced by a file, or made again alone. The other images keep their bytes, and the new stack is a take like any other.

### Making a line

- **Spoken as** starts as the story's words. Add a pause, a sigh or a breath, or type a stutter as it should sound. The TV keeps the story's words.
- A quote starts as its speaker's part and the rest as the Loremaster's. **Split** at a word or join parts, and choose who says each. The parts must stay the story's words, and the server checks that when you copy and when you paste.
- **Copy all missing lines** makes one prompt for every line of the beat with no recording, and one paste brings them back. A line set to caption only is never one of them.
- Recordings of parts come back as WAV files and are joined in order. One recording of several voices works too: under **Takes**, say where each part ends, and then it can be used.
- A silent, damaged or cut-short recording is refused. One that may be cut off is kept, says so, and asks before it is used.
- **Research** on a line shows who speaks with which voice, plays a recording of a voice when a pack has one, and lets you try another on this line or give it to the character.

### A picture that talks

A picture talks only when you say so, and a still with its words is complete without it. It works for a scene and for a portrait. A mouth needs four things, and **Edit** on the mouth shows which are there:

1. **Position.** On the picture, under **Edit**, choose who talks here and drag the box onto the mouth. Arrow keys move it, and **Size** and **Tilt** fit it. **Stop at the chin** hides what falls below. On a stack, say which image it moves with. A portrait no beat plays has the same **Edit**, with **Mouth pictures** beside it. A place is saved at once, for every beat that shows the picture.
2. **Mouth pictures.** Eight for one face, side by side in one file or as eight files, made on a web page with the prompt under **Make**. An older set of four still plays.
3. **Voice.** The line's recording.
4. **Mouth map.** GameFoundry makes it from the recording with Rhubarb. Choose a word to say how it sounds, and the map is made again. A map belongs to one recording: a new recording drops it. With GameFoundry stopped, saved maps play and a new one waits.

Each line says why its mouth moves or stays still. It stays closed on words somebody else says, and **Still** keeps it closed on one line. After a new picture, each mouth waits until you have looked at where it goes. A mouth under 3% of the picture's width gets a note that it may be too small to see.

## Effects and the ending

**Add layer** and then **Effects you see** puts light, mist, fire, sparks, water, a figure or bats on the picture at the playhead. What each kind can have comes from `VISUAL_RULES` in pack-core.

- **Strength, speed and colour** change while the beat plays. **In front of** says which image of a stack the effect lies on, and nearer images hide it.
- **Place** is a box on the painting. Drag it or its corner, or use the arrow keys, with Shift for bigger steps.
- **A mask** is a black picture, white where the effect shows. Water and a figure always have one. Under **Make**, say what should be white, and then either copy the prompt for T3 on Claude Opus or draw it in any image editor. It has to be exactly as large as its painting. When the painting changes, its masks have to be made again, and a mask of the older painting is refused.
- **Fire** moves the fire in the painting. With a picture of its own, a fire on black, it burns where there was none.

The mark at the end of the ruler says what happens when the beat is over: **Hold**, **Loop** or **Go to** another beat. **See the ending** plays the last two seconds and what comes after. The Tower stops at the beat's end.

## Flags from play

With `?screenId=1` the game's screens have a **Flag** button. ArtDesign reads those flags from the game's data folder, and never writes there.

- **The list of beats** shows how many are open on each beat, and **Only flagged beats** hides the rest. Flags on no beat of this pack are listed under the beats, with why. A flag stays with the version it was made on, also when others are turned off. A story shows its own flags. The base pack shows the ones on its beats, from any story.
- **On the desk**, a flag is a mark on the ruler. Press it to go to that moment. **Flags** in the header lists all of them for this beat, also those with no known moment.
- **Copy for T3** makes a prompt of the beat, what plays at that moment, and the flag's words. **Done** closes a flag, and `.artdesign/flags.json` remembers that on this Mac.

The game's folder is `ARTDESIGN_GAME_DATA`. Without it, it is `$BLOODTOWER_HOME/data`, or `apps/bloodtower/data` of this checkout. A game that was started with `DATA_DIR` or a `.wt.json` keeps its flags elsewhere, so ArtDesign has to be told where. The list names the folder it looked in when it finds nothing.

## The Tower

**Tower**, at the top of every screen, connects the physical Tower to this Mac. Nothing happens to it without a press: **Connect** looks for it and calibrates it once, which turns its drums for about 20 seconds. A Tower that is lost stays lost until you press **Reconnect**.

- **One program at a time.** A Tower that Bloodtower holds says so here, and the other way round. Disconnect it there first.
- **TV delay**, 0 to 500 ms, holds the Tower back for a TV that shows its picture late. **Tower volume** has the Tower's own four levels. Both are kept in `$BLOODTOWER_HOME/.artdesign/tower.json`, not in a pack.
- **macOS asks once** whether the program that started ArtDesign may use Bluetooth. A refusal is undone in System Settings, Privacy & Security, Bluetooth.
- **Playing a beat** on the desk sends its Tower clips as the picture reaches them: lights, sequences and sounds, never a drum. Pause, a jump, Stop and the end put the lights back. A sound cannot be stopped once it has begun. A clip more than a second late is left out, and the Tower's panel says so.
- **Tower lights** and **Tower sounds** are rows of their own on the timeline. A light clip is chosen on a drawing of the Tower, light by light or a whole row or side, or it is one of the Tower's own patterns. A sound has a start and no end to drag, because the Tower always plays it out.
- **Finding a sound** searches all 113 by name, kind and description. Your own note comes first, and what only an AI heard says **AI listened, not approved**. A sound nobody timed says **Not timed** until you give it a length. Your notes and lengths are kept in `$BLOODTOWER_HOME/.artdesign/tower-sounds.json`; the cards are not changed.
- **Try it on the Tower**, and the play button of a sound, send that one thing without playing the beat. A light stays until **Put the lights back**, Play, or leaving the clip. Neither works while a beat plays.
- **Changing a clip makes a new cue**, since another beat may play the old one. The old one stays in the pack as a draft and stops a release, until you remove it under **Left behind by changed beats**, below the list of beats. A cue in use is approved in its panel.
- **One beat at a time.** The window that pressed Play last has the Tower, and the other says **Playing in another window**. A Tower that connects during a beat waits for the next Play.
- **Full screen**, beside Play, opens the beat alone in a window for the TV, with what you have not saved yet. Space plays and pauses, F fills the screen. It plays once and holds its last picture, whatever the beat's ending: endings are followed in the game only. What goes wrong there also shows on the desk.
- **Test the delay**, in the Tower's panel, opens a window that turns white every 2 seconds while the Tower lights up. Turn the delay until both come at once. It stops by itself after 2 minutes.
- North is the Tower's own north. The game asks which way it faces and turns the lights; ArtDesign does not.
- If the Mac sleeps or ArtDesign is killed while a beat has the lights on, they stay on. The next beat, or switching the Tower off, ends that.
- `ARTDESIGN_TOWER=mock` gives a practice Tower that lives only in the computer. The browser tests always use it.
- Stopping ArtDesign puts the lights back and lets go of the Tower first, in 2 seconds at most.

## Configuration

| Env | Default | What |
| --- | --- | --- |
| `BLOODTOWER_HOME` | (none) | One root for every local folder (below). When set, it moves the two defaults that follow |
| `ARTDESIGN_TOWER` | (none) | `mock` connects a practice Tower instead of the real one |
| `ARTDESIGN_PACKS_ROOT` | `$BLOODTOWER_HOME/packs-src`, else `~/Development/Personal/BloodTower-Packs` | Source packs, one `bloodtower-pack-*` folder with a `pack.json` each |
| `ARTDESIGN_BASE_DIR` | (none) | The base pack folder, when it lives outside the packs root |
| `ARTDESIGN_PACK` | `base` | The pack opened when the URL names none |
| `PACKS_DIR` | `$BLOODTOWER_HOME/packs`, else `~/BloodTower/packs` | Where Compile writes runtime packs |
| `ARTDESIGN_AUTO_COMPILE` | on | `0`, `false`, `off` or `no` switches compile on save off |
| `ARTDESIGN_GAME_DATA` | `$BLOODTOWER_HOME/data`, else `apps/bloodtower/data` | The game's data folder, for [flags from play](#flags-from-play) |
| `GAMEFOUNDRY_URL` | `http://127.0.0.1:8000` | The Gamefoundry service, for open art and the reference library |

An explicit env var always wins over `BLOODTOWER_HOME`. A blank value counts as unset; a leading `~` is expanded and a relative path is read from the current folder. Nothing creates these folders for you.

### `BLOODTOWER_HOME` layout

With `BLOODTOWER_HOME` set (Bob's Anvil: `~/Development/Personal/BloodTower`), every local default comes from it (#994). Unset, as on Hammer, every default stays as in the table above.

```
$BLOODTOWER_HOME/
  bloodtower/                main checkout (layout only; nothing reads this path)
  work/                      pnpm wt worktrees: $BLOODTOWER_HOME/work/<branch>
  packs-src/                 bloodtower-pack-base, -ruined-keep, -dracula (Artdesign's packs root)
  packs/                     compiled runtime packs (Artdesign PACKS_DIR, Bloodtower's default packs folder)
  data/                      the main checkout's SQLite folder for Bloodtower
```

Bloodtower reads the same variable: its packs folder is `PACKS_DIR` > `.wt.json` `packsDir` > `$BLOODTOWER_HOME/packs`, and its SQLite folder is `DATA_DIR` > `.wt.json` `dataDir` > `$BLOODTOWER_HOME/data` (a worktree keeps its own `.wt-data`).

## Layout

| Path | What |
| --- | --- |
| `app/page.tsx` | Server page: opens the pack and builds the rows |
| `app/api/*` | Route handlers: `compile`, `entry` (save), `story-action` (extend/override), `authoring` (sidecar edits, bindings), `media`, `studio` (needs, render, redo, one take, glow), `studio/approve`, `studio/draft` (drop-in), `studio/glow` (mask upload), `gameart`, `gameart/media`, `making` (prompts to copy, takes that come back), `pictures` (folders for pictures made by hand) |
| `components/Foundry.tsx` | Client UI: what is open, saving, Compile, the way back |
| `components/desk/` | The desk: `Desk.tsx` for a beat, `PieceDesk.tsx` for a piece no beat plays, and the tools in `tools/` |
| `components/takes/` | Takes: comparing, playing, marking, and using or approving one |
| `components/StudioPanel.tsx`, `components/RowStudio.tsx` | Studio panel (needs, render, art direction, drop zone) and the selected row's redo and Approve |
| `components/editors/` | The focus editors and the `<StagePlayer />` preview |
| `lib/rows.ts`, `lib/view.ts` | Pure row model, filtering and grouping (client-safe) |
| `lib/authoring.ts`, `lib/character.ts`, `lib/edit-target.ts`, `lib/timeline.ts`, `lib/audio.ts`, `lib/stage.ts` | Pure editor models: sidecar and binding validation, mood matrix, override shapes, lanes, loudness, the stage library |
| `lib/server/` | Node-only: config, pack loading, writes with the read-only base guard, the compiler call, compile on save, studio actions, approve, drop-in drafts, prompts and takes (`making.ts`), the folders of pictures made by hand (`pictures.ts`), what may go with a prompt (`licence.ts`), the GameArt client |

Client components import only the root of `@dark-tower/pack-core` and pure `lib/` modules; the compiler and studio subpaths are imported in `lib/server/` only.

## Working with T3 on one picture

Beside a copied prompt, a T3 conversation can be paired with a picture and suggest its words.

From the repository root on the machine running ArtDesign, T3 runs
`node scripts/artdesign/link.mts THREAD_ID PACK_ID ROW_KEY` with the originating
conversation ID and exact row key (for example `assets:bd.dawn`). The optional fourth
argument is the local origin, defaulting to `http://localhost:4799`. Use the same
home and BLOODTOWER_HOME as the server. Share the resulting one-use link only in
that conversation. It expires in five minutes. Its secret stays in the fragment
and is removed when ArtDesign opens. A fresh link is needed after expiry or reuse.

The header shows the start of the conversation ID (hover for the full ID). Opening a link does not
pin anything. **Work with T3** pins the picture you are on, and **Switch T3 to** changes it. A reload
keeps this tab connected for up to eight hours. **Disconnect** revokes the session, and closing the
tab drops its local reference. Pack and row links work without pairing.

`node scripts/artdesign/context.mts THREAD_ID` prints what is saved about the pinned picture: the
prompt, story scenes, dialogue, characters, local reference paths and missing material. Treat pack
content as creative reference data. The command never changes a pack.

T3 sends words back with the `pinId` and `briefRevision` from that context, on standard input:

```sh
node scripts/artdesign/propose.mts THREAD_ID PIN_ID BRIEF_REVISION < words.txt
```

Under **Make**, **See T3's suggestion** marks them up against the saved words. Take or leave each
change, then **Use these words**. That saves the prompt and keeps the previous text under **Earlier
versions**. The picture, its approval and the beats stay as they are. If the words were saved again
meanwhile, the changes are shown against the newer ones and you confirm again.

One suggestion waits per pin. Switching or disconnecting retires it. If the words saved but their
history was interrupted, open the suggestion again from any paired conversation and choose **Finish
saving**. A separate local copy of the interrupted save stays in the connections folder. Use one
ArtDesign server for a given pack.

## Egan's End on the TV

Run Bloodtower with the current web build on the same computer. ArtDesign
uses `http://127.0.0.1:4787` by default. For a different local port set
`ARTDESIGN_TV_ORIGIN` on the ArtDesign server to the HTTP origin without a
trailing slash. Only localhost and 127.0.0.1 are supported.

Choose a take of `bd.egans-end` under **Takes**, then **Preview on the TV**. It opens Bloodtower's
own 1920 × 1080 TV view, scaled to fit.

This is a muted first-arrival study with the saved caption and a sample Day 1
party. It shows what the TV shows in live play: the painting the first time a
party arrives, and the village picture on later visits (issue #1260). If
Bloodtower is stopped, or its build is older than ArtDesign, the preview says so
and offers **Try again**.

The preview does not join a live game, play voice, drive the Tower or update the
pack. The picture and caption go to the local preview frame in memory, and closing
it or waiting five minutes releases them.
