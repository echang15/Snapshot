import os
import sqlite3
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from snapshot import players
from snapshot.players import Invalid, Store

SETUP = {"source": "camera", "mode": "free", "goalie": "junior", "distance": 18, "spot": "front"}


@pytest.fixture
def store():
    return Store(":memory:")


def shoot(store, pid, result, mph=50, **kw):
    store.add_shot(pid, {**SETUP, "x": 0.1, "y": 0.5, "mph": mph, "result": result, "part": "", **kw})


def test_records_belong_to_each_player(store):
    a, b = store.add("Ann"), store.add("Ben")
    shoot(store, a, "goal", 61.5)
    shoot(store, a, "miss", 72)
    shoot(store, a, "save", None)
    shoot(store, b, "goal", 44)
    ann, ben = store.players("camera")
    assert (ann["name"], ann["hardest"], ann["shots"], ann["goals"]) == ("Ann", 72, 3, 1)
    assert (ben["name"], ben["hardest"]) == ("Ben", 44)


def test_every_game_can_be_saved(store):
    p = store.add("Ann")
    for mode, spot in (("oneTimer", "oneTimer"), ("rebound", "front"), ("corners", "front"), ("ladder", "slot"), ("skate", "skate")):
        shoot(store, p, "goal", mode=mode, spot=spot)
        store.add_round(p, {**SETUP, "mode": mode, "spot": spot, "score": 1, "goals": 1, "shots": 1})
    assert store.player(p, "camera")["shots"] == 5


def test_free_shoot_best_is_the_longest_goal_streak(store):
    p = store.add("Ann")
    for r in ["goal", "goal", "save", "goal", "goal", "goal", "post", "goal"]:
        shoot(store, p, r)
    shoot(store, p, "goal", mode="timed")
    for _ in range(2):
        shoot(store, p, "goal", goalie="pro")
    assert store.player(p, "camera")["best"]["free"] == [
        {"goalie": "junior", "spot": "front", "score": 3}, {"goalie": "pro", "spot": "front", "score": 2}]


def test_timed_best_is_kept_per_goalie_and_spot(store):
    p = store.add("Ann")
    for score, goalie in [(400, "junior"), (950, "junior"), (700, "junior"), (300, "pro")]:
        store.add_round(p, {**SETUP, "mode": "timed", "goalie": goalie, "score": score, "goals": 3, "shots": 9})
    assert store.player(p, "camera")["best"]["timed"] == [
        {"goalie": "junior", "spot": "front", "score": 950}, {"goalie": "pro", "spot": "front", "score": 300}]


def test_mouse_shots_never_set_real_records(store):
    p = store.add("Ann")
    shoot(store, p, "goal", 90, source="mouse")
    assert store.player(p, "camera")["hardest"] is None
    assert store.player(p, "mouse")["hardest"] == 90


def test_names(store):
    p = store.add("  Ann   Lee ")
    assert store.player(p, "camera")["name"] == "Ann Lee"
    for bad in ["ann lee", "", "x" * 21, None]:
        with pytest.raises(Invalid):
            store.add(bad)
    store.rename(p, "Annie")
    assert store.player(p, "camera")["name"] == "Annie"


def test_removing_a_player_removes_only_their_history(store):
    a, b = store.add("Ann"), store.add("Ben")
    shoot(store, a, "goal")
    shoot(store, b, "goal")
    store.remove(a)
    assert [p["name"] for p in store.players("camera")] == ["Ben"]
    assert len(store.export_csv().strip().splitlines()) == 2
    with pytest.raises(Invalid):
        shoot(store, a, "goal")


@pytest.mark.parametrize("bad", [{"mph": 400}, {"mph": "fast"}, {"mph": float("nan")}, {"x": None}, {"source": "x"}, {"distance": 0}, {"spot": "bench"}])
def test_bad_shots_are_refused(store, bad):
    with pytest.raises(Invalid):
        shoot(store, store.add("Ann"), "goal", **bad)


def test_history_survives_a_restart(tmp_path):
    path = tmp_path / "data" / "s.db"
    first = Store(path)
    shoot(first, first.add("Ann"), "goal", 66)
    first.db.close()
    assert Store(path).players("camera")[0]["hardest"] == 66


def test_rush_modes_keep_their_own_bests(store):
    p = store.add("Ann")
    for mode, score in [("shootout", 300), ("shootout", 420), ("rush", 150)]:
        store.add_round(p, {**SETUP, "mode": mode, "spot": "rush", "score": score, "goals": 2, "shots": 5})
    best = store.player(p, "camera")["best"]
    assert best["shootout"][0]["score"] == 420 and best["rush"][0]["score"] == 150 and best["timed"] == []


def test_records_from_the_first_version_are_kept(tmp_path):
    import sqlite3
    from snapshot.players import SCHEMA
    path = tmp_path / "s.db"
    old = sqlite3.connect(path)
    old.executescript(SCHEMA.replace(" spot TEXT NOT NULL,", ""))
    old.execute("INSERT INTO players VALUES (1, 'Ann', '')")
    for d, score in ((18, 500), (25, 700)):
        old.execute("INSERT INTO rounds (player_id, time, source, mode, goalie, distance, score, goals, shots) VALUES (1, '', 'camera', 'timed', 'pro', ?, ?, 1, 2)", (d, score))
    old.commit()
    old.close()
    for _ in range(2):  # upgrading twice must be harmless
        best = Store(path).player(1, "camera")["best"]["timed"]
        assert best == [{"goalie": "pro", "spot": "slot", "score": 700}, {"goalie": "pro", "spot": "front", "score": 500}]


def test_custom_difficulties_have_their_own_records(store):
    p = store.add("Ann")
    for goalie, score in [("custom-70-1-1-3-50", 900), ("custom-75-1-1-3-50", 400), ("beginner", 300)]:
        store.add_round(p, {**SETUP, "goalie": goalie, "mode": "timed", "score": score, "goals": 2, "shots": 5})
    assert {b["goalie"]: b["score"] for b in store.player(p, "camera")["best"]["timed"]} == {
        "custom-70-1-1-3-50": 900, "custom-75-1-1-3-50": 400, "beginner": 300}
    for bad in ("custom", "custom-70-1-1-3-50-11", "custom-70-0-1-3-50", "custom-70-1-1-3-50x", "", None, 3):
        with pytest.raises(Invalid):
            store.add_round(p, {**SETUP, "goalie": bad, "mode": "timed", "score": 1, "goals": 1, "shots": 1})


def test_history_is_one_players_shots_in_order(store):
    a, b = store.add("Ann"), store.add("Ben")
    shoot(store, a, "goal", 50)
    shoot(store, a, "save", 60, part="glove", mode="target")
    shoot(store, a, "goal", 99, source="mouse")
    shoot(store, b, "goal", 40)
    assert [(s["mph"], s["result"], s["part"], s["mode"]) for s in store.history(a, "camera")] == [(50, "goal", "", "free"), (60, "save", "glove", "target")]
    assert [s["mph"] for s in store.history(a, "camera", limit=1)] == [60]
    with pytest.raises(Invalid):
        store.history(99, "camera")


def test_target_rounds_keep_their_own_best(store):
    p = store.add("Ann")
    store.add_round(p, {**SETUP, "mode": "target", "score": 650, "goals": 2, "shots": 10})
    best = store.player(p, "camera")["best"]
    assert best["target"][0]["score"] == 650 and best["timed"] == []


def test_release_times_and_matches_are_kept(store):
    p = store.add("Ann")
    shoot(store, p, "goal", mode="quick", release=0.62)
    shoot(store, p, "save")
    assert [s["release"] for s in store.history(p, "camera")] == [0.62, None]
    for won in (1, 0, 1):
        store.add_round(p, {**SETUP, "mode": "match", "score": won, "goals": 2, "shots": 5})
    store.add_round(p, {**SETUP, "mode": "plan", "score": 14, "goals": 6, "shots": 25})
    who = store.player(p, "camera")
    assert (who["matches"], who["won"]) == (3, 2) and "match" not in who["best"]
    assert [(r["score"], r["shots"]) for r in store.rounds(p, "camera", "plan")] == [(14, 25)]


def test_older_databases_gain_the_release_column(tmp_path):
    db = tmp_path / "old.db"
    s = Store(db)
    p = s.add("Ann")
    shoot(s, p, "goal")
    with s.db:
        s.db.execute("ALTER TABLE shots DROP COLUMN release")
    s.db.close()
    s = Store(db)
    shoot(s, p, "goal", mode="quick", release=0.5)
    assert [q["release"] for q in s.history(p, "camera")] == [None, 0.5]


def play(store, winner, loser, score=(3, 1), **kw):
    for me, other, won, goals, against in ((winner, loser, 1, *score), (loser, winner, 0, *score[::-1])):
        store.add_round(me, {**SETUP, "mode": "match", "score": won, "goals": goals, "shots": 5, "opponent": other, "against": against, "game": "duel", **kw})


def test_record_against_one_opponent(store):
    a, b, c = (store.add(n) for n in ("Ann", "Ben", "Cam"))
    play(store, a, b)
    play(store, b, a, (4, 2))
    play(store, a, c)
    play(store, a, b, source="mouse")
    games = store.versus(a, b, "camera")
    assert [(g["won"], g["goals"], g["against"], g["game"]) for g in games] == [(True, 3, 1, "duel"), (False, 2, 4, "duel")]
    assert [g["won"] for g in store.versus(b, a, "camera")] == [False, True]
    assert store.player(a, "camera")["matches"] == 3


def test_a_new_player_never_inherits_an_old_rivalry(store):
    a, b = store.add("Ann"), store.add("Ben")
    play(store, a, b)
    store.remove(b)
    new = store.add("Cam")  # sqlite may give out the same id again
    assert store.versus(a, new, "camera") == []
    assert store.player(a, "camera")["matches"] == 1


@pytest.mark.parametrize("bad", [{"opponent": 1}, {"opponent": 99}, {"mode": "timed"}, {"game": "chess"}, {"against": None}])
def test_bad_opponents_are_refused(store, bad):
    a, b = store.add("Ann"), store.add("Ben")
    with pytest.raises(Invalid):
        store.add_round(a, {**SETUP, "mode": "match", "score": 1, "goals": 1, "shots": 5, "opponent": b, "against": 0, "game": "duel", **bad})


def test_avatars(store):
    p, look = store.add("Ann"), {"number": 29, "face": 4, "skin": 3, "visor": "gold"}
    assert store.player(p, "camera")["look"] is None
    store.set_look(p, {**look, "extra": "ignored"})
    assert store.player(p, "camera")["look"] == look
    for bad in ({"number": 100}, {"visor": "pink"}, {"skin": None}, {"face": 5}):
        with pytest.raises(Invalid):
            store.set_look(p, {**look, **bad})


def test_older_databases_gain_the_new_columns(tmp_path):
    import sqlite3
    path = tmp_path / "old.db"
    db = sqlite3.connect(path)
    db.executescript("""CREATE TABLE players (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, created TEXT NOT NULL);
        INSERT INTO players VALUES (1, 'Ann', ''), (2, 'Ben', '');""")
    db.close()
    store = Store(path)
    play(store, 1, 2)
    assert len(store.versus(1, 2, "camera")) == 1 and store.player(1, "camera")["look"] is None
    store.db.close()


@pytest.fixture
def team(tmp_path, monkeypatch):
    import cv2
    import numpy as np
    from snapshot import roster
    monkeypatch.setattr(roster, "FOLDER", tmp_path / "roster")
    pictures = tmp_path / "pictures"
    pictures.mkdir()
    for name in ("ann-lee", "old-timer", "nobody"):
        (pictures / f"{name}.png").write_bytes(cv2.imencode(".png", np.zeros((8, 8, 3), np.uint8))[1].tobytes())
    site = [{"name": "Ann Lee", "number": 7}, {"name": "Ben Ray", "number": 4}, {"name": "Old Timer", "number": 11, "retired": True}, {"name": "Long Gone", "number": 1, "retired": True}]
    assert roster.build(site, pictures)[1] == ["nobody"]
    return roster


def test_the_roster_is_active_players_and_anyone_pictured(team):
    assert [(p["slug"], bool(p["picture"])) for p in team.load()] == [("ben-ray", False), ("ann-lee", True), ("old-timer", True)]


def test_joining_from_the_roster(store, team):
    a = store.join("ann-lee")
    assert store.join("ann-lee") == a and store.player(a, "camera")["name"] == "Ann Lee"
    ben = store.add("Ben")
    shoot(store, ben, "goal")
    assert store.join("ben-ray", ben) == ben  # the same person, so the records carry over
    p = store.player(ben, "camera")
    assert (p["name"], p["roster"], p["shots"]) == ("Ben Ray", "ben-ray", 1)
    for key, same in (("nobody", None), (None, None), ("old-timer", a), ("old-timer", 99)):
        with pytest.raises(Invalid):
            store.join(key, same)
    assert len(store.players("camera")) == 2


def test_a_shot_can_be_removed_or_given_to_someone_else(store):
    a, b = store.add("Ann"), store.add("Ben")
    shoot(store, a, "goal", 50)
    row = {"source": "camera", "mode": "free", "goalie": "college", "distance": 18, "spot": "front", "x": 0, "y": 1, "result": "goal", "part": ""}
    wrong = store.add_shot(a, {**row, "mph": 99})
    store.move_shot(wrong, b)
    assert store.player(a, "camera")["hardest"] == 50 and store.player(b, "camera")["hardest"] == 99
    for who in (999, "1", None, True):
        with pytest.raises(Invalid):
            store.move_shot(wrong, who)
    store.remove_shot(wrong)
    assert store.player(b, "camera")["shots"] == 0 and store.player(a, "camera")["shots"] == 1
    for again in (lambda: store.remove_shot(wrong), lambda: store.move_shot(wrong, a)):
        with pytest.raises(Invalid):
            again()


def test_backups(tmp_path):
    path = tmp_path / "snapshot.db"
    assert players.backup(path) is None  # nothing to copy yet
    s = Store(path)
    s.add("Ann")
    first = players.backup(path)
    copy = Store(first)
    assert [p["name"] for p in copy.players("camera")] == ["Ann"]
    copy.db.close()
    assert players.backup(path) is None  # nothing new
    folder = tmp_path / "backups"
    for i in range(12):
        (folder / f"snapshot-2020-01-{i + 1:02}-000000.db").write_bytes(b"old")
    os.utime(first, (1, 1))
    first.replace(folder / "snapshot-2020-02-01-000000.db")
    s.add("Ben")
    newest = players.backup(path)
    kept = sorted(folder.glob("*"))
    assert len(kept) == 10 and kept[-1] == newest and kept[0].name == "snapshot-2020-01-05-000000.db"
    s.db.close()
    path.write_bytes(b"not a database, " * 500)
    os.utime(path, (4e9, 4e9))
    with pytest.raises(sqlite3.DatabaseError):
        players.backup(path)
    assert sorted(folder.glob("*")) == kept  # the good copies are all still there
