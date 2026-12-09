"use client";

// The authoring screen: pack switcher, Compile, and the dense list with its inspector.
// Client code: imports only pure modules (never lib/server/ or the pack-core compiler).
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { CompileReport, ReportIssue } from "../lib/compile-report.ts";
import { type ApiError, ERROR_CODES, type ErrorCode } from "../lib/errors.ts";
import { type Media, type Mode, ORIGINS, type Row, SECTIONS, STATUSES } from "../lib/rows.ts";
import {
  ALL,
  filterRows,
  GROUP_BYS,
  type GroupBy,
  groupRows,
  kindsOf,
  type ViewFilter,
} from "../lib/view.ts";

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
};

type Notice = { code: string; message: string };

const mediaUrl = (media: Media): string =>
  `/api/media?pack=${encodeURIComponent(media.pack)}&file=${encodeURIComponent(media.file)}`;

const variantLabel = (count: number): string => (count > 1 ? `N (${count})` : String(count));

/** Call an API route. Resolves to the JSON body, or throws a Notice with the error code. */
async function call<T>(url: string, method: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw { code: "GF_NETWORK", message: String(error) } satisfies Notice;
  }
  const json = (await response.json().catch((error: unknown) => {
    throw { code: "GF_INTERNAL", message: `bad response: ${String(error)}` } satisfies Notice;
  })) as T | ApiError;
  if (!response.ok) {
    const apiError = (json as ApiError).error;
    throw {
      code: apiError?.code ?? "GF_INTERNAL",
      message: apiError?.message ?? response.statusText,
    } satisfies Notice;
  }
  return json as T;
}

const asNotice = (error: unknown): Notice =>
  typeof error === "object" && error !== null && "code" in error && "message" in error
    ? (error as Notice)
    : { code: "GF_INTERNAL", message: String(error) };

function Preview({ media }: { media: Media | undefined }) {
  if (!media) return <span className="muted">–</span>;
  if (media.type === "image") {
    // biome-ignore lint/performance/noImgElement: local pack media, served raw by /api/media.
    return <img className="thumb" src={mediaUrl(media)} alt="" loading="lazy" />;
  }
  return (
    // biome-ignore lint/a11y/useMediaCaption: a preview of a raw voice or sound file.
    <audio className="audio" controls preload="none" src={mediaUrl(media)} />
  );
}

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

function Inspector(props: {
  row: Row;
  mode: Mode;
  packId: string;
  baseId: string;
  busy: boolean;
  onClose: () => void;
  onAction: (action: "extend" | "override") => void;
  onSave: (text: string) => void;
}) {
  const { row, mode } = props;
  const [text, setText] = useState(() => JSON.stringify(row.editValue ?? row.value, null, 2));
  const inheritedBase = mode === "story" && row.readOnly && row.section !== "beats";
  const canExtend =
    row.section !== "assets" ||
    (typeof row.value === "object" && row.value !== null && "type" in row.value
      ? row.value.type === "pool"
      : false);
  return (
    <aside className="inspector" aria-label={`Inspector: ${row.id}`}>
      <header>
        <h2 className="mono">{row.id}</h2>
        <button type="button" onClick={props.onClose} aria-label="Close inspector">
          ×
        </button>
      </header>
      <p>
        <span className={`badge origin-${row.origin}`}>{row.origin}</span>{" "}
        <span className={`badge status-${row.status}`}>{row.status}</span>{" "}
        {row.suppressed && <span className="badge">suppressed</span>} {row.section} · {row.kind}
        {row.detail ? ` · ${row.detail}` : ""}
      </p>
      {inheritedBase && (
        <div className="readonly-note" role="note">
          <p>
            Inherited from <b>{props.baseId}</b>. Base is read-only while a story is open.
          </p>
          <div className="actions">
            <button
              type="button"
              disabled={props.busy || !canExtend}
              title={canExtend ? undefined : ERROR_CODES.GF_EXTEND_ASSET}
              onClick={() => props.onAction("extend")}
            >
              Extend in this story
            </button>
            <button type="button" disabled={props.busy} onClick={() => props.onAction("override")}>
              Override in this story
            </button>
            <a
              className="button"
              href={`/?pack=${encodeURIComponent(props.baseId)}&row=${encodeURIComponent(row.key)}`}
            >
              Switch to <code>{props.baseId}</code> to edit
            </a>
          </div>
        </div>
      )}
      {row.readOnly ? (
        <pre className="json">{JSON.stringify(row.value, null, 2)}</pre>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            props.onSave(text);
          }}
        >
          <label className="field">
            <span>
              Value in <b>{props.packId}</b>
              {row.editPath ? <span className="mono"> · {row.editPath.join(".")}</span> : null}
            </span>
            <textarea
              className="json"
              value={text}
              spellCheck={false}
              onChange={(event) => setText(event.target.value)}
              rows={18}
            />
          </label>
          <button type="submit" disabled={props.busy}>
            Save
          </button>
        </form>
      )}
    </aside>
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

  const kinds = useMemo(() => kindsOf(props.rows), [props.rows]);
  const visible = useMemo(() => filterRows(props.rows, filter), [props.rows, filter]);
  const groups = useMemo(() => groupRows(visible, groupBy), [visible, groupBy]);
  const row = props.rows.find((item) => item.key === selected);

  const fail = (where: string, error: unknown) => {
    const found = asNotice(error);
    console.error(`[${found.code}] ${where}: ${found.message}`);
    setNotice(found);
  };

  const run = async (where: string, job: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await job();
    } catch (error) {
      fail(where, error);
    } finally {
      setBusy(false);
    }
  };

  const compile = () =>
    run("compile", async () => {
      setReport(await call<CompileReport>("/api/compile", "POST", { pack: props.packId }));
    });

  const storyAction = (target: Row, action: "extend" | "override") =>
    run(action, async () => {
      await call("/api/story-action", "POST", { pack: props.packId, row: target.key, action });
      router.refresh();
    });

  const save = (target: Row, text: string) =>
    run("save", async () => {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch (error) {
        throw { code: "GF_BAD_REQUEST", message: `not JSON: ${String(error)}` } satisfies Notice;
      }
      await call("/api/entry", "PUT", { pack: props.packId, row: target.key, value });
      router.refresh();
    });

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
                    <Preview media={item.media} />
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
          <Inspector
            key={`${row.key}:${JSON.stringify(row.editValue ?? row.value)}`}
            row={row}
            mode={props.mode}
            packId={props.packId}
            baseId={props.baseId}
            busy={busy}
            onClose={() => setSelected(null)}
            onAction={(action) => storyAction(row, action)}
            onSave={(text) => save(row, text)}
          />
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
