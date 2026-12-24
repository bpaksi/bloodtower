import { open, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { imageSize } from "../compiler/image-size.ts";
import { MEDIA_EXTENSIONS } from "../compiler/media.ts";
import { errorText, isMediaKind, ownsAsset, STUDIO_CODE, type StudioPack } from "./pack.ts";

export interface QaIssue {
  code: string;
  id: string;
  message: string;
}

export interface QaReport {
  checked: number;
  passed: number;
  issues: QaIssue[];
}

const IMAGE_KINDS = new Set(["image", "portrait", "mouth_set"]);
const HEADER_BYTES = 256 * 1024;

async function header(path: string): Promise<Uint8Array> {
  const handle = await open(path, "r");
  try {
    const buffer = new Uint8Array(HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEADER_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** What is wrong with one media file. */
async function checkFile(
  dir: string,
  kind: string,
  id: string,
  file: string,
  allowed: readonly string[],
  maxKb: number | undefined,
): Promise<QaIssue[]> {
  if (!allowed.includes(extname(file).toLowerCase())) {
    const message = `${kind} ${id} is ${file}; a ${kind} is ${allowed.join(", ")}.`;
    return [{ code: "A1-15", id, message }];
  }
  const issues: QaIssue[] = [];
  const path = join(dir, file);
  try {
    const info = await stat(path);
    if (IMAGE_KINDS.has(kind) && imageSize(await header(path)) === undefined) {
      const message = `${file} is not a readable PNG, JPEG or WebP image.`;
      issues.push({ code: "A1-15", id, message });
    }
    if (maxKb !== undefined && info.size > maxKb * 1024) {
      const message = `${file} is ${Math.ceil(info.size / 1024)} KB; at most ${maxKb} KB.`;
      issues.push({ code: STUDIO_CODE.tooLarge, id, message });
    }
  } catch (error) {
    issues.push({ code: "A1-19", id, message: `cannot read ${file}: ${errorText(error)}` });
  }
  return issues;
}

/**
 * Check every media file this pack names, a picture's stack included: the file type its kind allows (A1-15), that it exists
 * (A1-19), that an image is a readable PNG, JPEG or WebP, and, with `maxKb`, its size.
 */
export async function qaPack(
  pack: StudioPack,
  options: { maxKb?: number | undefined } = {},
): Promise<QaReport> {
  const report: QaReport = { checked: 0, passed: 0, issues: [] };
  for (const [id, asset] of Object.entries(pack.merged.assets)) {
    if (!ownsAsset(pack, id) || asset.type !== "atomic" || !isMediaKind(asset.kind)) continue;
    const allowed = MEDIA_EXTENSIONS[asset.kind] ?? [];
    const files = [asset.file, ...(asset.stack ?? []).map((layer) => layer.file)];
    for (const file of files) {
      if (file === undefined) continue;
      report.checked++;
      const found = await checkFile(pack.dir, asset.kind, id, file, allowed, options.maxKb);
      report.issues.push(...found);
      if (found.length === 0) report.passed++;
    }
  }
  return report;
}
