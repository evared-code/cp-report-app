"""Graders the app can call. Each is a separate service that follows
contracts/grader-api.md, so a rule-based, ML or LLM-assisted grader is added
by running it and listing it in GRADERS:

    GRADERS="rule_based=http://grader-rule:8001,ml=http://grader-ml:8002"

The app sends only the checked report parts and the case type: no student code,
no staff names, no page images.
"""
from __future__ import annotations

import os

import httpx


class GraderError(RuntimeError):
    pass


class GraderClient:
    def __init__(self, key: str, url: str, http: httpx.Client | None = None, timeout: float = 60):
        self.key, self.url = key, url.rstrip("/")
        self.http = http or httpx.Client(timeout=timeout)

    def _req(self, method, path, **kw):
        try:
            r = self.http.request(method, self.url + path, **kw)
        except httpx.HTTPError as e:
            raise GraderError(f"Grader '{self.key}' cannot be reached: {e}") from e
        if r.status_code >= 400:
            try:
                detail = r.json().get("detail")
            except Exception:
                detail = r.text[:200]
            raise GraderError(f"Grader '{self.key}' answered {r.status_code}: {detail}")
        return r.json()

    def info(self) -> dict:
        return self._req("GET", "/v1/info")

    def grade(self, case_type: str, parts: dict[str, str], report_id: str | None = None) -> dict:
        return self._req("POST", "/v1/grade", json={"report_id": report_id, "case_type": case_type, "parts": parts})


def registry_from_env(value: str | None = None) -> dict[str, GraderClient]:
    value = value if value is not None else os.environ.get("GRADERS", "")
    out = {}
    for item in filter(None, (x.strip() for x in value.split(","))):
        key, _, url = item.partition("=")
        if key and url:
            out[key.strip()] = GraderClient(key.strip(), url.strip())
    return out
