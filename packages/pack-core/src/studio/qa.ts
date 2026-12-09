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

/**
 * Check every media file this pack names: the file type its kind allows (A1-15), that it exists
 * (A1-19), that an image is a readable PNG, JPEG or WebP, and, with `maxKb`, its size.
 */
export async function qaPack(
  pack: StudioPack,
  options: { maxKb?: number | undefined } = {},
): Promise<QaReport> {
  const report: QaReport = { checked: 0, passed: 0, issues: [] };
  for (const [id, asset] of Object.entries(pack.merged.assets)) {
    if (!ownsAsset(pack, id) || asset.type !== "atomic" || !isMediaKind(asset.kind)) continue;
    if (asset.file === undefined) continue;
    report.checked++;
    const before = report.issues.length;
    const allowed = MEDIA_EXTENSIONS[asset.kind] ?? [];
    const path = join(pack.dir, asset.file);
    if (!allowed.includes(extname(asset.file).toLowerCase())) {
      report.issues.push({
        code: "A1-15",
        id,
        message: `${asset.kind} ${id} is ${asset.file}; a ${asset.kind} is ${allowed.join(", ")}.`,
      });
    } else {
      try {
        const info = await stat(path);
        if (IMAGE_KINDS.has(asset.kind) && imageSize(await header(path)) === undefined) {
          report.issues.push({
            code: "A1-15",
            id,
            message: `${asset.file} is not a readable PNG, JPEG or WebP image.`,
          });
        }
        if (options.maxKb !== undefined && info.size > options.maxKb * 1024) {
          report.issues.push({
            code: STUDIO_CODE.tooLarge,
            id,
            message: `${asset.file} is ${Math.ceil(info.size / 1024)} KB; at most ${options.maxKb} KB.`,
          });
        }
      } catch (error) {
        report.issues.push({
          code: "A1-19",
          id,
          message: `cannot read ${asset.file}: ${errorText(error)}`,
        });
      }
    }
    if (report.issues.length === before) report.passed++;
  }
  return report;
}
