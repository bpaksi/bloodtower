"use client";

// The author's own file for a piece, as a take (#1304). Effects have no Make tab, so they get it here.
import { useState } from "react";
import type { Candidate } from "../../../lib/server/candidates.ts";
import { asNotice, call } from "../../api.ts";

export function BringFile(props: {
  pack: string;
  beat: string;
  clip: string;
  busy: boolean;
  onKept: (take: Candidate) => void;
}) {
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState("");
  const off = working || props.busy;
  const bring = async (file: File | undefined) => {
    if (!file || off) return;
    setWorking(true);
    setFailed("");
    try {
      const body = new FormData();
      for (const [key, value] of Object.entries({
        pack: props.pack,
        beat: props.beat,
        clip: props.clip,
        file,
      }))
        body.set(key, value);
      props.onKept(await call<Candidate>("/api/making", "POST", body));
    } catch (error) {
      const notice = asNotice(error);
      console.error(`[${notice.code}] bring in a file: ${notice.message}`);
      setFailed(`${notice.message} (${notice.code})`);
    } finally {
      setWorking(false);
    }
  };
  return (
    <div className="steps">
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: a place to drop a file; the input does the same. */}
      <label
        className="file"
        data-off={off || undefined}
        onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          void bring(event.dataTransfer.files[0]);
        }}
      >
        <b>+</b>
        <span>
          Choose a file<small>{working ? "Reading it…" : "Or drop it here"}</small>
        </span>
        <input
          type="file"
          accept=".wav,.mp3,.ogg,.m4a,audio/*"
          disabled={off}
          aria-label="Choose the recording"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            void bring(file);
          }}
        />
      </label>
      {failed && (
        <p className="desk-note refused" role="alert">
          {failed}
        </p>
      )}
    </div>
  );
}
