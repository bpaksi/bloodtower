# Living beats: the approved demo

Bob tried this page on 2026-12-24 and approved the look of every effect in it: candlelight, the figure in the window, mist, fire, sparks and water. It ran at 60 frames a second from the Mac (Apple M4) to the TV at 1920 x 1080. The plan is [milestone 26](https://github.com/bpaksi/bloodtower/milestone/26).

It is a reference for how things look and move, not code to copy as it stands.

- `python3 build.py /tmp/demo.html` builds the page. Open it in a browser.
- `demo.html.txt` is the source: one fragment shader for each painting, with shared `mist`, `flame` and `sparks` functions. It is kept as text so the code checks skip it.
- `masks.py` cut the masks and lifted the fire out of the tavern painting. `stack.py` took the forest road apart. Both need Pillow, NumPy and OpenCV, and the first takes the packs' folder and a work folder.
- `img/` *(archived)* held the 12 small WebP pictures the page uses (landing page, public base, Ruined Keep, and Dracula packs). Moved out of the repo to Bob's backup folder: `/Users/bobpaksi/Library/CloudStorage/OneDrive-Personal/Backups/BloodTower/design/mockups/living-beats/img/`. Copy that folder back locally to run `build.py`.

Worth keeping from it:

- **Standing things stay rooted.** The ground moves faster the nearer it is, row by row (`par` and `row` in the campfire shader). A tree or a stump takes the movement of the row its foot is on, and carries a soft patch of ground round its roots.
- **Fire is the painted fire.** Two copies of the flames climb and fade into each other, with more sway higher up.
- **Water moves only where both the point and the place it is read from are water,** so nothing smears along the jetty.
- **The figure** crosses behind the glass, never over the bars, once every 80 seconds.

The campfire at full size is in `packs/workshop/art/`: the painting (`road.webp`), its four images back to front (`road-back`, `road-ground`, `road-trunks`, `road-stumps`) and the fire (`campfire.webp`, on black, for screen blending). The two trunks stand at 63% of the height and the two stumps at 90%.

`player-beside-demo.webp` *(archived at `/Users/bobpaksi/Library/CloudStorage/OneDrive-Personal/Backups/BloodTower/design/mockups/living-beats/player-beside-demo.webp`)* shows the demo on the left and the game's own player on the right at the same moments (#1321 to #1323).
