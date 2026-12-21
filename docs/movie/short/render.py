"""Render the short at deterministic frame times. Pass seconds as arguments for proof images."""

import base64
import json
import subprocess
import sys

from playwright.sync_api import sync_playwright

from capture import HERE, OUT, browser


def seconds(stamp):
    h, m, s = stamp.replace(",", ".").split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def render():
    captions = []
    for block in (HERE / "short.srt").read_text().strip().split("\n\n"):
        i, stamps, line = block.splitlines()
        a, b = map(seconds, stamps.split(" --> "))
        captions.append([int(i), a, b, line])
    video = OUT / "catboat-short.mp4"
    if len(sys.argv) == 1:
        subprocess.run([sys.executable, HERE / "score.py"], check=True)
    with sync_playwright() as p:
        b = browser(p)
        page = b.new_page(viewport={"width": 1920, "height": 1080})
        page.on("pageerror", lambda e: print(e))
        assets = {
            f.name if f.parent == HERE else "fonts/" + f.name: f
            for f in [HERE / "film.html", *HERE.glob("*.js"), *HERE.glob("fonts/*.woff2")]
        }

        def serve(route):
            file = assets.get(route.request.url.removeprefix("http://localhost/"))
            if file:
                route.fulfill(path=file)
            else:
                route.abort()

        page.route("**/*", serve)
        page.goto("http://localhost/film.html")
        page.evaluate(
            "([data,cues])=>window.setup(data,cues)", [json.loads((HERE / "take.json").read_text()), captions]
        )

        def frame(time, kind):
            return base64.b64decode(page.evaluate("""([s,kind])=>window.frame(s,kind)""", [time, kind]))

        if len(sys.argv) > 1:
            for at in sys.argv[1:]:
                (OUT / (at + ".png")).write_bytes(frame(float(at), "png"))
        else:
            args = [
                "ffmpeg",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "image2pipe",
                "-framerate",
                "30",
                "-vcodec",
                "mjpeg",
                "-i",
                "-",
                "-i",
                str(OUT / "mix.wav"),
                "-vf",
                "scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p",
                "-color_primaries",
                "bt709",
                "-colorspace",
                "bt709",
                "-color_trc",
                "bt709",
                "-c:v",
                "libx264",
                "-crf",
                "15",
                "-preset",
                "fast",
                "-threads",
                "3",
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-metadata",
                "title=CatBoat — You can still change it",
                "-movflags",
                "+faststart",
                str(video),
            ]
            with subprocess.Popen(args, stdin=subprocess.PIPE) as movie:
                for n in range(1050):
                    if n % 150 == 0:
                        print("Rendering", n // 30, "s", flush=True)
                    movie.stdin.write(frame(n / 30, "jpeg"))
            if movie.returncode:
                raise RuntimeError("FFmpeg failed")
            video.replace(HERE / video.name)
        b.close()


if __name__ == "__main__":
    render()
