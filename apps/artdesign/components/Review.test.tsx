// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Release } from "./Review.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("lists a picture it could not read with its code, and opens it", () => {
  const open = vi.fn();
  render(
    <Release
      rows={[]}
      open={open}
      recheck={vi.fn()}
      snapshot={{
        sources: [],
        errors: [],
        checked: "2026-12-23T12:00:00.000Z",
        unreadable: [
          { pack: "base", key: "assets:bd.hill", file: "img/hill.png", message: "bad header" },
        ],
      }}
    />,
  );
  expect(screen.getByText("GF_MEDIA_READ").parentElement?.textContent).toContain("bad header");
  fireEvent.click(screen.getByRole("button", { name: "img/hill.png" }));
  expect(open).toHaveBeenCalledWith("base", "assets:bd.hill");
});
