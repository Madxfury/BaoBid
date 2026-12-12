"""Turn preview frames into GIFs that look like the TAG's OLED.

    python3 preview/make_gifs.py <preview binary> <out dir> [scene ...]

Needs Pillow. Each frame is 40 ms of the TAG's screen at 4x, white pixels
with a faint glow on black, as the SSD1306 shows them.
"""
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageFilter

SCALE = 4
SCENES = ["boot", "bid", "won", "lost", "claimsign", "paysign"]


def frames(binary, scene):
    raw = subprocess.run([binary, scene], check=True, capture_output=True).stdout
    for i in range(0, len(raw), 1024):
        fb = raw[i:i + 1024]
        img = Image.new("L", (128, 64))
        px = img.load()
        for page in range(8):
            for col in range(128):
                b = fb[page * 128 + col]
                for bit in range(8):
                    if b >> bit & 1:
                        px[col, page * 8 + bit] = 255
        yield img


def oled(img):
    big = img.resize((128 * SCALE, 64 * SCALE), Image.NEAREST)
    glow = big.filter(ImageFilter.GaussianBlur(3)).point(lambda v: v * 0.45)
    out = Image.new("L", big.size)
    out.paste(glow)
    out = Image.composite(big, out, big)
    # a faint gap between pixels, like the real panel
    grid = out.load()
    for y in range(out.height):
        for x in range(out.width):
            if x % SCALE == SCALE - 1 or y % SCALE == SCALE - 1:
                grid[x, y] = grid[x, y] * 7 // 10
    frame = Image.new("RGB", (out.width + 32, out.height + 32), (14, 18, 38))
    frame.paste(Image.merge("RGB", (out, out, out.point(lambda v: min(255, v + 10)))), (16, 16))
    return frame


def main():
    binary, out_dir = sys.argv[1], Path(sys.argv[2])
    rest = sys.argv[3:]
    prefix = "tag"
    if rest and rest[0].startswith("--prefix="):     # gateway previews: --prefix=gateway
        prefix = rest.pop(0).split("=", 1)[1]
    out_dir.mkdir(parents=True, exist_ok=True)
    for scene in rest or SCENES:
        imgs = [oled(f) for f in frames(binary, scene)]
        path = out_dir / f"{prefix}-{scene}.gif"
        imgs[0].save(path, save_all=True, append_images=imgs[1:], duration=40, loop=0, optimize=True)
        print(path, len(imgs), "frames")


if __name__ == "__main__":
    main()
