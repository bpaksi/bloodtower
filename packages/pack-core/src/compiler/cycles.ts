import { type RuntimeAsset, refsOf, type SourceAsset } from "../assets.ts";

/**
 * Every cycle in the asset graph (`pool`, `composite`, `chain` and `timeline` refs), each as the ids along it
 * with the first id repeated at the end: `["a", "b", "a"]`. Each cycle is reported once.
 * Refs to ids that are not in the map are skipped; the reference check reports those.
 */
export function assetCycles(assets: Record<string, SourceAsset | RuntimeAsset>): string[][] {
  const done = new Set<string>();
  const onStack = new Map<string, number>();
  const stack: string[] = [];
  const seen = new Set<string>();
  const cycles: string[][] = [];

  const visit = (id: string): void => {
    onStack.set(id, stack.length);
    stack.push(id);
    const node = Object.hasOwn(assets, id) ? assets[id] : undefined;
    for (const ref of node ? refsOf(node) : []) {
      if (!Object.hasOwn(assets, ref) || done.has(ref)) continue;
      const at = onStack.get(ref);
      if (at !== undefined) {
        const cycle = stack.slice(at);
        const key = [...cycle].sort().join("\u0000");
        if (!seen.has(key)) {
          seen.add(key);
          cycles.push([...cycle, ref]);
        }
        continue;
      }
      visit(ref);
    }
    stack.pop();
    onStack.delete(id);
    done.add(id);
  };

  for (const id of Object.keys(assets)) {
    if (!done.has(id)) visit(id);
  }
  return cycles;
}
