import type { NextConfig } from "next";

const config: NextConfig = {
  // Agent guidance for this repo lives in the root CLAUDE.md, so skip the generated AGENTS.md.
  agentRules: false,
  // `next dev` would otherwise write upgrade instructions into that same file (#1042).
  experimental: { agentUpgrade: false },
  // The Bluetooth library finds its native file from its own folder, so it cannot be bundled. The
  // Tower library hides that failure until Connect: scripts/check-tower-bundle.mjs looks after it.
  serverExternalPackages: ["ultimatedarktower", "@stoprocent/noble"],
  // The workspace packages export TypeScript source. The Node-only `@dark-tower/pack-core/compiler`
  // and `@dark-tower/tower/runtime` are imported by server code only (lib/server/, app/api/).
  transpilePackages: ["@dark-tower/tower", "@dark-tower/pack-core", "@dark-tower/stage-player"],
};

export default config;
