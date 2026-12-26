"""Synthesizes game/assets/sounds/anthem.wav: epic energy-building arena hockey music.

Usage:
    python tools/build_music.py

Pure numpy + stdlib wave (no ffmpeg required).
128 BPM in D minor, 12 bars (22.5 s):
  Bars 1-2  (0.00 -  3.75 s): Dark arena tension, sub drone, pulsing arpeggio
  Bars 3-4  (3.75 -  7.50 s): Driving bass, stadium stomp-clap, snare roll & riser
  Bars 5-12 (7.50 - 22.50 s): Full epic stadium drop (seamless loop 7.50 -> 22.50 s)
"""
import wave
from pathlib import Path

import numpy as np

RATE = 44100
BPM = 128.0
BEAT = 60.0 / BPM          # 0.46875 s
BAR = 4.0 * BEAT           # 1.875 s
BARS = 12
TOTAL = BARS * BAR         # 22.5 s
N = int(round(TOTAL * RATE))
OUT = Path(__file__).resolve().parents[1] / "game" / "assets" / "sounds" / "anthem.wav"

rng = np.random.default_rng(42)


def midi_hz(m):
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def band_saw(freq, length, detune=0.0, phase=0.0):
    """Rich stereo-friendly sawtooth using additive harmonics (alias-free)."""
    t = np.arange(length, dtype=np.float64) / RATE
    f = freq * (2.0 ** (detune / 1200.0))
    out = np.zeros(length, dtype=np.float64)
    max_h = min(14, int((RATE * 0.42) / max(f, 20.0)))
    for h in range(1, max_h + 1):
        out += ((-1.0) ** (h + 1)) * np.sin(2.0 * np.pi * f * h * t + phase * h) / h
    return out * (2.0 / np.pi)


def supersaw_stereo(freq, length, cents=11.0):
    """Detuned 5-voice stereo supersaw."""
    L = np.zeros(length, dtype=np.float64)
    R = np.zeros(length, dtype=np.float64)
    voices = [(-cents, 0.7, 0.3), (-cents * 0.45, 0.5, 0.5), (0.0, 0.6, 0.6), (cents * 0.45, 0.5, 0.5), (cents, 0.3, 0.7)]
    for dt, gl, gr in voices:
        s = band_saw(freq, length, dt, rng.uniform(0, 2 * np.pi))
        L += s * gl
        R += s * gr
    return L * 0.4, R * 0.4


def adsr(length, a=0.01, d=0.08, s=0.7, r=0.12):
    env = np.ones(length, dtype=np.float64) * s
    na = min(length, max(1, int(a * RATE)))
    nd = min(max(0, length - na), int(d * RATE))
    nr = min(length, max(1, int(r * RATE)))
    env[:na] = np.linspace(0.0, 1.0, na)
    if nd > 0:
        env[na:na + nd] = np.linspace(1.0, s, nd)
    if nr > 0:
        env[-nr:] *= np.linspace(1.0, 0.0, nr)
    return env


def lowpass_fft(x, cutoff_hz):
    f = np.fft.rfftfreq(len(x), 1.0 / RATE)
    s = np.fft.rfft(x)
    flt = 1.0 / np.sqrt(1.0 + (f / max(cutoff_hz, 40.0)) ** 4)
    return np.fft.irfft(s * flt, len(x))


def add_stereo(mix_l, mix_r, start_s, sig_l, sig_r, gain=1.0):
    i0 = int(round(start_s * RATE))
    if i0 >= N:
        return
    n = min(len(sig_l), N - i0)
    if n <= 0:
        return
    mix_l[i0:i0 + n] += sig_l[:n] * gain
    mix_r[i0:i0 + n] += sig_r[:n] * gain


def kick(punch=1.0):
    dur = int(0.32 * RATE)
    t = np.arange(dur, dtype=np.float64) / RATE
    freq = 44.0 + 135.0 * np.exp(-t * 36.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / RATE
    body = np.sin(phase) * np.exp(-t * 8.5)
    click = np.sin(2.0 * np.pi * 1600.0 * t) * np.exp(-t * 140.0) * 0.25
    sig = np.tanh((body + click) * 1.4) * punch
    return sig, sig


def snare(tight=0.0):
    dur = int((0.26 - 0.1 * tight) * RATE)
    t = np.arange(dur, dtype=np.float64) / RATE
    tone = np.sin(2.0 * np.pi * (185.0 + 90.0 * np.exp(-t * 45.0)) * t) * np.exp(-t * 18.0)
    noise = lowpass_fft(rng.standard_normal(dur), 6500.0) * np.exp(-t * (11.0 + 8.0 * tight))
    sig = np.tanh((tone * 0.55 + noise * 0.75) * 1.3)
    return sig * 0.95, sig * 0.95


def hihat(open_hat=False):
    dur = int((0.22 if open_hat else 0.065) * RATE)
    t = np.arange(dur, dtype=np.float64) / RATE
    n = rng.standard_normal(dur)
    f = np.fft.rfftfreq(dur, 1.0 / RATE)
    s = np.fft.rfft(n)
    hp = 1.0 / np.sqrt(1.0 + (6000.0 / np.maximum(f, 1.0)) ** 4)
    sig = np.fft.irfft(s * hp, dur) * np.exp(-t * (12.0 if open_hat else 48.0))
    return sig * 0.35, sig * 0.35


def crash():
    dur = int(2.2 * RATE)
    t = np.arange(dur, dtype=np.float64) / RATE
    nl = rng.standard_normal(dur)
    nr = rng.standard_normal(dur)
    f = np.fft.rfftfreq(dur, 1.0 / RATE)
    hp = 1.0 / np.sqrt(1.0 + (3200.0 / np.maximum(f, 1.0)) ** 3)
    sl = np.fft.irfft(np.fft.rfft(nl) * hp, dur) * np.exp(-t * 2.1)
    sr = np.fft.irfft(np.fft.rfft(nr) * hp, dur) * np.exp(-t * 2.1)
    return sl * 0.45, sr * 0.45


def riser(dur_s):
    dur = int(dur_s * RATE)
    t = np.arange(dur, dtype=np.float64) / RATE
    u = t / dur_s
    noise = rng.standard_normal(dur)
    # Time-varying 1-pole sweep: low rumble rising to bright stadium whoosh
    swept = np.zeros(dur, dtype=np.float64)
    y = 0.0
    cut = 300.0 + 7500.0 * (u ** 2.2)
    alpha = np.clip(2.0 * np.pi * cut / RATE, 0.01, 0.95)
    for i in range(dur):
        y += alpha[i] * (noise[i] - y)
        swept[i] = y
    swept *= (u ** 1.8) * 0.45
    freq = 110.0 * (2.0 ** (2.5 * u))
    tone = np.sin(2.0 * np.pi * np.cumsum(freq) / RATE) * (u ** 2.0) * 0.25
    return swept + tone * 0.9, swept + tone * 1.1


def arena_reverb(sig_l, sig_r, wet=0.22):
    """Simple stereo Schroeder-like multitap arena reverb."""
    taps = [
        (0.023, 0.35, 0.20), (0.041, 0.20, 0.34), (0.067, 0.28, 0.16),
        (0.098, 0.15, 0.26), (0.145, 0.20, 0.12), (0.210, 0.10, 0.18),
        (0.310, 0.12, 0.08), (0.440, 0.07, 0.10),
    ]
    rl = np.zeros_like(sig_l)
    rr = np.zeros_like(sig_r)
    for dt, gl, gr in taps:
        k = int(dt * RATE)
        if k < len(sig_l):
            rl[k:] += sig_l[:-k] * gl + sig_r[:-k] * (gl * 0.4)
            rr[k:] += sig_r[:-k] * gr + sig_l[:-k] * (gr * 0.4)
    rl = lowpass_fft(rl, 3400.0)
    rr = lowpass_fft(rr, 3400.0)
    return sig_l + rl * wet, sig_r + rr * wet


def build():
    L = np.zeros(N, dtype=np.float64)
    R = np.zeros(N, dtype=np.float64)

    # Chord progression in D minor (root MIDI, chord MIDI notes)
    # Bars 1-2: Dm
    # Bars 3-4: Bb -> C (building)
    # Bars 5-8: Dm -> Bb -> F -> C
    # Bars 9-12: Dm -> Bb -> F -> C (higher energy)
    chords = [
        (38, [50, 57, 62, 65]),  # Bar 1: Dm
        (38, [50, 57, 62, 65]),  # Bar 2: Dm
        (34, [46, 53, 58, 62]),  # Bar 3: Bb
        (36, [48, 55, 60, 64]),  # Bar 4: C
        (38, [50, 57, 62, 65]),  # Bar 5: Dm
        (34, [46, 53, 58, 62]),  # Bar 6: Bb
        (41, [53, 60, 65, 69]),  # Bar 7: F
        (36, [48, 55, 60, 64]),  # Bar 8: C
        (38, [50, 57, 62, 65]),  # Bar 9: Dm
        (34, [46, 53, 58, 62]),  # Bar 10: Bb
        (41, [53, 60, 65, 69]),  # Bar 11: F
        (36, [48, 55, 60, 64]),  # Bar 12: C
    ]

    # 1. Sub-bass & driving 8th-note bass
    for b, (root, _) in enumerate(chords):
        bar_t = b * BAR
        f_sub = midi_hz(root - 12) if root >= 38 else midi_hz(root)
        if b < 2:
            # Deep sustained drone
            dur = int(BAR * RATE)
            t = np.arange(dur, dtype=np.float64) / RATE
            sub = np.sin(2.0 * np.pi * f_sub * t) * adsr(dur, 0.2, 0.2, 0.85, 0.2)
            add_stereo(L, R, bar_t, sub, sub, 0.42)
        else:
            # Driving 8th-note bassline
            step = BEAT / 2.0
            for k in range(8):
                dur = int(step * 0.92 * RATE)
                t = np.arange(dur, dtype=np.float64) / RATE
                f_b = midi_hz(root)
                sub = np.sin(2.0 * np.pi * f_b * t)
                grit = lowpass_fft(band_saw(f_b * 2.0, dur), 900.0 if b < 4 else 1600.0)
                env = adsr(dur, 0.006, 0.06, 0.65, 0.05)
                accent = 1.0 if k % 2 == 0 else 0.78
                sig = (sub * 0.65 + grit * 0.35) * env * accent
                add_stereo(L, R, bar_t + k * step, sig, sig, 0.38 if b < 4 else 0.46)

    # 2. Pulsing 16th-note synth arpeggio (bars 1-4) & energetic arp (bars 5-12)
    arp_pattern = [0, 1, 2, 1, 3, 2, 1, 2, 0, 1, 2, 3, 2, 1, 2, 1]
    for b, (_, notes) in enumerate(chords):
        bar_t = b * BAR
        step = BEAT / 4.0
        for k, idx in enumerate(arp_pattern):
            dur = int(step * 0.85 * RATE)
            f = midi_hz(notes[idx] + (12 if b >= 8 else 0))
            sl, sr = supersaw_stereo(f, dur, cents=7.0)
            cutoff = 550.0 + b * 240.0 + (k % 4) * 180.0
            sl = lowpass_fft(sl, cutoff) * adsr(dur, 0.004, 0.05, 0.35, 0.04)
            sr = lowpass_fft(sr, cutoff) * adsr(dur, 0.004, 0.05, 0.35, 0.04)
            gain = 0.14 + 0.015 * min(b, 8)
            add_stereo(L, R, bar_t + k * step, sl, sr, gain)

    # 3. Epic brass/supersaw power chords (bars 3-12)
    for b, (_, notes) in enumerate(chords):
        if b < 2:
            continue
        bar_t = b * BAR
        if b < 4:
            # Swelling pad chords
            dur = int(BAR * RATE)
            cl = np.zeros(dur)
            cr = np.zeros(dur)
            for m in notes:
                sl, sr = supersaw_stereo(midi_hz(m), dur, 12.0)
                cl += sl
                cr += sr
            cl = lowpass_fft(cl, 1100.0 + (b - 2) * 700.0) * adsr(dur, 0.25, 0.2, 0.8, 0.2)
            cr = lowpass_fft(cr, 1100.0 + (b - 2) * 700.0) * adsr(dur, 0.25, 0.2, 0.8, 0.2)
            add_stereo(L, R, bar_t, cl, cr, 0.14)
        else:
            # Rhythmic stadium anthem stabs (1, 2+, 4)
            hits = [(0.0, 1.45), (1.5 * BEAT, 1.45), (3.0 * BEAT, 0.95)]
            for offset, beats_len in hits:
                dur = int(beats_len * BEAT * RATE)
                cl = np.zeros(dur)
                cr = np.zeros(dur)
                for m in notes:
                    sl, sr = supersaw_stereo(midi_hz(m), dur, 13.0)
                    cl += sl
                    cr += sr
                cl = lowpass_fft(cl, 4600.0) * adsr(dur, 0.012, 0.12, 0.72, 0.14)
                cr = lowpass_fft(cr, 4600.0) * adsr(dur, 0.012, 0.12, 0.72, 0.14)
                add_stereo(L, R, bar_t + offset, cl, cr, 0.18 if b < 8 else 0.22)

    # 4. Soaring heroic lead melody (bars 5-12)
    # (bar_offset_beats, duration_beats, midi_note)
    melody_phrase = [
        (0.0, 1.5, 74), (1.5, 0.5, 76), (2.0, 1.5, 77), (3.5, 0.5, 76),   # D5 E5 F5 E5
        (4.0, 1.5, 74), (5.5, 0.5, 72), (6.0, 2.0, 70),                   # D5 C5 Bb4
        (8.0, 1.5, 72), (9.5, 0.5, 74), (10.0, 1.5, 77), (11.5, 0.5, 79), # C5 D5 F5 G5
        (12.0, 2.0, 81), (14.0, 1.0, 79), (15.0, 1.0, 76),                # A5 G5 E5
    ]
    for start_bar in (4, 8):
        for off_b, dur_b, note in melody_phrase:
            dur = int(dur_b * BEAT * RATE)
            t0 = start_bar * BAR + off_b * BEAT
            sl1, sr1 = supersaw_stereo(midi_hz(note), dur, 10.0)
            sl2, sr2 = supersaw_stereo(midi_hz(note - 12), dur, 8.0)
            env = adsr(dur, 0.015, 0.08, 0.78, 0.12)
            # Subtle vibrato
            t = np.arange(dur, dtype=np.float64) / RATE
            vib = 1.0 + 0.04 * np.sin(2.0 * np.pi * 5.5 * t) * np.minimum(1.0, t * 3.0)
            sl = lowpass_fft((sl1 * 0.7 + sl2 * 0.4) * env * vib, 5800.0)
            sr = lowpass_fft((sr1 * 0.7 + sr2 * 0.4) * env * vib, 5800.0)
            add_stereo(L, R, t0, sl, sr, 0.24 if start_bar == 4 else 0.29)

    # 5. Drums & Risers
    for b in range(BARS):
        bar_t = b * BAR
        if b < 2:
            # Heartbeat kicks on 1 and 3
            for beat in (0, 2):
                kl, kr = kick(0.75)
                add_stereo(L, R, bar_t + beat * BEAT, kl, kr, 0.55)
        elif b < 4:
            # Four-on-the-floor kick + claps/snare on 2 & 4
            for beat in range(4):
                kl, kr = kick(0.9)
                add_stereo(L, R, bar_t + beat * BEAT, kl, kr, 0.65)
            for beat in (1, 3):
                sl, sr = snare(0.2)
                add_stereo(L, R, bar_t + beat * BEAT, sl, sr, 0.55)
            # Snare build in bar 4
            if b == 3:
                for k in range(16):
                    sl, sr = snare(0.5)
                    add_stereo(L, R, bar_t + k * (BEAT / 4.0), sl, sr, 0.22 + 0.45 * (k / 15.0))
        else:
            # Full stadium drop drums
            for beat in range(4):
                kl, kr = kick(1.0)
                add_stereo(L, R, bar_t + beat * BEAT, kl, kr, 0.75)
                if beat in (1, 3):
                    sl, sr = snare(0.0)
                    add_stereo(L, R, bar_t + beat * BEAT, sl, sr, 0.68)
                hl, hr = hihat(open_hat=(beat % 2 == 1))
                add_stereo(L, R, bar_t + (beat + 0.5) * BEAT, hl, hr, 0.55)
            if b in (4, 8):
                cl, cr = crash()
                add_stereo(L, R, bar_t, cl, cr, 0.55)

    # Big risers into Bar 5 and Bar 9
    rl, rr = riser(2.0 * BAR)
    add_stereo(L, R, 2.0 * BAR, rl, rr, 0.55)
    rl2, rr2 = riser(1.0 * BAR)
    add_stereo(L, R, 7.0 * BAR, rl2, rr2, 0.45)

    # Arena reverb & master limiting
    L, R = arena_reverb(L, R, wet=0.22)
    peak = max(np.abs(L).max(), np.abs(R).max(), 1e-6)
    L = np.tanh((L / peak) * 1.15) * 0.92
    R = np.tanh((R / peak) * 1.15) * 0.92

    # Tiny fade-in on sample 0..200 to prevent click
    fade_n = 200
    L[:fade_n] *= np.linspace(0.0, 1.0, fade_n)
    R[:fade_n] *= np.linspace(0.0, 1.0, fade_n)

    stereo = np.stack([L, R], axis=-1)
    pcm = (np.clip(stereo, -1.0, 1.0) * 32767.0).astype(np.int16)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(OUT), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(RATE)
        wf.writeframes(pcm.tobytes())
    print(f"Wrote {OUT} ({TOTAL:.2f} s, {OUT.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    build()
