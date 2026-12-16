"""Capture the live recovery slider. Requires Python Playwright, Chrome and a local dev:main.
Run from app with python scripts/readme-media.py [preview URL], then use the printed FFmpeg command.
"""
from math import cos, pi
from pathlib import Path
import sys
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
frames = root / ".work" / "slider"
frames.mkdir(exist_ok=True, parents=True)
base = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5301/"
with sync_playwright() as runtime:
    browser = runtime.chromium.launch(channel="chrome")
    page = browser.new_page(viewport={"width": 1240, "height": 760}, reduced_motion="reduce")
    page.goto(base.rstrip("/") + "/#/?dataset=sample&period=last-90d")
    slider = page.locator("#recovery")
    slider.wait_for()
    page.evaluate("document.fonts.ready")
    page.wait_for_selector(".ut-station[aria-pressed=true]")
    page.wait_for_timeout(400)
    track = slider.bounding_box()
    result = page.locator(".ut-budget__result")
    assert slider.input_value() == "50" and "40.7" in result.inner_text()
    frame = 0

    def record(count=1):
        global frame
        png = page.screenshot()
        for _ in range(count):
            (frames / f"{frame:03}.png").write_bytes(png)
            frame += 1

    def move(pct):
        page.mouse.move(track["x"] + 11 + (track["width"] - 22) * (pct - 1) / 99,
                        track["y"] + track["height"] / 2)

    move(50)
    record(22)
    for start, end in [(50, 11), (11, 50)]:
        page.mouse.down()
        for i in range(1, 31):
            move(start + (end - start) * (1 - cos(pi * i / 30)) / 2)
            record()
        page.mouse.up()
        assert slider.input_value() == str(end), slider.input_value()
        assert ("39.4" if end == 11 else "40.7") in result.inner_text()
        record(26 if end == 11 else 7)
    browser.close()
print("ffmpeg -y -framerate 15 -i ../.work/slider/%03d.png -frames:v", frame,
      "-vf scale=930:-1:flags=lanczos -c:v libwebp_anim -compression_level 5 -quality 83 -loop 0 ../docs/readme/recovery.webp")
