# CatBoat — You can still change it

[Watch the 35-second film](catboat-short.mp4) · [English transcript and timings](short.srt)

Sam keeps going back for the butter. Alex asks their AI to group the shared list by aisle. While Alex looks at the preview, Sam buys milk. Watch the tick beside Milk when Alex approves the change.

The MP4 has open captions, an original score and a British English synthetic voice. It plays at 1920 × 1080, 30 fps, with H.264 video and stereo AAC sound. The SRT contains the same words for reuse.

## What was filmed

The film animates the list states recorded in [take.json](take.json) from two separate browser sessions on [Blank](../../../examples/blank). The dialogue, three-week backstory, AI exchange, illustrated interface and timing are staged. The cat follows the silhouette in [the alternate emblem](../../artwork/alt-catboat.jpeg).

[stage.ts](stage.ts) submits the [Lists](../../../examples/assemblies/lists.ts) and [Aisles](../../../examples/assemblies/aisles.ts) examples through the writer’s MCP endpoint. The film adds a small migration to put the six named groceries in their aisles. The stock example provides the aisle field and grouping behaviour. No model is called during capture.

[capture.py](capture.py) checks that Alex and Sam see the same groceries, that the proposed grouping is visible only in Preview, and that Sam can still tick Milk on the live list. It approves the proposal through Alex’s browser, checks the tick on both grouped lists, then ticks Butter on Alex’s screen and checks Sam’s screen. It uses an in-memory database and temporary file storage.

## Make a new cut

Run these commands from this directory with Python 3.11 or later, FFmpeg with libx264, and Chromium. The renderer uses the recorded take and the bundled fonts. Set `CHROME` to a Chromium executable if needed. With no system Chromium, install Playwright’s browser with `python -m playwright install chromium`.

```sh
python3 -m venv ../build/short-env
. ../build/short-env/bin/activate
python -m pip install -r requirements.txt
python render.py 2.5 17.2 22.6 29.2 34
python render.py
```

The first render writes proof frames at the specified seconds under `../build/short/`. The second mixes the audio and replaces `catboat-short.mp4` after a successful encode. To repeat the optional live capture inside the CatBoat repository, run `python capture.py` with Bun 1.5 on your path before rendering.

- [shots.js](shots.js) controls the timing and layout. [film.html](film.html) is the renderer’s canvas.
- [cat.js](cat.js) draws the sailor and boat. [draw.js](draw.js) draws the groceries and portraits. [pen.js](pen.js) provides canvas and timing functions.
- [score.py](score.py) synthesises the music and sound effects, then mixes [voice.flac](voice.flac). The edited 35-second narration uses Kokoro v1.0 with its British Emma and Isabella presets. A replacement voice track should be mono and the same length.
- DM Sans and Fraunces are bundled under the SIL Open Font License. See the [DM Sans](fonts/dm-sans-LICENSE.txt) and [Fraunces](fonts/fraunces-LICENSE.txt) notices.
