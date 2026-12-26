import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  checkD38Names,
  checkEngineConstraints,
  checkGonePackages,
  checkImports,
  checkPackCorePurity,
} from "./check-imports.mjs";
import { checkPins } from "./check-pins.mjs";

let root;
const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const manifest = (fields) => JSON.stringify({ name: "x", ...fields });

before(() => {
  root = mkdtempSync(join(tmpdir(), "dark-tower-checks-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("checkPins", () => {
  const pins = { ultimatedarktower: "7.1.2" };
  const fresh = (name) => {
    root = mkdtempSync(join(tmpdir(), `dark-tower-${name}-`));
  };

  it("passes when the pin is exact, or the dependency is absent", () => {
    fresh("pins-ok");
    write("package.json", manifest({ devDependencies: { typescript: "6.0.3" } }));
    write(
      "apps/a/src/server/package.json",
      manifest({ dependencies: { ultimatedarktower: "7.1.2" } }),
    );
    write(
      "pnpm-lock.yaml",
      "importers:\n  apps/a/src/server:\n    dependencies:\n      ultimatedarktower:\n        specifier: 7.1.2\n        version: 7.1.2\n",
    );
    assert.deepEqual(checkPins(root, pins), []);
  });

  it("fails on another version, a range, or an override", () => {
    fresh("pins-bad");
    write("apps/a/package.json", manifest({ dependencies: { ultimatedarktower: "8.0.0" } }));
    write("apps/b/package.json", manifest({ devDependencies: { ultimatedarktower: "^7.1.2" } }));
    write("package.json", manifest({ pnpm: { overrides: { ultimatedarktower: "7.1.3" } } }));
    const errors = checkPins(root, pins);
    assert.equal(errors.length, 3);
    assert.match(
      errors.join("\n"),
      /apps\/a\/package\.json: dependencies\.ultimatedarktower is "8\.0\.0"/,
    );
  });

  it("fails when the lockfile resolves another version", () => {
    fresh("pins-lock");
    write("package.json", manifest({ dependencies: { ultimatedarktower: "7.1.2" } }));
    write(
      "pnpm-lock.yaml",
      "importers:\n  .:\n    dependencies:\n      ultimatedarktower:\n        specifier: 7.1.2\n        version: 7.2.0(zod@4.6.7)\n",
    );
    assert.deepEqual(checkPins(root, pins), [
      'pnpm-lock.yaml:4: ultimatedarktower version is "7.2.0", but it is pinned to "7.1.2".',
    ]);
  });

  it("fails when another package brings in a second version", () => {
    fresh("pins-transitive");
    write("package.json", manifest({ dependencies: { ultimatedarktower: "7.1.2" } }));
    write(
      "pnpm-lock.yaml",
      [
        "importers:",
        "  .:",
        "    dependencies:",
        "      ultimatedarktower:",
        "        specifier: 7.1.2",
        "        version: 7.1.2",
        "packages:",
        "  ultimatedarktower@7.1.2:",
        "    resolution: {integrity: sha512-a}",
        "  ultimatedarktower@7.3.0:",
        "    resolution: {integrity: sha512-b}",
        "  ultimatedarktowerdata@1.0.0:",
        "    resolution: {integrity: sha512-c}",
        "    peerDependencies:",
        "      ultimatedarktower: ^7.0.0",
        "snapshots:",
        "  ultimatedarktower@7.1.2: {}",
        "  ultimatedarktower@7.3.0(zod@4.6.7): {}",
        "  ultimatedarktowerdata@1.0.0:",
        "    dependencies:",
        "      ultimatedarktower: 7.3.0(zod@4.6.7)",
        "",
      ].join("\n"),
    );
    assert.deepEqual(checkPins(root, pins), [
      'pnpm-lock.yaml:10: ultimatedarktower 7.3.0 is installed, but it is pinned to "7.1.2".',
      'pnpm-lock.yaml:18: ultimatedarktower 7.3.0 is installed, but it is pinned to "7.1.2".',
      'pnpm-lock.yaml:21: ultimatedarktower 7.3.0 is installed, but it is pinned to "7.1.2".',
    ]);
  });

  it("does not confuse a package whose name starts the same way", () => {
    fresh("pins-data");
    write("package.json", manifest({ dependencies: { ultimatedarktowerdata: "1.0.0" } }));
    assert.deepEqual(checkPins(root, pins), []);
  });

  it("ignores node_modules", () => {
    fresh("pins-nm");
    write(
      "node_modules/x/package.json",
      manifest({ dependencies: { ultimatedarktower: "1.0.0" } }),
    );
    assert.deepEqual(checkPins(root, pins), []);
  });
});

describe("checkImports", () => {
  before(() => {
    root = mkdtempSync(join(tmpdir(), "dark-tower-imports-"));
    write("apps/one/src/protocols/package.json", manifest({ name: "one-protocols" }));
    write("apps/one/src/protocols/index.ts", "export const a = 1;\n");
    write("apps/one/src/server/package.json", manifest({ name: "one-server" }));
    write("apps/two/package.json", manifest({ name: "two" }));
    write("packages/shared/package.json", manifest({ name: "@dark-tower/shared" }));
    write("packages/shared/index.ts", "export const s = 1;\n");
  });

  const errorsFor = (path, text) => {
    write(path, text);
    const errors = checkImports(root);
    rmSync(join(root, path));
    return errors;
  };

  it("allows imports inside one app, from packages/, and from npm", () => {
    const errors = errorsFor(
      "apps/one/src/server/ok.ts",
      [
        'import { a } from "one-protocols";',
        'import { a as b } from "../protocols/index.ts";',
        'import { s } from "@dark-tower/shared";',
        'import { z } from "zod";',
        'import "./local.ts";',
      ].join("\n"),
    );
    assert.deepEqual(errors, []);
  });

  it("fails on a relative import into another app", () => {
    const errors = errorsFor(
      "apps/two/bad.ts",
      'import { a } from "../one/src/protocols/index.ts";\n',
    );
    assert.deepEqual(errors, [
      'apps/two/bad.ts: imports "../one/src/protocols/index.ts" from another app (one).',
    ]);
  });

  it("fails on another app's package name, in every import form", () => {
    const errors = errorsFor(
      "apps/two/bad.ts",
      [
        'import { a } from "one-protocols";',
        'export { a } from "one-protocols/sub";',
        'const m = await import("one-server");',
        'const r = require("one-protocols");',
      ].join("\n"),
    );
    assert.equal(errors.length, 4);
  });

  it("fails when a shared package imports from an app", () => {
    const errors = errorsFor("packages/shared/bad.ts", 'import { a } from "one-protocols";\n');
    assert.deepEqual(errors, [
      'packages/shared/bad.ts: a shared package imports "one-protocols" from an app (one).',
    ]);
  });
});

describe("checkGonePackages", () => {
  before(() => {
    root = mkdtempSync(join(tmpdir(), "dark-tower-gone-"));
  });

  it("fails on asset-studio in an import, a package.json and next.config.ts", () => {
    // Split, so that this file does not name it either.
    const player = `@${"asset-studio"}/player`;
    write("package.json", manifest({}));
    write("packages/shared/ok.ts", "// asset-studio made this once.\n");
    assert.deepEqual(checkGonePackages(root), []);
    write("apps/one/a.tsx", `import { A } from "${player}";\n`);
    write("apps/one/package.json", manifest({ dependencies: { [player]: "0.5.0" } }));
    write("apps/one/next.config.ts", `export default { transpilePackages: ["${player}"] };\n`);
    write("package.json", manifest({ devDependencies: { [player]: "0.5.0" } }));
    assert.deepEqual(
      checkGonePackages(root)
        .map((error) => error.split(":")[0])
        .sort(),
      ["apps/one/a.tsx", "apps/one/next.config.ts", "apps/one/package.json", "package.json"],
    );
  });
});

describe("checkEngineConstraints", () => {
  before(() => {
    root = mkdtempSync(join(tmpdir(), "dark-tower-engine-"));
  });

  const engineErrors = (path, text) => {
    write(path, text);
    const errors = checkEngineConstraints(root);
    rmSync(join(root, path), { force: true });
    rmSync(join(root, dirname(path)), { recursive: true, force: true });
    return errors;
  };

  it("passes for a normal engine file", () => {
    const errors = engineErrors(
      "apps/bloodtower/src/engine/ok.ts",
      'import { z } from "zod";\nimport { eventRng } from "@dark-tower/rng";\n',
    );
    assert.deepEqual(errors, []);
  });

  it("fails on banned imports and globals", () => {
    const errors = engineErrors(
      "apps/bloodtower/src/engine/bad.ts",
      [
        'import ws from "ws";',
        'import { readFileSync } from "node:fs";',
        "const x = Math.random();",
      ].join("\n"),
    );
    assert.ok(errors.length >= 3);
    assert.match(errors.join("\n"), /node:fs/);
    assert.match(errors.join("\n"), /Math\.random/);
  });
});

describe("checkD38Names", () => {
  const fresh = (name) => {
    root = mkdtempSync(join(tmpdir(), `dark-tower-${name}-`));
  };

  it("fails on the old name hunter in a pack", () => {
    fresh("d38-bad");
    write("packs/base/pack.yaml", "heroes:\n  - name: Hunter\n");
    assert.equal(checkD38Names(root).length, 1);
  });

  it("allows the Beast Hunter virtue (DEC-380), which is not the old hero name", () => {
    fresh("d38-beast-hunter");
    write("packs/base/pack.yaml", "heroes:\n  - ability: Beast Hunter, Pathfinder\n");
    assert.deepEqual(checkD38Names(root), []);
  });
});

describe("checkPackCorePurity", () => {
  const fresh = (name) => {
    root = mkdtempSync(join(tmpdir(), `dark-tower-${name}-`));
  };

  it("allows node:* in the compiler and studio folders, and pure imports elsewhere", () => {
    fresh("purity-ok");
    write(
      "packages/pack-core/src/compiler/compile.ts",
      'import { readFile } from "node:fs/promises";\n',
    );
    write("packages/pack-core/src/studio/io.ts", 'import { join } from "node:path";\n');
    write("packages/pack-core/src/assets.ts", 'import { z } from "zod";\n');
    write(
      "apps/bloodtower/src/server/pack.ts",
      'import { compilePack } from "@dark-tower/pack-core/compiler";\n',
    );
    write(
      "apps/bloodtower/src/engine/ok.ts",
      'import { listBeats } from "@dark-tower/pack-core";\n',
    );
    assert.deepEqual(checkPackCorePurity(root), []);
  });

  it("fails on node:* in pure pack-core code, in every import form", () => {
    fresh("purity-node");
    write(
      "packages/pack-core/src/lint.ts",
      ['import { readFileSync } from "node:fs";', 'const p = await import("node:path");'].join(
        "\n",
      ),
    );
    write("packages/pack-core/src/beats/registry.ts", 'export * from "node:util";\n');
    const errors = checkPackCorePurity(root);
    assert.equal(errors.length, 3);
    assert.match(errors.join("\n"), /lint\.ts.*node:fs/);
    assert.match(errors.join("\n"), /registry\.ts.*node:util/);
  });

  it("fails on the compiler subpath from engine, web and stage-player code", () => {
    fresh("purity-compiler");
    const bad = 'import { compilePack } from "@dark-tower/pack-core/compiler";\n';
    write("apps/bloodtower/src/engine/a.ts", bad);
    write("apps/bloodtower/src/web/b.tsx", bad);
    write("packages/stage-player/src/c.ts", bad);
    const errors = checkPackCorePurity(root);
    assert.equal(errors.length, 3);
    assert.match(errors.join("\n"), /engine\/a\.ts/);
    assert.match(errors.join("\n"), /web\/b\.tsx/);
    assert.match(errors.join("\n"), /stage-player\/src\/c\.ts/);
  });
});
