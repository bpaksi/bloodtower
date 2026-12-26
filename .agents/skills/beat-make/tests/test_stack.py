"""Run: ~/.cache/bloodtower-beat-make/venv/bin/python -m unittest discover -s .agents/skills/beat-make/tests

A drawn scene stands in for a painting, because paintings stay out of this repository.
"""

import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import stack  # noqa: E402


def scene():
    """A light sky with a red mark, brown ground and one dark post, all with grain."""
    rng = np.random.default_rng(1)
    image = np.zeros((stack.H, stack.W, 3), np.float32)
    image[:] = (170, 180, 190)
    image[100:200, 700:800] = (40, 40, 200)
    image[700:] = (50, 80, 110)
    image[:900, 1000:1100] = (20, 25, 30)
    image += stack.blur(rng.standard_normal(image.shape).astype(np.float32), 1.5) * 12
    return np.clip(image, 0, 255).astype(np.uint8)


def outlines(picture):
    post = [[627, -10], [685, -10], [685, 560], [627, 560]]
    ground = [[-150, 445], [1350, 445], [1350, 850], [-150, 850]]
    return {
        "picture": picture,
        "once": [[[430, 55], [505, 55], [505, 130], [430, 130]]],
        "layers": [
            {"name": "Sky", "travel": 0.02},
            {"name": "Ground", "travel": 0.1, "shapes": [{"edge": "soft", "feather": 10, "points": ground}]},
            {"name": "Post", "travel": 0.24, "shapes": [{"edge": "tight", "points": post}]},
        ],
    }


class StackTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = tempfile.TemporaryDirectory()
        cls.out = cls.home.name
        cls.painting = scene()
        cv2.imwrite(os.path.join(cls.out, "scene.png"), cls.painting)
        cls.code, cls.said = cls.cut(outlines("scene.png"))
        cls.folder = os.path.join(cls.out, "stack-1")

    @classmethod
    def tearDownClass(cls):
        cls.home.cleanup()

    @classmethod
    def cut(cls, data):
        path = os.path.join(cls.out, "outlines.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(data, handle)
        said = io.StringIO()
        before = sys.argv
        sys.argv = ["stack.py", "cut", path, "--out", cls.out]
        try:
            with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
                return stack.main(), said.getvalue()
        finally:
            sys.argv = before

    def record(self):
        with open(os.path.join(self.folder, "stack.json"), encoding="utf-8") as handle:
            return json.load(handle)

    def refuses(self, change, words):
        data = outlines("scene.png")
        change(data)
        code, said = self.cut(data)
        self.assertEqual(code, 1, said)
        self.assertRegex(said, words)

    def test_writes_full_size_images_with_a_solid_back(self):
        self.assertEqual(self.code, 0, self.said)
        modes = []
        for layer in self.record()["layers"]:
            with Image.open(os.path.join(self.folder, layer["file"])) as image:
                self.assertEqual(image.size, (1920, 1080))
                modes.append(image.mode)
        self.assertEqual(modes, ["RGB", "RGBA", "RGBA"])

    def test_matches_the_painting_at_rest(self):
        rest = self.record()["rest"]
        self.assertLess(rest["mean"], 3)
        self.assertLess(rest["worst"], 6)

    def test_leaves_nothing_of_the_post_behind_and_copies_no_mark(self):
        back, _ = stack.load(os.path.join(self.folder, self.record()["layers"][0]["file"]))
        behind = back[20:650, 960:1140]
        self.assertGreater(behind.min(axis=2).min(), 90)

    def test_has_no_gap_at_either_end(self):
        layers = self.record()["layers"]
        for across in (-0.5, 0.5):
            shown = stack.compose(self.folder, layers, across)
            self.assertGreater(shown.max(axis=2).min(), 5)

    def test_never_writes_over_an_earlier_cut(self):
        os.makedirs(os.path.join(self.out, "stack-1"), exist_ok=True)
        folder = stack.new_folder(self.out)
        self.assertNotEqual(folder, self.folder)
        self.assertTrue(os.path.isdir(folder))

    def test_refuses_what_cannot_become_a_stack(self):
        everything = [[-100, -100], [1300, -100], [1300, 775], [-100, 775]]
        self.refuses(lambda d: d["layers"].pop(), "3 or 4 images")
        self.refuses(lambda d: d["layers"][2].update(travel=0.4), "travel must be a number from 0 to 0.35")
        self.refuses(lambda d: d["layers"][2].update(drift=0.2), "drift must be a number from 0 to 0.1")
        self.refuses(lambda d: d["layers"][0].update(shapes=[]), "first image is the back")
        self.refuses(lambda d: d["layers"][1]["shapes"][0].update(edge="hard"), "needs an edge")
        self.refuses(lambda d: d.update(picture="gone.png"), "cannot be read")
        self.refuses(
            lambda d: d["layers"][2].update(shapes=[{"edge": "soft", "feather": 1, "points": everything}]),
            "does not suit a stack",
        )

    GROUND = {"top": 0.5, "far": 0.04, "near": 0.24}

    def root(self, data, foot=0.83):
        for layer, how in zip(data["layers"][1:], ({"ground": self.GROUND}, {"foot": foot})):
            del layer["travel"]
            layer.update(how)

    def test_a_thing_stands_on_the_ground_and_takes_its_roots_along(self):
        data = outlines("scene.png")
        self.root(data)
        code, said = self.cut(data)
        self.assertEqual(code, 0, said)
        self.assertIn('foot 0.83', said)
        folder = said.split("Folder: ")[1].splitlines()[0]
        with open(os.path.join(folder, "stack.json"), encoding="utf-8") as handle:
            layers = json.load(handle)["layers"]
        self.assertEqual([sorted(layer) for layer in layers], [["file", "name", "travel"], ["file", "ground", "name"], ["file", "foot", "name"]])
        _, post = stack.load(os.path.join(folder, layers[2]["file"]))
        # The post ends at 900. A soft patch goes on under it and beside it, and is gone further off.
        self.assertGreater(post[910, 1050, 0], 0.5)
        self.assertGreater(post[896, 985, 0], 0.3)
        self.assertEqual(post[1000, 1050, 0], 0)
        self.assertEqual(post[600, 900, 0], 0)

        given = outlines("scene.png")
        self.root(given)
        patch = [[600, 535], [712, 535], [712, 580], [600, 580]]
        given["layers"][2]["shapes"].append({"edge": "soft", "feather": 4, "points": patch})
        _, said = self.cut(given)
        _, post = stack.load(os.path.join(said.split("Folder: ")[1].splitlines()[0], layers[2]["file"]))
        self.assertEqual(post[896, 950, 0], 0, "it keeps to the patch it was given")

    def test_moves_as_the_player_moves_it(self):
        """The numbers are `toScreen` of stage-player's ground.ts, for the point a quarter across."""
        shown = {0.3: (0.26, 0.292), 0.6: (0.27, 0.608), 0.7: (0.28, 0.724), 0.85: (0.295, 0.913)}
        for y, (x_at, y_at) in shown.items():
            from_x, from_y = stack.sources({"ground": self.GROUND}, self.GROUND, 0.5)
            row, column = round(y_at * stack.H - 0.5), round(x_at * stack.W - 0.5)
            self.assertAlmostEqual(from_y[row], y, delta=0.001)
            self.assertAlmostEqual(from_x[row, column], 0.25, delta=0.001)
        # What stands at 0.7 is where the ground under it is.
        from_x, from_y = stack.sources({"foot": 0.7}, self.GROUND, 0.5)
        row, column = round(shown[0.7][1] * stack.H - 0.5), round(shown[0.7][0] * stack.W - 0.5)
        self.assertAlmostEqual(from_y[row], 0.7, delta=0.001)
        self.assertAlmostEqual(from_x[row, column], 0.25, delta=0.001)

    def test_refuses_a_ground_the_pack_would_refuse(self):
        def rooted(change):
            def both(data):
                self.root(data)
                change(data["layers"])
            return both

        self.refuses(rooted(lambda d: d[2].update(travel=0.2)), "needs one of these")
        self.refuses(rooted(lambda d: d[2].update(ground=self.GROUND, foot=0.83)), "needs one of these")
        self.refuses(rooted(lambda d: d[2].pop("foot")), "needs one of these")
        self.refuses(rooted(lambda d: (d[2].pop("foot"), d[2].update(ground=self.GROUND))), "second ground")
        self.refuses(rooted(lambda d: (d[1].pop("ground"), d[1].update(travel=0.1))), "no image of the stack is the ground")
        self.refuses(rooted(lambda d: d[2].update(drift=0.01)), "does not drift by itself")
        self.refuses(rooted(lambda d: d[1].update(ground={"top": 0.5, "far": 0.3, "near": 0.1})), "the opposite")
        self.refuses(rooted(lambda d: d[1].update(ground={"top": 0.5, "far": 0.3})), "a top, a far and a near")
        self.refuses(rooted(lambda d: d[1].update(ground={"top": 0.5, "far": 0.1, "near": 0.4})), "near must be a number from 0 to 0.35")
        self.refuses(rooted(lambda d: d[2].update(foot=0.95)), r"foot at 0.95, and its shapes end at 0.8")

    def test_a_narrower_rim_takes_less_of_what_is_behind(self):
        post = stack.polygon([[627, -10], [685, -10], [685, 560], [627, 560]])
        widths = [(stack.tight_matte(self.painting, post, rim)[400] > 0.5).sum() for rim in (-2, 0, 2)]
        self.assertLess(widths[0], widths[1])
        self.assertLess(widths[1], widths[2])

    def mask(self, name, data):
        path = os.path.join(self.out, name)
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(data, handle)
        said, sys.argv = io.StringIO(), ["stack.py", "mask", path, "--out", self.out]
        with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
            code = stack.main()
        return code, said.getvalue()

    def test_a_mask_is_white_in_its_shapes_and_black_in_its_holes(self):
        ground = {"edge": "soft", "feather": 10, "points": [[-150, 445], [1350, 445], [1350, 850], [-150, 850]]}
        post = {"edge": "tight", "points": [[627, 400], [685, 400], [685, 560], [627, 560]]}
        data = {"picture": "scene.png", "shapes": [ground], "holes": [post]}
        code, said = self.mask("mask.json", data)
        self.assertEqual(code, 0, said)
        path = said.split("Mask: ")[1].split(",")[0]
        drawn = cv2.imread(path, cv2.IMREAD_UNCHANGED)
        self.assertEqual(drawn.shape, (stack.H, stack.W))
        self.assertEqual(drawn[1000, 300], 255)
        self.assertEqual(drawn[200, 300], 0)
        self.assertEqual(drawn[850, 1050], 0)
        for name in ("look", "edges"):
            self.assertTrue(os.path.exists(path.replace(".png", f"-{name}.jpg")))
        self.assertNotIn(path, self.mask("mask.json", data)[1])

    def test_refuses_a_mask_that_shows_nothing(self):
        off = [[-100, -100], [-60, -100], [-60, -60]]
        code, said = self.mask("empty.json", {"picture": "scene.png", "shapes": [{"edge": "soft", "feather": 1, "points": off}]})
        self.assertEqual(code, 1)
        self.assertIn("black almost everywhere", said)
        code, said = self.mask("none.json", {"picture": "scene.png", "shapes": []})
        self.assertIn("at least one shape", said)

    def test_a_bright_shape_keeps_only_what_is_lit(self):
        lit = self.painting.copy()
        lit[300:380, 300:340] = (60, 170, 240)
        cv2.imwrite(os.path.join(self.out, "window.png"), lit)
        wall = {"edge": "soft", "feather": 2, "bright": True, "points": [[150, 150], [250, 150], [250, 270], [150, 270]]}
        code, said = self.mask("window.json", {"picture": "window.png", "shapes": [wall]})
        self.assertEqual(code, 0, said)
        drawn = cv2.imread(said.split("Mask: ")[1].split(",")[0], cv2.IMREAD_UNCHANGED)
        self.assertGreater(drawn[340, 320], 200)
        self.assertEqual(drawn[340, 380], 0)
        self.assertEqual(said.count("Look at: "), 2)
        edges = cv2.imread(said.strip().splitlines()[-1].removeprefix("Look at: "))
        self.assertGreater(max(edges.shape), 700)
        code, said = self.mask("dark.json", {"picture": "scene.png", "shapes": [wall]})
        self.assertEqual(code, 1)
        self.assertIn("Nothing in a bright shape is lit", said)
        self.refuses(lambda d: d["layers"][1]["shapes"][0].update(bright=True), "for the shapes of a mask only")

    def test_water_is_drawn_in_from_its_bank_and_not_from_the_edge(self):
        water = {"edge": "soft", "feather": 2, "points": [[-150, 445], [1350, 445], [1350, 850], [-150, 850]]}
        _, said = self.mask("water.json", {"picture": "scene.png", "shapes": [{**water, "inset": 5}]})
        drawn = cv2.imread(said.split("Mask: ")[1].split(",")[0], cv2.IMREAD_UNCHANGED)
        self.assertEqual(drawn[714, 300], 0)
        self.assertEqual(drawn[730, 300], 255)
        self.assertEqual(drawn[1079, 0], 255)

    def lift(self, picture="fire.png", **change):
        data = {"picture": picture, "box": [200, 150, 260, 250], "points": [[205, 245], [230, 155], [255, 245]], **change}
        path = os.path.join(self.out, "fire.json")
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(data, handle)
        said, sys.argv = io.StringIO(), ["stack.py", "lift", path, "--out", self.out]
        with contextlib.redirect_stdout(said), contextlib.redirect_stderr(said):
            code = stack.main()
        return code, said.getvalue()

    def test_lifts_a_fire_on_black_from_a_painting_it_only_reads(self):
        burning = cv2.resize(self.painting, (3840, 2160))
        cv2.ellipse(burning, (736, 656), (60, 130), 0, 0, 360, (60, 170, 250), -1)
        path = os.path.join(self.out, "fire.png")
        cv2.imwrite(path, burning)
        with open(path, "rb") as handle:
            before = handle.read()
        code, said = self.lift()
        self.assertEqual(code, 0, said)
        with Image.open(said.split("Fire: ")[1].split(",")[0]) as picture:
            fire = np.array(picture.convert("RGB"))
        self.assertEqual(fire.shape, (320, 192, 3))
        self.assertGreater(fire[176, 96].max(), 200)
        edge = np.concatenate([fire[0], fire[-1], fire[:, 0], fire[:, -1]])
        self.assertLess(edge.max(), 6)
        with open(path, "rb") as handle:
            self.assertEqual(handle.read(), before)
        self.assertNotEqual(self.lift()[1], said, "each try has a file of its own")

        self.assertIn("touches the edge", self.lift(box=[0, 150, 260, 250])[1])
        self.assertIn("touches the edge", self.lift(box=[200, 150, 260, 675])[1])
        self.assertIn("at least 10 wide", self.lift(box=[260, 150, 200, 250])[1])
        self.assertIn("bottom must be a number", self.lift(box=[200, 150, 260, 900])[1])
        self.assertIn("no flame", self.lift(picture="scene.png")[1])

    def test_grid_draws_the_whole_painting_and_six_parts(self):
        said = io.StringIO()
        with contextlib.redirect_stdout(said):
            stack.grid(stack.argparse.Namespace(picture=os.path.join(self.out, "scene.png"), out=self.out))
        self.assertEqual(len(said.getvalue().split()), 7)
        for path in said.getvalue().split():
            self.assertEqual(cv2.imread(path).shape[1], 1600)

    def test_refuses_a_painting_of_another_size(self):
        cv2.imwrite(os.path.join(self.out, "small.png"), self.painting[:540, :960])
        self.refuses(lambda d: d.update(picture="small.png"), "960 x 540")


if __name__ == "__main__":
    unittest.main()
