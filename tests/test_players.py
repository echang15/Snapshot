import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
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
    for bad in ("custom", "custom-70-0-1-3-50", "custom-70-1-1-3-50x", "", None, 3):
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
