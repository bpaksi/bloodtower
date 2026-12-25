// When each of a beat's Tower steps is sent (#1339). Pure: the playing window reports the player's
// time, and this says what is due. The TV delay is already in the steps, and nothing adds it again.

/** The part of a `towerPlan` step this needs. */
export type Step = { readonly atMs: number } & (
  | { readonly do: "send"; readonly command: { readonly capabilityId: string } }
  | { readonly do: "restore" }
);

/** How far ahead steps get their timers: longer than a hidden window's slowest report, about 1 s. */
export const AHEAD_MS = 1_500;
/** How often a playing window says that it is still there. */
export const ALIVE_MS = 1_000;
/** A clip later than this is left out, as in the game. */
export const LATE_MS = 1_000;

export type Look<S> = {
  /** Due already, in order, and handled now. `inMs` is 0, or below it by how late one is. */
  now: { step: S; inMs: number }[];
  /** To be sent in this many ms, unless a newer look comes first. Tell `sent` when one is. */
  soon: { step: S; inMs: number }[];
  /** Clips too late to send. */
  missed: S[];
};

const isLight = (step: Step) =>
  step.do === "send" && step.command.capabilityId.startsWith("lighting.");

/** Goes through the steps once, from `fromMs`: each is sent, missed or still to come. */
export function towerCursor<S extends Step>(steps: readonly S[], fromMs: number) {
  const past = steps.filter((step) => step.atMs < fromMs);
  const left = new Set(steps.filter((step) => step.atMs >= fromMs));
  // A named light that should be on where Play begins is lit there. A sequence is not begun midway.
  const showing = past.findLast((step) => step.do === "restore" || isLight(step));
  let first =
    showing?.do === "send" && showing.command.capabilityId === "lighting.set" ? showing : undefined;

  return {
    look(atMs: number): Look<S> {
      const found: Look<S> = { now: first ? [{ step: first, inMs: 0 }] : [], soon: [], missed: [] };
      first = undefined;
      for (const step of left) {
        const inMs = step.atMs - atMs;
        if (inMs > AHEAD_MS) continue;
        if (inMs > 0) {
          found.soon.push({ step, inMs });
          continue;
        }
        left.delete(step);
        // Lights always go back, however late.
        if (step.do === "restore" || inMs >= -LATE_MS) found.now.push({ step, inMs });
        else found.missed.push(step);
      }
      return found;
    },
    sent: (step: S) => {
      left.delete(step);
    },
    /** Whether anything is still to come. */
    done: () => left.size === 0 && first === undefined,
  };
}
