import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { BASE_ID, REPO_ROOT, workspace } from "./support/workspace.ts";

test("only an explicit confirmed retry requests a single image from the saved brief", async ({
  page,
  baseURL,
}) => {
  const { home, baseDir } = workspace();
  const path = join(baseDir, "pack.json");
  const before = readFileSync(path);
  const pack = JSON.parse(before.toString());
  const id = "portrait.hero-d";
  pack.assets[id].prompt = "Well at dusk";
  const brief = pack.assets[id].prompt;
  const report = {
    tool: "Gemini",
    model: "test-model",
    note: "Model connection verified.",
    state: "verified",
    cost: "Cost unknown — charges may apply.",
  };
  const calls: unknown[] = [];
  await page.route("**/api/workbench", async (route) => {
    const req = route.request();
    if (req.method() !== "POST") return route.continue();
    const body = req.postDataJSON();
    if (body.action === "tools")
      return route.fulfill({ json: [{ ...report, state: "configured", note: "Not checked" }] });
    if (body.action === "check") return route.fulfill({ json: [report] });
    if (body.action === "generation")
      return route.fulfill({
        json: {
          id: "next",
          pinId: "pin",
          brief,
          revision: "rev",
          available: ["Gemini"],
          status: "uncertain",
          previous: { id: "previous", tool: "Gemini" },
        },
      });
    if (body.action === "generate") {
      calls.push(body);
      return route.fulfill({
        status: 409,
        json: {
          error: { code: "GF_AI_RESPONSE", message: "Check the provider before trying again." },
        },
      });
    }
    return route.continue();
  });
  try {
    writeFileSync(path, JSON.stringify(pack));
    const link = execFileSync(
      process.execPath,
      [
        join(REPO_ROOT, "scripts/artdesign/link.mts"),
        "generate-test",
        BASE_ID,
        `assets:${id}`,
        String(baseURL),
      ],
      { env: { ...process.env, BLOODTOWER_HOME: home }, encoding: "utf8" },
    ).trim();
    await page.goto(link);
    await page.getByRole("button", { name: "Work with T3" }).click();
    await expect(page.getByRole("button", { name: "Review T3 brief" })).toBeVisible();
    await page.getByText("Image candidates", { exact: true }).click();
    await page.getByRole("button", { name: "Check Gemini connection" }).click();
    await page.getByRole("button", { name: "Choose Gemini" }).click();
    const panel = page.getByRole("region", { name: "One image" });
    await expect(panel.getByText(report.cost)).toBeVisible();
    const submit = panel.getByRole("button", { name: "Generate one candidate" });
    await expect(submit).toBeDisabled();
    await panel.getByRole("checkbox").check();
    expect(calls).toHaveLength(0);
    await submit.click();
    await expect(page.getByText(/GF_AI_RESPONSE · Check the provider/)).toBeVisible();
    await expect(submit).toHaveCount(0);
    expect(calls).toMatchObject([
      {
        tool: "Gemini",
        model: "test-model",
        confirm: true,
        brief,
        acknowledge: "previous",
        id: "next",
      },
    ]);
  } finally {
    writeFileSync(path, before);
  }
});
