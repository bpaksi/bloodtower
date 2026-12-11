// The optional AI helper: a client for an OpenAI-compatible HTTP server at ARTDESIGN_AI_URL. By
// default that is the Gamefoundry container's `/v1` model host (GAMEFOUNDRY_URL), which also serves
// the Concept Lab; a bare Ollama, MLX server or llama.cpp works too. Server-only.
//
// It only suggests. Nothing in this module writes a pack, a sidecar or a status: the author reviews
// each suggestion and saves it through the normal draft paths, so an AI answer can never approve
// an asset to final (DEC-384). With no server running, `aiStatus` says so (a debug line, not an
// error) and the UI keeps the AI buttons off.
import { type AtomicKind, getBeat, type SourceCharacter } from "@dark-tower/pack-core";
import type { AiStatus, DropSuggestion, PromptDraft, VariantIdea } from "../ai-types.ts";
import { own } from "../authoring.ts";
import { AUDIO_KINDS, IMAGE_KINDS, kindsForMime, slugId, uniqueId } from "../drop.ts";
import { errorText, GfError } from "../errors.ts";
import type { Row } from "../rows.ts";
import type { AiConfig } from "./config.ts";
import { isObject, rowOf } from "./edit.ts";
import type { Workspace } from "./packs.ts";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

type Message = {
  role: "system" | "user";
  content: string | Array<Record<string, unknown>>;
};

/** Gamefoundry's game-art model aliases (its `/v1/models` lists them beside the upstream models). */
export const GAMEART_PROMPT = "gameart-prompt";
export const GAMEART_VISION = "gameart-vision";

/**
 * Is the AI server (Gamefoundry's `/v1`, or any OpenAI-compatible server) up, and which model will
 * answer? The author's pick, then `ARTDESIGN_AI_MODEL`, then the preset alias `preferred` (the game-art
 * prompt preset unless a caller wants another) when the server lists it, then the first model.
 * Never throws.
 */
export async function aiStatus(
  config: AiConfig,
  fetchImpl: Fetch = fetch,
  modelOverride?: string,
  preferred: string = GAMEART_PROMPT,
): Promise<AiStatus> {
  try {
    const response = await fetchImpl(`${config.url}/models`, {
      signal: AbortSignal.timeout(config.healthTimeoutMs),
    });
    if (!response.ok) {
      const reason = `${config.url}/models answered ${response.status}`;
      console.debug(`[GF_AI_OFFLINE] AI helper off: ${reason}`);
      return { available: false, url: config.url, reason };
    }
    const body = (await response.json()) as unknown;
    const data = isObject(body) && Array.isArray(body.data) ? body.data : [];
    const models = data
      .map((item: unknown) => (isObject(item) && typeof item.id === "string" ? item.id : ""))
      .filter((id) => id !== "");
    const model =
      modelOverride || config.model || (models.includes(preferred) ? preferred : models[0]);
    if (model === undefined) {
      const reason = `${config.url} lists no models; pull one or set ARTDESIGN_AI_MODEL.`;
      console.debug(`[GF_AI_OFFLINE] AI helper off: ${reason}`);
      return { available: false, url: config.url, reason };
    }
    return { available: true, url: config.url, model, models };
  } catch (error) {
    // No local server is the normal case: the helper is optional. A debug line, not an error.
    const reason = `no AI server at ${config.url} (${errorText(error)})`;
    console.debug(`[GF_AI_OFFLINE] AI helper off: ${reason}`);
    return { available: false, url: config.url, reason };
  }
}

/** The first JSON object in a model's answer (models like to wrap it in a code fence). */
export function parseJsonAnswer(content: string): Record<string, unknown> {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new GfError("GF_AI_RESPONSE", `the answer has no JSON object: ${content.slice(0, 200)}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(content.slice(start, end + 1));
  } catch (error) {
    throw new GfError("GF_AI_RESPONSE", `the answer is not JSON: ${errorText(error)}`, {
      cause: error,
    });
  }
  if (!isObject(value)) throw new GfError("GF_AI_RESPONSE", "the answer is not a JSON object.");
  return value;
}

/** Ask the model for one JSON object. Offline or a bad answer is an error with its code. */
export async function askJson(
  config: AiConfig,
  messages: Message[],
  options: {
    fetch?: Fetch | undefined;
    model?: string | undefined;
    /** The preset alias to use when the author picked no model. */
    preferred?: string | undefined;
  } = {},
): Promise<Record<string, unknown>> {
  const fetchImpl = options.fetch ?? fetch;
  const status = await aiStatus(config, fetchImpl, options.model, options.preferred);
  if (!status.available) throw new GfError("GF_AI_OFFLINE", status.reason);
  let response: Response;
  try {
    response = await fetchImpl(`${config.url}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: status.model,
        messages,
        temperature: 0.4,
        stream: false,
        response_format: { type: "json_object" },
      }),
      signal: AbortSignal.timeout(config.timeoutMs),
    });
  } catch (error) {
    throw new GfError("GF_AI_OFFLINE", `${config.url}: ${errorText(error)}`, { cause: error });
  }
  if (!response.ok) {
    const text = await response.text().catch((error: unknown) => `(no body: ${errorText(error)})`);
    throw new GfError("GF_AI_RESPONSE", `${config.url} answered ${response.status}: ${text}`);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    throw new GfError("GF_AI_RESPONSE", `the server's reply is not JSON: ${errorText(error)}`, {
      cause: error,
    });
  }
  const choices = isObject(body) && Array.isArray(body.choices) ? body.choices : [];
  const message = isObject(choices[0]) ? choices[0].message : undefined;
  const content = isObject(message) ? message.content : undefined;
  if (typeof content !== "string") {
    throw new GfError("GF_AI_RESPONSE", "the reply has no choices[0].message.content.");
  }
  return parseJsonAnswer(content);
}

// --- Context the prompts are built from --------------------------------------------------------

const atomicOf = (row: Row): Record<string, unknown> | undefined =>
  isObject(row.value) && row.value.type === "atomic" ? row.value : undefined;

const characterOf = (ws: Workspace, id: string | undefined): SourceCharacter | undefined => {
  if (id === undefined) return undefined;
  const row = ws.rows.find((item) => item.key === `characters:${id}`);
  return row !== undefined && isObject(row.value) ? (row.value as SourceCharacter) : undefined;
};

const SLOTS = ["portrait", "mouths", "anchor"] as const;

/**
 * The character an asset belongs to: the row's own, its drop-in tag, a character whose portrait,
 * mouths or anchor pools name it, or the speaker of a composite that voices it.
 */
export function characterFor(ws: Workspace, row: Row): string | undefined {
  const tagged = own(ws.active.authoring.tags ?? {}, row.id)?.character;
  if (row.character ?? tagged) return row.character ?? tagged;
  for (const item of ws.rows) {
    if (item.section !== "characters" || !isObject(item.value)) continue;
    const presentation = (item.value as SourceCharacter).presentation;
    const sets = [presentation?.default, ...Object.values(presentation?.moods ?? {})];
    if (sets.some((slots) => SLOTS.some((slot) => slots?.[slot]?.refs.includes(row.id)))) {
      return item.id;
    }
  }
  for (const item of ws.rows) {
    const value = item.value;
    if (item.section !== "assets" || !isObject(value) || value.type !== "composite") continue;
    const layers = isObject(value.layers) ? value.layers : {};
    const speaker = isObject(layers.speaker) ? layers.speaker : undefined;
    if (layers.voice === row.id && typeof speaker?.character === "string") return speaker.character;
  }
  return undefined;
}

const artDirection = (ws: Workspace): string | undefined =>
  ws.active.authoring.artDirection ?? ws.base.authoring.artDirection;

/** The `when` of every beat that can play this asset (directly or through a pool). */
export function beatsFor(ws: Workspace, assetId: string): string[] {
  const pools = new Set(
    ws.rows
      .filter(
        (row) =>
          row.section === "assets" &&
          isObject(row.value) &&
          row.value.type === "pool" &&
          Array.isArray(row.value.refs) &&
          row.value.refs.includes(assetId),
      )
      .map((row) => row.id),
  );
  const bindings = [...(ws.mode === "story" ? ws.active.bindings : []), ...ws.base.bindings];
  const whens = bindings
    .filter((binding) => binding.refs.some((ref) => ref === assetId || pools.has(ref)))
    .map((binding) => {
      const beat = getBeat(binding.beat);
      return beat === undefined ? undefined : `${beat.id}: ${beat.when}`;
    })
    .filter((when): when is string => when !== undefined);
  return [...new Set(whens)];
}

/** The lines of context a prompt draft for `row` in `mood` is built from. */
export function promptContext(ws: Workspace, row: Row, mood: string | undefined): string[] {
  const asset = atomicOf(row);
  const tags = own(ws.active.authoring.tags ?? {}, row.id);
  const characterId = characterFor(ws, row);
  const character = characterOf(ws, characterId);
  const lines: string[] = [`Pack: ${ws.active.pack.name} (${ws.active.id}).`];
  const art = artDirection(ws);
  if (art) lines.push(`Art direction: ${art}`);
  lines.push(`Asset: ${row.id}, a ${String(asset?.kind ?? row.kind)}.`);
  if (character !== undefined && characterId !== undefined) {
    const profile = Object.entries(character.profile ?? {})
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([key, value]) => `${key}: ${String(value)}`)
      .join("; ");
    lines.push(`Character: ${character.name} (${characterId})${profile ? `. ${profile}` : ""}.`);
    const voice = character.voice;
    const delivery = mood === undefined ? undefined : own(voice.moods, mood);
    lines.push(
      `Voice: ${voice.voice}${voice.style ? `, style "${voice.style}"` : ""}${delivery?.style ? `, in ${mood}: "${delivery.style}"` : ""}.`,
    );
  }
  if (mood) lines.push(`Target mood: ${mood}.`);
  for (const when of beatsFor(ws, row.id)) lines.push(`Plays when ${when}`);
  if (typeof asset?.text === "string") lines.push(`Spoken text: "${asset.text}"`);
  if (typeof asset?.lore === "string") lines.push(`Lore: ${asset.lore}`);
  if (typeof asset?.prompt === "string" && asset.prompt !== "") {
    lines.push(`Current prompt: ${asset.prompt}`);
  }
  if (tags?.caption) lines.push(`Caption: ${tags.caption}`);
  return lines;
}

const clip = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : undefined;

/** Draft an image prompt or a TTS delivery style for one atomic media asset. */
export async function draftPrompt(
  config: AiConfig,
  ws: Workspace,
  rowKey: string,
  mood: string | undefined,
  options: { fetch?: Fetch | undefined; model?: string | undefined } = {},
): Promise<PromptDraft> {
  const row = rowOf(ws, rowKey);
  const asset = atomicOf(row);
  const kind = asset?.kind as AtomicKind | undefined;
  if (
    row.section !== "assets" ||
    kind === undefined ||
    !(IMAGE_KINDS.includes(kind) || AUDIO_KINDS.includes(kind))
  ) {
    throw new GfError("GF_NOT_EDITABLE", `${row.key} is not an atomic picture or sound asset.`);
  }
  const target = IMAGE_KINDS.includes(kind) ? "image" : kind === "voice" ? "voice" : "sound";
  const context = promptContext(ws, row, mood ?? row.mood);
  const ask =
    target === "image"
      ? "Write one image-generation prompt for this asset: subject, framing, lighting, palette and style, consistent with the art direction and the character. Under 80 words."
      : target === "voice"
        ? "Write one TTS delivery style for this line: tone, pace, emotion and accent, consistent with the character's voice and the target mood. Under 40 words."
        : "Write one sound-design prompt for this asset: source, texture, space and length, matching the moment it plays in. Under 50 words.";
  const answer = await askJson(
    config,
    [
      {
        role: "system",
        content:
          'You help an author make assets for a tabletop game companion app. Answer with one JSON object: {"prompt": "..."}.',
      },
      { role: "user", content: `${context.join("\n")}\n\n${ask}` },
    ],
    options,
  );
  const prompt = clip(answer.prompt, 2000);
  if (prompt === undefined) throw new GfError("GF_AI_RESPONSE", 'the answer has no "prompt" text.');
  return { target, prompt, context };
}

const assetIds = (ws: Workspace): Set<string> =>
  new Set(ws.rows.filter((row) => row.section === "assets").map((row) => row.id));

const charactersLine = (ws: Workspace): string =>
  ws.rows
    .filter((row) => row.section === "characters" && isObject(row.value))
    .map((row) => {
      const character = row.value as SourceCharacter;
      const moods = Object.keys(character.presentation?.moods ?? {});
      return `${row.id} (${character.name}${moods.length > 0 ? `; moods ${moods.join(", ")}` : ""})`;
    })
    .join("; ");

export type DroppedFile = {
  name: string;
  type: string;
  size: number;
  /** A small image as a data URL, for a vision model. */
  image?: string | undefined;
};

/** Suggest an id, kind, tags and caption for a dropped file. The author accepts or edits it. */
export async function identifyDrop(
  config: AiConfig,
  ws: Workspace,
  file: DroppedFile,
  options: { fetch?: Fetch | undefined; model?: string | undefined } = {},
): Promise<DropSuggestion> {
  const kinds = kindsForMime(file.type);
  const first = kinds[0];
  if (first === undefined) {
    throw new GfError(
      "GF_DROP_INVALID",
      `${file.name} (${file.type || "no type"}) is not an image or audio file.`,
    );
  }
  const lines = [
    `Pack: ${ws.active.pack.name} (${ws.active.id}).`,
    ...(artDirection(ws) ? [`Art direction: ${artDirection(ws)}`] : []),
    `Characters: ${charactersLine(ws) || "none"}.`,
    `Dropped file: ${file.name}, ${file.type}, ${file.size} bytes.`,
    `Allowed kinds: ${kinds.join(", ")}.`,
    `Existing asset ids look like: ${[...assetIds(ws)].slice(0, 40).join(", ")}.`,
    'Answer {"id": kebab-case asset id, "kind": one allowed kind, "character": a character id or null, "mood": a mood or null, "tags": [up to 6 short tags], "caption": one short caption}.',
  ];
  const userContent: Message["content"] =
    file.image === undefined
      ? lines.join("\n")
      : [
          { type: "text", text: lines.join("\n") },
          { type: "image_url", image_url: { url: file.image } },
        ];
  const answer = await askJson(
    config,
    [
      {
        role: "system",
        content:
          "You catalogue media for a tabletop game companion app. Answer with one JSON object.",
      },
      { role: "user", content: userContent },
    ],
    // A picture goes to the vision preset; the rest of the request is plain text.
    file.image === undefined ? options : { ...options, preferred: GAMEART_VISION },
  );
  const kind = kinds.find((item) => item === answer.kind) ?? first;
  const characterId = typeof answer.character === "string" ? answer.character : undefined;
  const character = characterOf(ws, characterId) ? characterId : undefined;
  const tags = Array.isArray(answer.tags)
    ? answer.tags
        .map((tag) => clip(tag, 32))
        .filter((tag): tag is string => tag !== undefined)
        .slice(0, 6)
    : [];
  const mood = clip(answer.mood, 32);
  const caption = clip(answer.caption, 120);
  return {
    id: uniqueId(slugId(answer.id, slugId(file.name, "dropped")), assetIds(ws)),
    kind,
    ...(character === undefined ? {} : { character }),
    ...(mood === undefined || mood === "null" ? {} : { mood: slugId(mood, "neutral") }),
    tags,
    ...(caption === undefined ? {} : { caption }),
  };
}

/** Suggest new variants for a pool, matching the tone of the ones it has. */
export async function brainstormVariants(
  config: AiConfig,
  ws: Workspace,
  rowKey: string,
  count: number,
  options: { fetch?: Fetch | undefined; model?: string | undefined } = {},
): Promise<VariantIdea[]> {
  const row = rowOf(ws, rowKey);
  if (row.section !== "assets" || !isObject(row.value) || row.value.type !== "pool") {
    throw new GfError("GF_NOT_EDITABLE", `${row.key} is not a pool.`);
  }
  const refs = Array.isArray(row.value.refs) ? (row.value.refs as string[]) : [];
  const members = refs
    .map((ref) => ws.rows.find((item) => item.key === `assets:${ref}`))
    .filter((item): item is Row => item !== undefined)
    .map((item) => ({ id: item.id, asset: atomicOf(item) }));
  const kinds = members.map((member) => member.asset?.kind).filter((k) => typeof k === "string");
  const kind = (kinds[0] as string | undefined) ?? "caption";
  const examples = members
    .map(({ id, asset }) => {
      const what = asset?.text ?? asset?.prompt ?? asset?.lore;
      return typeof what === "string" ? `- ${id}: ${what}` : `- ${id}`;
    })
    .join("\n");
  const n = Math.max(1, Math.min(8, Math.trunc(count)));
  const answer = await askJson(
    config,
    [
      {
        role: "system",
        content:
          'You write variants for a tabletop game companion app. Answer with one JSON object: {"variants": [{"id": "...", "text": "...", "prompt": "..."}]}.',
      },
      {
        role: "user",
        content: [
          `Pack: ${ws.active.pack.name} (${ws.active.id}).`,
          ...(artDirection(ws) ? [`Art direction: ${artDirection(ws)}`] : []),
          `Pool ${row.id} of ${kind} assets. Plays when: ${beatsFor(ws, row.id).join(" | ") || "not bound to a beat"}.`,
          `Existing variants:\n${examples || "(none)"}`,
          `Suggest ${n} new ${kind} variants in the same tone. For dialogue give "text" (spoken words, under 120 characters); for sounds or pictures give "prompt". Ids are kebab-case and start with ${row.id}-.`,
        ].join("\n"),
      },
    ],
    options,
  );
  if (!Array.isArray(answer.variants)) {
    throw new GfError("GF_AI_RESPONSE", 'the answer has no "variants" list.');
  }
  const taken = assetIds(ws);
  const ideas: VariantIdea[] = [];
  for (const item of answer.variants.slice(0, n)) {
    if (!isObject(item)) continue;
    const text = clip(item.text, 120);
    const prompt = clip(item.prompt, 2000);
    if (text === undefined && prompt === undefined) continue;
    const id = uniqueId(slugId(item.id, `${row.id}-${ideas.length + 1}`), taken);
    taken.add(id);
    ideas.push({
      id,
      kind,
      ...(text === undefined ? {} : { text }),
      ...(prompt === undefined ? {} : { prompt }),
    });
  }
  return ideas;
}
