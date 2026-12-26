// Issue #1358: a pack without pull requests. "GitHub" is a bare repository in this run's own folder.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { idle, openRow, openTab, saveButton } from "./support/app.ts";
import { readPack } from "./support/packs.ts";
import { BASE_ID, workspace } from "./support/workspace.ts";

const { root, baseDir, home } = workspace();
const github = join(root, "github.git");
const other = join(root, "other");
const kept = join(root, "kept");
const door = readFileSync(join(baseDir, "assets/por.narrator.png"));
const words = "vo.narrator.battle-round-won";
const picture = "publish.door";

// The server's git reads the settings in its own empty home folder.
const settings = `[user]
	name = Test Author
	email = author@example.invalid
[init]
	defaultBranch = main
[filter "lfs"]
	clean = git-lfs clean -- %f
	smudge = git-lfs smudge -- %f
	process = git-lfs filter-process
	required = true
`;
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/.test(name)));
Object.assign(env, { HOME: home, GIT_CONFIG_NOSYSTEM: "1" });
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    env: env as NodeJS.ProcessEnv,
  }).trim();
const edit = (dir: string, change: (pack: ReturnType<typeof readPack>) => void) => {
  const pack = readPack(dir);
  change(pack);
  writeFileSync(join(dir, "pack.json"), `${JSON.stringify(pack, null, 2)}\n`);
};
const push = () => {
  git(other, "add", "-A");
  git(other, "commit", "-q", "-m", "from another session");
  git(other, "push", "-q", "origin", "main");
};
const published = () => JSON.parse(git(github, "show", "main:pack.json"));

test.beforeEach(() => {
  cpSync(baseDir, kept, { recursive: true });
  writeFileSync(join(home, ".gitconfig"), settings);
  writeFileSync(join(baseDir, ".gitattributes"), "*.png filter=lfs diff=lfs merge=lfs -text\n");
  writeFileSync(join(baseDir, `${picture}.png`), door);
  edit(baseDir, (pack) => {
    const file = `${picture}.png`;
    pack.assets[picture] = { type: "atomic", kind: "image", file, status: "draft" };
  });
  execFileSync("git", ["init", "-q", "--bare", github], { env: env as NodeJS.ProcessEnv });
  git(baseDir, "init", "-q");
  git(baseDir, "add", "-A");
  git(baseDir, "commit", "-q", "-m", "the first version");
  git(baseDir, "remote", "add", "origin", github);
  git(baseDir, "push", "-q", "-u", "origin", "main");
  git(root, "clone", "-q", github, other);
});
test.afterEach(() => {
  for (const dir of [baseDir, github, other, `${github}.away`])
    if (existsSync(dir)) rmSync(dir, { recursive: true });
  renameSync(kept, baseDir);
  rmSync(join(home, ".gitconfig"));
});

const button = (page: Page) => page.locator(".head-publish > button");
const panel = (page: Page) => page.getByRole("dialog", { name: "Publish" });

test("another session's draft is there on opening, and an approval goes to GitHub with one button", async ({
  page,
}) => {
  const bytes = Buffer.concat([door, Buffer.from("a better door")]);
  writeFileSync(join(other, `${picture}.png`), bytes);
  edit(other, (pack) => {
    pack.assets[words].text = "Written elsewhere.";
  });
  push();

  const editor = await openRow(page, BASE_ID, `assets:${words}`, words);
  await expect(button(page)).toContainText("Up to date");
  await expect(editor.getByLabel("Spoken text")).toHaveValue("Written elsewhere.");
  expect(readFileSync(join(baseDir, `${picture}.png`)).equals(bytes)).toBe(true);

  await openTab(await openRow(page, BASE_ID, `assets:${picture}`, picture), "Media & Takes");
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("region", { name: "Row studio" })
    .getByRole("button", { name: "Approve to final" })
    .click();
  await expect(button(page)).toContainText("1 change");
  await button(page).click();
  await expect(panel(page).getByRole("listitem")).toContainText("Changed, now final");
  expect(published().assets[picture].status).toBe("draft");
  await panel(page).getByRole("button", { name: "Publish 1 change" }).click();
  await expect(panel(page).getByRole("status")).toContainText("Published.");
  await expect(button(page)).toContainText("Up to date");
  expect(published().assets[picture].status).toBe("final");
  expect(git(baseDir, "status", "--short")).toBe("");
});

test("shows both versions of a piece changed in two places, and publishes the chosen one", async ({
  page,
}) => {
  const editor = await openRow(page, BASE_ID, `assets:${words}`, words);
  await editor.getByLabel("Spoken text").fill("Mine.");
  await saveButton(page).click();
  await idle(page);
  edit(other, (pack) => {
    pack.assets[words].text = "Theirs.";
  });
  push();

  await expect(button(page)).toContainText("1 change");
  await button(page).click();
  await panel(page).getByRole("button", { name: "Publish 1 change" }).click();
  await expect(button(page)).toContainText("1 to choose");
  await expect(panel(page)).toContainText("Mine.");
  await expect(panel(page)).toContainText("Theirs.");
  expect(published().assets[words].text).toBe("Theirs.");
  await panel(page).getByRole("radio", { name: /Yours/ }).check();
  await panel(page).getByRole("button", { name: "Publish with these choices" }).click();
  await expect(panel(page).getByRole("status")).toContainText("Published.");
  expect(published().assets[words].text).toBe("Mine.");
});

test("without a connection the work stays, and is published later", async ({ page }) => {
  const editor = await openRow(page, BASE_ID, `assets:${words}`, words);
  await expect(button(page)).toContainText("Up to date");
  await editor.getByLabel("Spoken text").fill("Mine.");
  await saveButton(page).click();
  await idle(page);
  renameSync(github, `${github}.away`);
  await expect(button(page)).toContainText("1 change");
  await button(page).click();
  await panel(page).getByRole("button", { name: "Publish 1 change" }).click();
  await expect(panel(page).getByRole("alert")).toContainText("GitHub cannot be reached");
  expect(readPack(baseDir).assets[words].text).toBe("Mine.");
  renameSync(`${github}.away`, github);
  await panel(page).getByRole("button", { name: "Publish 1 change" }).click();
  await expect(panel(page).getByRole("status")).toContainText("Published.");
  expect(published().assets[words].text).toBe("Mine.");
});
