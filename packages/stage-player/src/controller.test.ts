import { describe, expect, it } from "vitest";
import {
  advance,
  bedGain,
  CAPTION_MIN_MS,
  DUCK_GAIN,
  exitedBeat,
  hasAudioTransition,
  hasVisualTransition,
  initialStageState,
  settle,
  startBeat,
  stepDwellMs,
  VISUAL_STEP_MS,
  voiceEnded,
} from "./controller.ts";
import type { StageStep } from "./plan.ts";

const hall = { id: "hall-img", file: "img/hall.png" };
const crypt = { id: "crypt-img", file: "img/crypt.png" };
const amb = { id: "hall-amb", file: "a.ogg" };
const amb2 = { id: "wind-amb", file: "w.ogg" };
const music = { id: "theme", file: "m.ogg" };

const enter: StageStep[] = [
  { ref: "c1", transition: "cut", backdrop: hall, ambient: amb, music },
  {
    ref: "c2",
    transition: "crossfade",
    backdrop: crypt,
    voice: { id: "vo" },
    speaker: { character: "mara" },
  },
  { ref: "c3", transition: "hold", caption: "Welcome." },
];

describe("startBeat", () => {
  it("applies the first step to the backdrop, bed and stage channels", () => {
    const s = startBeat(initialStageState(), { beatId: "building.enter", steps: enter });
    expect(s.beatId).toBe("building.enter");
    expect(s.index).toBe(0);
    expect(s.backdrop?.media).toEqual(hall);
    expect(s.ambient).toMatchObject({ media: amb, owner: "building.enter", status: "playing" });
    expect(s.music?.media).toEqual(music);
    expect(s.stage?.step.ref).toBe("c1");
  });

  it("keeps the backdrop and beds when a beat resolves to zero assets (no blank flash)", () => {
    const before = startBeat(initialStageState(), { beatId: "building.enter", steps: enter });
    const after = startBeat(before, { beatId: "dungeon.listen.quiet", steps: [] });
    expect(after.backdrop).toEqual(before.backdrop);
    expect(after.ambient).toEqual(before.ambient);
    expect(after.music).toEqual(before.music);
    expect(after.stage).toBeUndefined();
    expect(after.finished).toBe(true);
  });

  it("keeps the backdrop when a beat has steps but no visual", () => {
    const before = startBeat(initialStageState(), { beatId: "space.arrive", steps: enter });
    const after = startBeat(before, {
      beatId: "battle.hit",
      steps: [{ ref: "hit", transition: "cut", sfx: { id: "hit-sfx" } }],
    });
    expect(after.backdrop?.media).toEqual(hall);
    expect(after.ambient?.media).toEqual(amb);
  });

  it("fades out the beds an exit beat closes, unless the exit beat brings the same bed", () => {
    const arrive = startBeat(initialStageState(), {
      beatId: "space.arrive",
      steps: [{ ref: "a", transition: "cut", ambient: amb2 }],
    });
    const inside = startBeat(arrive, {
      beatId: "building.enter",
      steps: [{ ref: "e", transition: "cut", ambient: amb, music }],
    });
    expect(inside.ambient?.previous).toEqual(amb2);
    const left = startBeat(settle(inside), {
      beatId: "building.leave",
      steps: [],
      exits: "building.enter",
    });
    expect(left.ambient?.status).toBe("fading-out");
    expect(left.music?.status).toBe("fading-out");
    const settled = settle(left);
    expect(settled.ambient).toBeUndefined();
    expect(settled.music).toBeUndefined();
  });

  it("does not fade a bed some other beat started", () => {
    const arrive = startBeat(initialStageState(), {
      beatId: "space.arrive",
      steps: [{ ref: "a", transition: "cut", ambient: amb }],
    });
    // building.enter re-binds the same bed: it keeps its first owner.
    const inside = startBeat(arrive, {
      beatId: "building.enter",
      steps: [{ ref: "e", transition: "cut", ambient: amb }],
    });
    expect(inside.ambient?.owner).toBe("space.arrive");
    const left = startBeat(inside, {
      beatId: "building.leave",
      steps: [],
      exits: "building.enter",
    });
    expect(left.ambient?.status).toBe("playing");
  });
});

describe("channel transitions", () => {
  it("cuts, crossfades and holds between steps", () => {
    const s0 = startBeat(initialStageState(), { beatId: "building.enter", steps: enter });
    expect(s0.backdrop?.transition).toBe("cut");
    expect(s0.backdrop?.previous).toBeUndefined();

    const s1 = advance(s0);
    expect(s1.index).toBe(1);
    expect(s1.backdrop).toMatchObject({ media: crypt, transition: "crossfade", previous: hall });
    expect(s1.stage?.previous?.ref).toBe("c1");

    const s2 = advance(s1);
    // `hold`: the speaker stays up and the caption lays over it; the voice does not replay.
    expect(s2.stage?.step).toMatchObject({
      ref: "c3",
      caption: "Welcome.",
      speaker: { character: "mara" },
    });
    expect(s2.stage?.step.voice).toBeUndefined();
    expect(s2.backdrop?.media).toEqual(crypt);

    const done = advance(s2);
    expect(done.finished).toBe(true);
    expect(done.index).toBe(2);
    expect(done.stage?.step.ref).toBe("c3");
  });

  it("settle drops the outgoing layers once a transition has run", () => {
    const s1 = settle(advance(startBeat(initialStageState(), { beatId: "x", steps: enter })));
    expect(s1.backdrop?.previous).toBeUndefined();
    expect(s1.stage?.previous).toBeUndefined();
  });

  it("settles visuals and audio separately", () => {
    const s0 = startBeat(initialStageState(), { beatId: "building.enter", steps: enter });
    const s1 = startBeat(advance(s0), { beatId: "building.leave", steps: [] });
    // building.leave closes building.enter by default.
    expect(hasAudioTransition(s1)).toBe(true);
    const visualOnly = settle(
      startBeat(advance(s0), {
        beatId: "building.leave",
        steps: [{ ref: "z", transition: "crossfade", backdrop: hall }],
      }),
      "visual",
    );
    expect(hasVisualTransition(visualOnly)).toBe(false);
    expect(visualOnly.ambient?.status).toBe("fading-out");
    const audioOnly = settle(s1, "audio");
    expect(audioOnly.ambient).toBeUndefined();
  });
});

describe("ducking", () => {
  it("ducks ambient and music while a voice plays and restores them after", () => {
    const s1 = advance(startBeat(initialStageState(), { beatId: "x", steps: enter }));
    expect(s1.voicePlaying).toBe(true);
    expect(bedGain(s1, "ambient")).toBe(DUCK_GAIN);
    expect(bedGain(s1, "music")).toBe(DUCK_GAIN);
    const s2 = voiceEnded(s1);
    expect(bedGain(s2, "ambient")).toBe(1);
  });

  it("is silent when muted, fading out or with no bed", () => {
    const s0 = startBeat(initialStageState(), { beatId: "x", steps: enter });
    expect(bedGain(s0, "ambient", { muted: true })).toBe(0);
    expect(bedGain(initialStageState(), "music")).toBe(0);
    const out = startBeat(s0, { beatId: "y", steps: [], exits: "x" });
    expect(bedGain(out, "ambient")).toBe(0);
  });
});

describe("stepDwellMs", () => {
  it("uses the chain duration first, waits for a voice, reads captions and shows visuals", () => {
    expect(stepDwellMs({ ref: "a", transition: "cut", durationMs: 700, voice: { id: "v" } })).toBe(
      700,
    );
    expect(stepDwellMs({ ref: "a", transition: "cut", voice: { id: "v" } })).toBe("voice");
    expect(stepDwellMs({ ref: "a", transition: "cut", caption: "Hi." })).toBe(CAPTION_MIN_MS);
    expect(stepDwellMs({ ref: "a", transition: "cut", caption: "x".repeat(120) })).toBeGreaterThan(
      CAPTION_MIN_MS,
    );
    expect(stepDwellMs({ ref: "a", transition: "cut", backdrop: hall })).toBe(VISUAL_STEP_MS);
    expect(stepDwellMs({ ref: "a", transition: "cut", sfx: { id: "s" } })).toBe(0);
  });
});

describe("exitedBeat", () => {
  it("pairs a leave beat with its enter beat", () => {
    expect(exitedBeat("building.leave")).toBe("building.enter");
    expect(exitedBeat("dungeon.exit")).toBe("dungeon.enter");
    expect(exitedBeat("building.enter")).toBeUndefined();
  });
});
