import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["**/*.test.ts"],
    environment: "node",
    // Compiles packs/fixture into FIXTURE_PACKS_DIR once per run (#952).
    globalSetup: ["./pack/fixtureSetup.ts"],
  },
});
