import type { NextConfig } from "next";

const config: NextConfig = {
  // Agent guidance for this repo lives in the root CLAUDE.md, so skip the generated AGENTS.md.
  agentRules: false,
  // `next dev` would otherwise write upgrade instructions into that same file (#1042).
  experimental: { agentUpgrade: false },
  // Both workspace packages export TypeScript source. The Node-only `@dark-tower/pack-core/compiler`
  // subpath is imported by server code only (lib/server/, app/api/).
  transpilePackages: ["@dark-tower/pack-core", "@dark-tower/stage-player"],
};

export default config;
