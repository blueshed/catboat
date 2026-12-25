"""Record the list elements in two isolated browser sessions on an in-memory Blank."""

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "build" / "short"
OUT.mkdir(exist_ok=True, parents=True)


def browser(p):
    return p.chromium.launch(
        executable_path=os.environ.get("CHROME") or shutil.which("chromium"),
        args=["--disable-dev-shm-usage", "--font-render-hinting=none"],
    )


def record(b, stage):
    # Take only what is on the shopping list. No member links, HTML or session state.
    take = {}

    def read(page):
        return page.locator("#list").evaluate("""list => ({
            title: list.querySelector('the-list').dataset.name,
            rows: [...list.querySelectorAll('an-item')].map(el => ({
                name: el.dataset.text, checked: el.dataset.done === '1',
                aisle: el.closest('an-aisle')?.dataset.name || ''
            }))
        })""")

    def both(cue):
        left, right = read(alex), read(sam)
        assert left == right, cue
        take[cue] = left

    def propose(assembly):
        stage.stdin.write(assembly + "\n")
        stage.stdin.flush()
        assert stage.stdout.readline().strip() == "ready"
        alex.locator("#assemblies-btn").click()

    def pair():
        for url in json.loads(stage.stdout.readline()):
            page = b.new_page(
                viewport={"width": 1240, "height": 1050}, device_scale_factor=1.5, color_scheme="light"
            )
            page.set_default_timeout(8000)
            page.on("pageerror", lambda e: print("Page error", e))
            page.goto(url)
            yield page

    alex, sam = pair()
    propose("lists")
    alex.get_by_role("button", name="Approve", exact=True).click()
    for page in (alex, sam):
        page.locator("a-list").click()
        expect(page.locator("an-item")).to_have_count(5)
    both("start")
    alex.locator("#new-item input").fill("Sourdough")
    alex.locator("#new-item input").press("Enter")
    for page in (alex, sam):
        expect(page.locator("an-item")).to_have_count(6)
    both("shared")
    propose("aisles")
    alex.get_by_role("button", name="Preview", exact=True).click()
    trial = alex.frame_locator("an-assembly iframe")
    trial.locator("a-list").wait_for(state="attached")
    if not trial.locator("an-item").count():
        trial.locator("a-list").click()
    expect(trial.locator("an-aisle")).to_have_count(3)
    expect(sam.locator("an-aisle")).to_have_count(0)
    take["preview"] = read(trial)
    sam.get_by_role("checkbox", name="Milk").click()
    for page in (alex, sam):
        expect(page.locator('an-item[data-done="1"]')).to_have_count(1)
    expect(trial.locator('an-item[data-done="1"]')).to_have_count(0)
    both("milk")
    alex.locator("dialog").get_by_role("button", name="Approve", exact=True).click()
    for page in (alex, sam):
        expect(page.locator("an-aisle")).to_have_count(3)
        expect(page.get_by_role("checkbox", name="Milk")).to_be_checked()
    both("approved")
    alex.get_by_role("checkbox", name="Butter").click()
    expect(sam.get_by_role("checkbox", name="Butter")).to_be_checked()
    both("butter")
    assert [r["name"] for r in take["approved"]["rows"] if r["checked"]] == ["Milk"]
    assert [r["name"] for r in take["butter"]["rows"] if r["checked"]] == ["Milk", "Butter"]
    assert take["preview"]["rows"] == [dict(r, checked=False) for r in take["approved"]["rows"]]
    (HERE / "take.json").write_text(json.dumps(take, indent=2) + "\n")
    print("Both sessions changed. The tick survived, and both pages still sync.")


if __name__ == "__main__":
    with (
        tempfile.TemporaryDirectory(dir=OUT) as d,
        sync_playwright() as p,
        subprocess.Popen(
            ["bun", "stage.ts", d], cwd=HERE, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        ) as stage,
    ):
        try:
            record(browser(p), stage)
        finally:
            if stage.poll() is None:
                stage.stdin.write("stop\n")
                stage.stdin.flush()
                try:
                    stage.wait(timeout=3)
                except subprocess.TimeoutExpired:
                    stage.terminate()
