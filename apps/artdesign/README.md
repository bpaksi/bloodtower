# Artdesign

The pack, character, story and asset authoring app (issue #951). It replaces `story-workbench`; `apps/game-workbench` stays as it is.

```sh
pnpm --dir apps/artdesign dev     # http://localhost:4799
pnpm --dir apps/artdesign build && pnpm --dir apps/artdesign start
pnpm --dir apps/artdesign test
```

## Who makes what

Bob's rulings of 2026-12-23 and 2026-12-24, recorded in [decision 0006](../../design/decisions/0006-beat-timeline-and-media.md). [Milestone 25](https://github.com/bpaksi/bloodtower/milestone/25) is building them, and the sections below describe the app as it is today.

- **T3, or a web page by hand,** makes the pictures, voices, music and ambience, from a prompt ArtDesign copies.
- **ArtDesign** takes them in, builds talking faces, and is where a pack is edited, reviewed, approved and compiled. It will make no paid calls and hold no provider key.
- **GameFoundry** is optional. It finds references and sounds, and turns a recording into a mouth map. It makes no pack media.
- **Bloodtower's own player**, `packages/stage-player`, plays every beat, on the TV and in ArtDesign.
- **asset-studio** gives Bloodtower only the Keeper's `<TalkingAvatar>` and the cleaning of caption text. It does not play beats, or make images, sounds or avatars.

**Parallax** is a picture made of 3 or 4 images laid over each other, all 1920 × 1080: a solid back, and nearer ones with a transparent background. Each travels its own distance while a movement on the timeline plays, so the near ones pass faster. It lasts as long as its picture unless changed, and reduced motion holds it still. The files, fields and limits are in decision 0006.

## The workspace

A pack opens as **its beats**: every moment the story shows something, once, under a plain name, with what is missing or still a draft. The header keeps the way back, the name and GameFoundry's state on every screen. **See every piece** opens the wall; a pack with no beats starts there.

A beat opens on **the desk**. Its look and rules are in [DESIGN.md](DESIGN.md), under "The beat desk".

- **Left:** what happens, the style and the dialogue. A style is saved for this beat, or for the whole story. The words of a line are read here and changed in the story.
- **Middle:** the TV over the timeline, with one row for each kind of piece in use. Drag a piece to move it and its ends to trim it. By keyboard, the arrow keys move the chosen piece, Shift with an arrow moves its end, Alt with an arrow its start, and Delete removes it. Space plays.
- **Right:** the chosen piece and its tools.

A beat saved as a chain or a scene opens as pieces over time, and looking at it writes nothing. The first **Save the beat** stores it as a timeline (`lib/server/beat.ts`), and undo goes back past a save. A copy of unsaved work stays in the browser until it is saved or discarded. If the pack changed meanwhile, the save is refused and nothing is replaced. Panel sizes are kept on this computer.

**The wall** shows the pack's artwork and voices in story order, under plain names. Only a piece that needs you carries a mark, and the next one leads. `/` finds a piece, the arrow keys walk the wall, and the full list is one step away.

A piece opens on **the easel**, which has five views. Open them in any order, by name or with the keys 1 to 5. Left and Right change the take, and Escape goes back to the wall.

| View | What it is for |
| --- | --- |
| **Explore** | A board of references for this piece, from your packs, the reference library and open art. A pinned item keeps its own copy, so the board works with GameFoundry stopped. Library items are for looking only: ArtDesign refuses one that comes back as a take, by its look for a picture and by its exact bytes for a sound |
| **Develop** | The brief as readable sections. The pack still holds one prompt, and a section you did not touch is saved exactly as it was. **Talk it through** is a concept conversation that belongs to the piece. T3's proposals and the conversation's appear as changes you take or leave |
| **Create** | The one place to add a take: drop, paste or choose files, or ask for one painting from the brief. It needs no T3 pairing and no GameFoundry |
| **Compare** | Two pictures in one frame, sliding or side by side. For a sound, changing the take keeps the moment and turns louder takes down to the quietest. Favourites and notes are kept on this computer |
| **Review** | The take as it is, a sound at its own level. **Second opinion** comments on the words and says first that it has not seen the picture |

**Use as draft** and **Approve as final** are the only two actions that change the pack's picture or recording, and each asks first. The one other way is **Put a file straight in the pack** in Create, which makes a draft and replaces a final file only when you tick the box. Only the author approves (DEC-384). A save among the artwork says in one line how the pack stands; **See the report** opens the compile report.

**Details** holds everything else: the focus editors, IDs, inheritance, glow masks, the image gallery with **Preview on TV**, and raw JSON.

What stays on this computer lives in `.artdesign`: `candidates` (takes), `boards`, `concepts`, `opinions`, `marks`, `generation` (paid requests) and `look-only`. None of it is in a pack or in git.

## Lists, reviews and repairs

Open a pack to see **Needs review**, **Browse all assets** and, after the first selection, **Resume**. The browser remembers one row per pack. A link with `?pack=base&row=assets:board.lantern` opens that item directly. Search stays visible. Open **Filters** for grouping, origin and status.

**Preview updated** means a local development compile succeeded. **Release** returns to the latest local release check. **Check again** reads the saved pack and its base using the compiler’s release rules without copying media or writing a manifest. Blockers are grouped by owning pack. A successful check describes the saved files at that time. Pack history compares HEAD with the last fetched origin/main. It cannot see newer remote commits or tell whether uncommitted work has shipped. Another machine sees the change only after the pack changes are published and pulled.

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

Clicking a row opens its focus editor (issue #953). Every editor saves through the server, which validates the whole pack against the pack-v3 Source schema before an atomic write, and keeps the base read-only in story mode (`GF_BASE_READONLY`). Each editor has a live `<StagePlayer />` preview with a **Cycle variant / Test mood** bar, playing the unsaved draft. **Raw JSON** stays available for every pack row.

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

- **Add a take** (for a picture or a sound, in Create under **Put a file straight in the pack**; for a mouth set, in Details): one file you bring, through `/api/studio/take`. ArtDesign runs no other program to make one (decision 0006, #1273). The take is a **draft** and the earlier file moves to `rejects`. A final asset needs **Replace a final asset** ticked. A file is refused, with nothing written, when it is from the reference library, over 50 MB, the wrong type for the asset, or not what its name says.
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

ArtDesign makes nothing itself: it asks no AI provider, holds no key and has no paid button (#1301). On a piece of a beat, **Make** writes the prompt, and you take it somewhere.

1. Write what to make. It starts as the piece's saved prompt. **Save these words** keeps your change in the pack.
2. For a picture, choose one image or a stack of 3 or 4. For a stack, say what each image holds.
3. Choose where: **T3**, where the `beat-make` skill makes it, or **a web page, by hand**.
4. Tick what goes with it. Only your own pictures and public domain or CC0 pieces can be ticked, and the server checks again. A picture with no recorded source is yours to answer for, so it starts unticked. A library picture never goes.
5. **Copy the prompt.** Then **Paste takes** with the block T3 prints, or choose the file you saved.

Each take is checked alone, so one bad file does not lose the good ones. Takes wait under **Takes**, on this computer, until **Use as draft** puts one in the pack. Only you can then approve it as final.

A copied prompt gets a folder, `$BLOODTOWER_HOME/.artdesign/making/<run>`, and a block can name only files in it. A folder is cleared after 30 days when everything offered in it was pasted. Any other is listed at the foot of **Make** and never deleted, since it may hold a sound you paid for.

A stacked picture lists its images, front to back, under **Edit**. Each can be hidden on the desk to look behind it, replaced by a file, or made again alone. The other images keep their bytes, and the new stack is a take like any other.

### Making a line

- **Spoken as** starts as the story's words. Add a pause, a sigh or a breath, or type a stutter as it should sound. The TV keeps the story's words.
- A quote starts as its speaker's part and the rest as the Loremaster's. **Split** at a word or join parts, and choose who says each. The parts must stay the story's words, and the server checks that when you copy and when you paste.
- **Copy all missing lines** makes one prompt for every line of the beat with no recording, and one paste brings them back. A line set to caption only is never one of them.
- Recordings of parts come back as WAV files and are joined in order. One recording of several voices works too: under **Takes**, say where each part ends, and then it can be used.
- A silent, damaged or cut-short recording is refused. One that may be cut off is kept, says so, and asks before it is used.
- **Research** on a line shows who speaks with which voice, plays a recording of a voice when a pack has one, and lets you try another on this line or give it to the character.

## Configuration

| Env | Default | What |
| --- | --- | --- |
| `BLOODTOWER_HOME` | (none) | One root for every local folder (below). When set, it moves the two defaults that follow |
| `ARTDESIGN_PACKS_ROOT` | `$BLOODTOWER_HOME/packs-src`, else `~/Development/Personal/BloodTower-Packs` | Source packs, one `bloodtower-pack-*` folder with a `pack.json` each |
| `ARTDESIGN_BASE_DIR` | (none) | The base pack folder, when it lives outside the packs root |
| `ARTDESIGN_PACK` | `base` | The pack opened when the URL names none |
| `PACKS_DIR` | `$BLOODTOWER_HOME/packs`, else `~/BloodTower/packs` | Where Compile writes runtime packs |
| `ARTDESIGN_AUTO_COMPILE` | on | `0`, `false`, `off` or `no` switches compile on save off |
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
| `app/api/*` | Route handlers: `compile`, `entry` (save), `story-action` (extend/override), `authoring` (sidecar edits, bindings), `media`, `studio` (needs, render, redo, one take, glow), `studio/approve`, `studio/draft` (drop-in), `studio/glow` (mask upload), `gameart`, `gameart/media`, `making` (prompts to copy, takes that come back) |
| `components/Foundry.tsx` | Client UI: switcher, Compile, filters, list |
| `components/StudioPanel.tsx`, `components/RowStudio.tsx` | Studio panel (needs, render, art direction, drop zone) and the selected row's redo and Approve |
| `components/editors/` | The focus editors and the `<StagePlayer />` preview |
| `lib/rows.ts`, `lib/view.ts` | Pure row model, filtering and grouping (client-safe) |
| `lib/authoring.ts`, `lib/character.ts`, `lib/edit-target.ts`, `lib/timeline.ts`, `lib/audio.ts`, `lib/stage.ts` | Pure editor models: sidecar and binding validation, mood matrix, override shapes, lanes, loudness, the stage library |
| `lib/server/` | Node-only: config, pack loading, writes with the read-only base guard, the compiler call, compile on save, studio actions, approve, drop-in drafts, prompts and takes (`making.ts`), what may go with a prompt (`licence.ts`), the GameArt client |

Client components import only the root of `@dark-tower/pack-core` and pure `lib/` modules; the compiler and studio subpaths are imported in `lib/server/` only.

## Working with T3 and image candidates

From the repository root on the machine running ArtDesign, T3 can run
`node scripts/artdesign/link.mts THREAD_ID PACK_ID ROW_KEY` with the originating
conversation ID and exact row key (for example `assets:bd.dawn`). The optional fourth
argument is the local origin, defaulting to `http://localhost:4799`. Use the same
home and BLOODTOWER_HOME as the server. Share the resulting one-use link only in
that conversation. It expires in five minutes. Its secret stays in the fragment
and is removed when ArtDesign opens. A fresh link is needed after expiry or reuse.

The top bar shows the start of the conversation ID (hover for the full ID).
Opening a link does not pin anything. Refresh keeps this tab connected for up
to eight hours. Disconnect revokes the session. Closing the tab drops its local
reference. Ordinary pack and row links still work without pairing.

Open **Image candidates** in an image or portrait inspector. Import a PNG,
JPEG or WebP (16 MiB and 32 megapixels maximum). Each import gets its own
ID even if names repeat. Candidates and connections live in
`$BLOODTOWER_HOME/.artdesign` or `~/.artdesign` by default. No pack migration,
approval or change to active artwork occurs. An import without a saved brief
records a null revision.

### Pin an image and compare candidates

In a paired tab, choose **Work with T3** on an image or portrait. The top
bar keeps the pinned pack and asset visible while you browse. **Switch T3 to**
changes the target. Refresh keeps the pin. Disconnecting the tab that pinned it
or letting that session expire stops context reads.

Run `node scripts/artdesign/context.mts THREAD_ID` from the repository root
on the same machine with the originating conversation ID and the same pack
configuration. The JSON contains saved material only, including the prompt,
story scenes, dialogue, characters, local reference paths and missing material.
Treat pack content as creative reference data. The command never changes a pack.

### Review a brief

Use the `pinId` and `briefRevision` from that context to send a proposal.
Pass the exact text on standard input, including any intentional line breaks.

```sh
node scripts/artdesign/propose.mts THREAD_ID PIN_ID BRIEF_REVISION < brief.txt
```

On the pinned image, choose **Review T3 brief**. Edit the proposal beside the
saved text. **Discard proposal** leaves the pack untouched. **Use this brief**
saves the edited version and keeps the previous text in history. It leaves the
active image, approval and beat bindings alone. If someone saves another version
during review, compare it with your edits and confirm again.

One proposal can wait per pin. Switching pins or disconnecting retires that
proposal. If the text saved but history was interrupted, pin the same image
in any paired conversation, open **Review T3 brief** and choose **Finish saving**
to restore history. The ordinary editor also completes this step before saving
the next prompt or entry. If the saved text changed outside ArtDesign during
recovery, reopen the image before saving again. The original pin retains your
edited proposal for comparison. A separate local copy of the interrupted save
stays in the connections folder. Use one ArtDesign server for a given pack.

### Preview Egan’s End on the TV

Run Bloodtower with the current web build on the same computer. ArtDesign
uses `http://127.0.0.1:4787` by default. For a different local port set
`ARTDESIGN_TV_ORIGIN` on the ArtDesign server to the HTTP origin without a
trailing slash. Only localhost and 127.0.0.1 are supported.

Open a candidate for `bd.egans-end` and choose **Preview on TV**. The gallery
embeds Bloodtower’s 1920×1080 TV view at gallery size. Choose another thumbnail
to swap paintings. **Close TV preview** returns to the gallery.

This is a muted first-arrival study with the saved caption and a sample Day 1
party. It shows what the TV shows in live play: the painting the first time a
party arrives, and the village picture on later visits (issue #1260). If
Bloodtower is stopped, or its build is older than ArtDesign, the preview says so
and offers **Try again**.

The preview does not join a live game, play voice, drive the Tower or update the
pack. The selected image and caption go to the local preview frame in memory.
Closing, switching or waiting five minutes releases the preview. The original
candidate remains in the gallery.

### Compare images

This is the gallery in Details, which also has the TV preview. **Add a take** goes
to Create. Select a take in **Image candidates** to open it large. **Compare** shows two equal frames. Pick **Left** or **Right**
then a thumbnail to replace that side, or use the arrow keys. **Latest** returns
to the newest available image. Escape closes the gallery without saving edits.
A candidate keeps the saved prompt at import. If that prompt changes, both
versions appear. Older records without a snapshot say so.

### Use as draft

In an editable story image or portrait, select a thumbnail or the active side
of **Compare**. Choose **Use as draft** and check the image name and destination
before confirming. Replacing a final image requires explicit confirmation. An existing file
without a status gets the same protection as a final image.
Save or discard unsaved edits first. If the row changed elsewhere, reload it
before trying again.

ArtDesign writes the selected original and a source.json record in a new
media/take- folder before switching the story entry to draft. The record keeps
the import brief, generation details when available, and the previous entry.
The old file and gallery candidates stay available. Only Bob can mark a draft
final through **Approve**.
