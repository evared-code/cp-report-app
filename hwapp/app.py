"""Homework app for Emergency Medicine 326501: students upload handwritten
case reports under a submission code; staff read them, check the split into
rubric parts, ask a grader for a proposal and decide every level themselves.

Graders are separate services (see ../../contracts/grader-api.md). The app never
imports a grader's code, so the rule-based grader, an ML grader or an
LLM-assisted grader can be swapped by configuration.

    GRADERS="rule_based=http://127.0.0.1:8001" \
    HW_STAFF="coord:pw:coordinator,dr.a:pw:lecturer,ta1:pw:ta" \
    uvicorn hwapp.app:app --host 0.0.0.0 --port 8080

Settings:
    HW_DATA_DIR      uploads and database (default ./hwdata)
    HW_STAFF         user:password:role (role = coordinator | lecturer | ta). Temporary:
                     to be replaced by Google sign-in through Supabase Auth.
    GRADERS          key=url,... graders the coordinator can choose from
    HW_READER, HW_READER_URL, HW_READER_MODEL, HW_READER_KEY   handwriting reader (readers.py)
"""
from __future__ import annotations

import csv
import datetime
import html
import io
import json
import os
import re
import secrets
import uuid
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse, StreamingResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials

from .db import DB
from .graders import GraderClient, GraderError, registry_from_env
from .readers import ReaderNotConfigured, make_reader
from .rubric import ALL_PARTS, CASE_TYPES, LEVEL_NAMES, LEVELS, PARTS, TITLES, WEIGHTS, split_report, total

COURSE = "326501 Emergency Medicine"
MAX_FILES, MAX_BYTES = 10, 15 * 1024 * 1024
CODE_RE = re.compile(r"^[A-Z0-9-]{4,20}$")
CAN = {"ta": {"text", "ask"}, "lecturer": {"text", "ask", "grade", "release"},
       "coordinator": {"text", "ask", "grade", "release", "settings", "export"}}


def _sniff(data: bytes):
    if data.startswith(b"%PDF"):
        return "application/pdf", ".pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", ".jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", ".webp"
    return None


def create_app(data_dir: str | None = None, graders: dict[str, GraderClient] | None = None) -> FastAPI:
    data = Path(data_dir or os.environ.get("HW_DATA_DIR", "hwdata")).resolve()
    uploads = data / "uploads"
    uploads.mkdir(parents=True, exist_ok=True)
    db = DB(data / "hw.sqlite3")
    reg = graders if graders is not None else registry_from_env()
    reader = make_reader(os.environ.get("HW_READER", "manual"), os.environ.get("HW_READER_URL", ""),
                         os.environ.get("HW_READER_MODEL", ""), os.environ.get("HW_READER_KEY"))
    active = lambda: (db.get_setting("grader", next(iter(reg), "off")) if reg else "off")

    app = FastAPI(title="326501 report submission and grading", docs_url=None, redoc_url=None)
    basic = HTTPBasic()

    def staff(cred: HTTPBasicCredentials = Depends(basic)) -> dict:
        for item in os.environ.get("HW_STAFF", "").split(","):
            bits = item.split(":")
            if len(bits) >= 2 and bits[0] == cred.username and secrets.compare_digest(bits[1].encode(), cred.password.encode()):
                role = bits[2] if len(bits) > 2 and bits[2] in CAN else "lecturer"
                return {"name": bits[0], "role": role}
        raise HTTPException(401, "Staff sign-in required", headers={"WWW-Authenticate": "Basic"})

    def need(user, perm):
        if perm not in CAN[user["role"]]:
            raise HTTPException(403, f"Your role ({user['role']}) cannot do this.")

    # ------------------------------------------------------------ students
    @app.get("/", response_class=HTMLResponse)
    def upload_form():
        opts = "".join(f'<option value="{k}">{v}</option>' for k, v in CASE_TYPES.items())
        return page("Submit your case report", f"""
<p class="muted">{COURSE}. English only. Upload photos or a PDF of your handwritten report, in page order.</p>
<form method="post" action="/submit" enctype="multipart/form-data" class="card narrow">
  <label>Your submission code<input name="code" required pattern="[A-Za-z0-9-]{{4,20}}" placeholder="the code the course gave you" autocomplete="off"></label>
  <p class="muted">Not your name or student ID. Use the same code for every report.</p>
  <label>Case<select name="case_type">{opts}</select></label>
  <label>Report pages (JPG, PNG, WEBP or PDF; up to {MAX_FILES} files, {MAX_BYTES // 1024 // 1024} MB each)
    <input type="file" name="files" multiple required accept=".jpg,.jpeg,.png,.webp,.pdf"></label>
  <p class="note">Do not write the patient's name or hospital number (HN) on the report.</p>
  <label class="check"><input type="checkbox" name="ack" value="1" required>
    I understand that a grading model may propose levels for my report, and that a lecturer decides every level.</label>
  <button>Submit</button>
</form>""")

    @app.post("/submit", response_class=HTMLResponse)
    async def submit(code: str = Form(...), case_type: str = Form(...), ack: str = Form(None), files: list[UploadFile] = File(...)):
        code = code.strip().upper()
        if not ack:
            raise HTTPException(422, "Please confirm that you understand how the report is graded.")
        if not CODE_RE.match(code):
            raise HTTPException(422, "Submission code: 4 to 20 letters, digits or -.")
        if case_type not in CASE_TYPES:
            raise HTTPException(422, "Unknown case type.")
        if not files or len(files) > MAX_FILES:
            raise HTTPException(422, f"Upload 1 to {MAX_FILES} files.")
        sid = uuid.uuid4().hex
        folder = uploads / sid
        folder.mkdir()
        stored = []
        for i, f in enumerate(files):
            body = await f.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise HTTPException(413, f"File {i + 1} is larger than {MAX_BYTES // 1024 // 1024} MB.")
            kind = _sniff(body)
            if not kind:
                raise HTTPException(415, f"File {i + 1} is not a JPG, PNG, WEBP or PDF.")
            name = f"page{i + 1:02d}{kind[1]}"          # the original file name is not kept
            (folder / name).write_bytes(body)
            stored.append((name, kind[0], len(body)))
        receipt = secrets.token_hex(4).upper()
        db.add_submission(sid, receipt, code, COURSE, case_type, stored)
        db.log(f"code:{code}", "submit", sid, {"pages": len(stored)})
        return page("Report received", f"""<div class="card narrow"><p>{len(stored)} file(s) received · {CASE_TYPES[case_type]}.</p>
<p>Report number <b class="code">{receipt}</b></p><p><a href="/status?code={esc(code)}">Check status</a></p></div>""")

    @app.get("/status", response_class=HTMLResponse)
    def status(code: str = ""):
        code = code.strip().upper()
        form = f'<form method="get" class="card narrow"><label>Your submission code<input name="code" value="{esc(code)}" required></label><button>Show</button></form>'
        if not code:
            return page("Status", form)
        rows = db.by_code(code)
        if not rows:
            return page("Status", form + '<p class="warn">No submissions for this code.</p>')
        body = ""
        for s in rows:
            body += f'<div class="card"><h2>{CASE_TYPES.get(s["case_type"], s["case_type"])} · report {s["receipt"]}</h2><p class="muted">Submitted {fmt_time(s["created_at"])}</p>'
            if s["status"] == "graded" and s["released"]:
                dec = db.final_decisions(s["id"])
                lv = {p: dec[p]["final_level"] for p in ALL_PARTS if p in dec}
                trs = "".join(f'<tr><td>{p} {esc(TITLES[p])}</td><td>{LEVEL_NAMES[dec[p]["final_level"]]}</td><td>{esc(dec[p]["comment"] or "")}</td></tr>' for p in ALL_PARTS if p in dec)
                body += f'<p><b>Graded by your lecturer.</b> Total {total(lv)} / 100</p><table><tr><th>Criterion</th><th>Level</th><th>Comment</th></tr>{trs}</table>'
            else:
                body += "<p>Not graded yet.</p>"
            body += "</div>"
        return page("Status", form + body + '<p class="note">A model may propose levels; every level is decided by a lecturer. To appeal, contact the course coordinator with the report number.</p>')

    # ------------------------------------------------------------ staff
    @app.get("/staff", response_class=HTMLResponse)
    def staff_list(user: dict = Depends(staff)):
        n, rate = db.change_rate()
        rows = "".join(
            f'<tr><td><a href="/staff/s/{s["id"]}">{s["receipt"]}</a></td><td>{esc(s["code"])}</td>'
            f'<td>{CASE_TYPES.get(s["case_type"], s["case_type"])}</td><td>{fmt_time(s["created_at"])}</td>'
            f'<td><span class="st {s["status"]}">{s["status"]}</span>{" · released" if s["released"] else ""}</td></tr>' for s in db.submissions())
        stats = f"Lecturers changed {rate:.0%} of {n} AI-proposed levels." if n else "No AI-proposed levels decided yet."
        g = active()
        return page("Submissions", f"""
<p class="muted">{esc(user['name'])} · {user['role']} · grader: <b>{esc(g)}</b> · <a href="/staff/settings">{"Grader settings" if "settings" in CAN[user['role']] else "About the graders"}</a></p>
<p class="muted">{stats} {'<a href="/staff/export.csv">Download decisions (CSV)</a>' if 'export' in CAN[user['role']] else ''}</p>
<table><tr><th>Report</th><th>Code</th><th>Case</th><th>Submitted</th><th>Status</th></tr>{rows or '<tr><td colspan=5>No submissions yet.</td></tr>'}</table>""")

    @app.get("/staff/settings", response_class=HTMLResponse)
    def settings(user: dict = Depends(staff), msg: str = ""):
        cur = active()
        items = ""
        for key, cl in reg.items():
            try:
                i = cl.info()
                desc = f'{esc(i["name"])} {esc(i["version"])} · {esc(i["kind"])} · cases: {esc(", ".join(i["case_types"]))}<br><span class="muted">{esc(i.get("description", ""))}</span>'
            except GraderError as e:
                desc = f'<span class="warn">{esc(e)}</span>'
            items += f'<label class="check"><input type="radio" name="grader" value="{esc(key)}" {"checked" if key == cur else ""}><span><b>{esc(key)}</b> · {desc}</span></label>'
        items += f'<label class="check"><input type="radio" name="grader" value="off" {"checked" if cur == "off" else ""}><span><b>off</b> · no proposals; lecturers grade everything (stop button)</span></label>'
        can_set = "settings" in CAN[user["role"]]
        return page("Graders", f"""{f'<p class="ok">{esc(msg)}</p>' if msg else ''}
<form method="post" action="/staff/settings" class="card"><p class="muted">Graders are listed in GRADERS on the server. Each follows the same API, so an ML grader is added by running it and listing it.</p>
{items}{'<button>Use this grader</button>' if can_set else '<p class="muted">Only the course coordinator can change the grader.</p>'}</form>
<p><a href="/staff">← Submissions</a></p>""")

    @app.post("/staff/settings")
    async def set_grader(request: Request, user: dict = Depends(staff)):
        need(user, "settings")
        key = (await request.form()).get("grader")
        if key != "off" and key not in reg:
            raise HTTPException(422, "Unknown grader.")
        db.set_setting("grader", key)
        db.log(user["name"], "grader_set", None, {"grader": key})
        return RedirectResponse(f"/staff/settings?msg=Grader set to {key}.", 303)

    @app.get("/staff/file/{sid}/{idx}")
    def staff_file(sid: str, idx: int, user: dict = Depends(staff)):
        pg = next((p for p in db.pages(sid) if p["idx"] == idx), None)
        if not pg:
            raise HTTPException(404)
        return FileResponse(uploads / sid / pg["stored_name"], media_type=pg["content_type"])

    @app.get("/staff/s/{sid}", response_class=HTMLResponse)
    def view(sid: str, request: Request, user: dict = Depends(staff)):
        s = db.submission(sid)
        if not s:
            raise HTTPException(404)
        db.log(user["name"], "open", sid)
        role = CAN[user["role"]]
        parts = json.loads(s["parts_json"]) if s["parts_json"] else {p: "" for p in PARTS}
        pages_html = "".join(
            (f'<p><a href="/staff/file/{sid}/{p["idx"]}" target="_blank">PDF page file {p["idx"] + 1}</a></p>' if p["content_type"] == "application/pdf"
             else f'<img src="/staff/file/{sid}/{p["idx"]}" alt="Page {p["idx"] + 1}">') for p in db.pages(sid))
        g = active()
        pid, prop = db.latest_proposal(sid)
        if prop and prop.get("_key") != g:
            note = f'Proposal made with {esc(prop["grader"]["name"])}; the grader is now {esc(g)}. Ask again for a new proposal.'
        else:
            note = ""
        if g == "off":
            prop = None
        dec = db.final_decisions(sid)
        rows = ""
        for p in ALL_PARTS:
            pr = prop["parts"].get(p) if prop else None
            ai = pr["level"] if pr else None
            if pr and ai is not None:
                fd = "".join(f'<li>{esc(f.get("severity", ""))}: {esc(f.get("message", ""))}</li>' for f in pr.get("findings", [])[:4])
                conf = f' · confidence {pr["confidence"]:.0%}' if pr.get("confidence") is not None else ""
                cell = f'<b>{ai} · {LEVEL_NAMES[ai]}</b>{conf}<br><span class="muted">{esc(pr["basis"])}</span>' + (f'<ul class="finds">{fd}</ul>' if fd else "")
            elif pr:
                cell = f'<span class="muted">{esc(pr["basis"])}</span>'
            else:
                cell = '<span class="muted">Lecturer only</span>' if p == "P9" else '<span class="muted">—</span>'
            cur = dec[p]["final_level"] if p in dec else None
            dis = "" if "grade" in role else "disabled"
            opts = f'<option value="" disabled {"selected" if cur is None else ""}>choose</option>' + "".join(
                f'<option value="{l}" {"selected" if cur == l else ""}>{l} · {LEVEL_NAMES[l]}</option>' for l in LEVELS)
            rows += (f'<tr><td>{p} {esc(TITLES[p])}<br><span class="muted">weight {WEIGHTS[p]}</span></td><td>{cell}</td>'
                     f'<td><select name="level_{p}" required {dis}>{opts}</select><input name="comment_{p}" {dis} value="{esc(dec[p]["comment"] or "") if p in dec else ""}" placeholder="comment for the student"></td></tr>')
        part_boxes = "".join(f'<details {"open" if not parts.get(p) else ""}><summary>{p} {esc(TITLES[p])}</summary><textarea name="{p}" rows="4">{esc(parts.get(p, ""))}</textarea></details>' for p in PARTS)
        read_btn = (f'<button formaction="/staff/s/{sid}/read" formnovalidate>Read handwriting ({esc(reader.name)})</button>' if reader.automatic
                    else '<span class="muted">No handwriting reader connected: type or paste the text.</span>')
        ask = (f'<form method="post" action="/staff/s/{sid}/propose"><button {"" if s["transcript"] and "ask" in role else "disabled"}>Ask the grader for a proposal</button></form>'
               f'<p class="muted">Grader now: {esc(g)}. {note}</p>') if g != "off" else '<p class="warn">Grader is off. Grade every criterion yourself.</p>'
        msg = request.query_params.get("msg", "")
        return page(f"Report {s['receipt']}", f"""{f'<p class="ok">{esc(msg)}</p>' if msg else ''}
<p class="muted">Code {esc(s["code"])} · {CASE_TYPES.get(s["case_type"])} · {fmt_time(s["created_at"])} · {s["status"]}</p>
<div class="two"><div class="pages">{pages_html}</div><div>
<form method="post" action="/staff/s/{sid}/transcript" class="card"><label>1 · Report text <span class="muted">({esc(s["transcript_source"] or "not entered")})</span>
<textarea name="text" rows="12" required>{esc(s["transcript"] or "")}</textarea></label><button>Save text</button> {read_btn}</form>
<form method="post" action="/staff/s/{sid}/parts" class="card"><h3>2 · Check the parts</h3><p class="muted">Saving the text cuts it at the report's headings. Fix a part if text landed in the wrong place.</p>{part_boxes}<button>Save parts</button></form>
<div class="card"><h3>3 · Grader proposal</h3>{ask}</div></div></div>
<form method="post" action="/staff/s/{sid}/decide" class="card"><h3>4 · Your levels</h3><p class="note">The AI level is a proposal. Choose every level yourself; there is no approve-all.</p>
<table class="grade"><tr><th>Criterion</th><th>Grader proposal</th><th>Your level</th></tr>{rows}</table>{'<button>Save my grades</button>' if 'grade' in role else ''}</form>
{f'<form method="post" action="/staff/s/{sid}/release"><button>{"Hide from student" if s["released"] else "Release grade to student"}</button></form>' if s["status"] == "graded" and "release" in role else ''}
<p><a href="/staff">← Submissions</a></p>""")

    def _save_text(sid, text, source, user):
        parts, found = split_report(text)
        db.set_transcript(sid, text, source, parts)
        db.log(user["name"], "transcript_saved", sid, {"chars": len(text), "headings": found})
        warn = "" if len(found) >= 4 else f" Only {len(found)} of 8 headings found: check step 2."
        return RedirectResponse(f"/staff/s/{sid}?msg=Text saved and cut into parts.{warn}", 303)

    @app.post("/staff/s/{sid}/transcript")
    def save_transcript(sid: str, text: str = Form(...), user: dict = Depends(staff)):
        need(user, "text")
        if not db.submission(sid):
            raise HTTPException(404)
        return _save_text(sid, text, f"typed by {user['name']}", user)

    @app.post("/staff/s/{sid}/read")
    def auto_read(sid: str, user: dict = Depends(staff)):
        need(user, "text")
        if not db.submission(sid):
            raise HTTPException(404)
        try:
            text = reader.read([uploads / sid / p["stored_name"] for p in db.pages(sid)])
        except ReaderNotConfigured as e:
            return RedirectResponse(f"/staff/s/{sid}?msg={e}", 303)
        return _save_text(sid, text, f"read by {reader.name}, not yet checked", user)

    @app.post("/staff/s/{sid}/parts")
    async def save_parts(sid: str, request: Request, user: dict = Depends(staff)):
        need(user, "text")
        if not db.submission(sid):
            raise HTTPException(404)
        form = await request.form()
        db.set_parts(sid, {p: (form.get(p) or "").strip() for p in PARTS})
        db.log(user["name"], "parts_saved", sid)
        return RedirectResponse(f"/staff/s/{sid}?msg=Parts saved.", 303)

    @app.post("/staff/s/{sid}/propose")
    def propose(sid: str, user: dict = Depends(staff)):
        need(user, "ask")
        s = db.submission(sid)
        if not s:
            raise HTTPException(404)
        key = active()
        if key == "off" or key not in reg:
            raise HTTPException(409, "No grader is active.")
        parts = json.loads(s["parts_json"] or "{}")
        try:
            result = reg[key].grade(s["case_type"], parts, report_id=s["receipt"])
        except GraderError as e:
            return RedirectResponse(f"/staff/s/{sid}?msg={e}", 303)
        pid = db.add_proposal(sid, key, result)
        db.log(user["name"], "proposal", sid, {"proposal_id": pid, "grader": result.get("grader")})
        return RedirectResponse(f"/staff/s/{sid}?msg=Proposal ready. Decide each criterion.", 303)

    @app.post("/staff/s/{sid}/decide")
    async def decide(sid: str, request: Request, user: dict = Depends(staff)):
        need(user, "grade")
        if not db.submission(sid):
            raise HTTPException(404)
        form = await request.form()
        pid, prop = db.latest_proposal(sid)
        if active() == "off" or (prop and prop.get("_key") != active()):
            pid, prop = None, None
        rows = []
        for p in ALL_PARTS:
            v = form.get(f"level_{p}")
            if not v or int(v) not in LEVELS:
                raise HTTPException(422, f"Choose a level for {p}.")
            ai = (prop["parts"].get(p) or {}).get("level") if prop else None
            rows.append((p, ai, int(v), (form.get(f"comment_{p}") or "").strip() or None))
        db.save_decisions(sid, pid, rows, user["name"])
        changed = sum(1 for _, a, f, _ in rows if a is not None and a != f)
        db.log(user["name"], "decided", sid, {"proposal_id": pid, "changed": changed})
        return RedirectResponse(f"/staff/s/{sid}?msg=Grades saved ({changed} AI levels changed).", 303)

    @app.post("/staff/s/{sid}/release")
    def release(sid: str, user: dict = Depends(staff)):
        need(user, "release")
        s = db.submission(sid)
        if not s or s["status"] != "graded":
            raise HTTPException(409, "Grade the report first.")
        db.set_released(sid, not s["released"])
        db.log(user["name"], "release" if not s["released"] else "unrelease", sid)
        return RedirectResponse(f"/staff/s/{sid}", 303)

    @app.get("/staff/export.csv")
    def export(user: dict = Depends(staff)):
        need(user, "export")
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["report", "code", "case", "part", "ai_level", "final_level", "changed", "lecturer", "decided_at", "grader", "grader_version", "comment"])
        for r in db.all_decisions():
            w.writerow([r["receipt"], r["code"], r["case_type"], r["part"], r["ai_level"], r["final_level"], r["changed"], r["lecturer"],
                        fmt_time(r["decided_at"]), r["grader_name"], r["grader_version"], r["comment"] or ""])
        db.log(user["name"], "export")
        return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv", headers={"Content-Disposition": "attachment; filename=decisions.csv"})

    return app


def esc(x) -> str:
    return html.escape(str(x), quote=True)


def fmt_time(t: float) -> str:
    return datetime.datetime.fromtimestamp(t).strftime("%Y-%m-%d %H:%M")


CSS = """
body{font-family:system-ui,'Sarabun',sans-serif;margin:0;background:#FBFAF8;color:#2E2622}
header{background:#172231;color:#fff;padding:14px 28px;font-weight:600;display:flex;gap:20px}header a{color:#D9CFC6;text-decoration:none}
main{max-width:1200px;margin:0 auto;padding:24px 28px}h1{font-size:26px;margin:0 0 12px}
.card{background:#fff;border:1px solid #E3DBD3;border-radius:12px;padding:18px 20px;margin:14px 0}.narrow{max-width:640px}
label{display:block;margin:10px 0;font-weight:600}
input,select,textarea{display:block;width:100%;margin-top:6px;padding:8px;border:1px solid #CFC5BB;border-radius:8px;font:inherit;font-weight:400;box-sizing:border-box}
label.check{font-weight:400;display:flex;gap:10px;align-items:flex-start}label.check input{width:auto;margin-top:4px}
button{background:#95561A;color:#fff;border:0;border-radius:8px;padding:9px 16px;font:inherit;font-weight:600;cursor:pointer;margin-top:8px}button:disabled{background:#C9B8A8}
table{border-collapse:collapse;width:100%;background:#fff}th,td{border-bottom:1px solid #E3DBD3;padding:8px 10px;text-align:left;vertical-align:top}th{background:#F1EDE9}
.muted{color:#7A6B61;font-weight:400}.note{background:#F6E9CF;border-radius:8px;padding:8px 12px}.warn{color:#8E2C24;font-weight:600}.ok{color:#3E6B3A;font-weight:600}
.code{font-size:26px;letter-spacing:3px}.two{display:grid;grid-template-columns:1fr 1fr;gap:20px}.pages img{width:100%;border:1px solid #E3DBD3;border-radius:8px;margin-bottom:10px}
.finds{margin:6px 0 0 16px;padding:0;font-size:14px}.st{padding:2px 8px;border-radius:10px;background:#F1EDE9}.st.graded{background:#DDEAD8}.st.proposed{background:#F6E9CF}
a{color:#95561A}summary{cursor:pointer;font-weight:600;margin:6px 0}
"""


def page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title><style>{CSS}</style></head><body><header><span>326501 Case reports · DRAFT</span><a href="/">Submit</a><a href="/status">Status</a><a href="/staff">Staff</a></header>
<main><h1>{esc(title)}</h1>{body}</main></body></html>""")


app = create_app() if os.environ.get("HW_NO_AUTOAPP") != "1" else None
