---
name: bt-assets
description: Get the pictures, voices, music and sounds of a Bloodtower story made and into its pack, through ArtDesign. Use when Bob or a session says "render the assets", "make the assets for <story>", "what is missing in <story>", "pack the assets", or "redo <ID>: <note>".
---

# Bloodtower assets

Media is made in T3 or on a web page, taken in by ArtDesign, and approved there by a person (design decision 0006). Bloodtower's own player plays the beats. asset-studio makes nothing.

| Step | Where |
|---|---|
| See what is missing or still a draft | ArtDesign's list, for the pack |
| Choose references | ArtDesign copies a prompt that starts with `/beat-research`. Run it in T3 and paste the block back |
| Make a voice, music, ambience or a moving stack | `/beat-make` in T3. ArtDesign copies its prompt under **Make**, and takes its block back there |
| Build a whole beat, with ArtDesign closed | `/beat-build` in T3. It puts its drafts in the pack on a branch, and Bob reviews the beat in ArtDesign |
| Make a new picture | A web page by hand, with the prompt ArtDesign copies under **Make**. Bring the file back there |
| Use a take as the draft, approve it as final | The author, in ArtDesign |

## When someone asks

- **"Make" or "render the assets for a story":** list what is `missing` or `draft` in that pack's `pack.json`, grouped by type. Then say which ones ArtDesign should copy a prompt for. Do not start a batch: each paid request needs a yes, for it alone or for one priced list that names it.
- **"Redo `<ID>`: `<note>`":** check that the exact id is in that pack. If it is not, say so and never guess the nearest name. Then point to that asset in ArtDesign, where the note goes with the next prompt. Say so if it is `final`, because a new take does not replace it until the author chooses to.
- **"Pack the assets":** nothing to run. ArtDesign writes the file into the pack when the author uses a take. `pnpm pack:lint <pack folder>` checks it.

## Never

- Never mark an asset final or approve one for the author. Only a person approves, in ArtDesign (DEC-384).
- Never ask for, read, copy or pass an API key. Use only what the person has already set.
- Never make a paid request without a yes for that request, or for one priced list that names it. Never retry one by yourself.
- Never use asset-studio's own commands or `pnpm assets:*` to make a story's media. Those commands are left over from the older way.
