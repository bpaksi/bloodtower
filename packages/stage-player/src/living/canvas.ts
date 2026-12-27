// One living picture on the graphics card: a canvas, its context, and what it holds there. It draws
// a `Scene` as it stands and decides nothing itself. Everything it makes is freed by `free`.
import type { Pose } from "../motion.ts";
import { ANCHOR_X, ANCHOR_Y, FLAP_FRAMES, FRAME_HEIGHT, FRAME_WIDTH } from "./bats.ts";
import { coverFit, type Placement, type Point, toScreen } from "./ground.ts";
import type { Glow, OverEffect, PaintEffect, Scene, SceneImage } from "./scene.ts";
import {
  flamesShader,
  foeEffectShader,
  foeShader,
  foeShadowShader,
  GLOWS_MAX,
  imageShader,
  mistShader,
  smokeShader,
  sparksShader,
  spriteShader,
  VERTEX,
} from "./shaders.ts";

/** Told once each. `picture` is one file that did not load; `gpu` means nothing can be drawn. */
export type CanvasProblem =
  | { readonly kind: "gpu"; readonly why: string }
  | { readonly kind: "picture"; readonly url: string; readonly why: string };

export type CanvasOptions = {
  readonly onProblem: (problem: CanvasProblem) => void;
  /** Every file has arrived or failed, so the picture can be drawn. */
  readonly onReady?: (() => void) | undefined;
  /** A bat's sheet by its name in the paths' file. */
  readonly spriteUrl?: ((name: string) => string | undefined) | undefined;
};

type Program = {
  readonly program: WebGLProgram;
  readonly uniforms: ReadonlyMap<string, WebGLUniformLocation>;
};
type Texture = { readonly texture: WebGLTexture; readonly width: number; readonly height: number };
/** Where a mask is white, as shares of its size: the top, and how far down it goes. */
type Extent = { readonly top: number; readonly depth: number };

/** How long a closed picture can be taken back. */
export const CLOSE_MS = 250;
/** The size a mask is made small to, to be softened and measured. */
const SOFT_WIDTH = 128;
const SOFT_HEIGHT = 72;

/** A mask made soft all round, as bright at its brightest as the mask was. */
export function soften(values: Uint8Array, width: number, height: number, reach: number) {
  let from = Float32Array.from(values);
  for (let pass = 0; pass < 3; pass += 1) {
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
    ] as const) {
      const to = new Float32Array(from.length);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          let sum = 0;
          for (let step = -reach; step <= reach; step += 1) {
            const px = Math.min(width - 1, Math.max(0, x + step * dx));
            const py = Math.min(height - 1, Math.max(0, y + step * dy));
            sum += from[py * width + px] ?? 0;
          }
          to[y * width + x] = sum / (2 * reach + 1);
        }
      }
      from = to;
    }
  }
  const most = from.reduce((a, b) => Math.max(a, b), 0);
  return Uint8Array.from(from, (value) => (most === 0 ? 0 : (value / most) * 255));
}

/** Where the rows of a mask that are more than half white begin and end. */
export function extentOf(values: Uint8Array, width: number, height: number): Extent {
  let first = height;
  let last = -1;
  for (let y = 0; y < height; y += 1) {
    if (!values.subarray(y * width, (y + 1) * width).some((value) => value > 127)) continue;
    first = Math.min(first, y);
    last = y;
  }
  return last < 0
    ? { top: 0, depth: 1 }
    : { top: first / height, depth: (last + 1 - first) / height };
}

/** The demo's noise: 256 × 256 numbers from one seed, so every run has the same mist. */
export function noisePixels(): Uint8Array {
  const pixels = new Uint8Array(256 * 256 * 4);
  let state = 12_345;
  for (let i = 0; i < pixels.length; i += 1) {
    state = (state * 1_103_515_245 + 12_345) & 0x7fffffff;
    pixels[i] = (state >> 16) & 255;
  }
  return pixels;
}

const effectFiles = (effect: PaintEffect | OverEffect): string[] =>
  [
    "mask" in effect ? effect.mask : undefined,
    effect.kind === "mouth" ? effect.strip : undefined,
    effect.kind === "flames" ? effect.art : undefined,
    effect.kind === "foe" ? effect.url : undefined,
    effect.kind === "foe-shadow" || effect.kind === "foe-effect" ? effect.foeUrl : undefined,
  ].filter((url): url is string => url !== undefined);

export class LivingCanvas {
  readonly element: HTMLCanvasElement;
  /** The images it has, by address. They stay when the graphics memory is freed. */
  private readonly images = new Map<string, HTMLImageElement>();
  private readonly loading = new Set<string>();
  private readonly failed = new Set<string>();
  private readonly told = new Set<string>();
  private readonly programs = new Map<string, Program | undefined>();
  private readonly textures = new Map<string, Texture>();
  private readonly extents = new Map<string, Extent>();
  private gl: WebGLRenderingContext | undefined;
  private buffer: WebGLBuffer | undefined;
  private units = 8;
  private broken = false;
  private closed = false;
  private lostForGood = false;
  private closing: ReturnType<typeof setTimeout> | undefined;
  /** What was last drawn, so the same frame is not drawn twice. */
  private drawn = "";

  constructor(private readonly options: CanvasOptions) {
    this.element = document.createElement("canvas");
    this.element.addEventListener("webglcontextlost", this.lost);
    // A page kept for the Back button gives its graphics memory back until it is shown again.
    window.addEventListener("pagehide", this.leave);
    window.addEventListener("pageshow", this.back);
  }

  /** Nothing can be drawn: the caller shows the plain painting. */
  get unable(): boolean {
    return this.broken;
  }

  /** Closed for good: its context is gone, and another canvas must be made. */
  get gone(): boolean {
    return this.lostForGood;
  }

  private readonly leave = (): void => this.free();
  private readonly back = (): void => this.options.onReady?.();
  private readonly lost = (event: Event): void => {
    // Letting go of the context ourselves also ends up here.
    if (this.closed) return;
    event.preventDefault();
    this.fail("the graphics card dropped the picture");
  };

  private fail(why: string): void {
    this.broken = true;
    this.options.onProblem({ kind: "gpu", why });
  }

  private tell(url: string, why: string): void {
    if (this.told.has(url)) return;
    this.told.add(url);
    this.options.onProblem({ kind: "picture", url, why });
  }

  /** Fetches files. `onReady` is called once all asked for so far are here or have failed. */
  load(urls: readonly string[]): void {
    for (const url of urls) {
      if (this.images.has(url) || this.loading.has(url) || this.failed.has(url)) continue;
      this.loading.add(url);
      const image = new Image();
      // A picture from another origin can only be read by the graphics card when it says so.
      image.crossOrigin = "anonymous";
      const settle = (why?: string) => {
        this.loading.delete(url);
        if (why === undefined) this.images.set(url, image);
        else {
          this.failed.add(url);
          this.tell(url, why);
        }
        this.drawn = "";
        if (this.loading.size === 0) this.options.onReady?.();
      };
      image.onload = () => settle();
      image.onerror = () => settle("could not be loaded");
      image.src = url;
    }
  }

  /** Every file that was asked for is here or has failed. */
  get ready(): boolean {
    return this.loading.size === 0;
  }

  private context(): WebGLRenderingContext | undefined {
    if (this.gl !== undefined) return this.gl;
    const gl = this.element.getContext("webgl", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      // What it shows is copied when a picture of the page is taken.
      preserveDrawingBuffer: true,
    });
    if (gl === null) {
      this.fail("this browser cannot use the graphics card");
      return undefined;
    }
    this.gl = gl;
    this.units = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) as number;
    return gl;
  }

  private compile(gl: WebGLRenderingContext, source: string): Program {
    const program = gl.createProgram();
    const shaders = (
      [
        [gl.VERTEX_SHADER, VERTEX],
        [gl.FRAGMENT_SHADER, source],
      ] as const
    ).map(([type, text]) => {
      const shader = gl.createShader(type);
      if (shader === null) throw new Error("no shader could be made");
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader) ?? "a shader did not compile");
      }
      gl.attachShader(program, shader);
      return shader;
    });
    gl.bindAttribLocation(program, 0, "a");
    gl.linkProgram(program);
    for (const shader of shaders) gl.deleteShader(shader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? "a shader did not link");
    }
    const uniforms = new Map<string, WebGLUniformLocation>();
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i += 1) {
      const name = gl.getActiveUniform(program, i)?.name.replace("[0]", "");
      const at = name === undefined ? null : gl.getUniformLocation(program, name);
      if (name !== undefined && at !== null) uniforms.set(name, at);
    }
    return { program, uniforms };
  }

  private use(gl: WebGLRenderingContext, source: string): Program {
    let found = this.programs.get(source);
    if (found === undefined) {
      found = this.compile(gl, source);
      this.programs.set(source, found);
    }
    // biome-ignore lint/correctness/useHookAtTopLevel: this is the graphics card's, not React's.
    gl.useProgram(found.program);
    return found;
  }

  private upload(
    gl: WebGLRenderingContext,
    key: string,
    pixels: TexImageSource | { data: Uint8Array; width: number; height: number; gray?: true },
    size: { width: number; height: number },
  ): Texture {
    // It can be made in the middle of a drawing, which must keep the texture it has there.
    const before = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const raw = "data" in pixels && pixels.data instanceof Uint8Array;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !raw);
    if (raw) {
      const { data, width, height, gray } = pixels as {
        data: Uint8Array;
        width: number;
        height: number;
        gray?: true;
      };
      const format = gray ? gl.LUMINANCE : gl.RGBA;
      gl.texImage2D(gl.TEXTURE_2D, 0, format, width, height, 0, format, gl.UNSIGNED_BYTE, data);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pixels as TexImageSource);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    // Only the noise repeats, and it is the one with sides the card can repeat.
    if (key !== "noise") {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.bindTexture(gl.TEXTURE_2D, before);
    const made = { texture, ...size };
    this.textures.set(key, made);
    return made;
  }

  private textureOf(gl: WebGLRenderingContext, url: string): Texture | undefined {
    const known = this.textures.get(url);
    if (known !== undefined) return known;
    const image = this.images.get(url);
    if (image === undefined) return undefined;
    return this.upload(gl, url, image, { width: image.naturalWidth, height: image.naturalHeight });
  }

  /** A small copy of a mask, as one number for each point. */
  private smallMask(url: string): Uint8Array | undefined {
    const image = this.images.get(url);
    if (image === undefined) return undefined;
    const small = document.createElement("canvas");
    small.width = SOFT_WIDTH;
    small.height = SOFT_HEIGHT;
    const context = small.getContext("2d", { willReadFrequently: true });
    if (context === null) return undefined;
    context.drawImage(image, 0, 0, SOFT_WIDTH, SOFT_HEIGHT);
    const { data } = context.getImageData(0, 0, SOFT_WIDTH, SOFT_HEIGHT);
    return Uint8Array.from({ length: SOFT_WIDTH * SOFT_HEIGHT }, (_, i) => data[i * 4] ?? 0);
  }

  private haloOf(gl: WebGLRenderingContext, url: string): Texture | undefined {
    const key = `halo ${url}`;
    const known = this.textures.get(key);
    if (known !== undefined) return known;
    const small = this.smallMask(url);
    if (small === undefined) return undefined;
    const size = { width: SOFT_WIDTH, height: SOFT_HEIGHT };
    const data = soften(small, SOFT_WIDTH, SOFT_HEIGHT, 3);
    return this.upload(gl, key, { data, ...size, gray: true }, size);
  }

  private extentOf(url: string): Extent {
    const known = this.extents.get(url);
    if (known !== undefined) return known;
    const small = this.smallMask(url);
    const found =
      small === undefined ? { top: 0, depth: 1 } : extentOf(small, SOFT_WIDTH, SOFT_HEIGHT);
    this.extents.set(url, found);
    return found;
  }

  /** Has every file an effect needs, so it can be drawn. */
  private has(effect: PaintEffect | OverEffect): boolean {
    if (effect.kind === "bat") {
      const url = this.options.spriteUrl?.(effect.bat.sprite);
      return url !== undefined && this.images.has(url);
    }
    return effectFiles(effect).every((url) => this.images.has(url));
  }

  /** The last `draw` had something new to draw. A scene that stands still is drawn once. */
  drew = false;

  /**
   * Draws a scene, `width` × `height` points large. Returns false when it cannot: an image has not
   * arrived, or there is no graphics card.
   */
  draw(scene: Scene, width: number, height: number): boolean {
    if (this.broken || this.closed || width < 1 || height < 1) return false;
    if (scene.images.some(({ url }) => !this.images.has(url))) return false;
    const key = scene.moving ? "" : JSON.stringify([scene, width, height]);
    this.drew = key === "" || key !== this.drawn;
    if (!this.drew) return true;
    const gl = this.context();
    if (gl === undefined) return false;
    try {
      this.render(gl, scene, width, height);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
      return false;
    }
    this.drawn = key;
    return true;
  }

  private render(gl: WebGLRenderingContext, scene: Scene, width: number, height: number): void {
    const { element } = this;
    if (element.width !== width || element.height !== height) {
      element.width = width;
      element.height = height;
    }
    gl.viewport(0, 0, width, height);
    if (this.buffer === undefined) {
      this.buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.enable(gl.BLEND);
    }
    if (!this.textures.has("noise")) {
      const size = { width: 256, height: 256 };
      this.upload(gl, "noise", { data: noisePixels(), ...size }, size);
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const [first] = scene.images;
    const base = first && this.textureOf(gl, first.url);
    if (base === undefined) return;
    const aspect = base.width / Math.max(1, base.height);
    const fit = coverFit(aspect, width / height);
    const glows = scene.glows.slice(0, GLOWS_MAX);
    const frame = {
      gl,
      aspect,
      fit,
      glows,
      ambient: scene.ambient,
      seconds: scene.seconds,
      width,
      height,
    };
    for (const image of scene.images) {
      this.image(frame, image);
      for (const effect of image.over) if (this.has(effect)) this.effect(frame, effect);
    }
  }

  /** Starts one drawing: the program, the noise, the place and what every shader is told. */
  private begin(
    frame: FrameInfo,
    source: string,
    placement: Placement,
    seconds: number,
    strength: number,
  ) {
    const { gl, aspect, fit, glows } = frame;
    const { uniforms } = this.use(gl, source);
    let unit = 0;
    const set = {
      float: (name: string, ...v: number[]) => {
        const at = uniforms.get(name);
        if (at === undefined) return;
        const [a = 0, b = 0, c = 0, d = 0] = v;
        if (v.length === 1) gl.uniform1f(at, a);
        else if (v.length === 2) gl.uniform2f(at, a, b);
        else if (v.length === 3) gl.uniform3f(at, a, b, c);
        else gl.uniform4f(at, a, b, c, d);
      },
      texture: (name: string, texture: Texture | undefined) => {
        const at = uniforms.get(name);
        if (at === undefined || texture === undefined) return;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture.texture);
        gl.uniform1i(at, unit);
        unit += 1;
      },
    };
    const pose = (name: string, { x, y, zoom }: Pose) => set.float(name, x, y, zoom);
    set.texture("N", this.textures.get("noise"));
    set.float("fit", fit.x, fit.y);
    set.float("asp", aspect);
    set.float("t", seconds);
    set.float("S", strength);
    set.float("amb", frame.ambient);
    if (placement.kind === "flat") pose("P", placement.pose);
    else {
      set.float("top", placement.top);
      pose("P", placement.far);
      pose("Q", placement.near);
    }
    const lights = uniforms.get("ga");
    if (lights !== undefined) {
      gl.uniform4fv(
        lights,
        glows.flatMap((g) => [g.at.x, g.at.y, g.level, g.strength]),
      );
    }
    const places = uniforms.get("gp");
    if (places !== undefined) {
      gl.uniform3fv(
        places,
        glows.flatMap(({ pose: p }) => [p.x, p.y, p.zoom]),
      );
    }
    const sizes = uniforms.get("gk");
    if (sizes !== undefined)
      gl.uniform2fv(
        sizes,
        glows.flatMap((g) => [g.size, g.placed ? 1 : 0]),
      );
    return set;
  }

  private image(frame: FrameInfo, image: SceneImage): void {
    const { gl, glows } = frame;
    // Noise and the image take two of the textures a shader may read.
    let room = this.units - 2;
    const paint = image.paint.filter((effect) => {
      if (!this.has(effect)) return false;
      const mask = "mask" in effect && effect.mask !== undefined;
      const needs = mask ? (effect.kind === "light" ? 2 : 1) : effect.kind === "mouth" ? 1 : 0;
      if (needs <= room) {
        room -= needs;
        return true;
      }
      this.tell(`${image.url} ${effect.id}`, "has more masked effects than the card can draw");
      return false;
    });
    const source = imageShader({
      role: image.role,
      glows: glows.length,
      paint: paint.map((effect) => ({
        kind: effect.kind,
        mask: "mask" in effect && effect.mask !== undefined,
        place: "place" in effect && effect.place !== undefined,
      })),
    });
    gl.disable(gl.SCISSOR_TEST);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const set = this.begin(frame, source, image.placement, frame.seconds, 1);
    set.texture("A", this.textureOf(gl, image.url));
    set.float("foot", image.foot ?? 1);
    for (const [k, effect] of paint.entries()) {
      set.float(`S${k}`, effect.strength);
      if ("mask" in effect && effect.mask !== undefined) {
        set.texture(`M${k}`, this.textureOf(gl, effect.mask));
      }
      if ("seconds" in effect) set.float(`T${k}`, effect.seconds);
      if ("level" in effect) set.float(`L${k}`, effect.level);
      const place = "place" in effect ? effect.place : undefined;
      const { x, y, width, height } = place ?? { x: 0, y: 0, width: 1, height: 1 };
      set.float(`R${k}`, x, y, width, height);
      if (effect.kind === "light" && effect.mask !== undefined) {
        set.texture(`H${k}`, this.haloOf(gl, effect.mask));
      }
      if (effect.kind === "water") {
        const { top, depth } = this.extentOf(effect.mask);
        set.float(`B${k}`, top, depth);
      }
      if (effect.kind === "mouth") {
        const { talk, frames, frame: shows, strip } = effect;
        const sheet = this.textureOf(gl, strip);
        const wide = talk.width * frame.aspect;
        const high = sheet === undefined ? 0 : (wide * sheet.height * frames) / sheet.width;
        set.texture(`M${k}`, sheet);
        set.float(`R${k}`, talk.x, talk.y, wide, Math.max(high, 1e-6));
        // Half a point of the strip, so that no mouth shows the edge of the one beside it.
        const edge = sheet === undefined ? 0 : (0.5 * frames) / sheet.width;
        set.float(`G${k}`, shows, frames, edge, talk.chin ?? 2);
        set.float(`U${k}`, ((talk.tilt ?? 0) * Math.PI) / 180);
      }
      if (effect.kind === "figure") {
        const { figure } = effect;
        set.float(`G${k}`, figure.x, figure.size, figure.blur, 1);
        set.float(`U${k}`, figure.turn);
        set.float(`L${k}`, effect.room);
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private effect(frame: FrameInfo, effect: OverEffect): void {
    const { gl, aspect, glows } = frame;
    const ground = effect.placement.kind === "ground";
    const seconds = "seconds" in effect ? effect.seconds : 0;
    const over = () => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const start = (source: string, area: Area) => {
      this.clip(frame, effect.placement, area);
      return this.begin(frame, source, effect.placement, seconds, effect.strength);
    };
    const mask = "mask" in effect ? effect.mask : undefined;
    const size = "size" in effect ? effect.size : 1;
    switch (effect.kind) {
      case "mist": {
        const { place, color, depth, seed } = effect;
        over();
        const set = start(mistShader(ground, mask !== undefined, glows.length), areaOf(place));
        set.float("R", place.x, place.y, place.width, place.height);
        // An edge of the place is soft, unless it is the painting's own.
        set.float(
          "edge",
          place.x > 0 ? 1 : 0,
          place.y > 0 ? 1 : 0,
          place.x + place.width < 0.999 ? 1 : 0,
          place.y + place.height < 0.999 ? 1 : 0,
        );
        set.float("mc", ...color);
        set.float("near", depth);
        set.float("seed", seed);
        if (mask !== undefined) set.texture("M", this.textureOf(gl, mask));
        break;
      }
      case "smoke": {
        const { from, ash, level } = effect;
        over();
        const wide = (0.75 * size) / aspect;
        const set = start(smokeShader(ground), {
          left: from.x - wide,
          right: from.x + wide,
          top: from.y - size,
          bottom: from.y + (ash === undefined ? 0 : 0.25 * size),
        });
        set.float("from", from.x, from.y, size);
        set.float("L", level);
        set.float("ash", ash === undefined ? 0 : 1);
        const place = ash?.place ?? { x: 0, y: 0, width: 1, height: 1 };
        set.float("R", place.x, place.y, place.width, place.height);
        set.float("foot", ash?.foot ?? 1);
        break;
      }
      case "flames": {
        const { place, foot, level, art } = effect;
        // Laid on as light, so the black round the flames is nothing.
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
        const scale = place.height / 0.556;
        const x = place.x + place.width / 2;
        const set = start(flamesShader(ground, mask !== undefined), {
          left: Math.min(place.x, x - (0.55 * scale) / aspect),
          right: Math.max(place.x + place.width, x + (0.55 * scale) / aspect),
          top: Math.min(place.y, foot - 0.6 * scale),
          bottom: Math.max(place.y + place.height, foot + 0.35 * scale),
        });
        set.texture("D", this.textureOf(gl, art));
        set.float("R", place.x, place.y, place.width, place.height);
        set.float("foot", foot);
        set.float("L", level);
        set.float("size", scale);
        if (mask !== undefined) set.texture("M", this.textureOf(gl, mask));
        break;
      }
      case "sparks": {
        const { place } = effect;
        gl.blendFunc(gl.ONE, gl.ONE);
        const area = areaOf(place);
        const set = start(sparksShader(ground), {
          ...area,
          top: place.y - 0.16 * place.height,
          bottom: area.bottom + 0.02,
        });
        set.float("R", place.x, place.y, place.width, place.height);
        break;
      }
      case "bat": {
        const { bat } = effect;
        const url = this.options.spriteUrl?.(bat.sprite);
        const sheet = url === undefined ? undefined : this.textureOf(gl, url);
        over();
        const wide = bat.width;
        const high = (wide * aspect * FRAME_HEIGHT) / FRAME_WIDTH;
        const reach = wide * 0.8;
        this.clip(frame, effect.placement, {
          left: bat.x - reach,
          right: bat.x + reach,
          top: bat.y - reach * aspect,
          bottom: bat.y + reach * aspect,
        });
        const set = this.begin(
          frame,
          spriteShader(ground),
          effect.placement,
          0,
          Math.min(1, effect.strength) * bat.opacity,
        );
        set.texture("D", sheet);
        set.float("R", bat.x, bat.y, wide * aspect, high);
        // Flapping frames, then the one that glides.
        const frames = FLAP_FRAMES + 1;
        set.float("C", bat.frame / frames, 0, 1 / frames, 1);
        set.float("at", ANCHOR_X / FRAME_WIDTH, ANCHOR_Y / FRAME_HEIGHT);
        set.float("turn", (bat.degrees * Math.PI) / 180);
        break;
      }
      case "foe-shadow": {
        // Hide the shadow whenever the foe's own texture is missing or failed to load.
        if (this.textureOf(gl, effect.foeUrl) === undefined) return;
        over();
        const cx = effect.anchor.x;
        const cy = effect.anchor.y + effect.offsetY;
        const set = start(foeShadowShader(ground), {
          left: cx - effect.width * 0.75,
          right: cx + effect.width * 0.75,
          top: cy - effect.height * 0.75,
          bottom: cy + effect.height * 0.75,
        });
        set.float("R", cx, cy, effect.width, effect.height);
        set.float("blur", effect.blur);
        break;
      }
      case "foe": {
        const tex = this.textureOf(gl, effect.url);
        if (tex === undefined) return;
        over();
        const foeAspect = tex.height > 0 ? tex.width / tex.height : 1;
        const height = effect.scale;
        const width = (height * foeAspect) / Math.max(aspect, 1e-4);
        const set = start(foeShader(ground, glows.length), {
          left: effect.anchor.x - width * 0.5,
          right: effect.anchor.x + width * 0.5,
          top: effect.anchor.y - height,
          bottom: effect.anchor.y,
        });
        set.texture("D", tex);
        set.float("R", effect.anchor.x, effect.anchor.y, width, height);
        const tint = effect.tint;
        set.float(
          "tint",
          tint?.color[0] ?? 1,
          tint?.color[1] ?? 1,
          tint?.color[2] ?? 1,
          tint?.strength ?? 0,
        );
        set.float("grade", tint?.brightness ?? 1, tint?.contrast ?? 1);
        break;
      }
      case "foe-effect": {
        const tex = this.textureOf(gl, effect.foeUrl);
        if (tex === undefined) return;
        const foeAspect = tex.height > 0 ? tex.width / tex.height : 1;
        const foeH = effect.scale;
        const foeW = (foeH * foeAspect) / Math.max(aspect, 1e-4);
        const boxX = effect.anchor.x - foeW * 0.5 + effect.place.x * foeW;
        const boxY = effect.anchor.y - foeH + effect.place.y * foeH;
        const boxW = effect.place.width * foeW;
        const boxH = effect.place.height * foeH;
        if (effect.effectKind === "glow" || effect.effectKind === "sparks") {
          gl.blendFunc(gl.ONE, gl.ONE);
        } else {
          over();
        }
        const set = start(foeEffectShader(ground), {
          left: boxX,
          right: boxX + boxW,
          top: boxY,
          bottom: boxY + boxH,
        });
        set.float("R", boxX, boxY, boxW, boxH);
        set.float("col", ...effect.color);
        const kindIndex =
          effect.effectKind === "glow"
            ? 0
            : effect.effectKind === "aura"
              ? 1
              : effect.effectKind === "smoke"
                ? 2
                : 3;
        set.float("kind", kindIndex);
        break;
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Draws only inside an area of the painting, where it is on the screen now. */
  private clip({ gl, fit, width, height }: FrameInfo, placement: Placement, area: Area): void {
    const corners: Point[] = [area.top, area.bottom].flatMap((y) =>
      [area.left, area.right].map((x) => toScreen(placement, { x, y }, fit)),
    );
    // The rows between two of the ground's corners lie between them, so the corners are enough.
    const xs = corners.map((corner) => corner.x * width);
    const ys = corners.map((corner) => corner.y * height);
    const left = Math.max(0, Math.floor(Math.min(...xs)) - 1);
    const right = Math.min(width, Math.ceil(Math.max(...xs)) + 1);
    const top = Math.max(0, Math.floor(Math.min(...ys)) - 1);
    const bottom = Math.min(height, Math.ceil(Math.max(...ys)) + 1);
    gl.enable(gl.SCISSOR_TEST);
    // The card counts its rows from the bottom.
    gl.scissor(left, height - bottom, Math.max(0, right - left), Math.max(0, bottom - top));
  }

  /** Gives back everything it holds on the graphics card. The next `draw` uploads it again. */
  free(): void {
    const { gl } = this;
    this.drawn = "";
    if (gl === undefined) return;
    for (const { texture } of this.textures.values()) gl.deleteTexture(texture);
    for (const program of this.programs.values()) if (program) gl.deleteProgram(program.program);
    if (this.buffer !== undefined) gl.deleteBuffer(this.buffer);
    this.textures.clear();
    this.programs.clear();
    this.buffer = undefined;
  }

  /** The picture is gone. What it holds goes a moment later, unless `open` takes it back. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closing = setTimeout(() => {
      this.lostForGood = true;
      this.free();
      window.removeEventListener("pagehide", this.leave);
      window.removeEventListener("pageshow", this.back);
      this.gl?.getExtension("WEBGL_lose_context")?.loseContext();
      this.gl = undefined;
      this.images.clear();
    }, CLOSE_MS);
  }

  /** Takes back a picture that was just closed: the next beat holds it, or React mounts it twice. */
  open(): void {
    if (this.lostForGood) return;
    clearTimeout(this.closing);
    this.closed = false;
  }
}

type FrameInfo = {
  readonly gl: WebGLRenderingContext;
  readonly aspect: number;
  readonly fit: Point;
  readonly glows: readonly Glow[];
  readonly ambient: number;
  readonly seconds: number;
  readonly width: number;
  readonly height: number;
};

/** A box of the painting. */
type Area = {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
};

const areaOf = (place: { x: number; y: number; width: number; height: number }): Area => ({
  left: place.x,
  right: place.x + place.width,
  top: place.y,
  bottom: place.y + place.height,
});
