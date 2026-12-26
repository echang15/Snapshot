"""Makes game/assets/fabric.png: repeating squares of height that game/cloth.js lays over the skaters' gear.
Red: knitted mesh. Green: wrinkles. Blue: leather grain and woven nylon.   python tools/build_fabric.py"""
from pathlib import Path

import cv2
import numpy as np

N, rng = 1024, np.random.default_rng(7)
Y, X = np.mgrid[0:N, 0:N] / N
fx, fy = np.meshgrid(np.fft.fftfreq(N, 1 / N), np.fft.fftfreq(N, 1 / N))


def noise(low, high, stretch=1.0):
    """Noise that repeats, with details between `low` and `high` per tile."""
    f = np.hypot(fx, fy * stretch)
    a = np.fft.ifft2(np.fft.fft2(rng.normal(size=(N, N))) * np.exp(-(f / high) ** 2) * (1 - np.exp(-(f / low) ** 2)) / np.maximum(f, 1) ** 0.8).real
    return a / a.std()


unit = lambda a: np.clip((a - np.percentile(a, 0.5)) / (np.percentile(a, 99.5) - np.percentile(a, 0.5)), 0, 1)
k = 40  # holes across; every other row is shifted by half
row = np.floor(Y * k)
hole = np.hypot(((X * k + 0.5 * (row % 2)) % 1 - 0.5) * 1.15, (Y * k) % 1 - 0.5)
yarn = 0.12 * np.sin(2 * np.pi * (X * k * 4)) * np.sin(2 * np.pi * Y * k * 3)
knit = np.clip((hole - 0.16) / 0.20, 0, 1) * 0.85 + yarn + 0.02 * noise(20, 200)
ridge = lambda a: 1 - np.abs(np.clip(a / 1.6, -1, 1))
folds = ridge(noise(2, 5, 0.6)) ** 2 + 0.45 * ridge(noise(4, 10, 0.7)) ** 2 + 0.12 * noise(10, 30)
points = rng.uniform(0, N, (5200, 2))
seeds = np.full((N * 3 // 2, N * 3 // 2), 255, np.uint8)
for dx in (-N, 0, N):
    for dy in (-N, 0, N):
        q = (points + [dx + N // 4, dy + N // 4]).astype(int)
        q = q[((q >= 0) & (q < len(seeds))).all(1)]
        seeds[q[:, 1], q[:, 0]] = 0
cells = cv2.distanceTransform(seeds, cv2.DIST_L2, 5)[N // 4:N // 4 + N, N // 4:N // 4 + N]
grain = 1 - np.clip(cells / 11, 0, 1) ** 1.5 + 0.10 * noise(3, 12)
out = np.stack([unit(grain), unit(folds), unit(knit)], -1)  # OpenCV order: blue, green, red
cv2.imwrite(str(Path(__file__).resolve().parents[1] / "game" / "assets" / "fabric.png"), np.uint8(out * 255))
