/**
 * Legacy pack-id aliases (#957): The Ruined Keep moved from `packs/test` (`id: "test"`) to its
 * own pack-v3 repo `bloodtower-pack-ruined-keep` (`id: "ruined-keep"`). Existing saves and URLs
 * naming `"test"` resolve to `"ruined-keep"` whenever `"test"` is not loaded directly.
 */
export const PACK_ID_ALIASES: Readonly<Record<string, string>> = {
  test: "ruined-keep",
};

/** Resolves `id` against `knownIds`, falling back to `PACK_ID_ALIASES` when `id` is absent. */
export const resolvePackId = (id: string, knownIds: ReadonlySet<string>): string => {
  if (knownIds.has(id)) return id;
  const alias = Object.hasOwn(PACK_ID_ALIASES, id) ? PACK_ID_ALIASES[id] : undefined;
  return alias && knownIds.has(alias) ? alias : id;
};
