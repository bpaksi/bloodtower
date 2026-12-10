// What the local AI helper answers with. Plain data, safe for client components. Nothing here is
// ever saved on its own: the author reviews a suggestion and saves it as a draft (DEC-384).

export type AiStatus =
  | { available: true; url: string; model: string; models: string[] }
  | { available: false; url: string; reason: string };

/** An image prompt (pictures) or a TTS delivery style (voice), drafted from the pack's context. */
export type PromptDraft = {
  target: "image" | "voice" | "sound";
  prompt: string;
  /** What the draft was built from, so the author can see why. */
  context: string[];
};

/** A dropped file's suggested identity. */
export type DropSuggestion = {
  id: string;
  kind: string;
  character?: string | undefined;
  mood?: string | undefined;
  tags: string[];
  caption?: string | undefined;
};

/** One brainstormed variant for a pool. */
export type VariantIdea = { id: string; kind: string; text?: string | undefined; prompt?: string };
