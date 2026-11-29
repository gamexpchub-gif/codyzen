"""
CodyZen AI — সার্ভার
====================

এই সার্ভার যা করে:
  1. Website (web/ ফোল্ডার) দেখায়
  2. /api/models — CodyZen-এর মডেলগুলোর তালিকা (Spark, Flow, Summit)
  3. /api/chat — Website আর Android অ্যাপ এখানে প্রশ্ন পাঠায়; প্রশ্নটা বেছে
     নেওয়া মডেলের কাছে (Ollama, নিজের সার্ভারে) গিয়ে উত্তর একটু একটু করে
     (streaming) ফেরত আসে
  4. চালু হওয়ার সময় চালু করা মডেলগুলো নিজে নিজে ডাউনলোড করে নেয়

কোনো বাইরের AI API ব্যবহার হয় না — মডেল আপনার নিজের সার্ভারেই চলে।

সেটিংস (environment variable):
  OLLAMA_URL          মডেল সার্ভারের ঠিকানা   (ডিফল্ট: http://localhost:11434)
  CODYZEN_ENABLED     কোন মডেলগুলো চালু থাকবে, কমা দিয়ে (ডিফল্ট: spark)
                      যেমন: spark,flow  অথবা  spark,flow,summit
  SPARK_BASE          Spark-এর base মডেল      (ডিফল্ট: qwen2.5-coder:1.5b)
  FLOW_BASE           Flow-এর base মডেল       (ডিফল্ট: qwen2.5-coder:7b)
  SUMMIT_BASE         Summit-এর base মডেল     (ডিফল্ট: qwen2.5-coder:32b)
  AUTO_PULL           চালু মডেল নিজে নামাবে কি না (ডিফল্ট: 1)
  RATE_LIMIT_PER_MIN  একজন মিনিটে কয়টা প্রশ্ন করতে পারবে (ডিফল্ট: 20)
  WEB_DIR             website ফাইলের ফোল্ডার  (ডিফল্ট: ../web)
"""

import asyncio
import json
import logging
import os
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(message)s")
log = logging.getLogger("codyzen")

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434").rstrip("/")
RATE_LIMIT_PER_MIN = int(os.getenv("RATE_LIMIT_PER_MIN", "20"))
AUTO_PULL = os.getenv("AUTO_PULL", "1") not in ("0", "false", "no")
WEB_DIR = Path(os.getenv("WEB_DIR", Path(__file__).resolve().parent.parent / "web"))

# মডেল একবারে কতটা কথা মনে রাখবে (পুরনো কথা এর বেশি হলে কেটে দেওয়া হয়)
MAX_HISTORY_MESSAGES = 20
MAX_HISTORY_CHARS = 24_000


# ---------------------------------------------------------------------------
# CodyZen মডেল পরিবার
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class CodyZenModel:
    id: str        # API-তে যে নামে ডাকা হয়
    name: str      # মানুষ যে নাম দেখে
    tagline: str   # এক লাইনের পরিচয়
    tier: str      # কোন প্ল্যানে পাওয়া যাবে: free / pro / max
    base: str      # ভেতরে কোন open-source মডেল চলছে (Ollama tag)


# সবচেয়ে শক্তিশালী থেকে সবচেয়ে দ্রুত — মেনুতে এই ক্রমেই দেখাবে
MODELS: dict[str, CodyZenModel] = {
    m.id: m
    for m in (
        CodyZenModel(
            "summit", "CodyZen Summit", "সবচেয়ে শক্তিশালী — কঠিন কোড আর গভীর চিন্তার জন্য",
            "max", os.getenv("SUMMIT_BASE", "qwen2.5-coder:32b"),
        ),
        CodyZenModel(
            "flow", "CodyZen Flow", "রোজকার কোডিংয়ের জন্য সেরা — গতি আর মানের ভারসাম্য",
            "pro", os.getenv("FLOW_BASE", "qwen2.5-coder:7b"),
        ),
        CodyZenModel(
            "spark", "CodyZen Spark", "সবচেয়ে দ্রুত — ছোট প্রশ্ন আর দ্রুত উত্তরের জন্য",
            "free", os.getenv("SPARK_BASE", "qwen2.5-coder:1.5b"),
        ),
    )
}

ENABLED = [
    x.strip() for x in os.getenv("CODYZEN_ENABLED", "spark").split(",")
    if x.strip() in MODELS
] or ["spark"]
# সবচেয়ে হালকা চালু মডেলটা ডিফল্ট — যাতে নতুন ব্যবহারকারী দ্রুত উত্তর পায়
DEFAULT_MODEL = next(m for m in reversed(list(MODELS)) if m in ENABLED)

# ডাউনলোডের অগ্রগতি: model id → "৪২%" ইত্যাদি
_pull_progress: dict[str, str] = {}


def system_prompt(model: CodyZenModel) -> str:
    return f"""You are {model.name}, a model in the CodyZen AI family, a professional coding and chat assistant.

- Answer in the same language the user writes in (Bengali, English, Banglish, Hindi, or any other).
- You are an expert programmer. Write correct, clean, runnable code inside fenced code blocks with the language name.
- When the user shares an error, explain the cause in simple words first, then give the fixed code.
- Think step by step for hard problems before giving the final answer.
- If you are not sure about something, say so honestly instead of guessing.
- Your name is {model.name}. Do not claim to be any other assistant. If asked what you are built on, say you are built on an open-source base model customized for CodyZen AI."""


# ---------------------------------------------------------------------------
# Ollama-র সাথে কাজ
# ---------------------------------------------------------------------------
async def installed_models() -> set[str] | None:
    """Ollama-তে কোন মডেলগুলো নামানো আছে। Ollama বন্ধ থাকলে None।"""
    try:
        async with httpx.AsyncClient(timeout=5) as client:
            r = await client.get(f"{OLLAMA_URL}/api/tags")
            r.raise_for_status()
            return {m.get("name") for m in r.json().get("models", [])}
    except Exception:
        return None


def is_installed(base: str, installed: set[str]) -> bool:
    return base in installed or f"{base}:latest" in installed


async def pull_model(model: CodyZenModel):
    """একটা মডেল ডাউনলোড করা, অগ্রগতি _pull_progress-এ রাখা।"""
    _pull_progress[model.id] = "০%"
    try:
        timeout = httpx.Timeout(connect=10, read=None, write=30, pool=10)
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("POST", f"{OLLAMA_URL}/api/pull", json={"model": model.base}) as r:
                async for raw in r.aiter_lines():
                    if not raw.strip():
                        continue
                    ev = json.loads(raw)
                    if ev.get("error"):
                        log.error("%s ডাউনলোড হয়নি: %s", model.base, ev["error"])
                        break
                    if ev.get("total") and ev.get("completed") is not None:
                        _pull_progress[model.id] = f"{int(ev['completed'] * 100 / ev['total'])}%"
    except Exception as e:  # noqa: BLE001
        log.error("%s ডাউনলোডে সমস্যা: %s", model.base, e)
    finally:
        _pull_progress.pop(model.id, None)


async def auto_pull():
    """Ollama চালু হওয়া পর্যন্ত অপেক্ষা করে, তারপর না-থাকা মডেলগুলো নামায় (হালকাটা আগে)।"""
    for _ in range(60):
        installed = await installed_models()
        if installed is not None:
            break
        await asyncio.sleep(5)
    else:
        log.error("Ollama পাওয়া যায়নি — মডেল ডাউনলোড হলো না")
        return
    for mid in reversed(list(MODELS)):
        m = MODELS[mid]
        if mid in ENABLED and not is_installed(m.base, installed):
            log.info("%s ডাউনলোড হচ্ছে (%s)…", m.name, m.base)
            await pull_model(m)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(auto_pull()) if AUTO_PULL else None
    yield
    if task:
        task.cancel()


app = FastAPI(title="CodyZen AI", version="0.2.0", lifespan=lifespan)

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
    model: str | None = None  # spark / flow / summit; না দিলে ডিফল্ট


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


def model_status(m: CodyZenModel, installed: set[str] | None) -> tuple[str, str]:
    """(status, detail) — status: ready / downloading / off / error"""
    if m.id not in ENABLED:
        return "off", "শীঘ্রই আসছে"  # CODYZEN_ENABLED-এ নেই
    if installed is None:
        return "error", "মডেল সার্ভার (Ollama) চালু নেই"
    if is_installed(m.base, installed):
        return "ready", "প্রস্তুত"
    if m.id in _pull_progress:
        return "downloading", f"ডাউনলোড হচ্ছে {_pull_progress[m.id]}"
    return "downloading", "ডাউনলোডের অপেক্ষায়"


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------
@app.get("/api/models")
async def list_models():
    """CodyZen-এর সব মডেল, কোনটা এখন ব্যবহার করা যাবে সহ।"""
    installed = await installed_models()
    out = []
    for m in MODELS.values():
        status, detail = model_status(m, installed)
        out.append({
            "id": m.id, "name": m.name, "tagline": m.tagline, "tier": m.tier,
            "status": status, "detail": detail,
        })
    return {"default": DEFAULT_MODEL, "models": out}


@app.get("/api/health")
async def health():
    """সার্ভার আর ডিফল্ট মডেল ঠিক আছে কি না।"""
    m = MODELS[DEFAULT_MODEL]
    status, detail = model_status(m, await installed_models())
    status = {"ready": "ok", "downloading": "loading"}.get(status, status)
    return {"status": status, "detail": detail, "model": m.name}


@app.post("/api/chat")
async def chat(req: ChatRequest, request: Request):
    """
    উত্তর NDJSON আকারে আসে — প্রতি লাইনে একটা JSON:
      {"model": "CodyZen Flow"}       (প্রথম লাইন: কোন মডেল উত্তর দিচ্ছে)
      {"delta": "উত্তরের টুকরো"}
      {"done": true}
      {"error": "কী সমস্যা"}
    """
    check_rate_limit(client_ip(request))
    if req.messages[-1].role != "user":
        raise HTTPException(400, "শেষ মেসেজটা user-এর হতে হবে")

    model = MODELS.get(req.model or DEFAULT_MODEL)
    if model is None:
        raise HTTPException(400, f"'{req.model}' নামে কোনো CodyZen মডেল নেই")
    status, detail = model_status(model, await installed_models())
    if status != "ready":
        raise HTTPException(503, f"{model.name}: {detail}")

    payload = {
        "model": model.base,
        "stream": True,
        "messages": [{"role": "system", "content": system_prompt(model)}] + trim_history(req.messages),
    }

    async def stream():
        yield _line({"model": model.name})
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
