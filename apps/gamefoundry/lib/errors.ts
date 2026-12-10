// Gamefoundry's error codes. Every error shown to the author carries one (decision 0003).

export const ERROR_CODES = {
  GF_PACKS_ROOT: "The packs folder cannot be read.",
  GF_PACK_UNKNOWN: "No pack with that id.",
  GF_PACK_READ: "A pack.json cannot be read.",
  GF_PACK_INVALID: "The pack does not pass the pack-v3 schema.",
  GF_PACK_WRITE: "The pack.json cannot be written.",
  GF_BASE_MISSING: "The base pack a story extends cannot be found.",
  GF_BASE_READONLY: "Base is read-only in story mode.",
  GF_READONLY: "This row cannot be edited.",
  GF_ROW_UNKNOWN: "No row with that key.",
  GF_NOT_STORY: "Extend and Override work only in story mode.",
  GF_NOT_INHERITED: "Only an inherited base row can be extended or overridden.",
  GF_EXTEND_ASSET: "Only a pool asset can be extended; override other assets.",
  GF_MEDIA_PATH: "That media path is outside the pack.",
  GF_MEDIA_READ: "The media file cannot be read.",
  GF_MEDIA_LOAD: "A thumbnail or audio file failed to load.",
  GF_MEDIA_DECODE: "An audio file cannot be decoded for its waveform and loudness.",
  GF_MEDIA_PLAY: "An audition could not start playing.",
  GF_STAGE: "The stage preview hit a problem.",
  GF_AUTHORING_READ: "A gamefoundry.json cannot be read.",
  GF_AUTHORING_INVALID:
    "A gamefoundry.json (anchors, history, disabled variants, beat bindings) is invalid.",
  GF_AUTHORING_WRITE: "A gamefoundry.json cannot be written.",
  GF_BINDING_INVALID: "The beat binding is invalid.",
  GF_NOT_EDITABLE: "This entry has the wrong type for that edit.",
  GF_COMPILE: "The compiler failed to run.",
  GF_BAD_REQUEST: "The request is malformed.",
  GF_INTERNAL: "An unexpected server error.",
  GF_NETWORK: "The server could not be reached.",
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export class GfError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "GfError";
    this.code = code;
  }
}

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The JSON an API route sends for a failure: `{ error: { code, message } }`. */
export type ApiError = { error: { code: string; message: string } };
