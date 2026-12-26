import { createHash } from "node:crypto";
import { copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { ZodError } from "zod";
import type { AtomicKind } from "../assets.ts";
import { resolvePresentation } from "../character.ts";
import { relativeFileSchema } from "../ids.ts";
import { type StackLayer, stackIssues } from "../stack.ts";
import { soundMs } from "../studio/beat/duration.ts";
import { mouthMapSchema, type RuntimeVoicePart } from "../talk.ts";
import type { CompileMode } from "./checks.ts";
import { hasTransparency } from "./image-alpha.ts";
import { type ImageSize, imageSize } from "./image-size.ts";
import { type CompileIssue, issue } from "./issues.ts";
import type { MergedPack } from "./merge.ts";

const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp"];
const SOUND_EXT = [".ogg", ".mp3", ".wav", ".m4a", ".opus"];

/** A1-15: the file types each media kind may use. */
export const MEDIA_EXTENSIONS: Partial<Record<AtomicKind, readonly string[]>> = {
  image: IMAGE_EXT,
  portrait: IMAGE_EXT,
  mouth_set: IMAGE_EXT,
  voice: SOUND_EXT,
  sfx: SOUND_EXT,
  ambient: SOUND_EXT,
  music: SOUND_EXT,
  data: [".json"],
};

/** The size header of a JPEG can sit after large metadata, so read this much. */
const HEADER_BYTES = 256 * 1024;

/** One media file to place in the compiled pack: `dest` is relative to the pack folder. */
export interface MediaCopy {
  src: string;
  dest: string;
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isMissing = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function readHeader(path: string): Promise<Uint8Array> {
  const handle = await open(path, "r");
  try {
    const buffer = new Uint8Array(HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** The runtime path of an asset's media file: `media/<owning pack>/<file>`. */
export const mediaPath = (owner: string, file: string): string => `media/${owner}/${file}`;

/**
 * File rules on the merged pack: A1-15 file type per kind and readable images, A1-19 media that
 * does not exist (an error in a release, a warning in dev, D45), and A1-10 mouth frames the size of
 * their portrait (DEC-207), EF-6 masks the size of their painting, and the `ST-` rules on a picture's stack. Returns the
 * issues, the files to copy, and the assets whose file is not there.
 */
export async function mediaIssues(
  pack: MergedPack,
  dirs: Record<string, string>,
  mode: CompileMode,
): Promise<{ issues: CompileIssue[]; copies: MediaCopy[]; missing: Set<string> }> {
  const issues: CompileIssue[] = [];
  const copies: MediaCopy[] = [];
  const missing = new Set<string>();
  const sizes = new Map<string, ImageSize>();
  const missingSeverity = mode === "release" ? "error" : "warning";

  for (const [id, asset] of Object.entries(pack.assets)) {
    if (asset.type !== "atomic" || asset.file === undefined) continue;
    const owner = pack.assetOwner[id] ?? pack.id;
    const dir = dirs[owner];
    if (dir === undefined) continue;
    const path = `assets.${id}.file`;
    const allowed = MEDIA_EXTENSIONS[asset.kind];
    const ext = extname(asset.file).toLowerCase();
    if (allowed && !allowed.includes(ext)) {
      issues.push(
        issue(
          "error",
          "A1-15",
          "media-kind",
          owner,
          path,
          `${asset.kind} ${id} is ${asset.file}; a ${asset.kind} is ${allowed.join(", ")}.`,
        ),
      );
      continue;
    }
    const src = join(dir, asset.file);
    try {
      if (!(await fileExists(src))) {
        missing.add(id);
        issues.push(
          issue(
            missingSeverity,
            "A1-19",
            "media-missing",
            owner,
            path,
            `asset ${id} names ${asset.file}, which is not in pack ${owner}.`,
          ),
        );
        continue;
      }
      if (allowed === IMAGE_EXT) {
        const size = imageSize(await readHeader(src));
        if (size === undefined) {
          issues.push(
            issue(
              "error",
              "A1-15",
              "media-kind",
              owner,
              path,
              `${asset.kind} ${id} (${asset.file}) is not a readable PNG, JPEG or WebP image.`,
            ),
          );
          continue;
        }
        sizes.set(id, size);
      }
    } catch (error) {
      issues.push(
        issue(
          "error",
          "A1-19",
          "media-read",
          owner,
          path,
          `cannot read ${src}: ${errorText(error)}`,
        ),
      );
      continue;
    }
    copies.push({ src, dest: mediaPath(owner, asset.file) });
  }

  if (pack.cover !== undefined && pack.coverOwner !== undefined) {
    const dir = dirs[pack.coverOwner];
    const src = dir === undefined ? undefined : join(dir, pack.cover);
    try {
      if (src !== undefined && (await fileExists(src))) {
        copies.push({ src, dest: pack.cover });
      } else {
        issues.push(
          issue(
            missingSeverity,
            "A1-19",
            "media-missing",
            pack.coverOwner,
            "cover",
            `the cover ${pack.cover} is not in pack ${pack.coverOwner}.`,
          ),
        );
      }
    } catch (error) {
      issues.push(
        issue(
          "error",
          "A1-19",
          "media-read",
          pack.coverOwner,
          "cover",
          `cannot read ${src}: ${errorText(error)}`,
        ),
      );
    }
  }

  for (const [id, asset] of Object.entries(pack.assets)) {
    if (asset.type !== "atomic" || asset.stack === undefined) continue;
    const owner = pack.assetOwner[id] ?? pack.id;
    const dir = dirs[owner];
    if (dir === undefined) continue;
    const found = await stackFileIssues(id, asset.stack, owner, dir, sizes.get(id));
    issues.push(...found.issues);
    copies.push(...found.copies);
  }

  for (const [id, asset] of Object.entries(pack.assets)) {
    if (asset.type !== "atomic" || asset.file === undefined) continue;
    if (asset.mouth_map === undefined && !asset.parts?.some((part) => part.endMs !== undefined)) {
      continue;
    }
    const owner = pack.assetOwner[id] ?? pack.id;
    const dir = dirs[owner];
    if (dir === undefined || missing.has(id)) continue;
    const found = await recordingIssues(id, asset.file, asset, owner, dir);
    issues.push(...found.issues);
    copies.push(...found.copies);
  }

  issues.push(...mouthSizeIssues(pack, sizes), ...maskSizeIssues(pack, sizes));
  return { issues, copies, missing };
}

/**
 * The `ST-` rules on one picture's stack (decision 0006). A stack is made whole or not at all, so
 * a missing image is an error in dev too. `still` is the size of the picture itself, when it has
 * a readable file; without one the images are held to the size of the back.
 */
async function stackFileIssues(
  id: string,
  stack: readonly StackLayer[],
  owner: string,
  dir: string,
  still: ImageSize | undefined,
): Promise<{ issues: CompileIssue[]; copies: MediaCopy[] }> {
  const issues: CompileIssue[] = [];
  const copies: MediaCopy[] = [];
  const add = (rule: string, code: string, index: number, message: string): void => {
    issues.push(
      issue(
        "error",
        rule,
        code,
        owner,
        `assets.${id}.stack.${index}`,
        `the stack of ${id}: ${message}`,
      ),
    );
  };
  for (const found of stackIssues(stack)) add(found.rule, found.code, found.index, found.message);
  let want = still;
  for (const [index, { name, file }] of stack.entries()) {
    const src = join(dir, file);
    let size: ImageSize | undefined;
    let transparent: boolean;
    try {
      if (!(await fileExists(src))) {
        add("ST-2", "stack-missing", index, `"${name}" is ${file}, which is not in pack ${owner}.`);
        continue;
      }
      if (!IMAGE_EXT.includes(extname(file).toLowerCase())) {
        throw new Error(`an image is ${IMAGE_EXT.join(", ")}`);
      }
      const bytes = await readFile(src);
      size = imageSize(bytes);
      transparent = hasTransparency(bytes);
    } catch (error) {
      add(
        "ST-2",
        "stack-unreadable",
        index,
        `cannot read "${name}" (${file}): ${errorText(error)}`,
      );
      continue;
    }
    copies.push({ src, dest: mediaPath(owner, file) });
    want ??= size;
    if (size !== undefined && want !== undefined) {
      if (size.width !== want.width || size.height !== want.height) {
        add(
          "ST-3",
          "stack-size",
          index,
          `"${name}" is ${size.width}x${size.height}, and the picture is ${want.width}x${want.height}.`,
        );
      }
    }
    if (index === 0 && transparent) {
      add("ST-4", "stack-back", index, `"${name}" is the back, and part of it is see-through.`);
    }
    if (index > 0 && !transparent) {
      add(
        "ST-5",
        "stack-solid",
        index,
        `"${name}" has no see-through part, so it would hide everything behind it.`,
      );
    }
  }
  return { issues, copies };
}

/** How far a part may end past a recording: programs measure one file a little differently. */
const PART_SLACK_MS = 100;

/**
 * TK-2 (decision 0006): a mouth map is of this very recording, and no part ends after it. A wrong map
 * would move a mouth to other words, so it is an error in dev too.
 */
async function recordingIssues(
  id: string,
  file: string,
  asset: { mouth_map?: string | undefined; parts?: readonly RuntimeVoicePart[] | undefined },
  owner: string,
  dir: string,
): Promise<{ issues: CompileIssue[]; copies: MediaCopy[] }> {
  const issues: CompileIssue[] = [];
  const copies: MediaCopy[] = [];
  const add = (code: string, path: string, text: string): void => {
    issues.push(
      issue("error", "TK-2", code, owner, `assets.${id}.${path}`, `TK-2: ${id}: ${text}`),
    );
  };
  const { mouth_map: map, parts = [] } = asset;
  let bytes: Buffer;
  try {
    bytes = await readFile(join(dir, file));
  } catch (error) {
    add("talk-map", "file", `cannot read ${file}: ${errorText(error)}`);
    return { issues, copies };
  }
  const end = Math.max(0, ...parts.map((part) => part.endMs ?? 0));
  const length = end === 0 ? undefined : soundMs(bytes);
  if (length !== undefined && end > length + PART_SLACK_MS) {
    add("talk-parts", "parts", `a part ends at ${end} ms, and the recording is ${length} ms long.`);
  }
  if (map === undefined) return { issues, copies };
  const src = join(dir, map);
  try {
    const { sha256 } = mouthMapSchema.parse(JSON.parse(await readFile(src, "utf8")));
    if (sha256 === createHash("sha256").update(bytes).digest("hex")) {
      copies.push({ src, dest: mediaPath(owner, map) });
    } else {
      add("talk-map", "mouth_map", `${map} was made from another recording.`);
    }
  } catch (error) {
    const why = error instanceof ZodError ? "it is not a mouth map" : errorText(error);
    add("talk-map", "mouth_map", `cannot use ${map}: ${why}.`);
  }
  return { issues, copies };
}

/** EF-6 (decision 0007): a mask is its painting's exact pixel size. */
function maskSizeIssues(pack: MergedPack, sizes: Map<string, ImageSize>): CompileIssue[] {
  return Object.entries(pack.assets).flatMap(([id, asset]) => {
    if (asset.type !== "atomic" || asset.mask_of === undefined) return [];
    const got = sizes.get(id);
    const want = sizes.get(asset.mask_of);
    if (!got || !want || (got.width === want.width && got.height === want.height)) return [];
    return [
      issue(
        "error",
        "EF-6",
        "mask-size",
        pack.assetOwner[id] ?? pack.id,
        `assets.${id}.file`,
        `EF-6: mask ${id} is ${got.width}x${got.height}, but ${asset.mask_of} is ${want.width}x${want.height}.`,
      ),
    ];
  });
}

/** A1-10 (DEC-207): every mouth frame is its portrait's exact pixel size, per mood. */
function mouthSizeIssues(pack: MergedPack, sizes: Map<string, ImageSize>): CompileIssue[] {
  const issues: CompileIssue[] = [];
  const reported = new Set<string>();
  for (const [id, character] of Object.entries(pack.characters)) {
    const moods = [undefined, ...Object.keys(character.presentation.moods)];
    for (const mood of moods) {
      const slots = resolvePresentation(character.presentation, mood);
      for (const portrait of slots.portrait.refs) {
        const want = sizes.get(portrait);
        if (!want) continue;
        for (const mouth of slots.mouths.refs) {
          const strip = sizes.get(mouth);
          const set = pack.assets[mouth];
          // A set that says how many mouths it holds is a strip of them.
          const across = (set?.type === "atomic" && set.frames) || 1;
          const got = strip && { ...strip, width: strip.width / across };
          const key = `${portrait}\u0000${mouth}`;
          if (!got || reported.has(key)) continue;
          if (got.width === want.width && got.height === want.height) continue;
          reported.add(key);
          issues.push(
            issue(
              "error",
              "A1-10",
              "media-size",
              pack.assetOwner[mouth] ?? pack.id,
              `characters.${id}.presentation`,
              `character ${id}: mouth frame ${mouth} is ${got.width}x${got.height}, but portrait ${portrait} is ${want.width}x${want.height} (DEC-207).`,
            ),
          );
        }
      }
    }
  }
  return issues;
}

interface CacheEntry {
  src: string;
  size: number;
  mtimeMs: number;
  sha256: string;
}

export const CACHE_FILE = ".compile-cache.json";

export interface MediaSync {
  copied: string[];
  skipped: string[];
  removed: string[];
}

async function readCache(
  file: string,
  pack: string,
  issues: CompileIssue[],
): Promise<Record<string, CacheEntry>> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return {};
    issues.push(
      issue(
        "warning",
        "A1-19",
        "media-cache",
        pack,
        CACHE_FILE,
        `cannot read the media cache, so every file is checked: ${errorText(error)}`,
      ),
    );
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, CacheEntry>;
    }
    throw new Error("the cache is not an object");
  } catch (error) {
    issues.push(
      issue(
        "warning",
        "A1-19",
        "media-cache",
        pack,
        CACHE_FILE,
        `the media cache is not valid, so every file is checked: ${errorText(error)}`,
      ),
    );
    return {};
  }
}

/**
 * Copy only what changed into the compiled pack folder. A file whose size and mtime match the
 * cache is skipped unread; otherwise its hash decides. A file is copied to a temp name and renamed
 * into place, and its cache entry is recorded only after that succeeds. Files the last compile
 * placed and this one does not are removed, but only when every copy succeeded: a failed sync
 * leaves the last good output and its cache entries as they were. Never throws: a failure is an
 * error issue.
 */
export async function syncMedia(
  outPackDir: string,
  copies: MediaCopy[],
  pack: string,
  issues: CompileIssue[],
): Promise<MediaSync> {
  const cacheFile = join(outPackDir, CACHE_FILE);
  const cache = await readCache(cacheFile, pack, issues);
  const next: Record<string, CacheEntry> = {};
  const result: MediaSync = { copied: [], skipped: [], removed: [] };
  let failed = false;

  for (const { src, dest } of copies) {
    const target = join(outPackDir, dest);
    try {
      const info = await stat(src);
      const cached = Object.hasOwn(cache, dest) ? cache[dest] : undefined;
      const present = await fileExists(target);
      const sameStat =
        cached?.src === src && cached.size === info.size && cached.mtimeMs === info.mtimeMs;
      if (present && cached && sameStat) {
        next[dest] = cached;
        result.skipped.push(dest);
        continue;
      }
      const sha256 = createHash("sha256")
        .update(await readFile(src))
        .digest("hex");
      const entry = { src, size: info.size, mtimeMs: info.mtimeMs, sha256 };
      if (present && cached?.sha256 === sha256) {
        next[dest] = entry;
        result.skipped.push(dest);
        continue;
      }
      await copyAtomic(src, target);
      next[dest] = entry;
      result.copied.push(dest);
    } catch (error) {
      failed = true;
      issues.push(
        issue(
          "error",
          "A1-19",
          "media-copy",
          pack,
          dest,
          `cannot copy ${src} to ${dest}: ${errorText(error)}`,
        ),
      );
    }
  }

  if (failed) {
    // Keep every entry the last compile recorded for a file this one did not place, so the old
    // output stays described and a later good compile still finds what to remove.
    for (const [dest, entry] of Object.entries(cache)) {
      if (!Object.hasOwn(next, dest)) next[dest] = entry;
    }
  }
  for (const dest of failed ? [] : Object.keys(cache)) {
    if (Object.hasOwn(next, dest)) continue;
    // The cache is a file on disk: never remove anything outside the compiled pack folder.
    if (!relativeFileSchema.safeParse(dest).success) {
      issues.push(
        issue(
          "warning",
          "A1-19",
          "media-cache",
          pack,
          CACHE_FILE,
          `the media cache names ${dest}, which is not a path inside the pack; it is left alone.`,
        ),
      );
      continue;
    }
    try {
      await rm(join(outPackDir, dest), { force: true });
      result.removed.push(dest);
    } catch (error) {
      issues.push(
        issue(
          "error",
          "A1-19",
          "media-remove",
          pack,
          dest,
          `cannot remove the stale ${dest}: ${errorText(error)}`,
        ),
      );
      next[dest] = cache[dest] as CacheEntry;
    }
  }

  try {
    await writeAtomic(cacheFile, `${JSON.stringify(next, null, 2)}\n`);
  } catch (error) {
    issues.push(
      issue(
        "warning",
        "A1-19",
        "media-cache",
        pack,
        CACHE_FILE,
        `cannot write the media cache; the next compile checks every file: ${errorText(error)}`,
      ),
    );
  }
  return result;
}

let tempCounter = 0;

/** A temp name next to `file`, unique to this process and call, so parallel writers never share one. */
const tempName = (file: string): string => `${file}.${process.pid}.${++tempCounter}.tmp`;

/** Put `write`'s temp file in place of `file`, removing the temp file if anything fails. */
async function replaceAtomic(file: string, write: (temp: string) => Promise<void>): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = tempName(file);
  try {
    await write(temp);
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch((cleanup: unknown) => {
      throw new AggregateError([error, cleanup], `cannot remove the temp file ${temp}`);
    });
    throw error;
  }
}

/** Write a file whole: a reader never sees half of it. */
export function writeAtomic(file: string, text: string): Promise<void> {
  return replaceAtomic(file, (temp) => writeFile(temp, text));
}

/** Copy a file whole: a failed copy leaves the old target untouched. */
function copyAtomic(src: string, target: string): Promise<void> {
  return replaceAtomic(target, (temp) => copyFile(src, temp));
}
