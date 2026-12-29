#!/usr/bin/env python3
"""Generate the original, seamless meadow ground texture for the Harvest Moon-inspired world.

The image is drawn from code only (no downloaded or extracted art): a mottled green
base made from periodic waves, followed by thousands of wrapped grass strokes,
clover and tiny wildflower specks. Wrapping every stroke at the image edges keeps
the 512 x 512 tile seamless when the client tiles it across 8 m ground patches.

Usage:
    python3 scripts/world-assets/hm-ground/meadow.py \
      --out gameweb/public/world-assets/hm/ground/meadow.png
"""
from __future__ import annotations

import argparse
import json
import math
import random
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SIZE = 512
SEED = 20261229


def rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def periodic_noise(size: int) -> np.ndarray:
    """A tileable 0..1 field of blended low-frequency waves."""
    y, x = np.mgrid[0:size, 0:size].astype(np.float32) / size
    tau = 2.0 * math.pi
    field = (
        0.50
        + 0.14 * np.sin(tau * (2 * x + 1 * y) + 0.3)
        + 0.10 * np.sin(tau * (3 * x - 2 * y) + 1.7)
        + 0.08 * np.cos(tau * (1 * x + 3 * y) + 0.8)
        + 0.06 * np.sin(tau * (5 * x + 2 * y) + 2.1)
        + 0.05 * np.cos(tau * (4 * x - 5 * y) + 0.2)
        + 0.04 * np.sin(tau * (8 * x + 7 * y) + 1.1)
    )
    field -= field.min()
    field /= field.max()
    return field


def blend(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def wrapped_line(draw: ImageDraw.ImageDraw, x: float, y: float, x2: float, y2: float, **kwargs) -> None:
    """Draw a short grass stroke, repeating it across the wrap seams when needed."""
    for ox in (-SIZE, 0, SIZE):
        for oy in (-SIZE, 0, SIZE):
            if max(x, x2) + ox < -2 or min(x, x2) + ox > SIZE + 2:
                continue
            if max(y, y2) + oy < -2 or min(y, y2) + oy > SIZE + 2:
                continue
            draw.line((x + ox, y + oy, x2 + ox, y2 + oy), **kwargs)


def wrapped_disc(draw: ImageDraw.ImageDraw, x: float, y: float, r: float, **kwargs) -> None:
    for ox in (-SIZE, 0, SIZE):
        for oy in (-SIZE, 0, SIZE):
            if x + ox < -r - 2 or x + ox > SIZE + r + 2 or y + oy < -r - 2 or y + oy > SIZE + r + 2:
                continue
            draw.ellipse((x + ox - r, y + oy - r, x + ox + r, y + oy + r), **kwargs)


def build(out: Path) -> dict:
    rng = random.Random(SEED)
    field = periodic_noise(SIZE)

    dark = np.array(rgb("#3F6E33"), dtype=np.float32)
    mid = np.array(rgb("#659741"), dtype=np.float32)
    light = np.array(rgb("#8BBB54"), dtype=np.float32)
    warm = np.array(rgb("#A8C45E"), dtype=np.float32)

    pix = np.zeros((SIZE, SIZE, 3), dtype=np.float32)
    for i in range(SIZE):
        for j in range(SIZE):
            t = float(field[i, j])
            if t < 0.55:
                pix[i, j] = dark + (mid - dark) * (t / 0.55)
            else:
                pix[i, j] = mid + (light - mid) * ((t - 0.55) / 0.45)
    # Subtle warm highlights in the brightest patches.
    warm_mask = np.clip((field - 0.78) / 0.22, 0.0, 1.0)[..., None]
    pix = pix * (1.0 - warm_mask * 0.35) + warm * (warm_mask * 0.35)
    image = Image.fromarray(np.clip(pix, 0, 255).astype(np.uint8), "RGB").convert("RGBA")

    stroke = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(stroke, "RGBA")

    # Darker clumps first: small patches of denser grass.
    for _ in range(110):
        cx, cy = rng.random() * SIZE, rng.random() * SIZE
        r = rng.uniform(5, 14)
        wrapped_disc(draw, cx, cy, r, fill=(46, 86, 39, rng.randint(18, 38)))

    grass_palette = [
        (58, 105, 44, 210),
        (75, 127, 49, 210),
        (96, 148, 55, 200),
        (117, 168, 64, 190),
        (137, 181, 74, 175),
        (165, 190, 86, 150),
        (54, 92, 42, 200),
    ]
    # Dense short-to-medium blades, arranged in little tufts so the tile reads as
    # a meadow rather than an even noise field.
    for _ in range(1500):
        cx, cy = rng.random() * SIZE, rng.random() * SIZE
        blades = rng.randint(3, 6)
        for _ in range(blades):
            a = rng.uniform(-0.85, 0.85)
            length = rng.uniform(7, 20)
            x0 = cx + rng.uniform(-3.5, 3.5)
            y0 = cy + rng.uniform(-2.0, 2.0)
            x1 = x0 + math.sin(a) * length
            y1 = y0 - math.cos(a) * length
            color = rng.choice(grass_palette)
            wrapped_line(draw, x0, y0, x1, y1, fill=color, width=rng.choice((2, 2, 2, 3)))

    # Occasional taller blades catch the light.
    for _ in range(300):
        x0, y0 = rng.random() * SIZE, rng.random() * SIZE
        a = rng.uniform(-0.55, 0.55)
        length = rng.uniform(14, 28)
        wrapped_line(
            draw,
            x0,
            y0,
            x0 + math.sin(a) * length,
            y0 - math.cos(a) * length,
            fill=rng.choice(((143, 184, 76, 170), (171, 196, 91, 150), (110, 160, 64, 180))),
            width=2,
        )

    # Clover and tiny wildflowers: sparse warm flakes in the grass.
    flower_palette = [
        (255, 244, 211, 230),  # cream
        (250, 225, 127, 225),  # butter yellow
        (246, 197, 113, 210),  # pale orange
        (244, 166, 179, 215),  # soft pink
    ]
    for _ in range(95):
        cx, cy = rng.random() * SIZE, rng.random() * SIZE
        petal = rng.choice(flower_palette)
        for _ in range(rng.randint(2, 5)):
            wrapped_disc(
                draw,
                cx + rng.uniform(-2.0, 2.0),
                cy + rng.uniform(-2.0, 2.0),
                rng.uniform(0.9, 1.9),
                fill=petal,
            )
        wrapped_disc(draw, cx, cy, 1.1, fill=(232, 178, 68, 235))

    # Soft clover leaves as slightly larger green dabs.
    for _ in range(160):
        cx, cy = rng.random() * SIZE, rng.random() * SIZE
        wrapped_disc(
            draw,
            cx,
            cy,
            rng.uniform(1.2, 2.4),
            fill=rng.choice(((82, 133, 70, 190), (99, 151, 78, 180), (72, 120, 58, 200))),
        )

    image = Image.alpha_composite(image, stroke)
    # A very light blur softens the vector strokes and keeps the tile painterly.
    image = image.filter(ImageFilter.GaussianBlur(0.35)).convert("RGB")

    out.parent.mkdir(parents=True, exist_ok=True)
    image.save(out, "PNG", optimize=True)

    arr = np.asarray(image, dtype=np.float32) / 255.0
    return {
        "file": str(out),
        "width": SIZE,
        "height": SIZE,
        "bytes": out.stat().st_size,
        "seed": SEED,
        "meanRgb": [round(float(arr[..., i].mean()), 4) for i in range(3)],
        "meanLuminance": round(float((arr * np.array([0.2126, 0.7152, 0.0722])).sum(axis=-1).mean()), 4),
        "seam": {
            "leftRightMeanDiff": round(float(np.abs(arr[:, 0] - arr[:, -1]).mean()), 4),
            "topBottomMeanDiff": round(float(np.abs(arr[0, :] - arr[-1, :]).mean()), 4),
            "interiorMeanDiff": round(float(np.abs(arr[:, 1] - arr[:, 2]).mean()), 4),
        },
        "license": "Original procedural work for Creaton; no third-party or extracted assets.",
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", default="gameweb/public/world-assets/hm/ground/meadow.png")
    args = parser.parse_args()
    out = Path(args.out)
    report = build(out)
    manifest = {
        "schema": "creaton.world-assets.hm-ground/1",
        "pack": "Harvest Moon-inspired meadow ground",
        "generator": "scripts/world-assets/hm-ground/meadow.py",
        "license": "Original procedural work for Creaton; no third-party or extracted assets.",
        "tileMetres": 8,
        "texture": report,
    }
    out.with_name("manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
