// Shared helpers for the API route handlers. Server-only.
import { type ApiError, type ErrorCode, errorText, GfError } from "../errors.ts";

const STATUS: Partial<Record<ErrorCode, number>> = {
  GF_BAD_REQUEST: 400,
  GF_BASE_READONLY: 403,
  GF_READONLY: 403,
  GF_NOT_STORY: 409,
  GF_NOT_INHERITED: 409,
  GF_EXTEND_ASSET: 409,
  GF_MEDIA_PATH: 403,
  GF_PACK_UNKNOWN: 404,
  GF_ROW_UNKNOWN: 404,
  GF_MEDIA_READ: 404,
  GF_PACK_INVALID: 422,
  GF_AUTHORING_INVALID: 422,
  GF_BINDING_INVALID: 422,
  GF_NOT_EDITABLE: 409,
};

/** Log the error with its code and turn it into `{ error: { code, message } }`. */
export function errorResponse(error: unknown, where: string): Response {
  const gf = error instanceof GfError ? error : undefined;
  const code: ErrorCode = gf?.code ?? "GF_INTERNAL";
  const message = errorText(error);
  console.error(`[${code}] ${where}: ${message}`);
  const body: ApiError = { error: { code, message } };
  return Response.json(body, { status: STATUS[code] ?? 500 });
}

/** The request's JSON body as an object, or a GF_BAD_REQUEST error. */
export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    throw new GfError("GF_BAD_REQUEST", `the body is not JSON: ${errorText(error)}`);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new GfError("GF_BAD_REQUEST", "the body must be a JSON object.");
  }
  return body as Record<string, unknown>;
}

export function stringField(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || value === "") {
    throw new GfError("GF_BAD_REQUEST", `"${name}" must be a non-empty string.`);
  }
  return value;
}
