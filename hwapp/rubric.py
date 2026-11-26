"""The course rubric (326501) and splitting a report into its parts.

The rubric belongs to the course, not to any grader, so it lives in the app.
Splitting is done here so every grader receives the same checked parts.
"""
from __future__ import annotations

import re

PARTS = ["P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8"]
ALL_PARTS = PARTS + ["P9"]
TITLES = {
    "P1": "Primary Assessment, Stabilization & Monitoring",
    "P2": "Present Illness, Past History & Physical Examination",
    "P3": "Problem List / Problem Representation",
    "P4": "Emergency Approach, Provisional Diagnosis & Differential Diagnosis",
    "P5": "Investigation & Interpretation",
    "P6": "Emergency Room Treatment & Reassessment",
    "P7": "Disposition, Follow-up & Further Management",
    "P8": "Patient Education / Disease Control",
    "P9": "Language skill",
}
WEIGHTS = {"P1": 15, "P2": 10, "P3": 5, "P4": 25, "P5": 10, "P6": 15, "P7": 10, "P8": 5, "P9": 5}
LEVELS = [0, 25, 50, 75, 100]
LEVEL_NAMES = {0: "No data", 25: "Unsatisfactory", 50: "Borderline", 75: "Very satisfactory", 100: "Outstanding"}
CASE_TYPES = {"chest_pain": "Chest pain", "dyspnea": "Dyspnea", "abdominal_pain": "Abdominal pain", "syncope": "Syncope",
              "altered_mental_status": "Altered mental status", "headache": "Headache", "trauma": "Trauma",
              "other": "Other chief complaint"}

HEADINGS = {
    "P1": [r"primary (?:assessment|survey)", r"initial assessment", r"stabili[sz]ation"],
    "P2": [r"present illness", r"history of present", r"past (?:medical )?history", r"physical exam", r"\bPE\s*:"],
    "P3": [r"problem list", r"problem representation"],
    "P4": [r"emergency approach", r"provisional diagnosis", r"differential diagnos", r"\bDDx\b"],
    "P5": [r"investigation", r"\blab(?:oratory)?\b.*result", r"work-?up"],
    "P6": [r"(?:ER|emergency room) (?:treatment|management)", r"\btreatment\b", r"management in (?:the )?ER"],
    "P7": [r"disposition", r"further management", r"follow[- ]?up plan"],
    "P8": [r"patient education", r"education", r"advice"],
}
_H = {p: [re.compile(h, re.I) for h in hs] for p, hs in HEADINGS.items()}


def split_report(text: str) -> tuple[dict[str, str], list[str]]:
    """Cut the text at its headings. Returns (parts, headings found). Text before the first heading goes to P1."""
    parts = {p: [] for p in PARTS}
    found, cur = [], "P1"
    for line in (text or "").splitlines():
        s = line.strip()
        if 0 < len(s) <= 60:
            for p in PARTS:
                if any(h.search(s) for h in _H[p]):
                    cur = p
                    if p not in found:
                        found.append(p)
                    break
        parts[cur].append(line)
    return {p: "\n".join(v).strip() for p, v in parts.items()}, found


def total(levels: dict[str, int]) -> float:
    return round(sum(WEIGHTS[p] * levels[p] / 100 for p in ALL_PARTS if p in levels), 1)
