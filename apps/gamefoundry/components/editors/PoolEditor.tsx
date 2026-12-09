"use client";

// Pool editor: the 0/1/N variant strip (add, reorder, disable and re-enable) and draw mode, with
// the live preview cycling through the pool's draws.
import type { SourceAsset, SourceCharacter } from "@dark-tower/pack-core";
import { useMemo, useState } from "react";
import { own } from "../../lib/authoring.ts";
import { moodsOf } from "../../lib/character.ts";
import { stageLibraryOf } from "../../lib/stage.ts";
import { moveItem } from "../../lib/timeline.ts";
import { assetIds, type EditorContext, RefInput } from "./parts.tsx";
import { StagePreview } from "./StagePreview.tsx";

type Pool = Extract<SourceAsset, { type: "pool" }>;

export function PoolEditor({ ctx, pool }: { ctx: EditorContext; pool: Pool }) {
  const [adding, setAdding] = useState<string | undefined>(undefined);
  const effective = ctx.row.value as Pool;
  // A story pool that appends shows its base refs too; only its own refs are edited here.
  const inherited = effective.refs.slice(0, Math.max(0, effective.refs.length - pool.refs.length));
  const appends = inherited.length > 0;
  const disabled = own(ctx.authoring.disabled, ctx.row.id) ?? [];
  const off = !ctx.editable || ctx.busy;
  const save = (next: Pool) => void ctx.save(next);
  const library = useMemo(() => stageLibraryOf(ctx.rows, ctx.packId), [ctx.rows, ctx.packId]);
  const moods = useMemo(
    () => [
      ...new Set(
        ctx.rows
          .filter((row) => row.section === "characters")
          .flatMap((row) => moodsOf(row.value as SourceCharacter)),
      ),
    ],
    [ctx.rows],
  );
  const count = effective.refs.length;
  return (
    <div className="editor pool-editor">
      <section className="variant-strip" aria-label="Variants">
        <h3>
          Variants <span className="muted">({count > 1 ? `N = ${count}` : count})</span>
        </h3>
        {appends && (
          <p className="muted small">
            Inherited from {ctx.baseId} (read-only):{" "}
            <span className="mono">{inherited.join(", ")}</span>
          </p>
        )}
        <ol>
          {pool.refs.map((ref, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a pool may list the same ref twice.
            <li key={`${ref}:${index}`}>
              <span className="mono">{ref}</span>{" "}
              <button
                type="button"
                disabled={off}
                aria-label={`Move ${ref} up`}
                onClick={() =>
                  save({
                    ...pool,
                    refs: moveItem(pool.refs, index, -1),
                    ...(pool.weights ? { weights: moveItem(pool.weights, index, -1) } : {}),
                  })
                }
              >
                ↑
              </button>
              <button
                type="button"
                disabled={off}
                aria-label={`Move ${ref} down`}
                onClick={() =>
                  save({
                    ...pool,
                    refs: moveItem(pool.refs, index, 1),
                    ...(pool.weights ? { weights: moveItem(pool.weights, index, 1) } : {}),
                  })
                }
              >
                ↓
              </button>
              <button
                type="button"
                disabled={off}
                onClick={() =>
                  void ctx.authoringOp({ op: "variant", row: ctx.row.key, ref, enabled: false })
                }
              >
                Disable
              </button>
            </li>
          ))}
        </ol>
        {disabled.length > 0 && (
          <>
            <h4>Disabled</h4>
            <ul>
              {disabled.map((ref) => (
                <li key={ref} className="disabled-variant">
                  <span className="mono">{ref}</span>{" "}
                  <button
                    type="button"
                    disabled={off}
                    onClick={() =>
                      void ctx.authoringOp({ op: "variant", row: ctx.row.key, ref, enabled: true })
                    }
                  >
                    Enable
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="row-form">
          <RefInput
            label="Add variant"
            value={adding}
            options={assetIds(ctx.rows).filter((id) => id !== ctx.row.id)}
            disabled={off}
            onChange={setAdding}
          />
          <button
            type="button"
            disabled={off || adding === undefined}
            onClick={() => {
              if (adding === undefined) return;
              save({
                ...pool,
                refs: [...pool.refs, adding],
                ...(pool.weights ? { weights: [...pool.weights, 1] } : {}),
              });
              setAdding(undefined);
            }}
          >
            Add variant
          </button>
        </div>
        <label className="field inline">
          <span>Draw mode</span>
          <select
            value={pool.mode ?? "shuffle-bag"}
            disabled={off}
            onChange={(e) => save({ ...pool, mode: e.target.value as Pool["mode"] })}
          >
            <option value="shuffle-bag">shuffle-bag</option>
            <option value="random">random</option>
          </select>
        </label>
      </section>
      <StagePreview
        library={library}
        refFor={() => ctx.row.id}
        moods={moods}
        onError={ctx.notify}
      />
    </div>
  );
}
