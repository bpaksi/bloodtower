import type { ReportIssue } from "../lib/compile-report.ts";
import type { Row } from "../lib/rows.ts";

export type Snapshot = {
  sources: { pack: string; note: string }[];
  errors: ReportIssue[];
  checked: string;
  /** Pictures the look for flat stand-ins could not open. */
  unreadable: { pack: string; key: string; file: string; message: string }[];
};

/** Pictures that are still one flat colour. A character or beat showing one is not counted again. */
export const standInsOf = (rows: readonly Row[]): Row[] =>
  rows.filter((row) => row.standIn && row.section === "assets");

/** A row's marks. A flat stand-in never reads as ready. */
export function StatusBadges({ row }: { row: Row }) {
  const statuses = (row.beat?.statuses ?? [row.status]).filter(
    (status) => !row.standIn || status !== "ready",
  );
  return (
    <>
      {row.standIn && <span className="badge needs-art">Needs art</span>}
      {statuses.map((status) => (
        <span key={status} className={`badge status-${status}`}>
          {status}
        </span>
      ))}
    </>
  );
}

export function Release({
  snapshot,
  rows,
  open,
  recheck,
}: {
  snapshot: Snapshot;
  rows: readonly Row[];
  open: (pack: string, key: string) => void;
  recheck: () => void;
}) {
  const issues = snapshot.errors;
  const flat = standInsOf(rows).length;
  return (
    <section className="release">
      <h2>{issues.length ? "Release blockers" : "Local release checks passed"}</h2>
      {flat > 0 && (
        <p className="needs-art-note">
          {flat === 1
            ? "1 picture is still a flat stand-in."
            : `${flat} pictures are still flat stand-ins.`}{" "}
          The release checks do not look for this.
        </p>
      )}
      <p className="muted">
        Local files · {snapshot.checked.slice(11, 19)} UTC. Other machines need the published pack
        changes.
      </p>
      {snapshot.sources.map((source) => (
        <p key={source.pack}>
          <strong>{source.pack}</strong> · {source.note}
        </p>
      ))}
      <button type="button" onClick={recheck}>
        Check again
      </button>
      {snapshot.unreadable.length > 0 && (
        <section>
          <h3>Pictures that could not be read</h3>
          {snapshot.unreadable.map((item) => (
            <div key={item.key} className="blocker">
              <button type="button" onClick={() => open(item.pack, item.key)}>
                {item.file}
              </button>
              <p>
                <span className="code">GF_MEDIA_READ</span> {item.message}
              </p>
            </div>
          ))}
        </section>
      )}
      {Array.from(new Set(issues.map((i) => i.pack))).map((pack) => (
        <section key={pack}>
          <h3>{pack}</h3>
          {issues
            .filter((i) => i.pack === pack)
            .map((i) => {
              // IDs can contain dots. Prefer an exact match, then the longest row prefix.
              const path = i.path.replace(/^(assets|characters|quests|beats)\./, "$1:");
              const key = rows
                .filter(
                  (row) =>
                    path === row.key ||
                    path.startsWith(`${row.key}.`) ||
                    path.startsWith(`${row.key}[`),
                )
                .sort((a, b) => b.key.length - a.key.length)[0]?.key;
              return (
                <div key={JSON.stringify(i)} className="blocker">
                  {key ? (
                    <button type="button" onClick={() => open(pack, key)}>
                      {i.path}
                    </button>
                  ) : (
                    <strong>{i.path}</strong>
                  )}
                  <p>{i.message}</p>
                </div>
              );
            })}
        </section>
      ))}
    </section>
  );
}
