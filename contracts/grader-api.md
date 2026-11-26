# Grader API contract (v1)

Every grader — rule-based, ML or LLM-assisted — is a separate HTTP service that
follows this contract. The app knows graders only through it, so a new grader can
be added without changing the app: run the service and list its URL in `GRADERS`.

The app sends report text **already split into parts P1–P8** (staff have checked
the split). Graders never receive page images, student codes or staff names.

## `GET /v1/info`

```json
{
  "name": "cp-rule-based",
  "version": "0.1.0",
  "kind": "rule_based",            // rule_based | ml | llm_assisted
  "case_types": ["chest_pain"],    // cases this grader can propose levels for
  "parts": ["P1","P2","P3","P4","P5","P6","P7","P8"],
  "description": "Built in-house from the CP clinical reasoning knowledge map v0.3",
  "trained_on": null               // ML only: dataset id, size, date
}
```

## `POST /v1/grade`

Request (`grade_request.schema.json`):

```json
{
  "report_id": "53B228D5",
  "case_type": "chest_pain",
  "parts": {"P1": "...", "P2": "...", "P8": "..."}
}
```

Response (`grade_response.schema.json`):

```json
{
  "grader": {"name": "cp-rule-based", "version": "0.1.0", "kind": "rule_based"},
  "report_id": "53B228D5",
  "parts": {
    "P1": {
      "level": 75,                         // 0 | 25 | 50 | 75 | 100, or null = no proposal
      "basis": "One or two minor errors or omissions.",
      "findings": [{"severity": "Minor", "ref": "P1.A03", "message": "...", "evidence": "..."}],
      "confidence": null                   // ML: probability of the proposed level; rule-based: null
    }
  },
  "warnings": []
}
```

Rules:
- `level` is a proposal. The app never saves it as a grade; a lecturer decides every part.
- A grader that cannot judge a part returns `"level": null` with a `basis` saying why.
- P9 (language skill) is not graded by any model.
- Unsupported `case_type` → HTTP 422.
- No report text may leave the server the grader runs on unless that grader is approved for it (PDPA, ethics).
