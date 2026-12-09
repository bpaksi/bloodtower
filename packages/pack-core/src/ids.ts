import { z } from "zod";

const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** A kebab-case id for a pack, character, mood or quest. */
export const idSchema = z.string().regex(KEBAB);

export const semverSchema = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);

export const kingdomIdSchema = z.enum(["N", "E", "S", "W"]);

export const spaceIdSchema = z.string().regex(/^[NESW]-[a-z0-9]+(?:-[a-z0-9]+)*$/, {
  message: "a space id is {kingdom}-{slug}.",
});

/** `<base>` or `<base>~<variant>`: a manifest id, never a path. */
export const assetIdSchema = z
  .string()
  .refine(
    (value) =>
      /^[a-z0-9][a-z0-9._@-]*(?:~[a-z0-9][a-z0-9._@-]*)?$/.test(value) &&
      !value.includes("..") &&
      !value.includes("/") &&
      !value.includes("\\"),
    { message: "an asset id is a manifest id, not a path." },
  );

/** A media file path inside a runtime pack: relative, forward slashes, no `..`. */
export const relativeFileSchema = z
  .string()
  .refine(
    (value) =>
      value.length > 0 &&
      !value.startsWith("/") &&
      !value.includes("\\") &&
      !/^[a-zA-Z]:/.test(value) &&
      !value.split("/").some((part) => part === ".." || part === "" || part === "."),
    { message: "a media file is a relative path with no `..`." },
  );

export const terrainSchema = z.enum([
  "desert",
  "hills",
  "mountains",
  "lake",
  "forest",
  "grasslands",
]);

export const buildingTypeIdSchema = z.enum(["citadel", "sanctuary", "village", "bazaar"]);

/** The six hero roles (DEC-100). */
export const heroRoleSchema = z.enum([
  "fighter",
  "healer",
  "magic-user",
  "scout",
  "ranger",
  "bard",
]);

export const questTypeIdSchema = z.enum([
  "tomb",
  "cave",
  "encampment",
  "fortress",
  "ruins",
  "shrine",
]);
