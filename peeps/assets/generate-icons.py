"""Draws the Peeps placeholder icons (a plain soft blob) into this folder.

Run: python3 peeps/assets/generate-icons.py
Needs Pillow. The output is committed; rerun only to change the mark.
"""

import math
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
SS = 4  # supersampling factor

VARIANTS = {
    # name: (top colour, bottom colour)
    "peeps": ((255, 138, 92), (255, 92, 122)),
    "peeps-nightly": ((122, 104, 255), (64, 196, 255)),
}


def blob(size, top, bottom, pad=0.1):
    big = size * SS
    cx = cy = big / 2
    radius = big * (0.5 - pad)
    points = []
    for i in range(720):
        t = 2 * math.pi * i / 720
        r = radius * (1 + 0.055 * math.sin(3 * t + 0.6) + 0.035 * math.cos(2 * t + 1.9))
        points.append((cx + r * math.cos(t), cy + r * 0.96 * math.sin(t)))
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).polygon(points, fill=255)
    gradient = Image.new("RGBA", (big, big))
    draw = ImageDraw.Draw(gradient)
    for y in range(big):
        k = y / (big - 1)
        colour = tuple(round(top[c] + (bottom[c] - top[c]) * k) for c in range(3))
        draw.line([(0, y), (big, y)], fill=colour + (255,))
    # soft highlight
    shine = Image.new("L", (big, big), 0)
    ImageDraw.Draw(shine).ellipse(
        [cx - radius * 0.62, cy - radius * 0.78, cx - radius * 0.05, cy - radius * 0.38], fill=70
    )
    white = Image.new("RGBA", (big, big), (255, 255, 255, 255))
    gradient = Image.composite(white, gradient, shine)
    out = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    out.paste(gradient, (0, 0), mask)
    return out.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    for name, (top, bottom) in VARIANTS.items():
        base = blob(1024, top, bottom)
        base.save(os.path.join(HERE, f"{name}-1024.png"))
        for px in (16, 32, 180, 192, 512):
            blob(px, top, bottom, pad=0.04 if px <= 32 else 0.1).save(
                os.path.join(HERE, f"{name}-{px}.png")
            )
        ico_sizes = [(s, s) for s in (16, 24, 32, 48, 64, 128, 256)]
        blob(256, top, bottom, pad=0.06).save(os.path.join(HERE, f"{name}.ico"), sizes=ico_sizes)
    print("ok")
