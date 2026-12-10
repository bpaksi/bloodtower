"use client";

// The authoring screen: pack switcher, Compile, and the dense list with its inspector.
// Client code: imports only pure modules (never lib/server/ or the pack-core compiler).
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { AiStatus } from "../lib/ai-types.ts";
import type { Authoring, AuthoringOp } from "../lib/authoring.ts";
import type { AutoCompile, CompileReport, ReportIssue } from "../lib/compile-report.ts";
import { storedValueFor } from "../lib/edit-target.ts";
import { ERROR_CODES, type ErrorCode } from "../lib/errors.ts";
import { type Mode, ORIGINS, type Row, SECTIONS, STATUSES } from "../lib/rows.ts";
import {
  ALL,
  filterRows,
  GROUP_BYS,
  type GroupBy,
  groupRows,
  kindsOf,
  type ViewFilter,
} from "../lib/view.ts";
import { asNotice, call, type Notice } from "./api.ts";
import { FocusEditor } from "./editors/FocusEditor.tsx";
import { MediaPreview } from "./MediaPreview.tsx";
import { RowStudio } from "./RowStudio.tsx";
import { StudioPanel } from "./StudioPanel.tsx";
import type { StudioContext } from "./studio-context.ts";

export type PackOption = {
  id: string | null;
  kind: "base" | "story" | null;
  name: string | null;
  dir: string;
  error: string | null;
};

type Props = {
  packs: PackOption[];
  mode: Mode;
  packId: string;
  packName: string;
  baseId: string;
  rows: Row[];
  packsDir: string;
  initialRow: string | null;
  /** The open pack's gamefoundry.json, and the base's (read-only in story mode). */
  authoring: Authoring;
  baseAuthoring: Authoring;
  /** Saves compile the open pack into PACKS_DIR (GAMEFOUNDRY_AUTO_COMPILE). */
  autoCompile: boolean;
  /** PACK_STUDIO_RENDERER is set, so Render can run. */
  rendererSet: boolean;
};

type WriteBody = { compile?: AutoCompile | undefined };

const variantLabel = (count: number): string => (count > 1 ? `N (${count})` : String(count));

function IssueList({ title, issues }: { title: string; issues: ReportIssue[] }) {
  if (issues.length === 0) return null;
  return (
    <details open={title === "Errors"}>
      <summary>
        {title} ({issues.length})
      </summary>
      <ul className="issues">
        {issues.map((issue) => (
          <li
            key={`${issue.pack}:${issue.path}:${issue.code}:${issue.message}`}
            className={issue.severity}
          >
            <span className="code">{issue.rule}</span> <span className="code">{issue.code}</span>{" "}
            <span className="mono">
              {issue.pack}:{issue.path}
            </span>{" "}
            {issue.message}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function Foundry(props: Props) {
  const router = useRouter();
  const [filter, setFilter] = useState<ViewFilter>({
    section: ALL,
    origin: ALL,
    status: ALL,
    kind: ALL,
    query: "",
  });
  const [groupBy, setGroupBy] = useState<GroupBy>("section");
  const [selected, setSelected] = useState<string | null>(props.initialRow);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [report, setReport] = useState<CompileReport | null>(null);
  const [lastCompile, setLastCompile] = useState<AutoCompile | null>(null);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [aiModel, setAiModel] = useState("");

  const kinds = useMemo(() => kindsOf(props.rows), [props.rows]);
  const visible = useMemo(() => filterRows(props.rows, filter), [props.rows, filter]);
  const groups = useMemo(() => groupRows(visible, groupBy), [visible, groupBy]);
  const row = props.rows.find((item) => item.key === selected);

  const fail = (where: string, error: unknown) => {
    const found = asNotice(error);
    console.error(`[${found.code}] ${where}: ${found.message}`);
    setNotice(found);
  };

  const run = async (where: string, job: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setNotice(null);
    try {
      await job();
      return true;
    } catch (error) {
      fail(where, error);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Show what the compile-on-save did: its report, or the error that kept it from running. */
  const showCompile = (compile: AutoCompile | undefined) => {
    if (compile === undefined || compile.status === "off") return;
    setLastCompile(compile);
    if (compile.status === "error") {
      console.error(`[${compile.error.code}] compile on save: ${compile.error.message}`);
      setNotice(compile.error);
    } else if (compile.status === "failed" || compile.report.warnings.length > 0) {
      setReport(compile.report);
    } else {
      setReport(null);
    }
  };

  const afterWrite = (result: { compile?: AutoCompile | undefined }) => {
    showCompile(result.compile);
    router.refresh();
  };

  const checkAi = useCallback(async (model: string) => {
    try {
      const query = model ? `?model=${encodeURIComponent(model)}` : "";
      setAi(await call<AiStatus>(`/api/ai${query}`, "GET"));
    } catch (error) {
      const found = asNotice(error);
      console.error(`[${found.code}] AI status: ${found.message}`);
      setNotice(found);
      setAi({ available: false, url: "", reason: `${found.code}: ${found.message}` });
    }
  }, []);

  useEffect(() => {
    void checkAi("");
  }, [checkAi]);

  const compile = () =>
    run("compile", async () => {
      setReport(await call<CompileReport>("/api/compile", "POST", { pack: props.packId }));
    });

  const storyAction = (target: Row, action: "extend" | "override") =>
    run(action, async () => {
      afterWrite(
        await call<WriteBody>("/api/story-action", "POST", {
          pack: props.packId,
          row: target.key,
          action,
        }),
      );
    });

  /** Run a write; resolves true when it succeeded (the page then reloads the pack). */
  const write = (where: string, job: () => Promise<WriteBody>): Promise<boolean> =>
    run(where, async () => {
      afterWrite(await job());
    });

  const saveStored = (target: Row, stored: unknown) =>
    write("save", () =>
      call<WriteBody>("/api/entry", "PUT", { pack: props.packId, row: target.key, value: stored }),
    );

  const saveEntry = (target: Row, next: unknown, touched: readonly string[] = []) =>
    write("save", async () => {
      let stored: unknown;
      try {
        stored = storedValueFor(target, next, touched);
      } catch (error) {
        throw { code: "GF_READONLY", message: String(error) } satisfies Notice;
      }
      return call<WriteBody>("/api/entry", "PUT", {
        pack: props.packId,
        row: target.key,
        value: stored,
      });
    });

  const authoringOp = (op: AuthoringOp) =>
    write(op.op, () => call<WriteBody>("/api/authoring", "POST", { pack: props.packId, ...op }));

  const studio: StudioContext = {
    packId: props.packId,
    mode: props.mode,
    busy,
    rows: props.rows,
    ai,
    aiModel,
    run,
    afterWrite,
    notify: (found) => {
      console.error(`[${found.code}] ${found.message}`);
      setNotice(found);
    },
  };

  const set = <K extends keyof ViewFilter>(key: K, value: ViewFilter[K]) =>
    setFilter((current) => ({ ...current, [key]: value }));

  return (
    <div className="foundry">
      <header className="topbar">
        <h1>Gamefoundry</h1>
        <label className="field inline">
          <span>Pack</span>
          <select
            value={props.packId}
            onChange={(event) => router.push(`/?pack=${encodeURIComponent(event.target.value)}`)}
          >
            {props.packs.map((pack) =>
              pack.id ? (
                <option key={pack.dir} value={pack.id}>
                  {pack.kind === "base" ? "base · " : "story · "}
                  {pack.name ?? pack.id}
                </option>
              ) : null,
            )}
          </select>
        </label>
        <span className={`mode mode-${props.mode}`}>
          {props.mode === "base"
            ? "base: read/write"
            : `story: ${props.packName}, over ${props.baseId} (read-only)`}
        </span>
        <button type="button" className="primary" disabled={busy} onClick={compile}>
          {busy ? "Working…" : "Compile"}
        </button>
        <span className="muted mono" title="PACKS_DIR">
          → {props.packsDir}
        </span>
      </header>

      <StudioPanel
        key={props.packId}
        ctx={studio}
        rendererSet={props.rendererSet}
        autoCompile={props.autoCompile}
        lastCompile={lastCompile}
        artDirection={props.authoring.artDirection ?? ""}
        authoringOp={authoringOp}
        onModel={(model) => {
          setAiModel(model);
          void checkAi(model);
        }}
        onRecheckAi={() => void checkAi(aiModel)}
      />

      {props.packs.some((pack) => pack.error) && (
        <div className="alert" role="alert">
          <b>Some pack folders cannot be read</b> <span className="code">GF_PACK_READ</span>
          <ul>
            {props.packs
              .filter((pack) => pack.error)
              .map((pack) => (
                <li key={pack.dir} className="mono">
                  {pack.error}
                </li>
              ))}
          </ul>
        </div>
      )}

      {notice && (
        <div className="alert" role="alert">
          <b>{ERROR_CODES[notice.code as ErrorCode] ?? "Error"}</b>{" "}
          <span className="code">{notice.code}</span>
          <p className="mono">{notice.message}</p>
          <button type="button" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </div>
      )}

      {report && (
        <section className={`report ${report.ok ? "ok" : "failed"}`} aria-label="Compile report">
          <p>
            {report.ok ? (
              <>
                Compiled <b>{report.packId}</b> to <span className="mono">{report.outPath}</span> (
                {report.copied} media copied, {report.removed} removed).
              </>
            ) : (
              <>
                Compile of <b>{report.packId ?? props.packId}</b> failed; nothing was written.
              </>
            )}
          </p>
          <IssueList title="Errors" issues={report.errors} />
          <IssueList title="Warnings" issues={report.warnings} />
        </section>
      )}

      <section className="filters" aria-label="Filters">
        <input
          type="search"
          placeholder="Search id, name, kind, character, mood…"
          value={filter.query}
          onChange={(event) => set("query", event.target.value)}
          aria-label="Search"
        />
        <Select
          label="Section"
          value={filter.section}
          options={SECTIONS}
          onChange={(v) => set("section", v as ViewFilter["section"])}
        />
        <Select
          label="Origin"
          value={filter.origin}
          options={ORIGINS}
          onChange={(v) => set("origin", v as ViewFilter["origin"])}
        />
        <Select
          label="Status"
          value={filter.status}
          options={STATUSES}
          onChange={(v) => set("status", v as ViewFilter["status"])}
        />
        <Select label="Kind" value={filter.kind} options={kinds} onChange={(v) => set("kind", v)} />
        <label className="field inline">
          <span>Group</span>
          <select value={groupBy} onChange={(event) => setGroupBy(event.target.value as GroupBy)}>
            {GROUP_BYS.map((by) => (
              <option key={by} value={by}>
                {by}
              </option>
            ))}
          </select>
        </label>
        <span className="muted">
          {visible.length} of {props.rows.length}
        </span>
      </section>

      <div className={`body ${row ? "with-inspector" : ""}`}>
        <table className="list">
          <thead>
            <tr>
              <th>Preview</th>
              <th>Id / name</th>
              <th>Kind</th>
              <th>Character / mood</th>
              <th>Variants</th>
              <th>Origin</th>
              <th>Status</th>
            </tr>
          </thead>
          {groups.map((group) => (
            <tbody key={group.label}>
              {groupBy !== "none" && (
                <tr className="group">
                  <th colSpan={7}>
                    {group.label} <span className="muted">({group.rows.length})</span>
                  </th>
                </tr>
              )}
              {group.rows.map((item) => (
                <tr
                  key={item.key}
                  className={`${item.key === selected ? "selected" : ""} ${item.readOnly ? "ro" : ""} ${item.suppressed ? "suppressed" : ""}`}
                  onClick={() => setSelected(item.key)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") setSelected(item.key);
                  }}
                  tabIndex={0}
                >
                  <td>
                    <MediaPreview
                      key={item.media ? `${item.media.pack}/${item.media.file}` : "none"}
                      media={item.media}
                      onError={setNotice}
                    />
                  </td>
                  <td>
                    <span className="mono">{item.id}</span>
                    {item.name !== item.id && <div className="muted small">{item.name}</div>}
                  </td>
                  <td>
                    {item.kind}
                    {item.detail && <span className="muted"> · {item.detail}</span>}
                  </td>
                  <td>
                    {item.character ?? ""}
                    {item.mood && <span className="muted"> · {item.mood}</span>}
                  </td>
                  <td className="num">{variantLabel(item.variants)}</td>
                  <td>
                    <span className={`badge origin-${item.origin}`}>{item.origin}</span>
                    {item.readOnly && props.mode === "story" && item.section !== "beats" && (
                      <span className="muted small"> read-only</span>
                    )}
                  </td>
                  <td>
                    <span className={`badge status-${item.status}`}>{item.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
        {row && (
          <div className="inspector-col">
            <FocusEditor
              key={`${row.key}:${JSON.stringify(row.editValue ?? row.value)}:${JSON.stringify(props.authoring)}`}
              ctx={{
                row,
                rows: props.rows,
                mode: props.mode,
                packId: props.packId,
                baseId: props.baseId,
                busy,
                editable: !row.readOnly && row.editPath !== undefined,
                authoring: props.authoring,
                baseAuthoring: props.baseAuthoring,
                save: (next, touched) => saveEntry(row, next, touched),
                saveStored: (stored) => saveStored(row, stored),
                authoringOp,
                notify: (found) => {
                  console.error(`[${found.code}] ${found.message}`);
                  setNotice(found);
                },
              }}
              onClose={() => setSelected(null)}
              onAction={(action) => storyAction(row, action)}
            />
            <RowStudio
              key={`studio:${row.key}:${JSON.stringify(row.value)}`}
              ctx={studio}
              row={row}
              editable={!row.readOnly && row.editPath !== undefined}
              authoringOp={authoringOp}
            />
          </div>
        )}
      </div>
    </div>
  );
}

function Select(props: {
  label: string;
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
}) {
  return (
    <label className="field inline">
      <span>{props.label}</span>
      <select value={props.value} onChange={(event) => props.onChange(event.target.value)}>
        <option value={ALL}>all</option>
        {props.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}
