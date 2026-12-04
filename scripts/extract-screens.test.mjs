import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeSources, extractScreens } from "./extract-screens.mjs";

const DIR = "apps/bloodtower/src/web/components";
const file = (name, text) => ({ path: `${DIR}/${name}`, text });
const exists = () => true;
const run = (files, options = {}) => analyzeSources(files, { exists, ...options });

const TOMB = (body = "", extra = "") => `
import { defineScreen, screenMark } from "../../lib/ScreenMark.ts";
export const TOMB_STATES = ["map", "listen"] as const;
export const TOMB_SCREEN = defineScreen({
  screen: "c4.12-tomb",
  role: "storyboard",
  variants: TOMB_STATES,
  source: "${DIR}/board/TombBoard.tsx",
  mockupRef: { listen: "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html#listen" },
});
${extra}
export function TombBoard({ view }: { view: "map" | "listen" }) {
  return (
    <section className="bt-tomb" {...screenMark(TOMB_SCREEN, view)}>
      ${body}
    </section>
  );
}
`;

describe("extract-screens: the catalog", () => {
  it("lists one row per declared variant, with its file and mockup", () => {
    const { screens, errors } = run([file("board/TombBoard.tsx", TOMB())]);
    assert.deepEqual(errors, []);
    assert.deepEqual(screens, [
      {
        screen: "c4.12-tomb",
        variant: "map",
        role: "storyboard",
        componentFile: `${DIR}/board/TombBoard.tsx`,
        mockupRef: null,
      },
      {
        screen: "c4.12-tomb",
        variant: "listen",
        role: "storyboard",
        componentFile: `${DIR}/board/TombBoard.tsx`,
        mockupRef: "apps/bloodtower/plans/briefs/C4/12-tomb-screens/mockup.html#listen",
      },
    ]);
  });

  it("reads an inline tuple and a screen-wide mockup", () => {
    const text = `
      const ONE = defineScreen({
        screen: "shell.join",
        role: "device",
        variants: ["enter", "loading"] as const,
        source: "${DIR}/device/JoinScreen.tsx",
        mockupRef: "apps/bloodtower/plans/briefs/W1/mockup.html",
      });
      export const J = () => <main {...screenMark(ONE, "enter")} />;
    `;
    const { screens, errors } = run([file("device/JoinScreen.tsx", text)]);
    assert.deepEqual(errors, []);
    assert.deepEqual(
      screens.map((row) => [row.variant, row.mockupRef]),
      [
        ["enter", "apps/bloodtower/plans/briefs/W1/mockup.html"],
        ["loading", "apps/bloodtower/plans/briefs/W1/mockup.html"],
      ],
    );
  });

  it("finds the real components' screens with no errors", () => {
    const root = resolve(fileURLToPath(import.meta.url), "../..");
    const { screens, errors } = extractScreens(root);
    assert.deepEqual(errors, []);
    const keys = new Set(screens.map((row) => row.screen));
    for (const key of ["shell.story-board", "shell.device", "c4.09-battle", "c4.12-tomb"]) {
      assert.ok(keys.has(key), key);
    }
  });
});

describe("extract-screens: what fails", () => {
  it("fails on a screen key declared twice", () => {
    const other = TOMB().replace("TombBoard.tsx", "TombCopy.tsx");
    const { errors } = run([
      file("board/TombBoard.tsx", TOMB()),
      file("board/TombCopy.tsx", other),
    ]);
    assert.ok(
      errors.some((e) => /duplicate screen "c4\.12-tomb"/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails on a literal variant the screen does not declare", () => {
    const text = TOMB().replace("screenMark(TOMB_SCREEN, view)", 'screenMark(TOMB_SCREEN, "pit")');
    const { errors } = run([file("board/TombBoard.tsx", text)]);
    assert.ok(
      errors.some((e) => /undeclared variant "pit"/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails on a variant declared twice in one tuple", () => {
    const text = TOMB().replace('["map", "listen"]', '["map", "map"]');
    const { errors } = run([file("board/TombBoard.tsx", text)]);
    assert.ok(
      errors.some((e) => /variant "map" twice/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails when variants are not a literal tuple in the same file", () => {
    const text = TOMB()
      .replace('export const TOMB_STATES = ["map", "listen"] as const;', "")
      .replace("variants: TOMB_STATES", "variants: IMPORTED");
    const { errors } = run([file("board/TombBoard.tsx", text)]);
    assert.ok(
      errors.some((e) => /variants must be an `as const` tuple/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails when source is not the component's own path", () => {
    const text = TOMB().replace("board/TombBoard.tsx", "board/Elsewhere.tsx");
    const { errors } = run([file("board/TombBoard.tsx", text)]);
    assert.ok(
      errors.some((e) => /source must be/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails on a mockupRef whose file is missing", () => {
    const { errors } = run([file("board/TombBoard.tsx", TOMB())], { exists: () => false });
    assert.ok(
      errors.some((e) => /mockup .* does not exist/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails on a screen that is declared but never stamped", () => {
    const text = TOMB().replace("{...screenMark(TOMB_SCREEN, view)}", "");
    const { errors } = run([file("board/TombBoard.tsx", text)]);
    assert.ok(
      errors.some((e) => /never stamped/.test(e)),
      errors.join("\n"),
    );
  });

  it("fails on a hand-written data-bt-* attribute", () => {
    const text = TOMB('<p data-bt-screen="c4.12-tomb">x</p>');
    const { errors } = run([file("board/TombBoard.tsx", text)]);
    assert.ok(
      errors.some((e) => /data-bt-screen by hand/.test(e)),
      errors.join("\n"),
    );
  });
});

describe("extract-screens: branch completeness", () => {
  const branchErrors = (body, extra) =>
    run([file("board/TombBoard.tsx", TOMB(body, extra))]).errors.filter((e) =>
      e.includes("branch"),
    );

  it("flags a conditional that swaps layout and is neither a variant nor ignored", () => {
    const errors = branchErrors("{open ? <p>Open</p> : null}");
    assert.equal(errors.length, 1, errors.join("\n"));
    assert.match(errors[0], /TombBoard\.tsx:\d+/);
  });

  it("flags a conditional that swaps copy", () => {
    assert.equal(branchErrors('<p>{open ? "Open" : "Shut"}</p>').length, 1);
  });

  it("passes a branch on the variant expression", () => {
    assert.deepEqual(branchErrors('{view === "listen" ? <p>Hark</p> : null}'), []);
  });

  it("keys on the variant's own property chain, not every property of the same object", () => {
    const text = TOMB().replace(
      "screenMark(TOMB_SCREEN, view)",
      "screenMark(TOMB_SCREEN, tomb.view)",
    );
    const branches = (body) =>
      run([
        file("board/TombBoard.tsx", text.replace("</section>", `${body}</section>`)),
      ]).errors.filter((e) => e.includes("branch"));
    assert.equal(branches("{tomb.heard ? <p>a</p> : null}").length, 1);
    assert.deepEqual(branches("{tomb.view ? <p>a</p> : null}"), []);
    assert.deepEqual(branches("{tomb?.view ? <p>a</p> : null}"), []);
  });

  it("passes a branch compared with a declared variant", () => {
    assert.deepEqual(branchErrors('{other.kind === "listen" ? <p>Hark</p> : null}'), []);
  });

  it("passes a branch that renders a stamped screen component", () => {
    const extra = `
      const SEAL = defineScreen({ screen: "c3.15-seal-break", role: "storyboard",
        variants: ["reveal"] as const, source: "${DIR}/board/TombBoard.tsx" });
      function SealBreak() { return <div {...screenMark(SEAL, "reveal")} />; }
    `;
    assert.deepEqual(branchErrors("{open ? <SealBreak /> : null}", extra), []);
  });

  it("passes a branch marked @bt-visual-ignore with a reason", () => {
    const body = "{/* @bt-visual-ignore: overlay, named in meta */}\n{open && <p>Open</p>}";
    assert.deepEqual(branchErrors(body), []);
  });

  it("still flags an ignore marker with no reason", () => {
    const body = "{/* @bt-visual-ignore */}\n{open && <p>Open</p>}";
    assert.equal(branchErrors(body).length, 1);
  });

  it("checks one level: a branch inside an ignored branch is not checked again", () => {
    const body =
      "{/* @bt-visual-ignore: the panel */}\n{open ? <div>{shut ? <p>a</p> : <p>b</p>}</div> : null}";
    assert.deepEqual(branchErrors(body), []);
  });

  it("looks inside plain elements under the root, not inside callbacks", () => {
    const flagged = branchErrors("<div><span>{open ? <b>x</b> : null}</span></div>");
    assert.equal(flagged.length, 1);
    const mapped = branchErrors("{rows.map((row) => (row.open ? <b key={row.id}>x</b> : null))}");
    assert.deepEqual(mapped, []);
  });

  it("ignores conditionals that swap no JSX or copy", () => {
    assert.deepEqual(branchErrors("<p>{open ? count : total}</p>"), []);
  });
});
