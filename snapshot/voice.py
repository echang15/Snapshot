"""The announcer. `python -m snapshot voice` installs a neural voice (Kokoro) that runs on this computer, so the players'
names never leave it. It needs newer libraries than the tracker, so it lives in its own environment in data/voice."""
import hashlib
import json
import subprocess
import sys
import threading
import urllib.request
import venv

from .config import ROOT
from .players import Invalid

FOLDER = ROOT / "data" / "voice"
PYTHON = FOLDER / "env" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
PACKAGE = "kokoro-onnx==0.6.1"
SITE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
FILES = {"kokoro-v1.0.onnx": "7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5",
         "voices-v1.0.bin": "bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"}
VOICES = ("am_fenrir", "am_michael", "am_onyx", "am_adam", "am_puck", "am_echo")
KEEP = 400  # lines kept, so they needn't be made again


def _sum(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while part := f.read(1 << 20):
            h.update(part)
    return h.hexdigest()


def install():
    FOLDER.mkdir(parents=True, exist_ok=True)
    for name, want in FILES.items():
        path = FOLDER / name
        if not path.exists() or _sum(path) != want:
            print(f"Downloading {name}...")
            part = path.with_suffix(".part")
            urllib.request.urlretrieve(SITE + name, part)
            if _sum(part) != want:
                raise SystemExit(f"{name} didn't arrive in one piece. Try again.")
            part.replace(path)
    print("Setting up its environment...")
    if not PYTHON.exists():
        venv.create(PYTHON.parent.parent, with_pip=True)
    subprocess.run([str(PYTHON), "-m", "pip", "install", "-q", "--disable-pip-version-check", PACKAGE], check=True)
    (FOLDER / "ready").touch()
    voice = Voice()
    try:
        voice.line("Welcome to the rink!", VOICES[0])
    finally:
        voice.close()
    print("The announcer is ready.")


class Voice:
    """Makes lines one at a time, in a helper process that starts with the first one."""

    TIMEOUT = 40

    def __init__(self, folder=FOLDER, command=None):
        self.folder, self.command = folder, command or [str(PYTHON), str(ROOT / "snapshot" / "speak.py"), str(folder)]
        self.helper, self.lock = None, threading.Lock()

    @property
    def ready(self):
        return (self.folder / "ready").exists()

    def line(self, text, voice):
        """The sound file of someone saying `text`."""
        if not isinstance(text, str) or not 0 < len(text.strip()) <= 400 or voice not in VOICES:
            raise Invalid("Bad line")
        if not self.ready:
            raise Invalid("The announcer isn't installed. Run: python -m snapshot voice")
        text = self._pronounce(" ".join(text.split()))
        cache = self.folder / "lines"
        path = cache / f"{hashlib.sha256(f'{voice} {text}'.encode()).hexdigest()[:32]}.wav"
        with self.lock:
            if path.exists():
                path.touch()
                return path
            cache.mkdir(exist_ok=True)
            part = path.with_suffix(".part")
            self._make({"text": text, "voice": voice, "path": str(part)})
            part.replace(path)
            for old in sorted(cache.glob("*.wav"), key=lambda p: p.stat().st_mtime)[:-KEEP]:
                old.unlink()
        return path

    def _pronounce(self, text):
        """names.json, if there is one, says how to spell names so they are said right: {"Nguyen": "Win"}."""
        try:
            names = json.loads((self.folder / "names.json").read_text(encoding="utf-8"))
            for name, sound in names.items():
                text = text.replace(name, sound)
        except FileNotFoundError:
            pass
        except (ValueError, AttributeError, TypeError) as e:
            print(f"*** data/voice/names.json can't be used: {e}")
        return text

    def _make(self, job):
        if not self.helper or self.helper.poll() is not None:
            self.helper = subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        alarm = threading.Timer(self.TIMEOUT, self.helper.kill)
        alarm.start()
        try:
            self.helper.stdin.write(json.dumps(job).encode() + b"\n")
            self.helper.stdin.flush()
            answer = self.helper.stdout.readline()
        except OSError:
            answer = b""
        finally:
            alarm.cancel()
        if not answer:
            self.close()  # it has died, so the next line starts a new one
        problem = json.loads(answer).get("error") if answer else "it stopped"
        if problem:
            print(f"*** The announcer couldn't say a line: {problem}")
            raise Invalid("The announcer couldn't say that")

    def close(self):
        if self.helper:
            self.helper.kill()
            self.helper.wait(5)
            self.helper = None
