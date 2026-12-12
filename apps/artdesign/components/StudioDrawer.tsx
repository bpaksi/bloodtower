"use client";

// The slide-over that holds the Studio panel (issue #1046): needs, batch render, art direction and
// drop-in. It stays mounted while closed, so a render result or dropped files are still there when it
// opens again. Client code: imports only pure modules.
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

export function StudioDrawer(props: { open: boolean; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const { open, onClose } = props;

  // The panel is a disclosure of its own: in the drawer it is already asked for, so show it. After
  // every render, because a pack change under the open drawer mounts a new, closed one.
  useLayoutEffect(() => {
    if (!open) return;
    const studio = panel.current?.querySelector("details");
    if (studio) studio.open = true;
  });

  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <div className="drawer-layer" data-open={open}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click shortcut; Escape and Close are the accessible paths */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above */}
      <div className="drawer-backdrop" onClick={onClose} />
      <div
        ref={panel}
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Studio"
        aria-hidden={!open}
        inert={!open}
        tabIndex={-1}
      >
        {/* Not a <header>: outside a sectioning element that is a second page banner. */}
        <div className="drawer-head">
          <h2>Studio</h2>
          <button type="button" className="ghost" onClick={onClose} aria-label="Close Studio">
            ×
          </button>
        </div>
        <div className="drawer-body">{props.children}</div>
      </div>
    </div>
  );
}
