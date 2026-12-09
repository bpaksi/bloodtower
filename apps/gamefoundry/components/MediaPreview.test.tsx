// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MediaPreview } from "./MediaPreview.tsx";

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  logged.mockRestore();
});

describe("MediaPreview", () => {
  it("shows a thumbnail served by /api/media", () => {
    const { container } = render(
      <MediaPreview media={{ type: "image", pack: "base", file: "img/sage.png" }} />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/media?pack=base&file=img%2Fsage.png",
    );
  });

  it("shows, logs and reports an image that fails to load, with its error code", () => {
    const onError = vi.fn();
    const { container } = render(
      <MediaPreview
        media={{ type: "image", pack: "base", file: "img/gone.png" }}
        onError={onError}
      />,
    );
    const img = container.querySelector("img");
    if (!img) throw new Error("no img");
    fireEvent.error(img);

    expect(screen.getByRole("alert").textContent).toContain("GF_MEDIA_LOAD");
    expect(container.querySelector("img")).toBeNull();
    expect(onError).toHaveBeenCalledWith({
      code: "GF_MEDIA_LOAD",
      message: expect.stringContaining("base/img/gone.png"),
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("[GF_MEDIA_LOAD]"));
  });

  it("shows, logs and reports an audio file that fails to load, with its error code", () => {
    const onError = vi.fn();
    const { container } = render(
      <MediaPreview
        media={{ type: "audio", pack: "ruined-keep", file: "vo/gone.ogg" }}
        onError={onError}
      />,
    );
    const audio = container.querySelector("audio");
    if (!audio) throw new Error("no audio");
    fireEvent.error(audio);

    expect(screen.getByRole("alert").textContent).toContain("GF_MEDIA_LOAD");
    expect(container.querySelector("audio")).toBeNull();
    expect(onError).toHaveBeenCalledWith({
      code: "GF_MEDIA_LOAD",
      message: expect.stringContaining("ruined-keep/vo/gone.ogg"),
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining("[GF_MEDIA_LOAD]"));
  });

  it("shows a dash when a row has no media", () => {
    const { container } = render(<MediaPreview media={undefined} />);
    expect(container.textContent).toBe("–");
  });
});
