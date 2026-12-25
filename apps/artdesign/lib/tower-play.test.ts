import { expect, it } from "vitest";
import { type Step, towerCursor } from "./tower-play.ts";

type Named = Step & { name: string };
const send = (name: string, atMs: number, capabilityId: string): Named => ({
  name,
  atMs,
  do: "send",
  command: { capabilityId },
});
const sound = (name: string, atMs: number) => send(name, atMs, "sound.play-stateful");
const light = (name: string, atMs: number) => send(name, atMs, "lighting.set");
const pattern = (name: string, atMs: number) => send(name, atMs, "lighting.sequence");
const back = (name: string, atMs: number): Named => ({ name, atMs, do: "restore" });

const names = (steps: Named[]) => steps.map(({ name }) => name);
const at = (cursor: ReturnType<typeof towerCursor<Named>>, ms: number) => {
  const { now, soon, missed } = cursor.look(ms);
  return {
    now: now.map(({ step }) => step.name),
    soon: soon.map(({ step, inMs }) => `${step.name}+${inMs}`),
    missed: names(missed),
  };
};

it("sends a clip at 0, and gives timers to what is near", () => {
  const cursor = towerCursor([light("a", 0), sound("b", 1200), back("c", 4000)], 0);
  expect(at(cursor, 0)).toEqual({ now: ["a"], soon: ["b+1200"], missed: [] });
  expect(at(cursor, 200)).toEqual({ now: [], soon: ["b+1000"], missed: [] });
});

it("sends each step once, by its timer or by a look", () => {
  const steps = [sound("a", 1000), sound("b", 1100)] as const;
  const cursor = towerCursor<Named>(steps, 0);
  cursor.look(500);
  cursor.sent(steps[0]);
  expect(at(cursor, 1150)).toEqual({ now: ["b"], soon: [], missed: [] });
  expect(cursor.done()).toBe(true);
  expect(at(cursor, 1160).now).toEqual([]);
});

it("sends a clip leapt over by half a second, and leaves out one by three, but never a restore", () => {
  const steps = [light("a", 1000), back("b", 1500), sound("c", 3800)];
  expect(at(towerCursor(steps, 0), 1400).now).toEqual(["a"]);
  expect(at(towerCursor(steps, 0), 4000)).toEqual({ now: ["b", "c"], soon: [], missed: ["a"] });
});

it("goes on after the beat's end for as long as the delay", () => {
  // A beat of 5 s at 500 ms: a clip 200 ms before the end, and lights that end with it.
  const cursor = towerCursor([sound("a", 5300), back("b", 5500)], 0);
  expect(at(cursor, 5000)).toEqual({ now: [], soon: ["a+300", "b+500"], missed: [] });
  expect(cursor.done()).toBe(false);
  expect(at(cursor, 5500).now).toEqual(["a", "b"]);
  expect(cursor.done()).toBe(true);
});

it("lights what should be on where Play begins, and nothing that is over or only a sound", () => {
  const steps = [
    light("a", 0),
    sound("s", 500),
    back("b", 2000),
    pattern("p", 3000),
    back("q", 6000),
  ];
  expect(at(towerCursor(steps, 1000), 1000)).toEqual({ now: ["a"], soon: ["b+1000"], missed: [] });
  expect(at(towerCursor(steps, 2500), 2500)).toEqual({ now: [], soon: ["p+500"], missed: [] });
  // A sequence is not begun in its middle.
  expect(at(towerCursor(steps, 4000), 4000)).toEqual({ now: [], soon: [], missed: [] });
});
