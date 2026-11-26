"""SQLite storage for submissions, AI proposals and lecturer decisions.

Everything the assessment later needs as the app side's own records (C evidence)
is kept here: which model version proposed what, what the lecturer decided,
whether they changed it, and when.
"""
from __future__ import annotations

import json
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  receipt TEXT UNIQUE NOT NULL,
  code TEXT NOT NULL,                        -- submission code the student was given; no name, no student ID
  course TEXT NOT NULL,
  case_type TEXT NOT NULL,
  created_at REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',   -- submitted | read | proposed | graded
  transcript TEXT,
  transcript_source TEXT,                     -- manual | <reader name>
  parts_json TEXT,                            -- checked text per part P1..P8
  released INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  idx INTEGER NOT NULL,
  stored_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  created_at REAL NOT NULL,
  grader_key TEXT,
  grader_name TEXT,
  grader_version TEXT,
  grader_kind TEXT,
  result_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  proposal_id INTEGER,
  part TEXT NOT NULL,
  ai_level INTEGER,
  final_level INTEGER NOT NULL,
  changed INTEGER NOT NULL,
  comment TEXT,
  lecturer TEXT NOT NULL,
  decided_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at REAL NOT NULL,
  actor TEXT NOT NULL,
  submission_id TEXT,
  action TEXT NOT NULL,
  detail TEXT
);
"""


class DB:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.conn() as c:
            c.executescript(SCHEMA)

    @contextmanager
    def conn(self):
        c = sqlite3.connect(self.path)
        c.row_factory = sqlite3.Row
        try:
            yield c
            c.commit()
        finally:
            c.close()

    def log(self, actor: str, action: str, submission_id: str | None = None, detail: dict | str | None = None):
        if isinstance(detail, dict):
            detail = json.dumps(detail, ensure_ascii=False)
        with self.conn() as c:
            c.execute("INSERT INTO events(at, actor, submission_id, action, detail) VALUES (?,?,?,?,?)",
                      (time.time(), actor, submission_id, action, detail))

    # ---- submissions
    def add_submission(self, sid, receipt, code, course, case_type, pages):
        with self.conn() as c:
            c.execute("INSERT INTO submissions(id, receipt, code, course, case_type, created_at) VALUES (?,?,?,?,?,?)",
                      (sid, receipt, code, course, case_type, time.time()))
            for i, (name, ctype, size) in enumerate(pages):
                c.execute("INSERT INTO pages(submission_id, idx, stored_name, content_type, size_bytes) VALUES (?,?,?,?,?)",
                          (sid, i, name, ctype, size))

    def submission(self, sid):
        with self.conn() as c:
            return c.execute("SELECT * FROM submissions WHERE id=?", (sid,)).fetchone()

    def by_receipt(self, receipt):
        with self.conn() as c:
            return c.execute("SELECT * FROM submissions WHERE receipt=?", (receipt,)).fetchone()

    def by_code(self, code):
        with self.conn() as c:
            return c.execute("SELECT * FROM submissions WHERE code=? ORDER BY created_at", (code,)).fetchall()

    def submissions(self):
        with self.conn() as c:
            return c.execute("SELECT * FROM submissions ORDER BY created_at DESC").fetchall()

    def pages(self, sid):
        with self.conn() as c:
            return c.execute("SELECT * FROM pages WHERE submission_id=? ORDER BY idx", (sid,)).fetchall()

    def set_transcript(self, sid, text, source, parts):
        with self.conn() as c:
            c.execute("UPDATE submissions SET transcript=?, transcript_source=?, parts_json=?, status=CASE WHEN status='submitted' THEN 'read' ELSE status END WHERE id=?",
                      (text, source, json.dumps(parts, ensure_ascii=False), sid))

    def set_parts(self, sid, parts):
        with self.conn() as c:
            c.execute("UPDATE submissions SET parts_json=? WHERE id=?", (json.dumps(parts, ensure_ascii=False), sid))

    def get_setting(self, key, default=None):
        with self.conn() as c:
            r = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        return r["value"] if r else default

    def set_setting(self, key, value):
        with self.conn() as c:
            c.execute("INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))

    def set_status(self, sid, status):
        with self.conn() as c:
            c.execute("UPDATE submissions SET status=? WHERE id=?", (status, sid))

    def set_released(self, sid, released: bool):
        with self.conn() as c:
            c.execute("UPDATE submissions SET released=? WHERE id=?", (1 if released else 0, sid))

    # ---- proposals and decisions
    def add_proposal(self, sid, key, result: dict) -> int:
        g = result.get("grader", {})
        with self.conn() as c:
            cur = c.execute("INSERT INTO proposals(submission_id, created_at, grader_key, grader_name, grader_version, grader_kind, result_json) VALUES (?,?,?,?,?,?,?)",
                            (sid, time.time(), key, g.get("name"), g.get("version"), g.get("kind"), json.dumps(result, ensure_ascii=False)))
            c.execute("UPDATE submissions SET status='proposed' WHERE id=? AND status!='graded'", (sid,))
            return cur.lastrowid

    def latest_proposal(self, sid):
        with self.conn() as c:
            row = c.execute("SELECT * FROM proposals WHERE submission_id=? ORDER BY id DESC LIMIT 1", (sid,)).fetchone()
        if not row:
            return None, None
        res = json.loads(row["result_json"])
        res["_key"] = row["grader_key"]
        return row["id"], res

    def save_decisions(self, sid, proposal_id, rows, lecturer):
        now = time.time()
        with self.conn() as c:
            for part, ai_level, final_level, comment in rows:
                changed = int(ai_level is not None and ai_level != final_level)
                c.execute("INSERT INTO decisions(submission_id, proposal_id, part, ai_level, final_level, changed, comment, lecturer, decided_at) "
                          "VALUES (?,?,?,?,?,?,?,?,?)", (sid, proposal_id, part, ai_level, final_level, changed, comment, lecturer, now))
            c.execute("UPDATE submissions SET status='graded' WHERE id=?", (sid,))

    def final_decisions(self, sid):
        """The latest decision per part."""
        with self.conn() as c:
            rows = c.execute("SELECT * FROM decisions WHERE submission_id=? ORDER BY id", (sid,)).fetchall()
        out = {}
        for r in rows:
            out[r["part"]] = r
        return out

    def all_decisions(self):
        with self.conn() as c:
            return c.execute("SELECT d.*, s.code, s.receipt, s.case_type, p.grader_name, p.grader_version FROM decisions d "
                             "JOIN submissions s ON s.id=d.submission_id LEFT JOIN proposals p ON p.id=d.proposal_id ORDER BY d.id").fetchall()

    def change_rate(self):
        with self.conn() as c:
            r = c.execute("SELECT COUNT(*) n, SUM(changed) ch FROM decisions WHERE ai_level IS NOT NULL").fetchone()
        n = r["n"] or 0
        return n, (r["ch"] or 0) / n if n else None
