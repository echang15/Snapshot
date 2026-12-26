"""Players, their shots and their records, in data/snapshot.db."""
import csv
import io
import json
import re
import sqlite3
from datetime import datetime, timezone
from itertools import groupby

from . import roster
from .config import ROOT

DB = ROOT / "data" / "snapshot.db"
KEEP = 10  # backups
SCHEMA = """
CREATE TABLE IF NOT EXISTS players (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shots (
  id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, time TEXT NOT NULL,
  source TEXT NOT NULL, mode TEXT NOT NULL, goalie TEXT NOT NULL, distance INTEGER NOT NULL, spot TEXT NOT NULL,
  x REAL NOT NULL, y REAL NOT NULL, mph REAL, result TEXT NOT NULL, part TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rounds (
  id INTEGER PRIMARY KEY, player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE, time TEXT NOT NULL,
  source TEXT NOT NULL, mode TEXT NOT NULL, goalie TEXT NOT NULL, distance INTEGER NOT NULL, spot TEXT NOT NULL,
  score INTEGER NOT NULL, goals INTEGER NOT NULL, shots INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS shots_by_player ON shots(player_id, source);
CREATE INDEX IF NOT EXISTS rounds_by_player ON rounds(player_id, source);
"""
# Mouse and demo shots are kept apart from real ones, so they can never set a real record.
SOURCES = {"camera", "mouse", "synthetic", "replay"}
MODES, RESULTS = {"free", "timed", "shootout", "rush", "target", "quick", "plan", "match",
                  "oneTimer", "rebound", "corners", "ladder", "skate"}, {"goal", "save", "post", "miss"}
GAMES = {"duel", "horse"}  # head-to-head games, see game/match.js
VISORS = {"clear", "smoke", "gold", "none"}  # avatars, see game/profile.js
SCORED = ("timed", "shootout", "rush", "target", "quick")  # modes that end with a score; free shoot counts goal streaks
# A preset, or custom-<size>-<reactions>-<quickness>-<positioning>-<skating speed>, then -<patience> if it differs from positioning. See DIALS in game/sim.js.
GOALIE = re.compile(r"beginner|kids|youth|junior|college|pro|custom-(\d{2,3})(-([1-9]|10)){3}-(\d{2,3})(-([1-9]|10))?")
SPOTS = {"front", "frontDown", "slot", "highSlot", "leftCircle", "rightCircle", "leftPoint", "rightPoint", "rush", "oneTimer", "skate"}
# Early versions stored only a distance, always straight out from the net.
OLD_SPOTS = "CASE distance WHEN 25 THEN 'slot' WHEN 35 THEN 'highSlot' ELSE 'front' END"


class Invalid(ValueError):
    """The request can't be saved; the message is shown to the user."""


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def backup(path=DB, keep=KEEP):
    """Copies the records to data/backups, unless nothing has changed since the last copy, and keeps the latest few.
    Returns the new copy's path, or None. A damaged file is never copied, so it can't push out the good ones."""
    folder = path.parent / "backups"
    if not path.exists():
        return None
    old = sorted(folder.glob("snapshot-*.db"))
    if old and old[-1].stat().st_mtime >= path.stat().st_mtime:
        return None
    folder.mkdir(exist_ok=True)
    new, part = folder / f"snapshot-{datetime.now():%Y-%m-%d-%H%M%S}.db", folder / "unfinished.tmp"
    part.unlink(missing_ok=True)
    source = sqlite3.connect(path)
    try:
        if source.execute("PRAGMA quick_check").fetchone()[0] != "ok":
            raise sqlite3.DatabaseError("the records file is damaged")
        copy = sqlite3.connect(part)
        try:
            source.backup(copy)
        finally:
            copy.close()
    finally:
        source.close()
    part.replace(new)
    for extra in [p for p in old if p != new][:max(0, len(old) + 1 - keep)]:
        extra.unlink()
    return new


def number(d, key, low, high, optional=False):
    v = d.get(key)
    if v is None and optional:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not low <= v <= high:
        raise Invalid(f"Bad {key}")
    return v


def choice(d, key, allowed):
    if d.get(key) not in allowed:
        raise Invalid(f"Bad {key}")
    return d[key]


class Store:
    def __init__(self, path=DB):
        if path != ":memory:":
            path.parent.mkdir(exist_ok=True)
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys = ON")
        self.db.executescript(SCHEMA)
        with self.db:
            for table in ("shots", "rounds"):
                if "spot" not in [c["name"] for c in self.db.execute(f"PRAGMA table_info({table})")]:
                    self.db.execute(f"ALTER TABLE {table} ADD COLUMN spot TEXT NOT NULL DEFAULT 'front'")
                    self.db.execute(f"UPDATE {table} SET spot = {OLD_SPOTS}")
            if "release" not in [c["name"] for c in self.db.execute("PRAGMA table_info(shots)")]:
                self.db.execute("ALTER TABLE shots ADD COLUMN release REAL")  # seconds from the signal, in quick release

            if "look" not in [c["name"] for c in self.db.execute("PRAGMA table_info(players)")]:
                self.db.execute("ALTER TABLE players ADD COLUMN look TEXT")  # their avatar, as JSON
            if "roster" not in [c["name"] for c in self.db.execute("PRAGMA table_info(players)")]:
                self.db.execute("ALTER TABLE players ADD COLUMN roster TEXT")  # who they are on the team's roster, see roster.py
                self.db.execute("CREATE UNIQUE INDEX players_by_roster ON players(roster)")
            if "opponent" not in [c["name"] for c in self.db.execute("PRAGMA table_info(rounds)")]:
                # For matches between two players: the other one, their goals and which game it was.
                self.db.execute("ALTER TABLE rounds ADD COLUMN opponent INTEGER REFERENCES players(id) ON DELETE SET NULL")
                self.db.execute("ALTER TABLE rounds ADD COLUMN against INTEGER")
                self.db.execute("ALTER TABLE rounds ADD COLUMN game TEXT")

    def _name(self, name):
        name = " ".join(name.split()) if isinstance(name, str) else ""
        if not 1 <= len(name) <= 20:
            raise Invalid("Names need 1 to 20 characters")
        return name

    def add(self, name):
        name = self._name(name)
        try:
            with self.db:
                return self.db.execute("INSERT INTO players (name, created) VALUES (?, ?)", (name, now())).lastrowid
        except sqlite3.IntegrityError:
            raise Invalid(f"There is already a player called {name}") from None

    def join(self, key, same_as=None):
        """The player for someone on the team's roster, made the first time. same_as: a player already here who is that person,
        and keeps their records."""
        who = roster.find(key) if isinstance(key, str) else None
        if not who:
            raise Invalid("That player isn't on the roster")
        known = self.db.execute("SELECT id FROM players WHERE roster = ?", (key,)).fetchone()
        if known:
            return known["id"]
        if same_as is None:
            same = self.db.execute("SELECT id FROM players WHERE name = ? AND roster IS NULL", (who["name"],)).fetchone()
            same_as = same["id"] if same else self.add(who["name"])
        with self.db:
            changed = self.db.execute("UPDATE players SET roster = ? WHERE id = ? AND roster IS NULL", (key, same_as)).rowcount
        if not changed:
            raise Invalid("That player can't be linked to the roster")
        self.rename(same_as, who["name"])
        return same_as

    def rename(self, player_id, name):
        name = self._name(name)
        try:
            with self.db:
                self.db.execute("UPDATE players SET name = ? WHERE id = ?", (name, player_id))
        except sqlite3.IntegrityError:
            raise Invalid(f"There is already a player called {name}") from None

    def set_look(self, player_id, look):
        if not isinstance(look, dict):
            raise Invalid("Bad look")
        clean = {k: int(number(look, k, 0, top)) for k, top in (("number", 99), ("face", 4), ("skin", 4))}
        clean["visor"] = choice(look, "visor", VISORS)
        with self.db:
            self.db.execute("UPDATE players SET look = ? WHERE id = ?", (json.dumps(clean), player_id))

    def remove(self, player_id):
        with self.db:
            self.db.execute("DELETE FROM players WHERE id = ?", (player_id,))

    def _insert(self, table, player_id, d, extra):
        if not isinstance(d.get("goalie"), str) or not GOALIE.fullmatch(d["goalie"]):
            raise Invalid("Bad goalie")
        row = {"player_id": player_id, "time": now(), "source": choice(d, "source", SOURCES), "mode": choice(d, "mode", MODES),
               "goalie": d["goalie"], "distance": int(number(d, "distance", 1, 200)),
               "spot": choice(d, "spot", SPOTS), **extra}
        try:
            with self.db:
                return self.db.execute(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({', '.join('?' * len(row))})", list(row.values())).lastrowid
        except sqlite3.IntegrityError:
            raise Invalid("That player no longer exists") from None

    def add_shot(self, player_id, d):
        """Returns the shot's id, for move_shot and remove_shot."""
        part = d.get("part") or ""
        if not isinstance(part, str) or len(part) > 20:
            raise Invalid("Bad part")
        return self._insert("shots", player_id, d, {
            "x": number(d, "x", -50, 50), "y": number(d, "y", -50, 50), "mph": number(d, "mph", 0, 150, optional=True),
            "result": choice(d, "result", RESULTS), "part": part,
            "release": number(d, "release", 0, 10, optional=True)})

    def move_shot(self, shot_id, player_id):
        """Gives a shot to the player who really took it."""
        if type(player_id) is not int:
            raise Invalid("Bad player")
        try:
            with self.db:
                changed = self.db.execute("UPDATE shots SET player_id = ? WHERE id = ?", (player_id, shot_id)).rowcount
        except sqlite3.IntegrityError:
            raise Invalid("That player no longer exists") from None
        if not changed:
            raise Invalid("That shot is no longer saved")

    def remove_shot(self, shot_id):
        with self.db:
            if not self.db.execute("DELETE FROM shots WHERE id = ?", (shot_id,)).rowcount:
                raise Invalid("That shot is no longer saved")

    def add_round(self, player_id, d):
        extra = {k: int(number(d, k, 0, 1e6)) for k in ("score", "goals", "shots")}
        if d.get("opponent") is not None:
            extra |= {"opponent": int(number(d, "opponent", 1, 2**53)), "against": int(number(d, "against", 0, 1e6)), "game": choice(d, "game", GAMES)}
            if extra["opponent"] == player_id or d.get("mode") != "match":
                raise Invalid("Bad opponent")
        self._insert("rounds", player_id, d, extra)

    def versus(self, player_id, other_id, source):
        """Their matches against one other player, oldest first."""
        self.player(player_id, source)
        self.player(other_id, source)
        rows = self.db.execute("SELECT time, game, score, goals, against FROM rounds WHERE player_id = ? AND opponent = ? AND source = ? "
                               "AND mode = 'match' ORDER BY id", (player_id, other_id, source)).fetchall()
        return [{"time": r["time"], "game": r["game"], "won": r["score"] > 0, "goals": r["goals"], "against": r["against"]} for r in rows]

    def players(self, source):
        """Every player with their records from one kind of input."""
        return [self._records(p, source) for p in self.db.execute("SELECT id, name, look, roster FROM players ORDER BY name COLLATE NOCASE")]

    def player(self, player_id, source):
        p = self.db.execute("SELECT id, name, look, roster FROM players WHERE id = ?", (player_id,)).fetchone()
        if not p:
            raise Invalid("That player no longer exists")
        return self._records(p, source)

    def _records(self, p, source):
        shots = self.db.execute("SELECT mode, goalie, spot, mph, result FROM shots WHERE player_id = ? AND source = ? ORDER BY id",
                                (p["id"], source)).fetchall()
        rounds = self.db.execute("SELECT mode, goalie, spot, MAX(score) AS score FROM rounds WHERE player_id = ? AND source = ? "
                                 "GROUP BY mode, goalie, spot ORDER BY score DESC", (p["id"], source)).fetchall()
        streaks = {}
        # Consecutive free-shoot goals against the same goalie from the same spot.
        for (goalie, spot, result), run in groupby((s for s in shots if s["mode"] == "free"),
                                                       lambda s: (s["goalie"], s["spot"], s["result"])):
            if result == "goal":
                key = goalie, spot
                streaks[key] = max(streaks.get(key, 0), sum(1 for _ in run))
        free = [{"goalie": g, "spot": p_, "score": n} for (g, p_), n in sorted(streaks.items(), key=lambda kv: -kv[1])]
        played = self.db.execute("SELECT COUNT(*) AS n, COALESCE(SUM(score > 0), 0) AS won FROM rounds WHERE player_id = ? AND source = ? AND mode = 'match'",
                                 (p["id"], source)).fetchone()
        return {"matches": played["n"], "won": played["won"], "id": p["id"], "name": p["name"], "look": json.loads(p["look"]) if p["look"] else None, "roster": p["roster"], "shots": len(shots),
                "onnet": sum(s["result"] in ("goal", "save") for s in shots), "goals": sum(s["result"] == "goal" for s in shots),
                "hardest": max((s["mph"] for s in shots if s["mph"] is not None), default=None),
                "best": {"free": free, **{m: [{k: r[k] for k in ("goalie", "spot", "score")} for r in rounds if r["mode"] == m] for m in SCORED}}}

    def history(self, player_id, source, limit=5000):
        """Their latest shots, oldest first, for the shooting report."""
        self.player(player_id, source)
        rows = self.db.execute("SELECT time, mode, goalie, spot, x, y, mph, result, part, release FROM shots WHERE player_id = ? AND source = ? "
                               "ORDER BY id DESC LIMIT ?", (player_id, source, limit)).fetchall()
        return [dict(r) for r in reversed(rows)]

    def rounds(self, player_id, source, mode, limit=1000):
        """Their finished rounds of one kind, oldest first."""
        self.player(player_id, source)
        rows = self.db.execute("SELECT time, goalie, spot, score, goals, shots FROM rounds WHERE player_id = ? AND source = ? AND mode = ? "
                               "ORDER BY id DESC LIMIT ?", (player_id, source, mode, limit)).fetchall()
        return [dict(r) for r in reversed(rows)]

    def export_csv(self):
        cols = ["time", "player", "source", "mode", "goalie", "spot", "distance_ft", "x_m", "y_m", "mph", "result", "part", "release_s"]
        out = io.StringIO()
        w = csv.writer(out)
        w.writerow(cols)
        for r in self.db.execute("SELECT s.time, p.name, source, mode, goalie, spot, distance, x, y, mph, result, part, release "
                                 "FROM shots s JOIN players p ON p.id = s.player_id ORDER BY s.id"):
            row = list(r)
            if row[1][0] in "=+-@":  # keep spreadsheets from running a name as a formula
                row[1] = "'" + row[1]
            w.writerow(row)
        return out.getvalue()
