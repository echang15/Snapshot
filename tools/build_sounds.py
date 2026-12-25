"""Builds game/assets/sounds/ from public-domain recordings. Only needed to change a sound. Needs numpy and ffmpeg.

    python tools/build_sounds.py <folder for the downloaded originals>

Sources: BigSoundBank.com by Joseph Sardin (CC0, https://bigsoundbank.com/licenses.html), and
"Ohhh ahhh" from Wikimedia Commons (public domain).
"""
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np

RATE = 44100
RAW, OUT = Path(sys.argv[1]), Path(__file__).resolve().parents[1] / "game" / "assets" / "sounds"
OHH = "https://upload.wikimedia.org/wikipedia/commons/0/0f/Ohhh_ahhh.ogg"
rng = np.random.default_rng(29)


def load(name, start=0.0, end=None, pitch=1.0):
    """A stretch of a recording, mono. pitch 0.9 is lower and slower."""
    path = RAW / f"{name}.ogg"
    if not path.exists():
        url = OHH if name == "ohh" else f"https://bigsoundbank.com/UPLOAD/ogg/{name}.ogg"
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})) as r:
            path.write_bytes(r.read())
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32)[int(start * RATE):None if end is None else int(end * RATE)].astype(np.float64)
    return np.interp(np.arange(0, len(a) - 1, pitch), np.arange(len(a)), a)


def tone(a, low=0, high=20000):
    """Keeps the frequencies from low to high, with soft edges."""
    f, s = np.fft.rfftfreq(len(a), 1 / RATE), np.fft.rfft(a)
    return np.fft.irfft(s / np.sqrt((1 + (f / high) ** 6) * (1 + (low / np.maximum(f, 1)) ** 6)), len(a))


def fade(a, into=0.004, out=0.05):
    a, i, o = a.copy(), int(into * RATE), int(out * RATE)
    a[:i] *= np.linspace(0, 1, i)
    a[-o:] *= np.linspace(1, 0, o) ** 2
    return a


def onset(a):
    """Drops the quiet before a hit."""
    return a[max(0, int(np.argmax(np.abs(a) > 0.25 * np.abs(a).max())) - int(0.002 * RATE)):]


def level(a):
    return a / np.abs(a).max()


def mix(*parts):
    """parts: (sound, gain, delay in seconds)."""
    out = np.zeros(max(len(a) + int(d * RATE) for a, _, d in parts))
    for a, g, d in parts:
        out[int(d * RATE):int(d * RATE) + len(a)] += level(a) * g
    return out


def many(takes, n, spread, length):
    """A crowd out of a few people: the same takes at many pitches and moments."""
    out = np.zeros(int(length * RATE))
    for i in range(n):
        name, a, b = takes[i % len(takes)]
        s = fade(load(name, a, b, rng.uniform(0.78, 1.16)), 0.05, 0.4)
        at = int(rng.uniform(0, spread) * RATE)
        s = s[:len(out) - at]
        out[at:at + len(s)] += s * rng.uniform(0.4, 1)
    return out


def loop(a, seam=2.0):
    """Blends the end into the start so it repeats without a join."""
    n, u = int(seam * RATE), np.linspace(0, np.pi / 2, int(seam * RATE))
    a = a.copy()
    a[:n] = a[:n] * np.sin(u) + a[-n:] * np.cos(u)
    return a[:-n]


def save(name, *channels, peak=0.9):
    a = np.stack(channels, -1)
    a = (a / np.abs(a).max() * peak).astype(np.float32)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", str(a.shape[1]), "-i", "-", "-c:a", "libvorbis", "-q:a", "4", "-map_metadata", "-1", str(OUT / f"{name}.ogg")], input=a.tobytes(), check=True)
    print(f"{name}: {len(a) / RATE:.1f} s, {(OUT / f'{name}.ogg').stat().st_size // 1024} KB")


RAW.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)

# Puck on things. A drum under each gives the weight a close microphone would hear.
drum = lambda p: tone(onset(load("2338", 0, 0.7, p)), 0, 300)
save("pads1", fade(mix((tone(onset(load("2463", 0, 0.5, 0.75)), 60, 2600), 1, 0), (drum(1.0), 0.7, 0)), out=0.2))
save("pads2", fade(mix((tone(onset(load("2460", 0, 0.5, 0.7)), 60, 2200), 1, 0), (drum(1.15), 0.7, 0)), out=0.2))
save("glove", fade(mix((tone(onset(load("0597", 0.2, 0.7, 0.8)), 150, 5200), 1, 0), (tone(onset(load("2467", 0, 0.4, 0.9)), 80, 3000), 0.6, 0.004)), out=0.12))
save("stick", fade(mix((onset(load("1588", 0, 0.3, 0.9)), 1, 0), (tone(onset(load("1970", 0, 0.4, 0.6)), 200, 6000), 0.4, 0)), out=0.1))
save("post", fade(tone(onset(load("3589", 0.05, 1.3, 0.72)), 300, 12000), out=0.6))
save("boards", fade(mix((tone(onset(load("0015", 0.85, 1.5, 0.8)), 40, 3500), 1, 0), (drum(0.8), 0.6, 0), (tone(onset(load("0536", 2.35, 2.9, 0.9)), 60, 5000), 0.4, 0.01)), out=0.25))
save("net", fade(tone(load("2219", 0.35, 0.75, 0.5), 200, 2500), 0.02, 0.4), peak=0.5)
# Blades on ice: a scraper on a frozen windscreen is the same sound.
for i, a in enumerate((0.12, 0.92, 1.67)):
    save(f"stride{i + 1}", fade(tone(load("2222", a, a + 0.42, 0.9), 500, 9000), 0.05, 0.2), peak=0.6)
save("stop", fade(tone(load("2220", 0.15, 0.95, 0.85), 400, 9000), 0.02, 0.5), peak=0.7)
# Horns and whistle.
save("horn", fade(mix((load("0261", 0.05, 5.2, 1.22), 1, 0), (load("0261", 0.35, 5.4, 1.53), 0.45, 0.02)), 0.03, 0.9))
save("buzzer", fade(load("1049", 0.03, 1.35, 0.6), 0.01, 0.25))
save("whistle", fade(load("1142", 1.48, 2.42), 0.01, 0.1))
# The crowd.
yell = [("0236", 0, 2.6), ("0237", 0, 3.6), ("0236", 0.4, 3.0), ("0237", 0.5, 4.0)]
clap = lambda: tone(load("0021", 1.5, 8.5, rng.uniform(0.9, 1.0)), 200, 8000)
swell = lambda a: a * np.interp(np.arange(len(a)) / RATE, [0, 0.35, 3, len(a) / RATE], [0.25, 1, 0.8, 0])
save("cheer", *(swell(mix((tone(many(yell, 44, 2.6, 7), 150, 6500), 1, 0), (clap()[:7 * RATE], 0.5, 0.2))) for _ in range(2)))
save("ohh", *(fade(tone(many([("ohh", 0.1, 2.3)], 16, 0.35, 2.8), 150, 4000), 0.05, 0.6) for _ in range(2)))
murmur = lambda a, b: loop(tone(mix((load("2968", a, a + 26, 0.9), 1, 0), (load("3515", b, b + 26, 0.92), 0.8, 0), (load("2969", a, a + 24, 0.85), 0.6, 0)), 90, 1500))[:24 * RATE]
save("crowd", murmur(20, 5), murmur(80, 55), peak=0.7)
