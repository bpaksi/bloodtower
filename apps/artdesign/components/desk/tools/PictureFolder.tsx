"use client";

// A folder for each picture made by hand (#1301). ArtDesign writes the prompt and what goes with it into
// it, and the author saves there. Nothing in a folder is ever changed or deleted.
import { type ReactNode, useCallback, useEffect, useState } from "react";
import type { Missing, PictureFolders, Typed, Written } from "../../../lib/server/pictures.ts";
import { asNotice, call } from "../../api.ts";
import { copyText } from "./clipboard.ts";
import type { Pictures } from "./usePictures.ts";

/** One request at a time, with what went wrong. */
function useAsk() {
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState("");
  const during = useCallback(async (what: string, job: () => Promise<void>) => {
    setWorking(true);
    setFailed("");
    try {
      await job();
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] ${what}: ${notice.message}`);
      setFailed(`${notice.message} (${notice.code})`);
    } finally {
      setWorking(false);
    }
  }, []);
  return { working, failed, during };
}

const post = <T,>(body: Record<string, unknown>) => call<T>("/api/pictures", "POST", body);

function useFolders(pack: string, row?: string) {
  const [state, setState] = useState<PictureFolders | null>(null);
  const [lost, setLost] = useState("");
  const reload = useCallback(async () => {
    try {
      setState(await post<PictureFolders>({ action: "state", pack, row }));
      setLost("");
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] the picture folders: ${notice.message}`);
      setLost(`${notice.message} (${notice.code})`);
    }
  }, [pack, row]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { state, lost, reload };
}

/** Choose the folder all the others go in. */
function ChooseFolder(props: { now: string | undefined; onChosen: () => void }) {
  const [path, setPath] = useState("");
  const { working, failed, during } = useAsk();
  const choose = () =>
    during("choose the pictures folder", async () => {
      await post({ action: "folder", path });
      setPath("");
      props.onChosen();
    });
  return (
    <form
      className="desk-field"
      onSubmit={(event) => {
        event.preventDefault();
        void choose();
      }}
    >
      <label className="desk-field">
        <span>Pictures folder</span>
        <input
          value={path}
          maxLength={1000}
          placeholder={props.now ?? "Such as: ~/Pictures/Bloodtower"}
          onChange={(event) => setPath(event.target.value)}
        />
      </label>
      <p className="meta">
        A folder on this computer, outside the packs. In the Finder, Option-Command-C copies a
        folder's path.
      </p>
      <p className="beat-saves">
        <button type="submit" className="pill-button" disabled={working || !path.trim()}>
          Use this folder
        </button>
      </p>
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
    </form>
  );
}

const pictures = (count: number) => (count === 1 ? "1 picture" : `${count} pictures`);

/** What the last look found, with the button to look again. Nothing while no piece has a folder. */
export function PictureNews({ pictures: from, busy }: { pictures: Pictures; busy: boolean }) {
  const { look, failed, looking, refresh } = from;
  if (!failed && !look?.linked) return null;
  return (
    <div className="desk-field">
      <p className="beat-saves">
        <button
          type="button"
          className="pill-button"
          disabled={busy || looking}
          onClick={() => void refresh()}
        >
          {looking ? "Looking…" : "Refresh"}
        </button>
      </p>
      <div role="status">
        {look && look.found.length > 0 && (
          <p className="meta">{pictures(look.found.length)} came in from its folder.</p>
        )}
        {look && look.waiting > 0 && (
          <p className="meta">
            {pictures(look.waiting)} may still be saving or syncing. Refresh in a moment.
          </p>
        )}
      </div>
      {look && look.problems.length > 0 && (
        <div className="desk-note" role="alert">
          <ul className="kept">
            {look.problems.map((item) => (
              <li key={`${item.file} ${item.why}`} className="bad">
                <b>{item.file}</b> {item.why}
              </li>
            ))}
          </ul>
        </div>
      )}
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
    </div>
  );
}

const CopyPath = ({ path }: { path: string }) => {
  const [said, setSaid] = useState("Copy its path");
  return (
    <button
      type="button"
      className="pill-button"
      onClick={() =>
        void copyText(Promise.resolve(path)).then((ok) =>
          setSaid(ok ? "Copied" : "Select it and copy it"),
        )
      }
    >
      {said}
    </button>
  );
};

/** The folder of one piece, in Make. `children` is the way without a folder. */
export function PictureFolder(props: {
  pack: string;
  beat: string;
  clip: string;
  row: string;
  want: string;
  files: readonly string[];
  moods: boolean;
  setMoods: (moods: boolean) => void;
  blocked: string | undefined;
  busy: boolean;
  pictures: Pictures;
  children: ReactNode;
}) {
  const { pack, beat, clip, row, moods } = props;
  const { state, lost, reload } = useFolders(pack, row);
  const { working, failed, during } = useAsk();
  const [done, setDone] = useState<Written | null>(null);
  const [link, setLink] = useState("");
  const off = props.busy || working;
  if (!state?.folder)
    return (
      <>
        {props.children}
        {lost && (
          <p className="desk-note refused" role="alert">
            {lost}
          </p>
        )}
        <details className="earlier">
          <summary>Keep pictures in folders instead</summary>
          <p className="meta">
            ArtDesign writes a folder for each piece, with the prompt and what goes with it. You
            save what you make in it, and it shows here as a take.
          </p>
          <ChooseFolder now={undefined} onChosen={() => void reload()} />
        </details>
      </>
    );
  const { piece, unlinked } = state;
  const after = async () => {
    await reload();
    await props.pictures.refresh();
  };
  const write = () =>
    during("write a picture's folder", async () => {
      setDone(
        await post<Written>({
          action: "write",
          pack,
          beat,
          clip,
          want: props.want.trim(),
          files: props.files,
          moods,
        }),
      );
      await after();
    });
  const give = () =>
    during("link a folder", async () => {
      await post({ action: "link", pack, beat, clip, path: link });
      setLink("");
      await after();
    });
  const drop = () =>
    during("unlink a folder", async () => {
      await post({ action: "unlink", pack, row });
      setDone(null);
      await after();
    });
  return (
    <>
      <div className="desk-field">
        <span>
          Versions
          {/* biome-ignore lint/a11y/useSemanticElements: buttons that belong together, not a form. */}
          <span className="two" role="group" aria-label="Versions">
            {[false, true].map((by) => (
              <button
                key={String(by)}
                type="button"
                aria-pressed={moods === by}
                disabled={off}
                onClick={() => {
                  setDone(null);
                  props.setMoods(by);
                }}
              >
                {by ? "By mood" : "One"}
              </button>
            ))}
          </span>
        </span>
        {moods && (
          <p className="meta">
            Watching, Hungry and Furious: the same painting in three lights. The pack holds one
            picture for a piece, so only one of them can be in use for now.
          </p>
        )}
      </div>
      {!piece && unlinked.length > 0 && (
        <div className="desk-field">
          <label className="desk-field">
            <span>Use a folder you made</span>
            <select value={link} disabled={off} onChange={(event) => setLink(event.target.value)}>
              <option value="">Choose a folder</option>
              {unlinked.map((path) => (
                <option key={path} value={path}>
                  {path.split("/").slice(1).join(" / ")}
                </option>
              ))}
            </select>
          </label>
          <p className="beat-saves">
            <button
              type="button"
              className="pill-button"
              disabled={off || link === ""}
              onClick={() => void give()}
            >
              It is for this piece
            </button>
          </p>
        </div>
      )}
      <div className="desk-field steps">
        {props.blocked && <p className="desk-note">{props.blocked}</p>}
        <button
          type="button"
          className={done ? "done" : "next"}
          disabled={off || props.blocked !== undefined || piece?.gone}
          onClick={() => void write()}
        >
          <b>{done ? "✓" : 1}</b>
          <span>
            {piece ? "Write the prompt in its folder" : "Write its folder"}
            <small>The prompt, and what goes with it</small>
          </span>
        </button>
      </div>
      {done && (
        <div className="desk-note" role="status">
          <p>
            {done.same ? "Its folder has this prompt already." : "Written."} Paste{" "}
            <b>{done.prompt}</b>
            {done.attached > 0 ? (
              <>
                {" "}
                and attach the {pictures(done.attached)} in <b>{done.attach}</b>.
              </>
            ) : (
              ". Nothing goes with it."
            )}
            {done.then.length > 0 && (
              <>
                {" "}
                When you like the result, paste <b>{done.then[0]}</b> and then <b>{done.then[1]}</b>{" "}
                in the same chat.
              </>
            )}
          </p>
          <p>
            Save what you like in <b>results</b>
            {done.then.length > 0 && ", in the folder of its mood"}, with any name.
          </p>
        </div>
      )}
      {piece && (
        <div className="folder-path">
          <small className="mono">{piece.path}</small>
          {piece.gone && (
            <p className="desk-note refused">This folder is gone. Put it back, or unlink it.</p>
          )}
          <p className="beat-saves">
            <CopyPath key={piece.path} path={piece.path} />
            <button
              type="button"
              className="pill-button"
              disabled={off}
              onClick={() => void drop()}
            >
              Unlink it
            </button>
          </p>
        </div>
      )}
      <PictureNews pictures={props.pictures} busy={off} />
      {(failed || lost) && (
        <p className="desk-note refused" role="alert">
          {failed || lost}
        </p>
      )}
      <details className="earlier">
        <summary>Without the folder</summary>
        {props.children}
      </details>
      <details className="earlier">
        <summary>Another pictures folder</summary>
        <ChooseFolder now={state.folder} onChosen={() => void after()} />
      </details>
    </>
  );
}

/** A folder for every picture that is not there yet, of one beat or of the whole pack. */
type MissingProps = {
  pack: string;
  beat?: string | undefined;
  typed?: Typed | undefined;
  busy: boolean;
  onWritten?: (() => void) | undefined;
};
export function MissingPictures(props: MissingProps) {
  const [open, setOpen] = useState(false);
  return (
    <details className="earlier folders" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Folders for missing pictures</summary>
      {open && <WriteMissing {...props} />}
    </details>
  );
}
function WriteMissing(props: MissingProps) {
  const { pack, beat } = props;
  const { state, lost, reload } = useFolders(pack);
  const { working, failed, during } = useAsk();
  const [done, setDone] = useState<Missing | null>(null);
  const write = (sure: boolean) =>
    during("write folders for the missing pictures", async () => {
      const next = await post<Missing>({ action: "missing", pack, beat, typed: props.typed, sure });
      setDone(next);
      if (next.written.length > 0) props.onWritten?.();
      await reload();
    });
  const kept = done?.written.filter((item) => item.left.length > 0) ?? [];
  return (
    <>
      <p className="meta">
        One folder for each picture {beat ? "of this beat" : "of this pack"} that is not there yet,
        to make by hand on a web page.
      </p>
      {lost && (
        <p className="desk-note refused" role="alert">
          {lost}
        </p>
      )}
      {(!state?.folder || lost) && (
        <ChooseFolder now={state?.folder} onChosen={() => void reload()} />
      )}
      {state?.folder && !lost && (
        <>
          <small className="mono">{state.folder}</small>
          <p className="beat-saves">
            <button
              type="button"
              className="pill-button"
              disabled={props.busy || working}
              onClick={() => void write(false)}
            >
              {working ? "Writing…" : "Write them"}
            </button>
          </p>
        </>
      )}
      {done?.unlinked && (
        <div className="desk-note" role="status">
          <p>
            Nothing is written yet. {done.unlinked.length}{" "}
            {done.unlinked.length === 1 ? "folder here belongs" : "folders here belong"} to no
            piece. If you made one for a missing picture, open that piece first and link it under
            Make.
          </p>
          <ul>
            {done.unlinked.map((path) => (
              <li key={path}>{path.split("/").slice(1).join(" / ")}</li>
            ))}
          </ul>
          <button
            type="button"
            className="pill-button"
            disabled={props.busy || working}
            onClick={() => void write(true)}
          >
            Write new ones anyway
          </button>
        </div>
      )}
      {done && !done.unlinked && (
        <div className="desk-note" role="status">
          <p>
            {done.written.length === 1 ? "1 folder" : `${done.written.length} folders`} written.
            {done.had > 0 && ` ${done.had} had one already.`}
          </p>
          {done.left.length > 0 && (
            <ul>
              {[...new Set(done.left.map(({ why }) => why))].map((why) => {
                const names = done.left.filter((item) => item.why === why);
                return (
                  <li key={why}>
                    <b>
                      {names.length === 1 ? "1 left out." : `${names.length} left out.`} {why}
                    </b>{" "}
                    {names.map(({ name }) => name).join(", ")}
                  </li>
                );
              })}
            </ul>
          )}
          {kept.length > 0 && (
            <>
              <p>These pictures did not go with a prompt. Tick one under Make to send it:</p>
              <ul>
                {kept.map((item) => (
                  <li key={item.path}>
                    <b>{item.name}</b>: {item.left.join(", ")}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
    </>
  );
}
