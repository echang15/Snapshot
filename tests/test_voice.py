import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from snapshot.players import Invalid
from snapshot.voice import VOICES, Voice

HELPER = """
import json, sys
for line in sys.stdin:
    d = json.loads(line)
    if d["text"] == "die": sys.exit()
    if d["text"] == "fail": print(json.dumps({"error": "no"}), flush=True); continue
    open(d["path"], "w").write(d["text"]); open(sys.argv[1], "a").write("x"); print("{}", flush=True)
"""


@pytest.fixture
def voice(tmp_path):
    (tmp_path / "helper.py").write_text(HELPER)
    v = Voice(tmp_path, [sys.executable, str(tmp_path / "helper.py"), str(tmp_path / "made")])
    (tmp_path / "ready").touch()
    yield v
    v.close()


def test_lines_are_made_once_and_names_said_right(voice, tmp_path):
    (tmp_path / "names.json").write_text('{"Lee": "Leigh"}')
    a = voice.line("Hello  Lee!", VOICES[0])
    assert a.read_text() == "Hello Leigh!" and voice.line("Hello Lee!", VOICES[0]) == a
    assert (tmp_path / "made").read_text() == "x"
    assert voice.line("Hello Lee!", VOICES[1]) != a


def test_it_recovers_when_the_helper_fails(voice):
    for bad in ("fail", "die"):
        with pytest.raises(Invalid):
            voice.line(bad, VOICES[0])
        assert voice.line(f"after {bad}", VOICES[0]).read_text() == f"after {bad}"


def test_bad_lines_and_a_missing_voice(voice, tmp_path):
    for text, who in (("", VOICES[0]), (None, VOICES[0]), ("x" * 401, VOICES[0]), ("hi", "../x")):
        with pytest.raises(Invalid):
            voice.line(text, who)
    (tmp_path / "ready").unlink()
    with pytest.raises(Invalid, match="installed"):
        voice.line("hi", VOICES[0])
