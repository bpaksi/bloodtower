"use client";

// Takes (#1301): everything that was made or brought in for one piece. Nothing here changes the pack
// until the author uses a take, and only the author's own approval makes a draft final (DEC-384).
import { useEffect, useRef, useState } from "react";
import { isObject } from "../../../lib/objects.ts";
import type { Row } from "../../../lib/rows.ts";
import { packMediaUrl } from "../../../lib/stage.ts";
import { ArrivalPreview } from "../../ArrivalPreview.tsx";
import type { StudioContext } from "../../studio-context.ts";
import { Compare } from "../../takes/Compare.tsx";
import { MarkTake } from "../../takes/MarkTake.tsx";
import { useMarks } from "../../takes/marks.ts";
import { SoundPlayer } from "../../takes/SoundPlayer.tsx";
import { TakePicture } from "../../takes/TakePicture.tsx";
import { candidateUrl, isSound, type Take, useTakes } from "../../takes/takes.ts";
import { type SaveEntry, useTakeActions } from "../../takes/useTakeActions.ts";
import { BedJoin } from "./BedJoin.tsx";
import { BringFile } from "./BringFile.tsx";
import { PartMarks } from "./PartMarks.tsx";
import { PictureNews } from "./PictureFolder.tsx";
import type { Pictures } from "./usePictures.ts";

/** The one painting Bloodtower can show as it plays, before it is in the pack. */
const ARRIVAL = "assets:bd.egans-end";
const TV = { width: 1920, height: 1080 };

export const MOOD_WORDS = { watching: "Watching", hungry: "Hungry", furious: "Furious" } as const;

/** What is known about a take, a line for each fact. */
export function factsOfTake(take: Take, kind: string): string[] {
  const { candidate } = take;
  if (!candidate) return [];
  const { width, height, made, credit, generation, stack, source, sound, version, frames } =
    candidate;
  const small = kind === "image" && (width < TV.width || height < TV.height);
  return [
    frames ? `${frames} mouths, side by side` : undefined,
    stack ? `A stack of ${stack.length}: ${stack.map(({ name }) => name).join(", ")}` : undefined,
    version ? `The ${MOOD_WORDS[version]} version` : undefined,
    sound
      ? undefined
      : `${width} × ${height}${small ? `, smaller than the TV's ${TV.width} × ${TV.height}` : ""}`,
    made
      ? made.where === "hand"
        ? `Brought in by hand${stack ? "" : `: ${source}`}`
        : `${made.model}: ${made.note}`
      : generation
        ? `${generation.model}, ${generation.cost}`
        : (credit?.line ?? source),
  ].filter((fact) => fact !== undefined);
}

/** The pictures of the stack in the pack, laid over each other as the TV does at rest. */
function StackProof(props: {
  painting: string;
  layers: string[];
  alt: string;
  onSeen: () => void;
}) {
  const seen = useRef(new Set<string>());
  const ready = (url: string) => {
    seen.current.add(url);
    if (seen.current.size === new Set([props.painting, ...props.layers]).size) props.onSeen();
  };
  return (
    <div className="stack-proof">
      <TakePicture url={props.painting} alt={props.alt} onReady={() => ready(props.painting)} />
      {props.layers.map((url) => (
        <TakePicture key={url} url={url} alt="" onReady={() => ready(url)} />
      ))}
    </div>
  );
}

export function Takes(props: {
  ctx: StudioContext;
  row: Row;
  name: string;
  saveEntry: SaveEntry;
  onMake: (() => void) | undefined;
  /** How long a bed has to last. */
  bedMs?: number | undefined;
  /** An effect: nothing makes one, so its file is brought in here. */
  bring?: { beat: string; clip: string; onResearch: () => void } | undefined;
  /** Pictures the author saved in the piece's folder. */
  pictures: Pictures;
  /** What a character is called. */
  nameOf: (who: string) => string;
}) {
  const { ctx, row, name } = props;
  const sound = isSound(row);
  const { takes, loading, error, unreadable, reload } = useTakes(
    ctx.packId,
    row,
    props.pictures.came,
  );
  const marks = useMarks(ctx.packId, row.key);
  const actions = useTakeActions({ ctx, row, title: name, saveEntry: props.saveEntry });
  const { asset, exact, stacked } = actions;
  const [picked, setPicked] = useState<string | null>(null);
  const [seen, setSeen] = useState("");
  const [comparing, setComparing] = useState(false);
  const [arriving, setArriving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (comparing || arriving) dialog.current?.showModal();
  }, [comparing, arriving]);
  const take =
    takes.find((item) => item.id === picked) ?? takes.find((item) => item.now) ?? takes.at(-1);
  const proof = take?.now ? exact : null;
  const layers =
    stacked && Array.isArray(asset.stack)
      ? asset.stack.flatMap((layer: unknown) =>
          isObject(layer) && typeof layer.file === "string"
            ? [packMediaUrl(ctx.packId, layer.file)]
            : [],
        )
      : [];
  const use = (item: Take) => {
    const doubt = item.candidate?.doubt;
    if (doubt && !window.confirm(`${doubt} Have you heard all of it?`)) return;
    const version = item.candidate?.version;
    if (
      version &&
      version !== "watching" &&
      !window.confirm(
        `This is the ${MOOD_WORDS[version]} version. The pack holds one picture for ${name}, so it would show in every mood. Use it?`,
      )
    )
      return;
    void actions.adopt(item).then((ok) => ok && setPicked(null));
  };
  const parts = take?.candidate?.parts ?? [];
  const generation = take?.candidate?.generation;
  /** The prompt a take answers, or the words the pack had when it was brought in. */
  const asked = take?.candidate?.made?.prompt || take?.candidate?.brief;
  const unmarked = parts.length > 1 && parts.some(({ endMs }) => endMs === undefined);

  const large = (item: Take) => {
    if (item.missing)
      return <p className="desk-note refused">Its file is gone from this computer.</p>;
    const url = proof ?? item.url;
    if (sound) return <SoundPlayer takes={takes} take={item} exact={exact} onOpened={setSeen} />;
    if (item.now && layers.length > 0)
      return (
        <StackProof
          key={`${url} ${layers.join()}`}
          painting={url}
          layers={layers}
          alt={item.name}
          onSeen={() => setSeen(url)}
        />
      );
    return <TakePicture key={url} url={url} alt={item.name} onReady={() => setSeen(url)} />;
  };

  return (
    <div className="takes">
      {loading && <p role="status">Looking for takes…</p>}
      {!sound && <PictureNews pictures={props.pictures} busy={ctx.busy} />}
      {props.bring && (
        <div className="desk-field">
          <p className="meta">
            Nothing here or in T3 makes an effect. Find one in open art, or bring in your own.
          </p>
          <div className="big">
            <button type="button" onClick={props.bring.onResearch}>
              Research one<small>Open art sounds</small>
            </button>
          </div>
          <BringFile
            pack={ctx.packId}
            beat={props.bring.beat}
            clip={props.bring.clip}
            busy={ctx.busy}
            onKept={(kept) => void reload().then(() => setPicked(kept.id))}
          />
        </div>
      )}
      {!loading && takes.length === 0 && !error && (
        <>
          <p className="meta">None yet.</p>
          {props.onMake && (
            <div className="big">
              <button type="button" onClick={props.onMake}>
                Make one<small>Or bring in a file</small>
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="desk-note refused">
          The takes could not be read. <span className="code">{error}</span>{" "}
          <button type="button" className="pill-button" onClick={() => void reload()}>
            Try again
          </button>
        </p>
      )}
      {unreadable > 0 && (
        <p role="alert" className="desk-note refused">
          {unreadable === 1 ? "1 take" : `${unreadable} takes`} cannot be read.
        </p>
      )}
      {takes.length > 0 && (
        <ul
          className={sound ? "take-list" : row.detail === "mouth_set" ? "finds strips" : "finds"}
          aria-label="Takes"
        >
          {takes.map((item) => (
            <li key={item.id}>
              <button type="button" aria-pressed={item === take} onClick={() => setPicked(item.id)}>
                {!sound &&
                  (item.missing ? (
                    <span className="thumb gone">Missing</span>
                  ) : (
                    // biome-ignore lint/performance/noImgElement: a local take at tray size
                    <img className="thumb" src={item.small} alt="" loading="lazy" />
                  ))}
                {marks.of(item.id).favourite && "★ "}
                {item.name}
                {item.candidate?.version && `, ${MOOD_WORDS[item.candidate.version]}`}
                {item.now && item.name !== "In use" && ", in use"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {take && (
        <section className="take-now" aria-label={take.name}>
          {large(take)}
          {props.bedMs !== undefined && !take.missing && (
            <BedJoin key={take.url} url={proof ?? take.url} clipMs={props.bedMs} />
          )}
          {factsOfTake(take, row.detail ?? "").map((fact) => (
            <p key={fact} className="meta">
              {fact}
            </p>
          ))}
          {take.candidate?.doubt && <p className="desk-note">{take.candidate.doubt}</p>}
          {parts.length > 1 && (
            <ul className="take-parts" aria-label="Who says what">
              {parts.map((part, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one recording.
                <li key={at}>
                  {props.nameOf(part.who)}: {part.words}
                  <small>
                    {part.startMs === undefined || part.endMs === undefined
                      ? "No times yet"
                      : `${(part.startMs / 1000).toFixed(1)} to ${(part.endMs / 1000).toFixed(1)} s`}
                    {part.spoken && `, spoken as “${part.spoken}”`}
                  </small>
                </li>
              ))}
            </ul>
          )}
          {parts.length === 1 && parts[0]?.spoken && (
            <p className="meta">Spoken as “{parts[0].spoken}”</p>
          )}
          {unmarked && take.candidate && !take.missing && (
            <>
              <p className="desk-note">
                Say where each part ends, and then this recording can be used.
              </p>
              <PartMarks
                key={take.id}
                take={take.candidate}
                url={take.url}
                nameOf={props.nameOf}
                busy={ctx.busy}
                onMarked={reload}
              />
            </>
          )}
          <p className="beat-saves">
            {actions.usable(take) && !unmarked && (
              <button
                type="button"
                className="pill-button strong"
                disabled={ctx.busy}
                onClick={() => use(take)}
              >
                Use as draft
              </button>
            )}
            {take.now && actions.editable && row.status === "draft" && (
              <button
                type="button"
                className="pill-button strong"
                // Only what was seen or could be heard can be approved.
                disabled={ctx.busy || !proof || seen !== proof}
                onClick={() => void actions.approve()}
              >
                Approve as final
              </button>
            )}
            {take.now && stacked && actions.editable && (
              <button
                type="button"
                className="pill-button"
                disabled={ctx.busy}
                onClick={() => void actions.flatten()}
              >
                Back to one flat image
              </button>
            )}
            {!sound && takes.length > 1 && (
              <button type="button" className="pill-button" onClick={() => setComparing(true)}>
                Compare
              </button>
            )}
            {take.candidate && !take.missing && row.key === ARRIVAL && (
              <button type="button" className="pill-button" onClick={() => setArriving(true)}>
                Preview on the TV
              </button>
            )}
          </p>
          {row.readOnly && (
            <p className="meta">
              This piece belongs to the base pack, so it can only be looked at here.
            </p>
          )}
          <MarkTake key={take.id} marks={marks} take={take} />
          {asked && (
            <details className="earlier">
              <summary>What it was asked for</summary>
              <p className="said">{asked}</p>
              {generation && <p className="meta">Request {generation.id}</p>}
            </details>
          )}
        </section>
      )}
      {arriving && take?.candidate && (
        <dialog
          ref={dialog}
          className="arrival-dialog"
          aria-label="The TV on the first arrival"
          onClose={() => setArriving(false)}
        >
          <ArrivalPreview
            key={take.id}
            pack={take.candidate.pack}
            row={take.candidate.row}
            url={candidateUrl(take.candidate)}
          />
          <form method="dialog">
            <button type="submit" className="pill-button">
              Close
            </button>
          </form>
        </dialog>
      )}
      {comparing && take && (
        <dialog
          ref={dialog}
          className="compare-dialog"
          aria-label={`Compare takes of ${name}`}
          onClose={() => setComparing(false)}
        >
          <Compare takes={takes} take={take} marks={marks} />
          <form method="dialog">
            <button type="submit" className="pill-button">
              Close
            </button>
          </form>
        </dialog>
      )}
    </div>
  );
}
