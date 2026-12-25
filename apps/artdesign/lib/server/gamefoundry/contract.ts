// The parts of GameFoundry's answers ArtDesign uses, and nothing else. Its server paths, container
// addresses and outside URLs stay behind.
import { createHash } from "node:crypto";
import { extname } from "node:path";
import { errorText, GfError } from "../../errors.ts";
import { isMouthShape, type MouthShape } from "../../mouths.ts";
import { Fields } from "./fields.ts";
import {
  getFetched,
  getFile,
  getJson,
  getOpened,
  NotThere,
  postJson,
  postRecording,
  readUpTo,
  type Source,
} from "./request.ts";

export type Page<T> = { total: number; more: boolean; items: T[] };

export type Credit = {
  /** The licence asks for a credit wherever the piece is used. */
  required: boolean;
  line: string;
  author: string;
  licenses: string[];
  /** The piece's own page. Absent when it is not a web link. */
  page?: string | undefined;
};

export type ArtFile = {
  name: string;
  type: string /** Downloaded, so it can be used. */;
  here: boolean;
};
export type Art = {
  id: number;
  title: string;
  kind: string;
  description: string;
  tags: string[];
  credit: Credit;
  /** Pictures on OpenGameArt's own site, to show while no file is `here`. Never fetched by the server. */
  previews: string[];
  files: ArtFile[];
  /** Only for a sound, from GameFoundry 0.4.0 on. */
  sound?: SoundFacts | undefined;
};
export type SoundFacts = {
  /** There is a sound file, here or to be fetched. */
  playable: boolean;
  /** Its sounds are inside a zip. */
  packed: boolean;
  loop: boolean;
  size?: string | undefined;
  /** Known only once the file has been played. */
  seconds?: number | undefined;
  /** Set only when no freer licence is offered. */
  shareAlike: boolean;
  gplOnly: boolean;
};
export type Sound = {
  name: string;
  archive?: string | undefined;
  size?: string | undefined;
  seconds?: number | undefined;
};
export type Archive = {
  name: string;
  size?: string | undefined;
  /** `closed` is not downloaded yet. */
  state: string;
  reason?: string | undefined;
};
export type Sounds = { sounds: Sound[]; archives: Archive[] };

export type Work = {
  museum: Museum;
  id: string;
  title: string;
  artist: string;
  date: string;
  credit: Credit;
  /** The museum's own id for the picture. Its address is built from this. */
  picture: string;
};
export const MUSEUMS = ["artic"] as const;
export type Museum = (typeof MUSEUMS)[number];
export type Works = Page<Work> & {
  /** Museums that did not answer. */
  silent: string[];
};

export type Reference = {
  id: number;
  title: string;
  collection: string;
  /** `image`, `document`, `audio`, `sfx` or `table`. */
  kind: string;
  /** Inside the library, for `referenceFile`. */
  path: string;
  tags: string[];
  summary: string;
};
/** One stretch of a reference's text. */
export type ReferenceText = Reference & {
  text: string;
  from: number;
  length: number;
  more: boolean;
};
export type Collection = { name: string; count: number };

export type Brief = {
  subject: string;
  traits: string[];
  mood: string[];
  palette: string[];
  sound: string[];
  style: string[];
  avoid: string[];
};
export type ConceptSummary = { id: string; subject: string; turns: number; updated: string };
export type Concept = {
  id: string;
  subject: string;
  brief: Brief;
  turns: { input: string; at: string }[];
  pinned: number[];
  rejected: number[];
  /** False: no language model took part, and GameFoundry split the words up by rule. */
  byModel: boolean;
  /** There is a language model, but it did not answer in the time GameFoundry gives it. */
  tooSlow?: boolean | undefined;
  candidates: Art[];
};
export type ConceptHandoff = {
  id: string;
  brief: Brief;
  picture: string;
  avoid: string;
  sound: string;
  pinned: Art[];
};

/** Safe to put in a link: never a script. */
const isWebLink = (link: string): boolean =>
  URL.canParse(link) && /^https?:$/.test(new URL(link).protocol);

/** The catalog mirrors one site. A preview from anywhere else is not one to put on the page. */
const onCatalogSite = (link: string): boolean =>
  URL.canParse(link) && new URL(link).origin === "https://opengameart.org";

const art = (item: Fields): Art => {
  const credit = item.in("attribution");
  const sourceUrl = credit.text("sourceUrl");
  return {
    id: item.number("id"),
    title: item.text("title"),
    kind: item.text("modality"),
    description: item.text("description"),
    tags: item.texts("tags"),
    credit: {
      required: credit.flag("required"),
      line: credit.text("creditLine"),
      author: credit.text("author"),
      licenses: credit.texts("licenses"),
      ...(isWebLink(sourceUrl) ? { page: sourceUrl } : {}),
    },
    previews: item.texts("previewUrls").filter(onCatalogSite),
    files: item.each("files", (file) => ({
      name: file.text("name"),
      type: file.text("mediaType"),
      here: file.flag("cached"),
    })),
    ...(item.has("sound") ? { sound: soundFacts(item.in("sound")) } : {}),
  };
};

const soundFacts = (item: Fields): SoundFacts => ({
  playable: item.flag("playable"),
  packed: item.flag("packed"),
  loop: item.flag("loop"),
  size: item.maybeText("size"),
  seconds: item.maybeNumber("seconds"),
  shareAlike: item.in("licence").flag("shareAlike"),
  gplOnly: item.in("licence").flag("gplOnly"),
});

const reference = (item: Fields): Reference => ({
  id: item.number("id"),
  title: item.text("title"),
  collection: item.text("collection"),
  kind: item.text("modality"),
  path: item.text("path"),
  tags: item.texts("tags"),
  summary: item.text("summary"),
});

const brief = (item: Fields): Brief => ({
  subject: item.text("subject"),
  traits: item.texts("traits"),
  mood: item.texts("mood"),
  palette: item.texts("palette"),
  sound: item.texts("audioFeel"),
  style: item.texts("styleNotes"),
  avoid: item.texts("negativeNotes"),
});

function page<T>(body: unknown, at: string, read: (item: Fields) => T): Page<T> {
  const fields = new Fields(body, at);
  return {
    total: fields.number("total"),
    more: fields.flag("hasMore"),
    items: fields.each("items", read),
  };
}

type Search = { q?: string | undefined; offset?: number | undefined; limit?: number | undefined };
const PAGE = 20;

export const searchArt = async (
  query: Search & { kind: "image" | "audio" | "effects" | "ambience" | "music" },
  source: Source = {},
): Promise<Page<Art>> =>
  page(
    await getJson(source, ["api", "art", "search"], {
      q: query.q,
      type: query.kind,
      limit: query.limit ?? PAGE,
      offset: query.offset ?? 0,
    }),
    "art search",
    art,
  );

/** Ids go into a path, so only a whole number gets there. */
function whole(id: number): string {
  if (!Number.isSafeInteger(id) || id < 0)
    throw new GfError("GF_BAD_REQUEST", "that id is no number.");
  return String(id);
}

export const artItem = async (id: number, source: Source = {}): Promise<Art> =>
  art(new Fields(await getJson(source, ["api", "art", "assets", whole(id)]), "art item"));

/** Every sound of a piece. `open` also downloads that zip, to list what is in it. */
export async function sounds(id: number, open?: string, source: Source = {}): Promise<Sounds> {
  const body = await getOpened(source, ["api", "art", "assets", whole(id), "sounds"], { open });
  const item = new Fields(body, "sounds");
  return {
    sounds: item.each("sounds", (sound) => ({
      name: sound.text("name"),
      archive: sound.maybeText("archive"),
      size: sound.maybeText("size"),
      seconds: sound.maybeNumber("seconds"),
    })),
    archives: item.each("archives", (archive) => ({
      name: archive.text("name"),
      size: archive.maybeText("size"),
      state: archive.text("state"),
      reason: archive.maybeText("reason"),
    })),
  };
}

/** One sound, downloaded by GameFoundry the first time. `member` is its path inside a zip. */
export async function soundFile(
  id: number,
  name: string,
  member?: string,
  source: Source = {},
): Promise<Media> {
  const type = MEDIA[extname(member ?? name).toLowerCase()];
  if (!type?.startsWith("audio/"))
    throw new GfError("GF_BAD_REQUEST", "This kind of sound file cannot be played here.");
  return {
    bytes: await getFetched(
      source,
      ["api", "art", "assets", whole(id), "files", ...name.split("/")],
      { member, fetch: "true" },
    ),
    type,
  };
}

// Museums. A work's picture is on the museum's own site. Its address is built here from the picture's
// id, so no address in an answer is ever followed.

const PICTURE_ID =
  /^https:\/\/www\.artic\.edu\/iiif\/2\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\//;
export const museumPictureUrl = (work: Pick<Work, "picture">): string =>
  `https://www.artic.edu/iiif/2/${work.picture}/full/843,/0/default.jpg`;

function work(item: Fields): Work {
  const id = item.text("id");
  const museum = item.text("museum");
  const picture = PICTURE_ID.exec(item.text("pictureUrl"))?.[1];
  if (museum !== "artic" || !/^\d{1,12}$/.test(id) || !picture)
    throw new GfError("GF_AI_RESPONSE", "GameFoundry: a museum's work is not one ArtDesign knows.");
  const page = item.text("url");
  return {
    museum,
    id,
    title: item.text("title"),
    artist: item.maybeText("artist") ?? "",
    date: item.maybeText("date") ?? "",
    picture,
    credit: {
      required: false,
      line: item.text("credit"),
      author: item.maybeText("artist") ?? "",
      licenses: item.texts("licenses"),
      ...(isWebLink(page) ? { page } : {}),
    },
  };
}

export async function searchMuseums(query: Search, source: Source = {}): Promise<Works> {
  try {
    const body = await getJson(source, ["api", "museums", "search"], {
      q: query.q,
      limit: query.limit ?? PAGE,
      offset: query.offset ?? 0,
    });
    const silent = new Fields(body, "museum search").each("errors", (item) => item.text("museum"));
    return { ...page(body, "museum search", work), silent };
  } catch (error) {
    // A GameFoundry from before 0.4.0 has no museums.
    if (!(error instanceof NotThere)) throw error;
    return { total: 0, more: false, items: [], silent: [...MUSEUMS] };
  }
}

export const museumWork = async (museum: Museum, id: string, source: Source = {}): Promise<Work> =>
  work(new Fields(await getJson(source, ["api", "museums", museum, "works", id]), "museum work"));

const MUSEUM_BYTES = 8 * 1024 * 1024;
/** The picture itself, from the museum's own site. Throws when it does not come. */
export async function museumPicture(item: Work, source: Source = {}): Promise<Media> {
  const failed = (why: string, cause?: unknown) =>
    new GfError("GF_MEDIA_MISSING", `The museum's site did not give the picture: ${why}.`, {
      cause,
    });
  try {
    const response = await (source.fetch ?? fetch)(museumPictureUrl(item), {
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim();
    if (!response.ok || type !== "image/jpeg") {
      await response.body?.cancel();
      throw failed(response.ok ? "it is no JPEG" : `it answered ${response.status}`);
    }
    return { bytes: await readUpTo(response, MUSEUM_BYTES, "the museum's picture"), type };
  } catch (error) {
    throw error instanceof GfError ? error : failed(errorText(error), error);
  }
}

/** GameFoundry downloads a piece's files from the catalog's site here. */
const DOWNLOAD_MS = 120_000;

/** Have GameFoundry download one piece's files. Only on the author's request. */
export async function downloadArt(id: number, source: Source = {}): Promise<Art> {
  await postJson(source, ["api", "art", "assets", whole(id), "cache"], {}, DOWNLOAD_MS);
  return artItem(id, source);
}

export async function referenceCollections(source: Source = {}): Promise<Collection[]> {
  const body = await getJson(source, ["api", "references", "collections"]);
  return new Fields(body, "collections").each("collections", (item) => ({
    name: item.text("name"),
    count: item.number("itemsCount"),
  }));
}

export const searchReferences = async (
  query: Search & {
    collection?: string | undefined;
    kind?: "image" | "document" | "audio" | "sfx" | "table" | undefined;
  },
  source: Source = {},
): Promise<Page<Reference>> =>
  page(
    await getJson(source, ["api", "references", "search"], {
      q: query.q,
      collection: query.collection,
      modality: query.kind,
      limit: query.limit ?? PAGE,
      offset: query.offset ?? 0,
    }),
    "reference search",
    reference,
  );

export async function referenceItem(
  id: number,
  from = 0,
  source: Source = {},
): Promise<ReferenceText> {
  const body = await getJson(source, ["api", "references", "items", whole(id)], {
    offsetChars: from,
  });
  const item = new Fields(body, "reference");
  return {
    ...reference(item),
    text: item.text("content"),
    from: item.number("offsetChars"),
    length: item.number("totalChars"),
    more: item.flag("hasMoreText"),
  };
}

/** What a browser shows or plays here. Never an SVG, a page or an archive. */
const MEDIA: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
};
export type Media = { bytes: Uint8Array; type: string };

async function media(source: Source, root: readonly string[], name: string): Promise<Media> {
  const type = MEDIA[extname(name).toLowerCase()];
  if (type === undefined) {
    throw new GfError("GF_BAD_REQUEST", "that is not a picture or sound ArtDesign can show.");
  }
  return { bytes: await getFile(source, [...root, ...name.split("/")]), type };
}

export const artFile = async (id: number, name: string, source: Source = {}): Promise<Media> =>
  media(source, ["api", "art", "assets", whole(id), "files"], name);

export const referenceFile = async (path: string, source: Source = {}): Promise<Media> =>
  media(source, ["api", "references", "files"], path);

export async function concepts(source: Source = {}): Promise<ConceptSummary[]> {
  const body = await getJson(source, ["api", "concepts"]);
  return new Fields(body, "concepts").each("items", (item) => ({
    id: item.text("id"),
    subject: item.text("subject"),
    turns: item.number("turnCount"),
    updated: item.text("updatedAt"),
  }));
}

export const concept = async (id: string, source: Source = {}): Promise<Concept> =>
  conceptOf(await getJson(source, ["api", "concepts", id]));

/** A language model on a laptop takes its time. */
const THINK_MS = 180_000;
type Kind = "image" | "audio";

export const startConcept = async (
  prompt: string,
  kind: Kind,
  source: Source = {},
): Promise<Concept> =>
  conceptOf(await postJson(source, ["api", "concepts"], { prompt, type: kind }, THINK_MS));

export const refineConcept = async (
  id: string,
  feedback: string,
  kind: Kind,
  source: Source = {},
): Promise<Concept> =>
  conceptOf(
    await postJson(source, ["api", "concepts", id, "refine"], { feedback, type: kind }, THINK_MS),
  );

/** GameFoundry gives its model 30 seconds. The reason holds an address, so it is never shown. */
const tooSlow = (item: Fields | undefined): boolean =>
  /timed out/i.test(item?.maybeText("fallbackReason") ?? "");

function conceptOf(body: unknown): Concept {
  const item = new Fields(body, "concept");
  return {
    id: item.text("id"),
    subject: item.text("initialPrompt"),
    brief: brief(item.in("brief")),
    turns: item.each("turns", (turn) => ({
      input: turn.text("input"),
      at: turn.text("timestamp"),
    })),
    pinned: item.ids("pinnedIds"),
    rejected: item.ids("rejectedIds"),
    byModel: item.flag("modelUsed"),
    tooSlow: tooSlow(item.each("turns", (turn) => turn).at(-1)),
    candidates: item.each("candidates", art),
  };
}

/** GameFoundry writes the prompts with its language model as it exports, which is slow on a laptop. */
const HANDOFF_MS = 120_000;
export const HANDOFF_SCHEMA = "gamefoundry.sample.v1";

/**
 * The finished concept, to work from. Only on the author's request: exporting makes GameFoundry
 * download the pinned pieces' files into its own cache.
 */
export async function conceptHandoff(id: string, source: Source = {}): Promise<ConceptHandoff> {
  const item = new Fields(
    await getJson(source, ["api", "concepts", id, "sample"], {}, HANDOFF_MS),
    "handoff",
  );
  const schema = item.text("schemaVersion");
  if (schema !== HANDOFF_SCHEMA) {
    throw new GfError(
      "GF_AI_RESPONSE",
      `GameFoundry: the handoff is ${schema}, not ${HANDOFF_SCHEMA}.`,
    );
  }
  const prompts = item.in("prompts");
  return {
    id: item.text("sessionId"),
    brief: brief(item.in("brief")),
    picture: prompts.text("imagePrompt"),
    avoid: prompts.text("negativePrompt"),
    sound: prompts.text("audioPrompt"),
    pinned: item.each("references", art),
  };
}

/** When each mouth shape shows in one recording, in seconds. */
export type MouthMap = {
  /** The recording it was made from. It fits no other. */
  sha256: string;
  seconds: number;
  shapes: { shape: MouthShape; start: number; end: number }[];
};
/** The recordings a map can be made from. An MP3 cannot. */
const MAPPED: Record<string, string> = { wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4" };
/** Shapes touch, and the last ends with the recording, give or take a rounded hundredth. */
const TOUCH = 0.011;
/** An Ogg cut short still opens, so a map much shorter or longer than its recording is refused. */
const LENGTH = 0.25;

/**
 * Ask for the mouth map of a recording. `words` are the words as spoken. They go in a header so a
 * script never lands in an access log. `seconds` is how long the recording is, when that is known.
 */
export async function mouthMap(
  recording: { bytes: Uint8Array; type: string; words?: string; seconds?: number | undefined },
  source: Source = {},
): Promise<MouthMap> {
  const { bytes, words = "", seconds } = recording;
  const type = MAPPED[recording.type];
  if (type === undefined)
    throw new GfError(
      "GF_BAD_REQUEST",
      "A mouth map needs a WAV, Ogg or M4A recording. This one is another kind.",
    );
  const said = words.replace(/\s+/g, " ").trim();
  const answer = await postRecording(source, ["api", "mouth-map"], bytes, {
    "content-type": type,
    ...(said ? { "mouth-map-words": encodeURIComponent(Buffer.from(said).toString()) } : {}),
  });
  const map = new Fields(answer, "mouthMap");
  const wrong = (why: string) =>
    new GfError("GF_AI_RESPONSE", `GameFoundry: the mouth map ${why}.`);
  const sha256 = map.text("sha256");
  if (sha256 !== createHash("sha256").update(bytes).digest("hex"))
    throw wrong("is for another recording");
  const total = map.number("seconds");
  const shapes = map.each("shapes", (item) => {
    const shape = item.text("shape");
    if (!isMouthShape(shape)) throw wrong(`has a shape called ${shape.slice(0, 20)}`);
    return { shape, start: item.number("start"), end: item.number("end") };
  });
  let at = 0;
  for (const { start, end } of shapes) {
    if (Math.abs(start - at) > TOUCH || end < start) throw wrong("has a gap in it");
    at = end;
  }
  if (shapes.length === 0 || Math.abs(at - total) > TOUCH) throw wrong("does not cover the line");
  if (seconds !== undefined && Math.abs(seconds - total) > LENGTH)
    throw wrong(`is ${total.toFixed(1)} s long and the recording is ${seconds.toFixed(1)} s`);
  return { sha256, seconds: total, shapes };
}
