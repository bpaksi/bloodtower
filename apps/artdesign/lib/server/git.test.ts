import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { git } from "./git.ts";

it("a time limit also ends the program git waits for", async () => {
  const dir = mkdtempSync(join(tmpdir(), "artdesign-ssh-"));
  try {
    const ssh = join(dir, "ssh");
    writeFileSync(ssh, "#!/bin/sh\nsleep 15\n", { mode: 0o755 });
    const began = Date.now();
    await expect(
      git(dir, ["ls-remote", "ssh://nobody.invalid/a.git"], {
        timeout: 500,
        env: { GIT_SSH_COMMAND: ssh },
      }),
    ).rejects.toMatchObject({ timedOut: true });
    expect(Date.now() - began).toBeLessThan(10_000);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
