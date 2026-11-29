"""
CodyZen AI — সার্ভার
====================

এই সার্ভার তিনটা কাজ করে:
  1. Website (web/ ফোল্ডার) দেখায়
  2. /api/chat — Website আর Android অ্যাপ এখানে প্রশ্ন পাঠায়
  3. প্রশ্নটা নিজের সার্ভারে চলা মডেলের (Ollama) কাছে পাঠিয়ে উত্তর
     একটু একটু করে (streaming) ফেরত দেয়

কোনো বাইরের AI API ব্যবহার হয় না — মডেল আপনার নিজের সার্ভারেই চলে।

সেটিংস (environment variable):
  OLLAMA_URL          মডেল সার্ভারের ঠিকানা   (ডিফল্ট: http://localhost:11434)
  CODYZEN_MODEL       কোন মডেল চলবে          (ডিফল্ট: qwen2.5-coder:1.5b)
  RATE_LIMIT_PER_MIN  একজন মিনিটে কয়টা প্রশ্ন করতে পারবে (ডিফল্ট: 20)
  WEB_DIR             website ফাইলের ফোল্ডার  (ডিফল্ট: ../web)
"""

import json
import os
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
MODEL = os.getenv("CODYZEN_MODEL", "qwen2.5-coder:1.5b")
RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "20"))
WEB_DIR = Path(os.getenv("WEB_DIR", Path(__file__).resolve().parent.parent / "web"))

# মডেল একবারে কতটা কথা মনে রাখবে (পুরনো কথা এর বেশি হলে কেটে দেওয়া হয়)
MAX_HISTORY_MESSAGES = 20
MAX_HISTORY_CHARS = 24_000

SYSTEM_PROMPT = """You are CodyZen AI, a professional coding and chat assistant.

- Answer in the same language the user writes in (Bengali, English, Banglish, Hindi, or any other).
- You are an expert programmer. Write correct, clean, runnable code inside fenced code blocks with the language name.
- When the user shares an error, explain the cause in simple words first, then give the fixed code.
- Think step by step for hard problems before giving the final answer.
- If you are not sure about something, say so honestly instead of guessing.
- Your name is CodyZen AI. Do not claim to be any other assistant."""

app = FastAPI(title="CodyZen AI", version="0.1.0")

# অ্যাপ বা অন্য ডোমেইন থেকে কল করা যাতে আটকে না যায়
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


class Message(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=20_000)


class ChatRequest(BaseModel):
    messages: list[Message] = Field(min_length=1, max_length=200)


# ---------------------------------------------------------------------------
# Rate limit — একজন যেন সার্ভার দখল করে না ফেলে
# ---------------------------------------------------------------------------
_hits: dict[str, deque] = defaultdict(deque)


def check_rate_limit(ip: str):
    now = time.monotonic()
    q = _hits[ip]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= RATE_LIMIT_PER_MIN:
        raise HTTPException(429, "খুব বেশি প্রশ্ন! এক মিনিট পরে আবার চেষ্টা করুন।")
    q.append(now)


def client_ip(request: Request) -> str:
    # Caddy (reverse proxy) আসল IP এই header-এ পাঠায়
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def trim_history(messages: list[Message]) -> list[dict]:
    """শেষের দিকের কথাগুলো রাখা, যাতে মডেলের context ভরে না যায়।"""
    kept, total = [], 0
    for m in reversed(messages[-MAX_HISTORY_MESSAGES:]):
        total += len(m.content)
        if total > MAX_HISTORY_CHARS and kept:
            break
        kept.append({"role": m.role, "content": m.content})
    kept.reverse()
    return kept


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------
@app.get("/api/health")
async def health():
    """সার্ভার আর মডেল ঠিক আছে কি না।"""
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            r = await client.get(f"{OLLAMA_URL}/api/tags")
            r.raise_for_status()
            names = [m.get("name") for m in r.json().get("models", [])]
    except Exception:
        return {"status": "error", "detail": "মডেল সার্ভার (Ollama) চালু নেই", "model": MODEL}
    ready = MODEL in names or f"{MODEL}:latest" in names
    return {
        "status": "ok" if ready else "loading",
        "detail": "প্রস্তুত" if ready else "মডেল এখনো ডাউনলোড হচ্ছে",
        "model": MODEL,
    }


@app.post("/api/chat")
async def chat(req: ChatRequest, request: Request):
    """
    উত্তর NDJSON আকারে আসে — প্রতি লাইনে একটা JSON:
      {"delta": "উত্তরের টুকরো"}
      {"done": true}
      {"error": "কী সমস্যা"}
    """
    check_rate_limit(client_ip(request))
    if req.messages[-1].role != "user":
        raise HTTPException(400, "শেষ মেসেজটা user-এর হতে হবে")

    payload = {
        "model": MODEL,
        "stream": True,
        "messages": [{"role": "system", "content": SYSTEM_PROMPT}] + trim_history(req.messages),
    }

    async def stream():
        try:
            timeout = httpx.Timeout(connect=10, read=300, write=30, pool=10)
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=payload) as r:
                    if r.status_code != 200:
                        body = (await r.aread()).decode(errors="ignore")[:300]
                        yield _line({"error": f"মডেল সার্ভারে সমস্যা ({r.status_code}): {body}"})
                        return
                    async for raw in r.aiter_lines():
                        if not raw.strip():
                            continue
                        chunk = json.loads(raw)
                        if chunk.get("error"):
                            yield _line({"error": chunk["error"]})
                            return
                        text = chunk.get("message", {}).get("content", "")
                        if text:
                            yield _line({"delta": text})
                        if chunk.get("done"):
                            break
            yield _line({"done": True})
        except httpx.ConnectError:
            yield _line({"error": "মডেল সার্ভার (Ollama) চালু নেই।"})
        except Exception as e:  # noqa: BLE001 — ব্যবহারকারীকে বোধগম্য বার্তা দেখানো
            yield _line({"error": f"সমস্যা হয়েছে: {type(e).__name__}"})

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def _line(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False) + "\n"


# Website — সব API route-এর পরে রাখতে হবে
if WEB_DIR.exists():
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
