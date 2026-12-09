import type { z } from "zod";
import { packIssueRule } from "../lint.ts";

export type Severity = "error" | "warning";

/**
 * One compile finding. `rule` is the lint rule (`P2-1`, `A1-20`), `code` a stable kebab-case error
 * code (decision 0003), `pack` the source pack it was found in and `path` a dotted path into it.
 * An `error` blocks the compile; a `warning` does not.
 */
export interface CompileIssue {
  rule: string;
  code: string;
  severity: Severity;
  pack: string;
  path: string;
  message: string;
}

export const issue = (
  severity: Severity,
  rule: string,
  code: string,
  pack: string,
  path: string,
  message: string,
): CompileIssue => ({
  rule,
  code,
  severity,
  pack,
  path,
  message: message.startsWith(`${rule}:`) ? message : `${rule}: ${message}`,
});

const MISSING_REF = /does not exist/;
const MISSING_FILE = /needs `file` in a runtime pack/;

/** A Zod error as compile errors. Dangling references are P2-2, a missing media file A1-19. */
export function schemaIssues(error: z.ZodError, pack: string, code: string): CompileIssue[] {
  return error.issues.map((item) => {
    const path = item.path.map(String).join(".");
    if (MISSING_REF.test(item.message)) {
      return issue("error", "P2-2", "pack-missing-ref", pack, path, item.message);
    }
    if (MISSING_FILE.test(item.message)) {
      return issue("error", "A1-19", "media-missing", pack, path, item.message);
    }
    return issue("error", packIssueRule(item.message), code, pack, path, item.message);
  });
}
