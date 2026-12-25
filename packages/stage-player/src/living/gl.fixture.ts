// A graphics card for tests: it draws nothing, and counts what is made, freed and asked for.
import { vi } from "vitest";

export type FakeCard = {
  /** What is on the card now, by kind. */
  readonly live: Map<string, number>;
  readonly calls: { name: string; args: readonly unknown[] }[];
  readonly count: (name: string) => number;
  /** Shaders say they did not compile. */
  broken: boolean;
  /** Pages get no context at all. */
  absent: boolean;
  units: number;
  contextsLost: number;
};

/** Puts the card in every canvas. `vi.restoreAllMocks` takes it out. */
export function fakeCard(): FakeCard {
  const live = new Map<string, number>();
  const calls: FakeCard["calls"] = [];
  const card: FakeCard = {
    live,
    calls,
    count: (name) => calls.filter((call) => call.name === name).length,
    broken: false,
    absent: false,
    units: 16,
    contextsLost: 0,
  };
  const make = () => {
    const sources = new Map<object, string>();
    const own: Record<string, unknown> = {
      MAX_TEXTURE_IMAGE_UNITS: "units",
      ACTIVE_UNIFORMS: "uniforms",
      getParameter: () => card.units,
      getShaderParameter: () => !card.broken,
      getShaderInfoLog: () => "line 1: no",
      shaderSource: (shader: object, text: string) => sources.set(shader, text),
      attachShader: (program: { names?: string[] }, shader: object) => {
        const text = sources.get(shader) ?? "";
        const names = [...text.matchAll(/uniform \w+ ([^;]+);/g)].flatMap((found) =>
          (found[1] ?? "").split(",").map((name) => name.trim()),
        );
        program.names = [...(program.names ?? []), ...names];
      },
      getProgramParameter: (program: { names?: string[] }, what: unknown) =>
        what === "uniforms" ? (program.names?.length ?? 0) : true,
      getActiveUniform: (program: { names?: string[] }, index: number) => ({
        name: program.names?.[index],
      }),
      getUniformLocation: (_program: object, name: string) => ({ name: name.replace(/\[.*/, "") }),
      getExtension: () => ({
        loseContext: () => {
          card.contextsLost += 1;
        },
      }),
    };
    return new Proxy(own, {
      get(_target, key) {
        const name = String(key);
        const known = own[name];
        if (known !== undefined && typeof known !== "function") return known;
        if (/^[A-Z_0-9]+$/.test(name)) return name;
        return (...args: unknown[]) => {
          calls.push({ name, args });
          const kind = /^(create|delete)(Texture|Buffer|Program|Shader)$/.exec(name);
          if (kind !== null) {
            const [, verb, what = ""] = kind;
            live.set(what, (live.get(what) ?? 0) + (verb === "create" ? 1 : -1));
            return verb === "create" ? {} : undefined;
          }
          return typeof known === "function" ? known(...args) : undefined;
        };
      },
    });
  };
  const contexts = new WeakMap<object, unknown>();
  const get = function (this: HTMLCanvasElement, kind: string) {
    if (kind === "2d") {
      return {
        drawImage: () => undefined,
        getImageData: (_x: number, _y: number, width: number, height: number) => ({
          data: new Uint8ClampedArray(width * height * 4).fill(255),
        }),
      };
    }
    if (card.absent) return null;
    if (!contexts.has(this)) contexts.set(this, make());
    return contexts.get(this);
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(get as never);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1280);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(720);
  return card;
}
