"""Take a finished painting apart into 3 or 4 images laid over each other.

  stack.py grid painting.webp --out <results folder>   enlarged crops with grid lines to outline from
  stack.py cut  outlines.json --out <results folder>   cut it, write the images
  stack.py look <folder that cut wrote>                pictures to look at
  stack.py mask mask.json --out <results folder>       white where an effect shows, black elsewhere

The outlines are rough, on a 1200 x 675 grid. This tightens them to the painting,
cuts from the front to the back, fills what each cut hid and measures the result
at rest against the painting. See SKILL.md for the outline format.
"""

import argparse
import json
import os
import re
import sys
import time

import cv2
import numpy as np
from PIL import Image

W, H = 1920, 1080
GRID_W, GRID_H = 1200, 675
SCALE = W / GRID_W
EDGES = ("tight", "thin", "soft")
MAX_TRAVEL = 0.35
MAX_DRIFTING_TRAVEL = 0.25
MAX_DRIFT = 0.1
DRIFT_SPARE = 0.1
# The most a stack may differ from its painting at rest, in steps of 0 to 255.
MEAN_LIMIT = 3.0
TILE_LIMIT = 12.0


class Refusal(Exception):
    """Something the person can fix. Printed as one sentence."""


def number(value, name, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise Refusal(f"{name} must be a number from {low} to {high}.")
    return float(value)


def read_outlines(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except OSError as error:
        raise Refusal(f"The outlines cannot be read: {error.strerror}.") from error
    except json.JSONDecodeError as error:
        raise Refusal(f"The outlines are not JSON: {error}.") from error
    if not isinstance(data, dict) or not isinstance(data.get("picture"), str):
        raise Refusal('The outlines need a "picture".')
    layers = data.get("layers")
    if not isinstance(layers, list) or not 3 <= len(layers) <= 4:
        raise Refusal("A stack has 3 or 4 images.")
    names = set()
    for index, layer in enumerate(layers):
        name = layer.get("name") if isinstance(layer, dict) else None
        if not isinstance(name, str) or not name.strip() or len(name) > 40:
            raise Refusal(f"Image {index + 1} needs a name of 1 to 40 characters.")
        if name in names:
            raise Refusal(f'Two images are called "{name}".')
        names.add(name)
        drift = layer.get("drift", 0)
        number(drift, f'"{name}" drift', 0, MAX_DRIFT)
        number(layer.get("travel"), f'"{name}" travel', 0, MAX_DRIFTING_TRAVEL if drift else MAX_TRAVEL)
        if index == 0:
            if "shapes" in layer or "mist" in layer:
                raise Refusal("The first image is the back. It is whatever the others leave, so it has no shapes.")
        elif ("shapes" in layer) == ("mist" in layer):
            raise Refusal(f'"{name}" needs either shapes or mist.')
        elif "mist" in layer:
            mist = layer["mist"]
            if not isinstance(mist, dict):
                raise Refusal(f'"{name}" mist must be an object.')
            number(mist.get("y"), f'"{name}" mist y', 0, GRID_H)
            number(mist.get("height"), f'"{name}" mist height', 10, GRID_H)
            number(mist.get("strength", 0.5), f'"{name}" mist strength', 0.05, 1)
            if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(mist.get("colour", "#96a0a5"))):
                raise Refusal(f'"{name}" mist colour must look like #96a0a5.')
        else:
            read_shapes(name, layer["shapes"])
    if sum("shapes" in layer for layer in layers) < 1:
        raise Refusal("At least one image must be cut from the painting.")
    if not isinstance(data.get("once", []), list):
        raise Refusal('"once" must be a list of outlines.')
    for points in data.get("once", []):
        read_points("once", points)
    return data


def read_points(name, points, least=3):
    if not isinstance(points, list) or len(points) < least:
        raise Refusal(f'A shape of "{name}" needs {least} points or more.')
    for point in points:
        if not isinstance(point, list) or len(point) != 2:
            raise Refusal(f'A point of "{name}" must be [x, y].')
        number(point[0], f'A point of "{name}", x,', -200, GRID_W + 200)
        number(point[1], f'A point of "{name}", y,', -200, GRID_H + 200)


def read_shapes(name, shapes):
    if not isinstance(shapes, list) or not shapes:
        raise Refusal(f'"{name}" needs at least one shape.')
    for shape in shapes:
        if not isinstance(shape, dict) or shape.get("edge") not in EDGES:
            raise Refusal(f'Every shape of "{name}" needs an edge: {", ".join(EDGES)}.')
        if ("points" in shape) == ("line" in shape):
            raise Refusal(f'Every shape of "{name}" needs either points or a line.')
        if "line" in shape:
            read_points(name, shape["line"], 2)
            number(shape.get("width"), f'"{name}" line width', 1, 200)
        else:
            read_points(name, shape["points"])
        number(shape.get("feather", 20), f'"{name}" feather', 1, 200)
        number(shape.get("rim", 2), f'"{name}" rim', -4, 6)
        if "rim" in shape and (shape["edge"] != "tight" or not isinstance(shape["rim"], int)):
            raise Refusal(f'"rim" is a whole number, for a tight shape only ("{name}").')


def open_painting(path):
    try:
        with Image.open(path) as picture:
            if picture.size != (W, H):
                raise Refusal(f"The painting is {picture.width} x {picture.height}. It must be {W} x {H}.")
            rgb = np.array(picture.convert("RGB"))
    except OSError as error:
        raise Refusal(f"The painting cannot be read: {error}.") from error
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def blur(image, sigma):
    return cv2.GaussianBlur(image, (0, 0), sigma)


def disc(radius):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))


def polygon(points, pad=0):
    mask = np.zeros((H + 2 * pad, W + 2 * pad), np.uint8)
    cv2.fillPoly(mask, [np.round(np.array(points, np.float64) * SCALE).astype(np.int32) + pad], 255)
    return mask


def drawn_mask(shape, pad=0):
    if "points" in shape:
        return polygon(shape["points"], pad)
    mask = np.zeros((H + 2 * pad, W + 2 * pad), np.uint8)
    line = np.round(np.array(shape["line"], np.float64) * SCALE).astype(np.int32) + pad
    cv2.polylines(mask, [line], False, 255, max(1, round(shape["width"] * SCALE)))
    return mask


def tight_matte(image, sure, rim=2):
    """Trunks, walls, people: let the painting's own edges decide near the outline."""
    ys, xs = np.nonzero(sure)
    if len(ys) == 0:
        return np.zeros((H, W), np.float32)
    pad = 70
    top, bottom = max(0, ys.min() - pad), min(H, ys.max() + pad)
    left, right = max(0, xs.min() - pad), min(W, xs.max() + pad)
    part = sure[top:bottom, left:right]
    trimap = np.full(part.shape, cv2.GC_BGD, np.uint8)
    trimap[cv2.dilate(part, disc(18)) > 0] = cv2.GC_PR_BGD
    trimap[part > 0] = cv2.GC_PR_FGD
    trimap[cv2.erode(part, disc(9)) > 0] = cv2.GC_FGD
    if not (trimap == cv2.GC_FGD).any() or not (trimap == cv2.GC_BGD).any():
        return blur(sure, 1.2).astype(np.float32) / 255
    cv2.setRNGSeed(1)
    crop = image[top:bottom, left:right].copy()
    cv2.grabCut(crop, trimap, None, np.zeros((1, 65)), np.zeros((1, 65)), 5, cv2.GC_INIT_WITH_MASK)
    found = np.where((trimap == cv2.GC_FGD) | (trimap == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
    # Keep what is joined to the sure part, and close pinholes.
    _, labels = cv2.connectedComponents(found)
    kept = np.unique(labels[(cv2.erode(part, disc(9)) > 0) & (found > 0)])
    found = np.where(np.isin(labels, kept[kept > 0]), 255, 0).astype(np.uint8)
    # A little wider than found, so the dark rim of the paint moves with its thing
    # and does not stay behind as a line. Against a bright sky it must be narrower.
    found = cv2.morphologyEx(found, cv2.MORPH_CLOSE, disc(4))
    found = cv2.dilate(found, disc(rim)) if rim >= 0 else cv2.erode(found, disc(-rim))
    whole = np.zeros((H, W), np.uint8)
    whole[top:bottom, left:right] = found
    return blur(whole, 1.3).astype(np.float32) / 255


def thin_matte(image, zone):
    """Branches and ropes, darker than what is behind them: take only the dark lines."""
    light = blur(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), 0.8)
    behind = blur(cv2.morphologyEx(light, cv2.MORPH_CLOSE, disc(16)), 4).astype(np.float32)
    dark = np.clip((behind - light.astype(np.float32) - 7) / 16, 0, 1)
    return dark * blur(cv2.dilate(zone, disc(5)), 3).astype(np.float32) / 255


def once_mask(outlines):
    mask = np.zeros((H, W), np.float32)
    for points in outlines:
        mask = np.maximum(mask, polygon(points) / 255)
    return mask


def matte_of(image, shapes):
    alpha = np.zeros((H, W), np.float32)
    for shape in shapes:
        if shape["edge"] == "tight":
            part = tight_matte(image, drawn_mask(shape), shape.get("rim", 2))
        elif shape["edge"] == "thin":
            part = thin_matte(image, drawn_mask(shape))
        else:
            # Pad first, so an edge that runs off the picture stays solid there.
            feather = shape.get("feather", 20) * SCALE / 2
            pad = int(feather * 3) + 1
            part = blur(drawn_mask(shape, pad), feather)[pad:-pad, pad:-pad].astype(np.float32) / 255
        alpha = np.maximum(alpha, part)
    alpha[alpha < 0.02] = 0
    alpha[alpha > 0.98] = 1
    return alpha


def membrane(image, known):
    """The smoothest surface through the known pixels, from coarse to fine."""
    levels = [(image * known[..., None], known)]
    while min(levels[-1][1].shape) > 2:
        colour, weight = levels[-1]
        levels.append((cv2.pyrDown(colour), cv2.pyrDown(weight)))
    colour, weight = levels[-1]
    result = colour / np.maximum(weight, 1e-6)[..., None]
    for colour, weight in reversed(levels[:-1]):
        size = (weight.shape[1], weight.shape[0])
        above = cv2.resize(result, size, interpolation=cv2.INTER_LINEAR)
        mix = np.clip(weight, 0, 1)[..., None]
        result = colour / np.maximum(weight, 1e-6)[..., None] * mix + above * (1 - mix)
    return result


def best_copy(source, known, inside, ring, box):
    """Where beside the hole the painting looks most like the hole's edge."""
    y0, y1, x0, x1 = box
    # Near things only: a copy from far away brings the wrong light and the wrong things.
    reach = int(min(900, max(240, 2.5 * (x1 - x0))))
    step = 3
    inside, ring = inside[::step, ::step], ring[::step, ::step]
    if not ring.any() or not inside.any():
        return None
    edge = source[y0:y1:step, x0:x1:step][ring]
    best = None
    for dy in (0, -24, 24, -60, 60):
        for dx in range(-reach, reach + 1, 20):
            if y0 + dy < 0 or y1 + dy > H or x0 + dx < 0 or x1 + dx > W:
                continue
            usable = known[y0 + dy : y1 + dy : step, x0 + dx : x1 + dx : step]
            if usable[inside].mean() < 0.97 or usable[ring].mean() < 0.9:
                continue
            there = source[y0 + dy : y1 + dy : step, x0 + dx : x1 + dx : step]
            cost = np.abs(there[ring] - edge).mean() + abs(dx) * 0.004 + abs(dy) * 0.08
            if best is None or cost < best[0]:
                best = (cost, dx, dy)
    return best


def fill(image, holes, once):
    """Fill each hole with the painting beside it, matched to the hole's edge.

    `once` marks what the painting has one of, such as the keep. It is never copied.
    """
    every = np.any(holes, axis=0)
    source = image.astype(np.float32)
    known = np.where(every, 0, 1).astype(np.float32)
    if known.mean() < 0.05:
        raise Refusal(
            "The nearer images hide almost the whole painting, so nothing is left to fill the back from. "
            "This picture does not suit a stack."
        )
    result = np.where(known[..., None] > 0, source, membrane(source, known))
    grain = source - blur(source, 5)
    grain[known == 0] = 0
    left_over = every.copy()
    # The smallest first. Once filled it counts as painting, so a trunk can copy
    # from where its branches were.
    for hole in sorted(holes, key=lambda each: int(each.sum())):
        count, labels, stats, _ = cv2.connectedComponentsWithStats((hole & left_over).astype(np.uint8))
        for label in range(1, count):
            left, top, width, height, _ = stats[label]
            pad = 24
            y0, y1 = max(0, top - pad), min(H, top + height + pad)
            x0, x1 = max(0, left - pad), min(W, left + width + pad)
            inside = labels[y0:y1, x0:x1] == label
            ring = (cv2.dilate(inside.astype(np.uint8), disc(10)) > 0) & (known[y0:y1, x0:x1] > 0)
            best = best_copy(source, known * (1 - once), inside, ring, (y0, y1, x0, x1))
            here = result[y0:y1, x0:x1]
            if best:
                _, dx, dy = best
                patch = result[y0 + dy : y1 + dy, x0 + dx : x1 + dx].copy()
                # Move the patch's colours to meet the painting all round the hole.
                offset = membrane(source[y0:y1, x0:x1] - patch, ring.astype(np.float32))
                here[inside] = (patch + offset)[inside]
            else:
                # Too large to copy: keep it smooth, with the painting's grain on top.
                for step in (311, 733, 1201):
                    here[inside] += np.roll(grain, step, 1)[y0:y1, x0:x1][inside] * 0.45
        left_over &= ~hole
        done = hole & every
        source[done] = np.clip(result[done], 0, 255)
        known[hole & ~left_over] = 1
    return np.clip(result, 0, 255)


def mist_image(mist):
    rng = np.random.default_rng(4)
    cloud = np.zeros((H // 4, W // 4), np.float32)
    for sigma, weight in ((44, 1.0), (22, 0.55), (10, 0.25)):
        noise = rng.standard_normal((H // 4, W // 4 + 400)).astype(np.float32)
        noise = cv2.GaussianBlur(noise, (0, 0), sigma, sigmaY=sigma * 0.35)[:, 200:-200]
        cloud += weight * noise / noise.std()
    cloud = np.clip((cloud + 0.4) / 2.6, 0, 1)
    rows = np.arange(H // 4, dtype=np.float32)[:, None] * 4 / SCALE
    cloud *= np.exp(-(((rows - mist["y"]) / (mist["height"] / 2)) ** 2)) * mist.get("strength", 0.5)
    alpha = np.clip(cv2.resize(cloud, (W, H), interpolation=cv2.INTER_CUBIC), 0, 1)
    colour = mist.get("colour", "#96a0a5")
    bgr = [int(colour[i : i + 2], 16) for i in (5, 3, 1)]
    return np.full((H, W, 3), bgr, np.uint8), alpha


def separate(painting, layers, once):
    """From the front to the back: what each image shows, and how much of it."""
    images = [None] * len(layers)
    under = painting
    for index in range(len(layers) - 1, 0, -1):
        layer = layers[index]
        if "mist" in layer:
            images[index] = mist_image(layer["mist"])
            continue
        parts = [(shape, matte_of(under, [shape])) for shape in layer["shapes"]]
        alpha = np.max([part for _, part in parts], axis=0)
        if not (alpha > 0.5).any():
            raise Refusal(f'Nothing was found inside the outlines of "{layer["name"]}".')
        # Soft edges keep the painting under their fading half, so nothing shows at rest.
        soft = np.zeros((H, W), bool)
        holes = []
        for shape, part in parts:
            if shape["edge"] == "soft":
                soft |= part > 0.5
        for shape, part in parts:
            if shape["edge"] != "soft":
                holes.append((cv2.dilate((part > 0.03).astype(np.uint8), disc(4)) > 0) & ~soft)
        behind = fill(under, [*holes, soft], once)
        a = alpha[..., None]
        shown = under.astype(np.float32)
        # Keep what is behind within what the front can still make up, so the two
        # laid over each other give the painting back.
        room = np.maximum(1 - a, 1e-3)
        behind = np.where(a < 1, np.clip(behind, (shown - 255 * a) / room, shown / room), behind)
        behind = np.clip(np.round(behind), 0, 255).astype(np.uint8)
        front = (shown - (1 - a) * behind) / np.maximum(a, 0.02)
        images[index] = (np.clip(front, 0, 255).astype(np.uint8), alpha)
        under = behind
    images[0] = (under, None)
    return images


def file_name(index, name):
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "image"
    return f"{index + 1}-{slug}.webp"


def save(path, image, alpha):
    rgb = cv2.cvtColor(image, cv2.COLOR_BGR2RGB)
    if alpha is None:
        Image.fromarray(rgb).save(path, quality=90, method=5)
        return
    # Colour does not matter where nothing shows, so keep it smooth and the file small.
    seen = (cv2.dilate((alpha > 0).astype(np.uint8), disc(6)) > 0)[..., None]
    rgba = np.dstack([np.where(seen, rgb, 0), np.round(alpha * 255).astype(np.uint8)])
    Image.fromarray(rgba).save(path, quality=90, alpha_quality=100, method=5)


def load(path):
    with Image.open(path) as picture:
        rgba = np.array(picture.convert("RGBA")).astype(np.float32)
    return rgba[..., 2::-1], rgba[..., 3:] / 255


def compose(folder, layers, across=0.0, mist=True):
    """The stack at one point of a full movement. -0.5 and 0.5 are its two ends."""
    canvas = np.zeros((H, W, 3), np.float32)
    for layer in layers:
        if layer.get("mist") and not mist:
            continue
        image, alpha = load(os.path.join(folder, layer["file"]))
        if across:
            grow = 1 + layer["travel"] + (DRIFT_SPARE if layer.get("drift") else 0)
            # Grow from the bottom centre, so things keep standing on the ground.
            move = np.float32([[grow, 0, (1 - grow) * W / 2 + across * layer["travel"] * W], [0, grow, (1 - grow) * H]])
            image = cv2.warpAffine(image, move, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            alpha = cv2.warpAffine(alpha, move, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)[..., None]
        canvas = image * alpha + canvas * (1 - alpha)
    return canvas


def measure(painting, rest):
    """Mean difference, and the worst 60 x 60 tile with its place on the outline grid."""
    apart = np.abs(painting.astype(np.float32) - rest).mean(axis=2)
    tiles = apart.reshape(H // 60, 60, W // 60, 60).mean(axis=(1, 3))
    row, column = np.unravel_index(tiles.argmax(), tiles.shape)
    place = [round((column + 0.5) * 60 / SCALE), round((row + 0.5) * 60 / SCALE)]
    return {"mean": round(float(apart.mean()), 2), "worst": round(float(tiles.max()), 2), "worstAt": place}


def new_folder(out):
    if not os.path.isdir(out):
        raise Refusal(f"The results folder does not exist: {out}")
    number_ = 1
    while True:
        folder = os.path.join(out, f"stack-{number_}")
        try:
            os.mkdir(folder)
            return folder
        except FileExistsError:
            number_ += 1


def cut(args):
    started = time.monotonic()
    data = read_outlines(args.outlines)
    picture = os.path.join(os.path.dirname(os.path.abspath(args.outlines)), data["picture"])
    painting = open_painting(picture)
    images = separate(painting, data["layers"], once_mask(data.get("once", [])))
    folder = new_folder(args.out)
    layers = []
    for index, (layer, (image, alpha)) in enumerate(zip(data["layers"], images)):
        entry = {"name": layer["name"], "file": file_name(index, layer["name"]), "travel": layer["travel"]}
        if layer.get("drift"):
            entry["drift"] = layer["drift"]
        if "mist" in layer:
            entry["mist"] = True
        save(os.path.join(folder, entry["file"]), image, alpha)
        layers.append(entry)
    rest = measure(painting, compose(folder, layers, mist=False))
    record = {"picture": os.path.abspath(picture), "layers": layers, "rest": rest, "seconds": round(time.monotonic() - started, 1)}
    with open(os.path.join(folder, "stack.json"), "w", encoding="utf-8") as handle:
        json.dump(record, handle, indent=2)
    print(f"Folder: {folder}")
    for entry in layers:
        size = os.path.getsize(os.path.join(folder, entry["file"])) // 1024
        print(f"  {entry['file']}  {size} KB  travel {entry['travel']}")
    print(f"At rest, without mist: {rest['mean']} of 255 on average. Worst spot {rest['worst']} at {rest['worstAt']}.")
    print(f"Time: {record['seconds']} s")
    if rest["mean"] > MEAN_LIMIT or rest["worst"] > TILE_LIMIT:
        raise Refusal(f"At rest it does not match the painting closely enough (limits {MEAN_LIMIT} and {TILE_LIMIT}). Fix the outlines near the worst spot.")


def look(args):
    try:
        with open(os.path.join(args.folder, "stack.json"), encoding="utf-8") as handle:
            record = json.load(handle)
    except (OSError, json.JSONDecodeError) as error:
        raise Refusal(f"That folder has no stack to look at: {error}.") from error
    layers = record["layers"]
    folder = os.path.join(args.folder, "look")
    os.makedirs(folder, exist_ok=True)
    pictures = {}
    for index, layer in enumerate(layers):
        image, alpha = load(os.path.join(args.folder, layer["file"]))
        pictures[f"{index + 1}-on-magenta"] = image * alpha + np.float32([255, 0, 255]) * (1 - alpha)
    pictures["end-left"] = compose(args.folder, layers, -0.5)
    pictures["end-right"] = compose(args.folder, layers, 0.5)
    for name, picture in pictures.items():
        path = os.path.join(folder, f"{name}.jpg")
        if not cv2.imwrite(path, np.clip(picture, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 90]):
            raise Refusal(f"Could not write {path}.")
        print(path)


def grid(args):
    """The whole painting and six enlarged parts, with the outline grid drawn on them."""
    if not os.path.isdir(args.out):
        raise Refusal(f"The results folder does not exist: {args.out}")
    painting = open_painting(args.picture)
    folder = os.path.join(args.out, "grid")
    os.makedirs(folder, exist_ok=True)
    views = [("whole", 0, 0, GRID_W, GRID_H, 100)]
    for row, y in enumerate((0, 325)):
        for column, x in enumerate((0, 375, 750)):
            views.append((f"part-{row * 3 + column + 1}", x, y, 450, 350, 50))
    for name, x, y, width, height, step in views:
        size = 1600 / width
        left, top = round(x * SCALE), round(y * SCALE)
        crop = painting[top : top + round(height * SCALE), left : left + round(width * SCALE)]
        crop = cv2.resize(crop, (1600, round(height * size)), interpolation=cv2.INTER_CUBIC)
        for at in range(x, x + width + 1, step):
            across = round((at - x) * size)
            cv2.line(crop, (across, 0), (across, crop.shape[0]), (255, 255, 0), 1)
            cv2.putText(crop, str(at), (across + 3, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1, cv2.LINE_AA)
        for at in range(y, y + height + 1, step):
            down = round((at - y) * size)
            cv2.line(crop, (0, down), (1600, down), (255, 255, 0), 1)
            cv2.putText(crop, str(at), (3, down + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 255), 1, cv2.LINE_AA)
        path = os.path.join(folder, f"{name}.jpg")
        if not cv2.imwrite(path, crop, [cv2.IMWRITE_JPEG_QUALITY, 88]):
            raise Refusal(f"Could not write {path}.")
        print(path)


def read_mask(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except OSError as error:
        raise Refusal(f"The outlines cannot be read: {error.strerror}.") from error
    except json.JSONDecodeError as error:
        raise Refusal(f"The outlines are not JSON: {error}.") from error
    if not isinstance(data, dict) or not isinstance(data.get("picture"), str):
        raise Refusal('The outlines need a "picture".')
    read_shapes("The mask", data.get("shapes"))
    if data.get("holes", []) != []:
        read_shapes("The holes", data["holes"])
    return data


def draw_mask(args):
    """White where the shapes are, black where the holes are and everywhere else."""
    data = read_mask(args.outlines)
    painting = open_painting(os.path.join(os.path.dirname(os.path.abspath(args.outlines)), data["picture"]))
    if not os.path.isdir(args.out):
        raise Refusal(f"The results folder does not exist: {args.out}")
    alpha = matte_of(painting, data["shapes"])
    if data.get("holes"):
        alpha = alpha * (1 - matte_of(painting, data["holes"]))
    share = float(alpha.mean())
    if share < 0.0005:
        raise Refusal("The mask is black almost everywhere, so the effect would not show. Fix the outlines.")
    number_ = 1
    while os.path.exists(os.path.join(args.out, f"mask-{number_}.png")):
        number_ += 1
    path = os.path.join(args.out, f"mask-{number_}.png")
    if not cv2.imwrite(path, np.round(alpha * 255).astype(np.uint8)):
        raise Refusal(f"Could not write {path}.")
    print(f"Mask: {path}, {share * 100:.1f}% of the picture")
    tint = painting.astype(np.float32) * 0.45
    tint += np.float32([60, 90, 255]) * 0.55 * alpha[..., None] + painting * 0.55 * (1 - alpha[..., None])
    look_at = os.path.join(args.out, f"mask-{number_}-look.jpg")
    if not cv2.imwrite(look_at, np.clip(tint, 0, 255).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 90]):
        raise Refusal(f"Could not write {look_at}.")
    print(f"Look at: {look_at}")


def main():
    parser = argparse.ArgumentParser(description="Take a painting apart into a stack.")
    commands = parser.add_subparsers(dest="command", required=True)
    cutting = commands.add_parser("cut")
    cutting.add_argument("outlines")
    cutting.add_argument("--out", required=True)
    cutting.set_defaults(run=cut)
    gridding = commands.add_parser("grid")
    gridding.add_argument("picture")
    gridding.add_argument("--out", required=True)
    gridding.set_defaults(run=grid)
    looking = commands.add_parser("look")
    looking.add_argument("folder")
    looking.set_defaults(run=look)
    masking = commands.add_parser("mask")
    masking.add_argument("outlines")
    masking.add_argument("--out", required=True)
    masking.set_defaults(run=draw_mask)
    args = parser.parse_args()
    try:
        args.run(args)
    except Refusal as refusal:
        print(f"stack: {refusal}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
