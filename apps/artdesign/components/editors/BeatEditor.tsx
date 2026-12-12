"use client";

// Beat Registry binding picker & inspector: the beat's `when` context, its bindings in each layer,
// a binding form limited to the beat's scoped modifiers (no `venue`), the resolved specificity
// fallback chain (story -> base) for a test context, and a cycle-variant / test-mood preview.
import {
  type BeatContext,
  type BeatTemplate,
  type SourceCharacter,
  selectFromPool,
  tierOf,
} from "@dark-tower/pack-core";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useRef, useState } from "react";
import {
  BINDABLE_GUARDS,
  BINDABLE_SCOPES,
  bindingIssues,
  bindingsFor,
  fallbackChain,
  type StoredBinding,
} from "../../lib/authoring.ts";
import { moodsOf } from "../../lib/character.ts";
import type { AutoCompile } from "../../lib/compile-report.ts";
import type {
  GameArtItem,
  GameArtSearch as GameArtSearchAnswer,
} from "../../lib/server/gameart.ts";
import { stageLibraryOf } from "../../lib/stage.ts";
import { asNotice, call, type Notice } from "../api.ts";
import { assetIds, type EditorContext } from "./parts.tsx";
import { StagePreview, useAnchors } from "./StagePreview.tsx";

type Form = {
  id: string;
  scope: Record<string, string>;
  chapter: string;
  firstVisit: "" | "true" | "false";
  refs: string;
  mode: "shuffle-bag" | "random";
};

const emptyForm = (beat: BeatTemplate, taken: readonly StoredBinding[]): Form => ({
  id: nextId(beat, taken),
  scope: {},
  chapter: "",
  firstVisit: "",
  refs: "",
  mode: "shuffle-bag",
});

function nextId(beat: BeatTemplate, taken: readonly StoredBinding[]): string {
  const stem = beat.id.replaceAll(".", "-");
  let n = 1;
  while (taken.some((binding) => binding.id === `${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

const formOf = (binding: StoredBinding): Form => ({
  id: binding.id,
  scope: { ...binding.scope } as Record<string, string>,
  chapter: binding.guard?.chapter ?? "",
  firstVisit:
    binding.guard?.first_visit === undefined ? "" : binding.guard.first_visit ? "true" : "false",
  refs: binding.refs.join(", "),
  mode: binding.mode ?? "shuffle-bag",
});

/** The binding a form describes. Empty fields are left out. */
export function bindingOf(beatId: string, form: Form): StoredBinding {
  const scope: StoredBinding["scope"] = {};
  for (const key of BINDABLE_SCOPES) {
    const value = form.scope[key]?.trim();
    if (value) scope[key] = value;
  }
  const guard: NonNullable<StoredBinding["guard"]> = {};
  if (form.chapter.trim() !== "") guard.chapter = form.chapter.trim();
  if (form.firstVisit !== "") guard.first_visit = form.firstVisit === "true";
  return {
    id: form.id.trim(),
    beat: beatId,
    scope,
    ...(Object.keys(guard).length > 0 ? { guard } : {}),
    refs: form.refs
      .split(",")
      .map((ref) => ref.trim())
      .filter((ref) => ref !== ""),
    ...(form.mode === "random" ? { mode: "random" as const } : {}),
  };
}

const describe = (binding: StoredBinding): string => {
  const parts = [
    ...Object.entries(binding.scope).map(([k, v]) => `${k}=${v}`),
    ...(binding.guard?.chapter ? [`chapter=${binding.guard.chapter}`] : []),
    ...(binding.guard?.first_visit === undefined
      ? []
      : [`first_visit=${binding.guard.first_visit}`]),
  ];
  return parts.length > 0 ? parts.join(" · ") : "global";
};

const KINDS = {
  image: ["image", "portrait", "mouth_set"],
  audio: ["sfx", "voice", "ambient", "music"],
} as const;

type Modality = keyof typeof KINDS;

const slug = (title: string): string =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "gameart";

const freeId = (rows: EditorContext["rows"], stem: string): string => {
  const taken = new Set(rows.filter((row) => row.section === "assets").map((row) => row.id));
  let id = stem;
  for (let n = 2; taken.has(id); n++) id = `${stem}-${n}`;
  return id;
};

const previewUrl = (id: number, file: string): string =>
  `/api/gameart/media?${new URLSearchParams({ id: String(id), file })}`;

/** The writable pools that already hold an asset: where a new sibling of it may go. */
export const poolsWith = (rows: EditorContext["rows"], id: string): string[] =>
  rows
    .filter((row) => {
      const value = row.value as { type?: unknown; refs?: unknown };
      return (
        row.section === "assets" &&
        !row.readOnly &&
        value.type === "pool" &&
        Array.isArray(value.refs) &&
        value.refs.includes(id)
      );
    })
    .map((row) => row.key);

/** One catalog file with its preview, the id and kind it will get, and "Add as draft". */
function ArtFile(props: {
  item: GameArtItem;
  file: string;
  modality: Modality;
  kind: string;
  defaultId: string;
  busy: boolean;
  onAdd: (id: string, kind: string) => void;
  onError: (notice: Notice) => void;
}) {
  const { item, file } = props;
  // Until the author types one, the id follows the rows, so a taken one is not offered again.
  const [typed, setId] = useState<string | undefined>(undefined);
  const id = typed ?? props.defaultId;
  const [kind, setKind] = useState(props.kind);
  const [failed, setFailed] = useState(false);
  const loadError = () => {
    const message = `cannot load GameArt ${item.id}/${file}; the server log has the reason.`;
    console.error(`[GF_MEDIA_LOAD] ${message}`);
    setFailed(true);
    props.onError({ code: "GF_MEDIA_LOAD", message });
  };
  return (
    <li>
      {props.modality === "image" ? (
        // biome-ignore lint/performance/noImgElement: a catalog file, proxied by /api/gameart/media.
        <img className="thumb" src={previewUrl(item.id, file)} alt={file} onError={loadError} />
      ) : (
        // biome-ignore lint/a11y/useMediaCaption: a raw sound file being auditioned.
        <audio
          controls
          preload="none"
          src={previewUrl(item.id, file)}
          aria-label={file}
          onError={loadError}
        />
      )}
      {failed && (
        <span className="code" role="alert">
          GF_MEDIA_LOAD
        </span>
      )}
      <span className="mono small">{file}</span>
      <label className="field inline">
        <span>New id</span>
        <input value={id} onChange={(event) => setId(event.target.value)} />
      </label>
      <label className="field inline">
        <span>Kind</span>
        <select value={kind} onChange={(event) => setKind(event.target.value)}>
          {KINDS[props.modality].map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={props.busy || id.trim() === ""}
        onClick={() => props.onAdd(id.trim(), kind)}
      >
        Add as draft
      </button>
    </li>
  );
}

/**
 * Search Gamefoundry's GameArt catalog from an editor and add a file to the open pack as a draft
 * (DEC-384). `onAdded` binds the new asset where the editor wants it.
 */
export function GameArtSearch(props: {
  ctx: EditorContext;
  modalities: readonly Modality[];
  /** The kind offered first. */
  kind?: string | undefined;
  /** Pool rows the new asset may join. */
  pools?: readonly string[] | undefined;
  onAdded?: ((id: string) => Promise<unknown>) | undefined;
  children?: ReactNode;
}) {
  const { ctx } = props;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [modality, setModality] = useState<Modality>(props.modalities[0] ?? "image");
  const [keyword, setKeyword] = useState("");
  const [tags, setTags] = useState("");
  const [pool, setPool] = useState("");
  const [answer, setAnswer] = useState<GameArtSearchAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | undefined>(undefined);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Search GameArt
      </button>
    );
  }

  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] GameArt: ${notice.message}`);
      ctx.notify(notice);
    } finally {
      setBusy(false);
    }
  };

  const search = (offset: number) =>
    void run(async () => {
      const params = new URLSearchParams({ modality });
      if (keyword.trim() !== "") params.set("q", keyword.trim());
      if (tags.trim() !== "") params.set("tags", tags.trim());
      if (offset > 0) params.set("offset", String(offset));
      const found = await call<GameArtSearchAnswer>(`/api/gameart?${params}`, "GET");
      setAnswer((before) =>
        offset > 0 && found.available && before?.available
          ? { ...found, items: [...before.items, ...found.items] }
          : found,
      );
    });

  const add = (item: GameArtItem, file: string, id: string, kind: string) =>
    void run(async () => {
      const body = await call<{ compile?: AutoCompile }>("/api/gameart", "POST", {
        pack: ctx.packId,
        gameartId: item.id,
        file,
        id,
        kind,
        ...(pool === "" ? {} : { pool }),
      });
      setAdded(id);
      // The pack changed on disk: reload the rows, or a later pool save drops the new asset.
      router.refresh();
      if (body.compile?.status === "error") ctx.notify(body.compile.error);
      else if (body.compile?.status === "failed") {
        const first = body.compile.report.errors[0];
        if (first) ctx.notify({ code: first.code, message: first.message });
      }
      await props.onAdded?.(id);
    });

  return (
    <section className="gameart" aria-label="GameArt search">
      <h3>GameArt</h3>
      <form
        className="row-form"
        onSubmit={(event) => {
          event.preventDefault();
          search(0);
        }}
      >
        <label className="field inline">
          <span>Keyword</span>
          <input value={keyword} onChange={(event) => setKeyword(event.target.value)} />
        </label>
        <label className="field inline">
          <span>Tags</span>
          <input
            value={tags}
            placeholder="comma-separated"
            onChange={(event) => setTags(event.target.value)}
          />
        </label>
        {props.modalities.length > 1 && (
          <label className="field inline">
            <span>Type</span>
            <select
              value={modality}
              disabled={busy}
              onChange={(event) => {
                setModality(event.target.value as Modality);
                setAnswer(null);
              }}
            >
              {props.modalities.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="submit" disabled={busy}>
          Search
        </button>
      </form>
      {props.children}
      {props.pools !== undefined && props.pools.length > 0 && (
        <label className="field inline">
          <span>Also add to pool</span>
          <select value={pool} onChange={(event) => setPool(event.target.value)}>
            <option value="">none</option>
            {props.pools.map((key) => (
              <option key={key} value={key}>
                {key.replace(/^assets:/, "")}
              </option>
            ))}
          </select>
        </label>
      )}
      {added !== undefined && (
        <p className="small" role="status">
          Added {added} as a draft.{" "}
          <a href={`/?${new URLSearchParams({ pack: ctx.packId, row: `assets:${added}` })}`}>
            Open {added}
          </a>
        </p>
      )}
      {answer !== null && !answer.available && (
        <p className="muted small">GameArt is off: {answer.reason}</p>
      )}
      {answer?.available && (
        <>
          <p className="muted small">{answer.total} found.</p>
          <ul className="gameart-results">
            {answer.items.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong>{" "}
                <span className="muted small">
                  {item.author} · {item.licenses.join(", ") || "licence unavailable"}
                  {item.tags.length > 0 && ` · ${item.tags.join(", ")}`}
                </span>
                {item.files.length === 0 ? (
                  <p className="muted small">No downloaded file; fetch it in Gamefoundry first.</p>
                ) : (
                  <ul>
                    {item.files.map((file) => (
                      <ArtFile
                        key={`${modality}:${file.name}`}
                        item={item}
                        file={file.name}
                        modality={modality}
                        kind={props.kind ?? KINDS[modality][0]}
                        defaultId={freeId(ctx.rows, slug(item.title))}
                        busy={busy || ctx.busy}
                        onAdd={(id, kind) => add(item, file.name, id, kind)}
                        onError={ctx.notify}
                      />
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          {answer.hasMore && (
            <button type="button" disabled={busy} onClick={() => search(answer.items.length)}>
              More
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** Every asset the beat plays, once each, with its type and status; a click opens its editor. */
function BoundAssets({
  ctx,
  onOpenRow,
}: {
  ctx: EditorContext;
  onOpenRow: ((key: string) => void) | undefined;
}) {
  const bound = ctx.row.beat?.bound ?? [];
  return (
    <section aria-label="Bound assets">
      <h3>Bound assets ({bound.length})</h3>
      {bound.length === 0 ? (
        <p className="muted small">Nothing is bound: the base default plays.</p>
      ) : (
        <ul className="bindings">
          {bound.map((asset) => {
            const target =
              asset.key === undefined ? undefined : ctx.rows.find((r) => r.key === asset.key);
            return (
              <li key={asset.key ?? `missing:${asset.id}`}>
                <span className="mono">{asset.id}</span> <span className="badge">{asset.type}</span>{" "}
                <span className={`badge status-${asset.status}`}>{asset.status}</span>
                {!asset.direct && <span className="muted small"> · via a pool or sequence</span>}
                {target?.readOnly && ctx.mode === "story" && (
                  <span className="muted small"> · inherited, read-only</span>
                )}{" "}
                {asset.key !== undefined && onOpenRow !== undefined && (
                  <button
                    type="button"
                    aria-label={`Open ${asset.id}`}
                    onClick={() => onOpenRow(asset.key as string)}
                  >
                    Open
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function BeatEditor({
  ctx,
  beat,
  onOpenRow,
}: {
  ctx: EditorContext;
  beat: BeatTemplate;
  onOpenRow?: ((key: string) => void) | undefined;
}) {
  const layers = useMemo(
    () =>
      ctx.mode === "story"
        ? { story: ctx.authoring.bindings, base: ctx.baseAuthoring.bindings }
        : { story: [] as StoredBinding[], base: ctx.authoring.bindings },
    [ctx.mode, ctx.authoring, ctx.baseAuthoring],
  );
  /** The layer the open pack writes. */
  const writable = ctx.mode === "story" ? "story" : "base";
  const allowedScopes = BINDABLE_SCOPES.filter((key) => beat.scopes.includes(key));
  const allowedGuards = BINDABLE_GUARDS.filter((key) => beat.scopes.includes(key));
  const ids = useMemo(() => new Set(assetIds(ctx.rows)), [ctx.rows]);
  const [form, setForm] = useState<Form>(() => emptyForm(beat, layers[writable]));
  const [context, setContext] = useState<Record<string, string>>({});
  const [bindAdded, setBindAdded] = useState(true);
  /** What an import binds with when it finishes: the editor as it is then, not at the click. */
  const latest = useRef({ ctx, form, layers, bindAdded });
  latest.current = { ctx, form, layers, bindAdded };
  const draftBinding = bindingOf(beat.id, form);
  const issues = bindingIssues(draftBinding, ids);

  const testCtx: BeatContext = {};
  for (const key of BINDABLE_SCOPES) if (context[key]) testCtx[key] = context[key];
  if (context.chapter) testCtx.chapter = context.chapter;
  if (context.first_visit) testCtx.first_visit = context.first_visit === "true";
  const chain = fallbackChain(layers, beat.id, testCtx);
  const winner = chain[0];

  const library = useMemo(() => stageLibraryOf(ctx.rows, ctx.packId), [ctx.rows, ctx.packId]);
  const anchors = useAnchors(ctx);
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
  const refFor = (variant: number) =>
    winner === undefined
      ? undefined
      : selectFromPool(winner.binding.pool, {
          seed: "artdesign",
          poolId: `${winner.layer}:${winner.binding.id}`,
          drawCount: variant,
        });

  const layerList = (name: "story" | "base") => {
    const list = bindingsFor(layers[name], beat.id);
    const editable = name === writable;
    return (
      <section aria-label={`${name} bindings`}>
        <h4>
          {name === "story"
            ? `Story (${ctx.packId})`
            : `Base (${ctx.mode === "story" ? ctx.baseId : ctx.packId})`}
          {!editable && <span className="muted small"> · read-only</span>}
        </h4>
        {list.length === 0 ? (
          <p className="muted small">No bindings.</p>
        ) : (
          <ul className="bindings">
            {list.map((binding) => (
              <li key={binding.id}>
                <span className="mono">{binding.id}</span>{" "}
                <span className="muted">{describe(binding)}</span> →{" "}
                <span className="mono">{binding.refs.join(", ")}</span>
                {binding.mode === "random" && <span className="muted small"> (random)</span>}{" "}
                {editable && (
                  <>
                    <button
                      type="button"
                      disabled={ctx.busy}
                      onClick={() => setForm(formOf(binding))}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      disabled={ctx.busy}
                      onClick={() => void ctx.authoringOp({ op: "binding.delete", id: binding.id })}
                    >
                      Delete
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div className="editor beat-editor">
      <section aria-label="Beat template">
        <p className="when">{beat.when}</p>
        <dl className="facts">
          <dt>Pacing</dt>
          <dd>{beat.pacing}</dd>
          <dt>Channels</dt>
          <dd>{beat.channels.join(", ")}</dd>
          <dt>Expected kinds</dt>
          <dd>{beat.expectedKinds.join(", ")}</dd>
          <dt>Base default</dt>
          <dd>{beat.baseDefault}</dd>
          <dt>Modifiers</dt>
          <dd>{[...allowedScopes, ...allowedGuards].join(", ") || "global only"}</dd>
        </dl>
      </section>

      <section aria-label="Bindings">
        <h3>Bindings</h3>
        {ctx.mode === "story" && layerList("story")}
        {layerList("base")}
      </section>

      <BoundAssets ctx={ctx} onOpenRow={onOpenRow} />

      <GameArtSearch
        ctx={ctx}
        modalities={["image", "audio"]}
        onAdded={async (id) => {
          const now = latest.current;
          if (!now.bindAdded) return;
          // The form's scope and guard, on a new binding that plays only the new asset.
          await now.ctx.authoringOp({
            op: "binding.put",
            binding: bindingOf(beat.id, {
              ...now.form,
              id: nextId(beat, now.layers[writable]),
              refs: id,
            }),
          });
        }}
      >
        <label className="field inline">
          <input
            type="checkbox"
            checked={bindAdded}
            onChange={(event) => setBindAdded(event.target.checked)}
          />
          <span>Bind it to this beat, with the scope of the form below</span>
        </label>
      </GameArtSearch>

      <form
        className="binding-form"
        aria-label="Bind beat"
        onSubmit={(event) => {
          event.preventDefault();
          if (issues.length > 0) return;
          void ctx
            .authoringOp({ op: "binding.put", binding: draftBinding })
            .then((ok) => ok && setForm(emptyForm(beat, [...layers[writable], draftBinding])));
        }}
      >
        <h3>Bind in {ctx.packId}</h3>
        <label className="field">
          <span>Binding id</span>
          <input value={form.id} onChange={(e) => setForm({ ...form, id: e.target.value })} />
        </label>
        <div className="profile-grid">
          {allowedScopes.map((key) => (
            <label className="field" key={key}>
              <span>{key}</span>
              <input
                value={form.scope[key] ?? ""}
                placeholder="any"
                onChange={(e) =>
                  setForm({ ...form, scope: { ...form.scope, [key]: e.target.value } })
                }
              />
            </label>
          ))}
          {allowedGuards.includes("chapter") && (
            <label className="field">
              <span>chapter</span>
              <input
                value={form.chapter}
                placeholder="any"
                onChange={(e) => setForm({ ...form, chapter: e.target.value })}
              />
            </label>
          )}
          {allowedGuards.includes("first_visit") && (
            <label className="field">
              <span>first_visit</span>
              <select
                value={form.firstVisit}
                onChange={(e) =>
                  setForm({ ...form, firstVisit: e.target.value as Form["firstVisit"] })
                }
              >
                <option value="">any</option>
                <option value="true">true</option>
                <option value="false">false</option>
              </select>
            </label>
          )}
        </div>
        <label className="field">
          <span>Assets (comma-separated)</span>
          <input value={form.refs} onChange={(e) => setForm({ ...form, refs: e.target.value })} />
        </label>
        <label className="field inline">
          <span>Draw mode</span>
          <select
            value={form.mode}
            onChange={(e) => setForm({ ...form, mode: e.target.value as Form["mode"] })}
          >
            <option value="shuffle-bag">shuffle-bag</option>
            <option value="random">random</option>
          </select>
        </label>
        {issues.length > 0 && (
          <ul className="issues" aria-label="Binding problems">
            {issues.map((issue) => (
              <li key={issue} className="error">
                <span className="code">GF_BINDING_INVALID</span> {issue}
              </li>
            ))}
          </ul>
        )}
        <p className="muted small">
          Specificity tier {tierOf(draftBinding.scope)} (0 is most specific, 8 global)
        </p>
        <button type="submit" className="primary" disabled={ctx.busy || issues.length > 0}>
          Save binding
        </button>
      </form>

      <section aria-label="Fallback chain">
        <h3>Resolved fallback chain</h3>
        <div className="profile-grid">
          {allowedScopes.map((key) => (
            <label className="field" key={key}>
              <span>ctx {key}</span>
              <input
                value={context[key] ?? ""}
                onChange={(e) => setContext({ ...context, [key]: e.target.value })}
              />
            </label>
          ))}
          <label className="field">
            <span>ctx chapter</span>
            <input
              value={context.chapter ?? ""}
              onChange={(e) => setContext({ ...context, chapter: e.target.value })}
            />
          </label>
          <label className="field">
            <span>ctx first_visit</span>
            <select
              value={context.first_visit ?? ""}
              onChange={(e) => setContext({ ...context, first_visit: e.target.value })}
            >
              <option value="">false</option>
              <option value="true">true</option>
            </select>
          </label>
        </div>
        {chain.length === 0 ? (
          <p className="muted">
            Nothing bound matches: the base default plays ({beat.baseDefault}).
          </p>
        ) : (
          <ol className="chain" aria-label="Candidates">
            {chain.map((candidate, index) => (
              <li
                key={`${candidate.layer}:${candidate.binding.id}`}
                className={index === 0 ? "winner" : ""}
              >
                <span className={`badge origin-${candidate.layer}`}>{candidate.layer}</span>{" "}
                <span className="mono">{candidate.binding.id}</span> · tier {candidate.tier}
                {index === 0 ? " · wins" : " · fallback"}
              </li>
            ))}
          </ol>
        )}
      </section>

      <StagePreview
        library={library}
        beatId={beat.id}
        refFor={refFor}
        moods={moods}
        anchors={anchors}
        onError={ctx.notify}
      />
    </div>
  );
}
