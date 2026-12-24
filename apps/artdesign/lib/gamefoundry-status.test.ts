// GameFoundry's state in the header's words (#1296).
import { describe, expect, it } from "vitest";
import { foundryStatus } from "./gamefoundry-status.ts";

const ready = { state: "ready" } as const;
const off = { state: "off", why: "No language model is installed." } as const;
const of = (art: object, references: object, writing: object, answering = true) =>
  foundryStatus(
    { answering, capabilities: { art, references, writing } } as Parameters<
      typeof foundryStatus
    >[0],
    "This computer",
  );

describe("GameFoundry's status", () => {
  it("is ready when both libraries are, with how much each holds", () => {
    const status = of({ ...ready, count: 33914 }, { ...ready, count: 278 }, ready);
    expect(status).toMatchObject({ state: "ready", words: "Ready", host: "This computer" });
    expect(status.parts).toEqual([
      { name: "Open art", ok: true, words: "Ready, 33,914 pieces." },
      { name: "Museums", ok: false, words: "Not connected yet." },
      { name: "Your library", ok: true, words: "Ready, 278 items." },
      { name: "AI helper", ok: true, words: "Ready." },
    ]);
  });

  it("stays ready without a language model, and says why that part is off", () => {
    const status = of(ready, ready, off);
    expect(status.state).toBe("ready");
    expect(status.parts.at(-1)).toMatchObject({ ok: false, words: off.why });
  });

  it("is partly ready when a library is not, or its answer cannot be used", () => {
    expect(of({ state: "unusable", why: "Unreadable." }, ready, ready)).toMatchObject({
      state: "partly",
      words: "Partly ready",
    });
    expect(of(ready, { state: "off", why: "Too old." }, ready).state).toBe("partly");
  });

  it("is off when it does not answer, for every part", () => {
    const status = of(ready, ready, ready, false);
    expect(status).toMatchObject({ state: "off", words: "Not answering" });
    expect(status.parts.filter((part) => part.ok)).toEqual([]);
  });
});
