// A living picture on the page: its canvas, the element it lies in, and how sharp it is drawn. The
// player and the picture a beat leaves behind both draw through this, so one can hand it to the other.
import type { StageErrorCode } from "../errors.ts";
import { type BatsConfig, parseBatsConfig } from "./bats.ts";
import { LivingCanvas } from "./canvas.ts";
import { pagePace, type Quality } from "./quality.ts";
import { type LivingPicture, type SceneInput, sceneAt } from "./scene.ts";

export type LiveReport = (message: string, code: StageErrorCode, url?: string) => void;

/** Every file a living picture is drawn from. */
export const livingFiles = ({ url, layers, visuals }: LivingPicture): string[] =>
  [
    ...new Set([
      ...(layers?.map((layer) => layer.url) ?? [url]),
      ...visuals.flatMap(({ mask, art }) => [mask, art]),
    ]),
  ].filter((file): file is string => file !== undefined);

/** One warning for a page, not one for every picture: the graphics card is the same. */
let gpuTold = false;
export const forgetGpuTold = (): void => {
  gpuTold = false;
};

type Bats = { readonly config: BatsConfig; readonly sprites: ReadonlyMap<string, string> };
const batsByUrl = new Map<string, Promise<Bats>>();

/** The bats' paths and the addresses of their sheets, fetched once for a page. */
function loadBats(address: string): Promise<Bats> {
  const known = batsByUrl.get(address);
  if (known !== undefined) return known;
  const made = fetch(address).then(async (answer) => {
    if (!answer.ok) throw new Error(`it answered ${answer.status}`);
    const config = parseBatsConfig(await answer.json());
    const base = new URL(address, document.baseURI);
    const sprites = new Map<string, string>();
    for (const { sprite } of config.paths) {
      const sheet = config.sprites[sprite]?.webp;
      if (sheet !== undefined) sprites.set(sprite, new URL(sheet, base).href);
    }
    return { config, sprites };
  });
  batsByUrl.set(address, made);
  // One that failed is asked for again by the next beat.
  made.catch(() => batsByUrl.delete(address));
  return made;
}

export type LiveOptions = {
  readonly report: LiveReport;
  /** Something arrived that changes a picture that stands still. */
  readonly onChange?: (() => void) | undefined;
  readonly batsUrl?: string | undefined;
};

export class LivePicture {
  private readonly canvas: LivingCanvas;
  private bats: Bats | undefined;
  private batsAsked = false;
  private batsComing = false;
  private drawnOnce = false;
  private options: LiveOptions;

  constructor(options: LiveOptions) {
    this.options = options;
    this.canvas = new LivingCanvas({
      onReady: () => this.options.onChange?.(),
      spriteUrl: (name) => this.bats?.sprites.get(name),
      onProblem: (problem) => {
        if (problem.kind === "picture") {
          this.options.report(problem.why, "STAGE_PICTURE", problem.url);
          return;
        }
        if (this.canvas.element.parentElement !== null) this.hide();
        if (!gpuTold) {
          gpuTold = true;
          this.options.report(
            `stage-player: living pictures stand still: ${problem.why}.`,
            "STAGE_GPU",
          );
        }
        this.options.onChange?.();
      },
    });
  }

  /** The canvas is there and shows the picture, so it need not be drawn before it is on. */
  get drawn(): boolean {
    return this.drawnOnce;
  }

  /** Whoever draws it now hears of its problems. */
  take(options: LiveOptions): void {
    this.options = options;
  }

  /** Can be put on the page again: `close` was not long ago, or never. */
  get alive(): boolean {
    return !this.canvas.gone;
  }

  attach(host: HTMLElement): void {
    this.canvas.open();
    // A held picture's element may still have the canvas of the beat before.
    host.replaceChildren(this.canvas.element);
    if (this.drawnOnce) host.dataset.drawn = "";
  }

  detach(): void {
    this.canvas.close();
  }

  private hide(): void {
    this.drawnOnce = false;
    delete this.canvas.element.parentElement?.dataset.drawn;
  }

  private askForBats(picture: LivingPicture): void {
    if (this.batsAsked || !picture.visuals.some(({ clip }) => clip.kind === "bats")) return;
    this.batsAsked = true;
    const { batsUrl, report } = this.options;
    if (batsUrl === undefined) {
      report("stage-player: this page has no bats, so the beat plays without them.", "STAGE_ASSET");
      return;
    }
    this.batsComing = true;
    loadBats(batsUrl).then(
      (bats) => {
        this.batsComing = false;
        this.bats = bats;
        this.canvas.load([...bats.sprites.values()]);
        this.options.onChange?.();
      },
      (error: unknown) => {
        this.batsComing = false;
        const why = error instanceof Error ? error.message : String(error);
        report(
          `stage-player: the bats' paths \`${batsUrl}\` did not load: ${why}.`,
          "STAGE_PICTURE",
        );
        this.options.onChange?.();
      },
    );
  }

  /**
   * Draws one moment. Says whether the next moment is another picture. With `measure` the time since
   * the last frame counts towards the sharpness. That is for a frame of a loop that runs. One that
   * is drawn because its page changed comes whenever it comes. A loop over a scene that stands
   * still draws nothing, and then its frames do not count either.
   */
  draw(
    input: SceneInput,
    options: { readonly quality?: Quality | undefined; readonly measure: boolean },
  ): boolean {
    const { canvas } = this;
    const host = canvas.element.parentElement;
    this.askForBats(input.picture);
    canvas.load([
      ...livingFiles(input.picture),
      ...(input.mouths ?? []).map(({ strip }) => strip),
      ...(input.foe === undefined ? [] : [input.foe.url]),
    ]);
    if (host === null) return false;
    // For a page that waits until the picture has everything.
    host.toggleAttribute("data-loading", !canvas.ready || this.batsComing);
    if (canvas.unable) return false;
    const quality = options.quality ?? pagePace.quality();
    const scene = sceneAt({ ...input, effects: quality.effects, bats: this.bats?.config });
    const { clientWidth, clientHeight } = host;
    const width = Math.min(quality.width, Math.round(clientWidth * (window.devicePixelRatio || 1)));
    const height = Math.round((width * clientHeight) / Math.max(1, clientWidth));
    if (canvas.draw(scene, width, height)) {
      if (!this.drawnOnce || host.dataset.drawn === undefined) {
        this.drawnOnce = true;
        host.dataset.drawn = "";
      }
      if (options.measure && options.quality === undefined) {
        const slower = pagePace.frame(performance.now(), canvas.drew);
        if (slower !== undefined) this.options.report(`stage-player: ${slower}`, "STAGE_SLOW");
      }
    } else if (this.drawnOnce && !canvas.unable) {
      // An edit asked for an image that is still on its way.
      this.hide();
    }
    // Its files may still come, and then there is something to draw.
    return scene.moving;
  }
}
