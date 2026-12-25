"use client";

// The images of a picture's stack, front to back (#1277). One can be hidden on the desk to look behind
// it, replaced by a file, or made again alone. Hiding changes nothing in the pack.
import type { StackLayer } from "@dark-tower/pack-core";
import { useState } from "react";
import type { Candidate } from "../../../lib/server/candidates.ts";
import { asNotice, call } from "../../api.ts";

export function StackImages(props: {
  pack: string;
  beat: string;
  clip: string;
  layers: readonly StackLayer[];
  urlOf: (file: string) => string;
  hidden: ReadonlySet<string>;
  onHide: (file: string) => void;
  onAgain: (name: string) => void;
  /** A take with the new image is kept. */
  onKept: () => void;
  /** The piece can be given another take here. */
  editable: boolean;
  busy: boolean;
}) {
  const { layers, hidden } = props;
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState("");
  const off = working || props.busy;
  const replace = async (layer: string, file: File | undefined) => {
    if (!file) return;
    setWorking(true);
    setFailed("");
    try {
      const body = new FormData();
      const { pack, beat, clip } = props;
      for (const [key, value] of Object.entries({ pack, beat, clip, layer, file }))
        body.set(key, value);
      await call<Candidate>("/api/making", "POST", body);
      props.onKept();
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] replace an image: ${notice.message}`);
      setFailed(`${notice.message} (${notice.code})`);
    } finally {
      setWorking(false);
    }
  };
  return (
    <>
      <ul className="stack-images" aria-label="Images, front to back">
        {[...layers].reverse().map((layer) => (
          <li key={layer.file} data-hidden={hidden.has(layer.file) || undefined}>
            {/* biome-ignore lint/performance/noImgElement: local pack media at a small size. */}
            <img src={props.urlOf(layer.file)} alt="" loading="lazy" />
            <div>
              {layer.name}
              <span className="stack-does">
                <button
                  type="button"
                  aria-pressed={hidden.has(layer.file)}
                  aria-label={`${hidden.has(layer.file) ? "Show" : "Hide"} ${layer.name}`}
                  onClick={() => props.onHide(layer.file)}
                >
                  {hidden.has(layer.file) ? "Show" : "Hide"}
                </button>
                {props.editable && (
                  <>
                    <label data-off={off || undefined}>
                      Replace
                      <input
                        type="file"
                        accept="image/png,image/webp"
                        aria-label={`Replace ${layer.name}`}
                        disabled={off}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          void replace(layer.name, file);
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={off}
                      aria-label={`Make ${layer.name} again`}
                      onClick={() => props.onAgain(layer.name)}
                    >
                      Make again
                    </button>
                  </>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {hidden.size > 0 && layers.some(({ file }) => hidden.has(file)) && (
        <p className="meta">Hidden only here, to look behind it. The TV shows every image.</p>
      )}
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
    </>
  );
}
