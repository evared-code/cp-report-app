"""A stand-in grader that follows contracts/grader-api.md v1, so the app is tested
against the contract without any grader project's code. It proposes 100 for any
part with text and refuses case types other than chest pain."""
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

PARTS = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"]
app = FastAPI()


class Req(BaseModel):
    report_id: str | None = None
    case_type: str
    parts: dict[str, str] = Field(default_factory=dict)


@app.get("/v1/info")
def info():
    return {"name": "stub-grader", "version": "0.0.1", "kind": "rule_based", "case_types": ["chest_pain"], "parts": PARTS,
            "description": "Test stand-in", "trained_on": None}


@app.post("/v1/grade")
def grade(r: Req):
    if r.case_type != "chest_pain":
        raise HTTPException(422, f"Built for chest_pain, not {r.case_type!r}.")
    out = {p: ({"level": 100, "basis": "stub", "findings": [], "confidence": None} if (r.parts.get(p) or "").strip()
               else {"level": None, "basis": "No text in this part.", "findings": [], "confidence": None}) for p in PARTS}
    return {"grader": {"name": "stub-grader", "version": "0.0.1", "kind": "rule_based"}, "parts": out, "warnings": []}
