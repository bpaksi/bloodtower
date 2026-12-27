"use client";

import type { TowerTry } from "../../tower/useTowerTry.ts";

/** Why the Tower was not asked, or what it answered, beside the button that was pressed. */
export function TryNote({ tower, doing }: { tower: TowerTry; doing: string }) {
  if (tower.problem)
    return (
      <p className="desk-note refused" role="alert">
        {tower.problem.message} ({tower.problem.code})
      </p>
    );
  if (tower.why === undefined) return null;
  return (
    <p className="meta">
      {tower.why} {tower.why.startsWith("No Tower") && doing}
    </p>
  );
}
