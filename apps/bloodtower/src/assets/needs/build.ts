import { basename, extname, join, resolve } from "node:path";
import {
  CAST_FILE,
  type CastEntry,
  readCast,
  readScript,
  SCRIPT_FILE,
  type ScriptLine,
} from "./authoring.ts";
import {
  assetKeys,
  cameraSchema,
  isAssetId,
  type Job,
  type JobCastMember,
  type JobLine,
  type JobMoment,
  type JobPicture,
  type JobSound,
  jobSchema,
} from "./deps.ts";
import { type Issue, issue, NeedsError, RULE } from "./issues.ts";
import {
  baseContentAssetsSchema,
  type PackEffect,
  packMetadataSchema,
  packV2Issues,
  type StoryPack,
  storyPackSchema,
} from "./protocols.ts";
import { errorText, isRecord, PackFiles } from "./source.ts";

/** The 16:9 Story board profile: drifting story paintings, the cover, places, foes (D1). */
export const DASHBOARD = "dashboard";
/** The 8:9 view half (and map half) at 4K: tomb sections, traps and Tower maps (ruling 7, DEC-583). */
export const VIEW_HALF = "view-half";
/** The 1:1 hero portrait (ruling 7, ruling 25, DEC-576). */
export const PORTRAIT = "portrait";
export const DEFAULT_PROFILES: Readonly<Record<string, { width: number; height: number }>> = {
  [DASHBOARD]: { width: 3840, height: 2160 },
  [VIEW_HALF]: { width: 1920, height: 2160 },
  [PORTRAIT]: { width: 2048, height: 2048 },
};

const kindOf = (id: string) => id.slice(0, id.indexOf("."));

/** A tomb section variant: `<place>~<left|ahead|right>-<corridor|wall>` (C5-05 §3, DEC-585). */
const TOMB_SECTION = /~(?:left|ahead|right)-(?:corridor|wall)$/;
/** A trap (`painting.trap-<name>`, DEC-606) or a Tower level map (`painting.tower-<level>-map`). */
const VIEW_HALF_ENTRY = /^(?:trap-[a-z0-9-]+|tower-[a-z0-9-]+-map)$/;

/**
 * The one default profile a picture is rendered for, by kind and size (ruling 7): hero
 * portraits are 2048 square, tomb sections, traps and Tower maps are 8:9, and every other
 * picture (16:9 story paintings, the cover, places, foes, items) stays on the dashboard.
 */
export const profileFor = (id: string, type: "still" | "portrait"): string => {
  const kind = kindOf(id);
  if (type === "portrait" || kind === "portrait") return PORTRAIT;
  if (kind === "painting") {
    const entry = id.slice(id.indexOf(".") + 1);
    if (TOMB_SECTION.test(entry) || VIEW_HALF_ENTRY.test(entry)) return VIEW_HALF;
  }
  return DASHBOARD;
};

/** DEC-344: the five moods of a cast member's stills, neutral first. */
export const MOODS = ["neutral", "friendly", "scared", "angry", "sly"] as const;
/** Speakers that are the Loremaster: audio and captions only, no portrait (D8). */
export const LOREMASTER_IDS: readonly string[] = ["narrator", "loremaster"];

/**
 * The Loremaster a `line` row in `assets[]` falls back to when the pack has no `cast.yaml`
 * entry for `narrator` (D48). The voice, Gemini TTS Charon, is provisional: the requirements
 * name it as the documented narrator voice, not as an approved Ruined Keep Loremaster voice.
 */
export const LOREMASTER_DEFAULT: CastEntry = {
  id: "narrator",
  name: "Loremaster",
  voice: { provider: "gemini-tts", voiceId: "Charon", style: "slow, low, ominous storyteller" },
};

export type SilentReason =
  | "fill-in"
  | "repeated"
  | "private"
  | "invalid-id"
  | "no-voice"
  | "legacy-inline";

/** A caption that is shown but never voiced, with the reason (DEC-349, D2). */
export interface SilentCaption {
  id?: string;
  speaker: string;
  text: string;
  reason: SilentReason;
  file: string;
  path: string;
}

/** A pack entry the job leaves out, with why. */
export interface Skipped {
  id: string;
  file: string;
  path: string;
  reason: string;
}

export interface BuildResult {
  job: Job;
  silent: SilentCaption[];
  skipped: Skipped[];
}

export interface BuildOptions {
  /**
   * Profiles every picture is rendered for. Default: `DEFAULT_PROFILES`, where each picture gets
   * the one profile `profileFor` picks and the job lists only the profiles its pictures use.
   */
  profiles?: Readonly<Record<string, { width: number; height: number }>>;
}

type Pos = { speaker: string; text: string; path: string };

const FILL_IN = /[{}]/;

/** Every `narrate` line in the manifest's chapters and game effects, with where it is. */
const inlineLines = (pack: StoryPack): Pos[] => {
  const out: Pos[] = [];
  const scan = (entry: { effects: PackEffect[] } | undefined, at: string) => {
    entry?.effects.forEach((effect, e) => {
      if (effect.kind !== "narrate") return;
      effect.lines.forEach((line, l) => {
        out.push({ speaker: line.speaker, text: line.text, path: `${at}.effects.${e}.lines.${l}` });
      });
    });
  };
  scan(pack.game.start, "game.start");
  scan(pack.game.end, "game.end");
  pack.chapters.forEach((chapter, c) => {
    scan(chapter.start, `chapters.${c}.start`);
    scan(chapter.end, `chapters.${c}.end`);
    chapter.timed_beats.forEach((beat, b) => {
      scan(beat, `chapters.${c}.timed_beats.${b}`);
    });
  });
  return out;
};

interface Manifest {
  packId: string;
  cover?: string;
  assets: StoryPack["assets"];
  inline: Pos[];
  /** The base pack: an id asset-studio cannot key is skipped, not an error (see `readArt`). */
  base?: true;
}

const readManifest = (files: PackFiles): Manifest | undefined => {
  const raw = files.data("pack.yaml");
  if (raw === undefined) return undefined;
  const base = isRecord(raw) && raw.format === 2 && raw.kind === "base-content";
  const story = isRecord(raw) && raw.format === 2 && !base;
  const parsed = base
    ? baseContentAssetsSchema.safeParse(raw)
    : story
      ? storyPackSchema.safeParse(raw)
      : packMetadataSchema.safeParse(raw);
  if (!parsed.success) {
    for (const found of packV2Issues(parsed.error)) {
      files.issues.push(issue("pack.yaml", found.path || "(file)", found.rule, found.message));
    }
    return undefined;
  }
  if (base) {
    // The base pack's pictures are its hero portraits (ruling 7); it has no cover or lines.
    const pack = parsed.data as { pack_id: string; assets: StoryPack["assets"] };
    return { packId: pack.pack_id, assets: pack.assets, inline: [], base: true };
  }
  if (story) {
    const pack = parsed.data as StoryPack;
    return {
      packId: pack.pack_id,
      ...(pack.cover === undefined ? {} : { cover: pack.cover }),
      assets: pack.assets,
      inline: inlineLines(pack),
    };
  }
  const meta = parsed.data as { pack_id: string; cover?: string };
  return {
    packId: meta.pack_id,
    ...(meta.cover === undefined ? {} : { cover: meta.cover }),
    assets: [],
    inline: [],
  };
};

/** The profiles a picture is rendered for, by its id and row type. */
type ProfilesOf = (id: string, type: "still" | "portrait") => string[];

/** The cover's picture and its glow mask (ruling 9): `cover:` or explicit `assets[]` rows. */
const COVER_ID = "painting.cover";
const COVER_GLOW_ID = "glow.cover";

const readArt = (
  files: PackFiles,
  manifest: Manifest,
  profilesOf: ProfilesOf,
  skipped: Skipped[],
): {
  pictures: JobPicture[];
  sounds: JobSound[];
  byPath: Map<string, string>;
  declared: ScriptLine[];
} => {
  const pictures: JobPicture[] = [];
  const declared: ScriptLine[] = [];
  const byPath = new Map<string, string>();
  const sounds: JobSound[] = [];
  const source = (rel: string | undefined, id: string, at: string): string | undefined => {
    if (rel === undefined) {
      files.issues.push(issue("pack.yaml", at, RULE.source, `${id} has no path to a source file.`));
      return undefined;
    }
    if (files.bytes(rel, `${at}.path`, "pack.yaml") === undefined) return undefined;
    return files.absolute(rel);
  };
  const validId = (id: string, at: string): boolean => {
    if (isAssetId(id)) return true;
    // The base pack's hand-made files keep ids the pack schema allows but asset-studio does not
    // (`snd.battle_start`, #671). They are already in the pack, so the job leaves them out.
    if (manifest.base) {
      skipped.push({
        id,
        file: "pack.yaml",
        path: at,
        reason: "not an asset-studio id (<kind>.<entry>, kebab-case): a hand-made base pack file",
      });
      return false;
    }
    files.issues.push(
      issue(
        "pack.yaml",
        `${at}.id`,
        RULE.id,
        `${id} is not a valid asset id: <kind>.<entry>[~<variant>], lowercase kebab-case.`,
      ),
    );
    return false;
  };

  // The cover is the one painting with a glow mask: exactly one `glow.cover`. Explicit
  // `painting.cover` / `glow.cover` rows (ruling 9) replace the copy derived from `cover:`.
  const coverRow = manifest.assets.findIndex((asset) => asset.id === COVER_ID);
  const glowRow = manifest.assets.findIndex((asset) => asset.id === COVER_GLOW_ID);
  if (coverRow === -1 && manifest.cover !== undefined) {
    const path = source(manifest.cover, COVER_ID, "cover");
    if (path !== undefined) {
      pictures.push({
        id: COVER_ID,
        kind: "painting",
        profiles: profilesOf(COVER_ID, "still"),
        source: path,
        glow: true,
      });
      byPath.set(manifest.cover, COVER_ID);
    }
  }
  if (glowRow !== -1 && coverRow === -1 && manifest.cover === undefined) {
    files.issues.push(
      issue(
        "pack.yaml",
        `assets.${glowRow}.id`,
        RULE.source,
        `${COVER_GLOW_ID} is the glow mask of ${COVER_ID}: declare ${COVER_ID} or set cover:.`,
      ),
    );
  }
  const coverPath = coverRow === -1 ? undefined : manifest.assets[coverRow]?.path;
  if (manifest.cover !== undefined && coverPath !== undefined && coverPath !== manifest.cover) {
    files.issues.push(
      issue(
        "pack.yaml",
        "cover",
        RULE.source,
        `cover: ${manifest.cover} is not the ${COVER_ID} row's file ${coverPath}; point cover: at it (ruling 9).`,
      ),
    );
  }
  manifest.assets.forEach((asset, a) => {
    const at = `assets.${a}`;
    // The cover's glow mask is built from painting.cover's source, never rendered from its own row.
    if (a === glowRow) {
      skipped.push({
        id: asset.id,
        file: "pack.yaml",
        path: at,
        reason: `the glow mask of ${COVER_ID}: asset-studio builds it from ${COVER_ID}'s source`,
      });
      return;
    }
    // Story art plays on the Story board only (C-03, D1): `ipad` and `phone` are rejected. A hero
    // portrait is the one exception: it is drawn for the iPad (ruling 7, ruling 25).
    const portraitOnIpad = asset.type === "portrait" && asset.target === "ipad";
    if (asset.target !== "storyboard" && !portraitOnIpad) {
      files.issues.push(
        issue(
          "pack.yaml",
          `${at}.target`,
          RULE.target,
          `${asset.id} targets ${asset.target}. Story pictures and sounds play on the Story board only; remove or retarget it.`,
        ),
      );
      return;
    }
    switch (asset.type) {
      case "still":
      case "portrait": {
        if (!validId(asset.id, at)) return;
        const path = source(asset.path, asset.id, at);
        if (path !== undefined) {
          pictures.push({
            id: asset.id,
            kind: kindOf(asset.id),
            profiles: profilesOf(asset.id, asset.type),
            source: path,
            ...(a === coverRow ? { glow: true } : {}),
          });
          if (asset.path !== undefined) byPath.set(asset.path, asset.id);
        }
        return;
      }
      case "music":
      case "ambient":
      case "sfx": {
        if (!validId(asset.id, at)) return;
        const path = source(asset.path, asset.id, at);
        const kind =
          asset.type === "sfx" ? "effect" : asset.type === "ambient" ? "ambience" : "music";
        if (path !== undefined) sounds.push({ id: asset.id, kind, source: path });
        return;
      }
      case "line":
        // A `line` row with speaker and text is a voiced line (D48); a bare one is a file.
        if (asset.speaker !== undefined && asset.text !== undefined) {
          if (!validId(asset.id, at)) return;
          declared.push({
            moment: "assets",
            id: asset.id,
            speaker: asset.speaker,
            text: asset.text,
            path: at,
          });
          return;
        }
        skipped.push({
          id: asset.id,
          file: "pack.yaml",
          path: at,
          reason: "a recorded line file: lines come from the script, not assets[]",
        });
        return;
      case "clip":
        skipped.push({
          id: asset.id,
          file: "pack.yaml",
          path: at,
          reason: "a clip: clips are parked (DEC-342)",
        });
        return;
    }
  });
  return { pictures, sounds, byPath, declared };
};

/**
 * `camera/<momentId>.json` sidecars: a drawn track (`still` is the picture's file in the pack)
 * or a named move (`move`, `speed`, `focus`, and `picture`: the picture's asset id).
 */
const readMoments = (files: PackFiles, byPath: ReadonlyMap<string, string>): JobMoment[] => {
  const moments: JobMoment[] = [];
  for (const name of files.jsonNames("camera")) {
    const file = `camera/${name}`;
    const stem = basename(name, extname(name));
    const raw = files.data(file);
    if (raw === undefined) continue;
    if (!isRecord(raw) || raw.id !== stem) {
      files.issues.push(
        issue(file, "id", RULE.camera, `The camera id must be the file name, ${stem}.`),
      );
      continue;
    }
    if (!isAssetId(stem)) {
      files.issues.push(
        issue(file, "id", RULE.id, `${stem} is not a valid moment id: <scene>.<moment>.`),
      );
      continue;
    }
    const { id: _id, picture: named, ...rest } = raw;
    const camera: Record<string, unknown> = "cues" in rest ? { track: rest } : rest;
    const checked = cameraSchema.safeParse(camera);
    if (!checked.success) {
      for (const found of checked.error.issues) {
        files.issues.push(
          issue(file, found.path.join(".") || "(file)", RULE.camera, found.message),
        );
      }
      continue;
    }
    const still = checked.data.track?.still;
    const picture =
      still === undefined
        ? typeof named === "string"
          ? named
          : undefined
        : (byPath.get(still) ?? byPath.get(`assets/${still}`));
    if (picture === undefined) {
      files.issues.push(
        issue(
          file,
          still === undefined ? "picture" : "track.still",
          RULE.camera,
          still === undefined
            ? "A named move names its picture asset id in `picture`."
            : `${still} is not the file of a picture in this pack.`,
        ),
      );
      continue;
    }
    moments.push({ id: stem, picture, camera: checked.data });
  }
  return moments;
};

interface Cast {
  members: JobCastMember[];
  lines: JobLine[];
  silent: SilentCaption[];
}

/** DEC-349, D2 and the manager defaults: which lines are voiced, and the cast they make. */
const buildCast = (files: PackFiles, manifest: Manifest, declared: readonly ScriptLine[]): Cast => {
  const castFile = files.has(CAST_FILE) ? readCast(files) : [];
  const script: ScriptLine[] = [...(files.has(SCRIPT_FILE) ? readScript(files) : []), ...declared];
  // D48: a declared line spoken by the Loremaster, with no cast.yaml entry, gets the built-in one.
  if (
    declared.some((line) => line.speaker === LOREMASTER_DEFAULT.id) &&
    !castFile.some((entry) => entry.id === LOREMASTER_DEFAULT.id)
  ) {
    castFile.push({ ...LOREMASTER_DEFAULT });
  }
  const byId = new Map<string, CastEntry>(castFile.map((c) => [c.id, c]));
  const seen = new Map<string, number>();
  for (const line of script) seen.set(line.text, (seen.get(line.text) ?? 0) + 1);

  const silent: SilentCaption[] = [];
  const lines: JobLine[] = [];
  for (const line of script) {
    const speaker = byId.get(line.speaker);
    if (speaker === undefined) {
      files.issues.push(
        issue(
          SCRIPT_FILE,
          `${line.path}.speaker`,
          RULE.speaker,
          `Speaker ${line.speaker} is not in cast.yaml.`,
        ),
      );
      continue;
    }
    // Once-only and fixed text, a valid stable id and a voiced speaker: else silent.
    const reason: SilentReason | undefined =
      line.target !== undefined
        ? "private"
        : !isAssetId(line.id)
          ? "invalid-id"
          : FILL_IN.test(line.text)
            ? "fill-in"
            : (seen.get(line.text) ?? 0) > 1
              ? "repeated"
              : speaker.voice === undefined
                ? "no-voice"
                : undefined;
    if (reason === undefined) {
      lines.push({ id: line.id, speaker: line.speaker, text: line.text });
    } else {
      silent.push({
        id: line.id,
        speaker: line.speaker,
        text: line.text,
        reason,
        file: SCRIPT_FILE,
        path: line.path,
      });
    }
  }
  // Legacy inline narrator captions: no id and no approved voice copy. Always silent.
  for (const legacy of manifest.inline) {
    silent.push({ ...legacy, reason: "legacy-inline", file: "pack.yaml" });
  }

  const voiced = new Set(lines.map((l) => l.speaker));
  const members: JobCastMember[] = castFile.map((entry) => {
    const speaks = voiced.has(entry.id) && entry.voice !== undefined;
    return {
      id: entry.id,
      name: entry.name,
      ...(speaks && entry.voice ? { voice: entry.voice } : {}),
      // Loremaster: audio only, never a portrait (D8). Others without a voiced line: stills only.
      moods: LOREMASTER_IDS.includes(entry.id) ? [] : [...MOODS],
    };
  });
  return { members, lines, silent };
};

/** asset-studio's own rules for the job, as file/path/rule issues placed in the pack. */
const jobIssues = (job: Job): Issue[] => {
  const checked = jobSchema.safeParse(job);
  if (checked.success) return [];
  return checked.error.issues.map((found) => {
    const [head, index] = found.path;
    const moment = head === "moments" && typeof index === "number" ? job.moments[index] : undefined;
    const file = moment ? `camera/${moment.id}.json` : "asset-job.json";
    return issue(file, found.path.join(".") || "(job)", RULE.job, found.message);
  });
};

/**
 * Reads a pack folder and builds its asset job (no status, no tower cue, nothing physical).
 * Throws `NeedsError` with every issue found; it never returns a half-valid job.
 */
export const buildJobFromDir = (
  story: string,
  packDir: string,
  options: BuildOptions = {},
): BuildResult => {
  const files = new PackFiles(packDir);
  const profiles = options.profiles ?? DEFAULT_PROFILES;
  const skipped: Skipped[] = [];
  const manifest = files.issues.length === 0 ? readManifest(files) : undefined;
  if (files.issues.length > 0 || manifest === undefined) throw new NeedsError(files.issues);
  if (manifest.packId !== story) {
    files.issues.push(
      issue(
        "pack.yaml",
        "pack_id",
        RULE.shape,
        `pack_id ${manifest.packId} is not the folder name ${story}.`,
      ),
    );
  }
  // Custom profiles stamp every picture with every profile; the defaults pick one each (ruling 7).
  const names = Object.keys(profiles);
  const profilesOf: ProfilesOf =
    options.profiles === undefined ? (id, type) => [profileFor(id, type)] : () => names;
  const art = readArt(files, manifest, profilesOf, skipped);
  const cast = buildCast(files, manifest, art.declared);
  const moments = readMoments(files, art.byPath);
  if (files.issues.length > 0) throw new NeedsError(files.issues);
  // The job lists the profiles its pictures use (the dashboard when it has none).
  const used = new Set(art.pictures.flatMap((picture) => picture.profiles));
  if (used.size === 0) used.add(DASHBOARD);

  const job: Job = {
    schema: 1,
    story,
    source: files.sourceHash(),
    profiles: Object.fromEntries(
      Object.entries(profiles)
        .filter(([name]) => options.profiles !== undefined || used.has(name))
        .map(([name, size]) => [name, { width: size.width, height: size.height }]),
    ),
    cast: cast.members,
    lines: cast.lines,
    pictures: art.pictures,
    moments,
    sounds: art.sounds,
  };
  const problems = jobIssues(job);
  if (problems.length === 0) {
    try {
      assetKeys(job);
    } catch (error) {
      problems.push(issue("pack.yaml", "assets", RULE.id, errorText(error)));
    }
  }
  if (problems.length > 0) throw new NeedsError(problems);
  return { job, silent: cast.silent, skipped };
};

/** Repo root from `src/assets/needs`. */
const REPO_ROOT = resolve(import.meta.dirname, "../../../../..");

/** The packs folder: `PACKS_DIR` when set, else `<repo>/packs`. */
export const defaultPacksDir = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  resolve(env.PACKS_DIR ?? join(REPO_ROOT, "packs"));

/** Builds the job for `<packsDir>/<story>` (default packs folder: `defaultPacksDir()`). */
export const buildJob = (
  story: string,
  options: BuildOptions & { packsDir?: string } = {},
): BuildResult =>
  buildJobFromDir(story, join(options.packsDir ?? defaultPacksDir(), story), options);
