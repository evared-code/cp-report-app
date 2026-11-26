# cp-report-app · 326501 case report system

Students in Emergency Medicine 326501 upload handwritten case reports under a
submission code. Staff turn them into text, check the split into rubric parts, ask a
grader for proposed levels, and decide every level themselves.

This project is **the app only**. Graders are separate projects and services:

| Project | What it is | Kind of AI |
|---|---|---|
| **cp-report-app** (this) | web app, database, files, sign-in, rubric, decisions | none |
| **cp-grader-rule-based** | CP reasoning grader v0.1, knowledge map CP-v0.3 | rule-based (knowledge-based) |
| **cp-grader-ml** | baseline classifier trained on lecturer grades | machine learning |

They are joined only by the grader API contract v1 (`contracts/grader-api.md`):
`GET /v1/info` and `POST /v1/grade`. Each grader project carries a copy of the
contract; this copy is the reference. Change the contract here first, raise its
version, then update the graders.

```
student ──upload──▶ app ──(case type + checked text of P1–P8)──▶ grader  POST /v1/grade
                     ▲                                                  │
staff ◀──proposal────┴─────────────(level, basis, findings per part)────┘
staff decides every level ─▶ app stores the decision + grader name and version
```

- The app owns the rubric (`web/rubric.js`: parts, weights, level names, how text is
  cut into parts), the files and every decision.
- A grader owns only how it proposes levels. It never sees page images, submission
  codes or staff names.
- The coordinator adds graders by address and chooses the active one in the app.
  *Off* is always available: lecturers grade everything.

## Layout

```
web/                 the web app (static site on Supabase: Google sign-in, Postgres, Storage)
  rubric.js          the rubric and the split into parts
  app.js, pdf.js     pages and PDF export
supabase/            schema.sql + Edge Function read-handwriting (LLM reads handwriting)
contracts/           grader API contract v1 + JSON schemas
hwapp/, Dockerfile   alternative server app (FastAPI + SQLite) for one university server
docker-compose.yml   hwapp + graders on one server (projects cloned side by side)
tests/
```

Putting it online: `DEPLOY.md`.
