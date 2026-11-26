"""App tests. A stub grader that follows the contract is mounted in-process through
its TestClient, so these tests exercise the HTTP contract without any grader project."""
import os, sys
from pathlib import Path
os.environ["HW_NO_AUTOAPP"] = "1"
os.environ["HW_STAFF"] = "coord:pw:coordinator,dr.a:pw:lecturer,ta1:pw:ta"
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fastapi.testclient import TestClient
from stub_grader import app as rule_app
from hwapp.app import create_app
from hwapp.graders import GraderClient

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100
EX_TEXT = "Primary assessment\nAirway patent, BP 130/80\nProblem list\nacute chest pain\nDisposition\nadmit CCU"
CO, LEC, TA = ("coord", "pw"), ("dr.a", "pw"), ("ta1", "pw")


def client(tmp_path):
    g = {"rule_based": GraderClient("rule_based", "http://testserver", http=TestClient(rule_app))}
    return TestClient(create_app(str(tmp_path), graders=g))


def submit(c, code="k7q2-m9", case="chest_pain"):
    r = c.post("/submit", data={"code": code, "case_type": case, "ack": "1"}, files=[("files", ("name.png", PNG, "image/png"))])
    assert r.status_code == 200, r.text
    return c.get("/staff", auth=CO).text.split('/staff/s/')[1].split('"')[0]


def test_full_flow(tmp_path):
    c = client(tmp_path)
    sid = submit(c)
    assert "Not graded yet" in c.get("/status?code=K7Q2-M9").text
    assert c.get("/staff").status_code == 401
    c.post(f"/staff/s/{sid}/transcript", data={"text": EX_TEXT}, auth=TA)
    c.post(f"/staff/s/{sid}/propose", auth=TA)
    v = c.get(f"/staff/s/{sid}", auth=LEC).text
    assert "Outstanding" in v and "Grader now: rule_based" in v
    assert c.post(f"/staff/s/{sid}/decide", data={f"level_P{i}": "75" for i in range(1, 10)}, auth=TA).status_code == 403
    assert c.post(f"/staff/s/{sid}/decide", data={"level_P1": "75"}, auth=LEC).status_code == 422
    c.post(f"/staff/s/{sid}/decide", data={f"level_P{i}": "75" for i in range(1, 10)}, auth=LEC)
    assert "Not graded yet" in c.get("/status?code=K7Q2-M9").text
    c.post(f"/staff/s/{sid}/release", auth=LEC)
    assert "Graded by your lecturer" in c.get("/status?code=K7Q2-M9").text
    csv = c.get("/staff/export.csv", auth=CO).text
    assert csv.count("\n") == 10 and "stub-grader" in csv
    assert c.get("/staff/export.csv", auth=LEC).status_code == 403


def test_no_headings_warns(tmp_path):
    c = client(tmp_path)
    sid = submit(c)
    r = c.post(f"/staff/s/{sid}/transcript", data={"text": "chest pain for 2 hours, ECG normal, discharged"}, auth=TA)
    assert "headings found" in r.text


def test_other_case_and_switch_off(tmp_path):
    c = client(tmp_path)
    sid = submit(c, case="dyspnea")
    c.post(f"/staff/s/{sid}/transcript", data={"text": "Primary assessment\nstable"}, auth=TA)
    r = c.post(f"/staff/s/{sid}/propose", auth=TA)
    assert "422" in r.text                     # the grader refuses a case it was not built for
    assert c.post("/staff/settings", data={"grader": "off"}, auth=LEC).status_code == 403
    c.post("/staff/settings", data={"grader": "off"}, auth=CO)
    assert "Grader is off" in c.get(f"/staff/s/{sid}", auth=TA).text


def test_rejects_bad_files_and_codes(tmp_path):
    c = client(tmp_path)
    assert c.post("/submit", data={"code": "AB12", "case_type": "chest_pain", "ack": "1"}, files=[("files", ("x.png", b"nope", "image/png"))]).status_code == 415
    assert c.post("/submit", data={"code": "a b", "case_type": "chest_pain", "ack": "1"}, files=[("files", ("x.png", PNG, "image/png"))]).status_code == 422
