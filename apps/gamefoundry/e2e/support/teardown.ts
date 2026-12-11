// Removes the run's temp workspace. GF_E2E_KEEP=1 keeps it to look at after a failure.
import { rmSync } from "node:fs";
import { ROOT_ENV } from "./workspace.ts";

export default function teardown(): void {
  const root = process.env[ROOT_ENV];
  if (root === undefined || root === "" || process.env.GF_E2E_KEEP === "1") return;
  rmSync(root, { recursive: true, force: true });
}
