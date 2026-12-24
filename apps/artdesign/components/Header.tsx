"use client";

// The one header (DESIGN.md "The beat desk"): the way back, the name, what is left to do and
// GameFoundry's state, at the same height and in the same order on every screen.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { FoundryStatus } from "../lib/gamefoundry-status.ts";
import { asNotice, call } from "./api.ts";
import "./header.css";

/** Stopping GameFoundry shows within 30 seconds: this wait, and the 4 seconds a check may take. */
export const CHECK_MS = 15_000;

export function Header(props: {
  back?: { label: string; go: () => void } | undefined;
  /** The name of what is open: words, or the control that changes packs. */
  name: ReactNode;
  /** The app's own upkeep, folded away. */
  menu?: ReactNode;
  children?: ReactNode;
  /** A place for the open beat's own buttons. */
  slot?: (element: HTMLElement | null) => void;
  inert?: boolean | undefined;
}) {
  return (
    <header className="head" inert={props.inert}>
      <div className="head-where">
        {props.back && (
          <button type="button" className="head-button head-back" onClick={props.back.go}>
            {props.back.label}
          </button>
        )}
        <h1>{props.name}</h1>
      </div>
      <div className="head-right">
        {props.menu}
        {props.children}
        <div className="head-slot" ref={props.slot} />
        <Foundry />
      </div>
    </header>
  );
}

const DOTS = { ready: "ok", partly: "draft", off: "off" } as const;

/** GameFoundry's state, checked without a click. Nothing else waits for it. */
function Foundry() {
  const [status, setStatus] = useState<FoundryStatus | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Only the newest check counts, so a slow one cannot bring back an old answer. */
  const latest = useRef(0);

  const check = useCallback(async () => {
    const mine = ++latest.current;
    setChecking(true);
    try {
      const found = await call<FoundryStatus>("/api/gamefoundry", "GET");
      if (mine !== latest.current) return;
      setStatus(found);
      setFailed(null);
    } catch (error) {
      if (mine !== latest.current) return;
      const { code, message } = asNotice(error);
      console.error(`[${code}] GameFoundry status: ${message}`);
      setFailed(`${message} (${code})`);
    } finally {
      if (mine === latest.current) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check();
    const timer = setInterval(() => {
      if (!document.hidden) void check();
    }, CHECK_MS);
    const back = () => {
      if (!document.hidden) void check();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      latest.current++;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [check]);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        // Escape closes this alone, not the piece behind it.
        event.stopPropagation();
        button.current?.focus();
      } else if (root.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener("keydown", close, true);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", close, true);
      document.removeEventListener("pointerdown", close);
    };
  }, [open]);

  const words = failed ? "Cannot be checked" : (status?.words ?? "Checking");
  return (
    <div className="head-foundry" ref={root}>
      <button
        ref={button}
        type="button"
        className="head-button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <i className={`head-dot ${failed ? "off" : status ? DOTS[status.state] : ""}`} />
        <span>
          GameFoundry
          <small aria-live="polite">{words}</small>
        </span>
      </button>
      {open && (
        <div className="head-pop" role="dialog" aria-label="GameFoundry">
          <h2>GameFoundry</h2>
          {failed && <p role="alert">{failed}</p>}
          {status && !failed && (
            <dl>
              {status.parts.map((part) => (
                <div key={part.name}>
                  <dt>{part.name}</dt>
                  <dd>{part.words}</dd>
                </div>
              ))}
              <div>
                <dt>Runs on</dt>
                <dd>{status.host}</dd>
              </div>
            </dl>
          )}
          {status?.state === "off" && (
            <p>Everything else here still works. Research waits until it is back.</p>
          )}
          <button type="button" disabled={checking} onClick={() => void check()}>
            {checking ? "Checking…" : "Check again"}
          </button>
        </div>
      )}
    </div>
  );
}
