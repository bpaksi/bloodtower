"use client";

// The T3 conversation ArtDesign is paired with, and the piece it is pinned to.
import { useEffect, useRef, useState } from "react";
import type { Row } from "../lib/rows.ts";
import type { Pin } from "../lib/server/pair.ts";
import { asNotice, call } from "./api.ts";

const post = <T,>(body: unknown) => call<T>("/api/workbench", "POST", body);
const message = (error: unknown) => {
  const notice = asNotice(error);
  console.error(notice.code, notice.message);
  return `${notice.code} · ${notice.message}`;
};
export type Tab = { session: string; thread: string; expires: number; pin: Pin | null };
const storage = "artdesign.t3";
export function Conversation({
  pack,
  row,
  tab,
  setTab,
}: {
  pack: string;
  row: Row | undefined;
  tab: Tab | null;
  setTab: React.Dispatch<React.SetStateAction<Tab | null>>;
}) {
  const [saving, setSaving] = useState(false);
  const started = useRef(false);

  const [error, setError] = useState("");
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    async function connect() {
      const url = new URL(location.href);
      const token = new URLSearchParams(url.hash.slice(1)).get("pair");
      if (token) {
        url.searchParams.delete("visit");
        history.replaceState(history.state, "", url.pathname + url.search);
        sessionStorage.removeItem(storage);
      }
      const key = token || sessionStorage.getItem(storage);
      if (!key) return;
      const result = await post<Tab>({
        action: token ? "pair" : "resume",
        key,
        pack: url.searchParams.get("pack"),
        row: url.searchParams.get("row"),
      });
      sessionStorage.setItem(storage, result.session);
      setTab(result);
    }
    connect().catch((e) => {
      if (asNotice(e).code === "GF_BAD_REQUEST") sessionStorage.removeItem(storage);
      setError(message(e));
    });
  }, [setTab]);
  useEffect(() => {
    if (!tab) return;
    const timer = setTimeout(() => {
      sessionStorage.removeItem(storage);
      setTab(null);
      setError("GF_BAD_REQUEST · Session expired. Ask T3 for a fresh link.");
    }, tab.expires - Date.now());
    return () => clearTimeout(timer);
  }, [tab, setTab]);
  async function disconnect() {
    if (!tab) return;
    await post({ action: "disconnect", key: tab.session });
    sessionStorage.removeItem(storage);
    setTab(null);
    setError("");
  }
  async function pin() {
    if (!tab || !row) return;
    setSaving(true);
    try {
      const target = await post<Pin>({ action: "pin", key: tab.session, pack, row: row.key });
      setTab((current) =>
        current?.session === tab.session ? { ...current, pin: target } : current,
      );
      setError("");
    } catch (e) {
      setError(message(e));
    } finally {
      setSaving(false);
    }
  }
  const selected = tab?.pin?.pack === pack && tab.pin.row === row?.key;
  return (
    <>
      {tab?.pin && (
        <strong role="status">
          Pinned · {tab.pin.pack} / {tab.pin.row.slice(7)}
        </strong>
      )}
      {tab &&
        row?.kind === "atomic" &&
        !row.suppressed &&
        (row.detail === "image" || row.detail === "portrait") &&
        !selected && (
          <button type="button" disabled={saving} onClick={pin}>
            {tab.pin ? `Switch T3 to ${row.id}` : "Work with T3"}
          </button>
        )}
      {tab && (
        <button
          type="button"
          title={tab.thread}
          disabled={saving}
          onClick={() => disconnect().catch((e) => setError(message(e)))}
        >
          T3 · {tab.thread.slice(0, 8)} · Disconnect
        </button>
      )}
      {error && <span role="alert">{error}</span>}
    </>
  );
}
