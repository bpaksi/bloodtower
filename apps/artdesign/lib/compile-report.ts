// The compile report the Compile button shows. Plain data, safe for client components (the
// compiler itself is Node-only and stays in lib/server/).

export type ReportIssue = {
  severity: "error" | "warning";
  rule: string;
  code: string;
  pack: string;
  path: string;
  message: string;
};

export type CompileReport = {
  ok: boolean;
  packId?: string | undefined;
  outPath?: string | undefined;
  errors: ReportIssue[];
  warnings: ReportIssue[];
  copied: number;
  removed: number;
};

/**
 * What the compile-on-save did after a write: `off` when auto-compile is switched off, the report
 * when the compiler ran (`failed` when it found errors and wrote nothing), or the error that kept
 * it from running.
 */
export type AutoCompile =
  | { status: "off" }
  | { status: "ok" | "failed"; report: CompileReport }
  | { status: "error"; error: { code: string; message: string } };

/** The body every write route returns. */
export type WriteResult = { ok: true; compile: AutoCompile };
