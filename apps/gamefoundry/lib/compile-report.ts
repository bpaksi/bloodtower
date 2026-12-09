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
