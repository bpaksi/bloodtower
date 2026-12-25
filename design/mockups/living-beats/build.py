"""Builds the demo page Bob approved on 2026-12-24 from demo.html.txt and img/. Usage: python3 build.py OUT.html"""
import base64, json, pathlib, sys

here = pathlib.Path(__file__).parent
images = {
    f.stem: "data:image/webp;base64," + base64.b64encode(f.read_bytes()).decode()
    for f in sorted((here / "img").glob("*.webp"))
}
page = (here / "demo.html.txt").read_text().replace("/*IMG*/{}", json.dumps(images))
pathlib.Path(sys.argv[1]).write_text(page)
