"""The announcer's voice. Runs by itself in the environment that voice.py made; it doesn't import the rest of Snapshot.
Reads {"text", "voice", "path"} lines and answers each with {} or {"error"} once the sound file is written."""
import json
import os
import sys
import wave

import numpy as np
from kokoro_onnx import Kokoro

answers = os.fdopen(os.dup(1), "w", encoding="utf-8")
os.dup2(2, 1)  # anything the libraries print must not get mixed up with the answers
kokoro = Kokoro(os.path.join(sys.argv[1], "kokoro-v1.0.onnx"), os.path.join(sys.argv[1], "voices-v1.0.bin"))
for line in sys.stdin.buffer:
    try:
        job = json.loads(line)
        sound, rate = kokoro.create(job["text"], voice=job["voice"], speed=1.0, lang="en-us")
        with wave.open(job["path"], "wb") as f:
            f.setnchannels(1)
            f.setsampwidth(2)
            f.setframerate(rate)
            f.writeframes((sound / max(0.05, np.abs(sound).max()) * 0.95 * 32767).astype("<i2").tobytes())
        answer = {}
    except Exception as e:
        answer = {"error": f"{type(e).__name__}: {e}"}
    print(json.dumps(answer), file=answers, flush=True)
