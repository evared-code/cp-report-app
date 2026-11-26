"""Text readers: turn uploaded handwriting (images or PDF) into text.

The grading model works on text, so reading the handwriting is a separate step
with its own error. Keeping it separate lets the validation tell reading errors
from grading errors (typed text vs read text).

Readers available:
- ManualReader: no automatic reading; a lecturer, TA or typist enters the text.
- LocalVisionLLMReader: an LLM with vision running INSIDE the university,
  reached through an OpenAI-compatible endpoint (for example vLLM or Ollama).
  Not connected yet: set HW_READER=local-llm, HW_READER_URL and HW_READER_MODEL.

Never point HW_READER_URL at a public cloud service: the reports hold patient data.
"""
from __future__ import annotations

import base64
import io
import json
import urllib.request
from pathlib import Path

READ_PROMPT = (
    "Transcribe this handwritten emergency-medicine case report exactly as written, in English. "
    "Keep the student's headings, line breaks, abbreviations and spelling. Do not correct, summarise or add anything. "
    "Write [illegible] for any word you cannot read. Return only the transcription."
)


class ReaderNotConfigured(RuntimeError):
    pass


class ManualReader:
    name = "manual"
    automatic = False

    def read(self, files: list[Path]) -> str:
        raise ReaderNotConfigured("No automatic reader is connected. Type or paste the report text.")


def _pdf_to_pngs(path: Path, scale: float = 2.0) -> list[bytes]:
    import pypdfium2 as pdfium  # optional dependency
    pdf = pdfium.PdfDocument(str(path))
    out = []
    for i in range(len(pdf)):
        img = pdf[i].render(scale=scale).to_pil()
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        out.append(buf.getvalue())
    return out


def page_images(files: list[Path]) -> list[tuple[str, bytes]]:
    """Every page as (mime, bytes); PDFs are rendered to PNG."""
    out = []
    for f in files:
        suffix = f.suffix.lower()
        if suffix == ".pdf":
            out += [("image/png", b) for b in _pdf_to_pngs(f)]
        else:
            mime = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}.get(suffix, "image/png")
            out.append((mime, f.read_bytes()))
    return out


class LocalVisionLLMReader:
    """Reads pages with a vision LLM served inside the university (OpenAI-compatible /v1/chat/completions)."""
    automatic = True

    def __init__(self, url: str, model: str, api_key: str | None = None, timeout: int = 180):
        if not url or not model:
            raise ReaderNotConfigured("Set HW_READER_URL and HW_READER_MODEL for the local LLM reader.")
        self.url = url.rstrip("/") + "/v1/chat/completions"
        self.model, self.api_key, self.timeout = model, api_key, timeout
        self.name = f"local-llm:{model}"

    def _ask(self, mime: str, data: bytes) -> str:
        body = {
            "model": self.model,
            "temperature": 0,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": READ_PROMPT},
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{base64.b64encode(data).decode()}"}},
            ]}],
        }
        req = urllib.request.Request(self.url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        if self.api_key:
            req.add_header("Authorization", f"Bearer {self.api_key}")
        with urllib.request.urlopen(req, timeout=self.timeout) as r:
            return json.loads(r.read())["choices"][0]["message"]["content"].strip()

    def read(self, files: list[Path]) -> str:
        pages = page_images(files)
        return "\n\n".join(f"[page {i + 1}]\n{self._ask(m, b)}" for i, (m, b) in enumerate(pages))


def make_reader(kind: str, url: str = "", model: str = "", api_key: str | None = None):
    if kind == "local-llm":
        return LocalVisionLLMReader(url, model, api_key)
    return ManualReader()
