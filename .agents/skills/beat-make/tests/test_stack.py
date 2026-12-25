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
        drawn = cv2.imread(os.path.join(self.out, "mask-1.png"), cv2.IMREAD_UNCHANGED)
        self.assertEqual(drawn.shape, (stack.H, stack.W))
        self.assertEqual(drawn[1000, 300], 255)
        self.assertEqual(drawn[200, 300], 0)
        self.assertEqual(drawn[850, 1050], 0)
        self.assertTrue(os.path.exists(os.path.join(self.out, "mask-1-look.jpg")))
        self.mask("mask.json", data)
        self.assertTrue(os.path.exists(os.path.join(self.out, "mask-2.png")))

    def test_refuses_a_mask_that_shows_nothing(self):
        off = [[-100, -100], [-60, -100], [-60, -60]]
        code, said = self.mask("empty.json", {"picture": "scene.png", "shapes": [{"edge": "soft", "feather": 1, "points": off}]})
        self.assertEqual(code, 1)
        self.assertIn("black almost everywhere", said)
        code, said = self.mask("none.json", {"picture": "scene.png", "shapes": []})
        self.assertIn("at least one shape", said)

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
