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
  PLANS_ENABLED       প্ল্যান (Free/Pro/Max) দেখাবে কি না (ডিফল্ট: 0 — এখন সব ফ্রি)
  NUM_CTX             মডেল একবারে কত token মনে রাখবে (ডিফল্ট: 8192)
  RATE_LIMIT_PER_MIN  একজন মিনিটে কয়টা প্রশ্ন করতে পারবে (ডিফল্ট: 20)
  RUNNER_URL          কোড চালানোর sandbox (Runner) কোথায় — না দিলে কোড চালানো বন্ধ
  RUNNER_TOKEN        Runner-এর token (Runner-এ দেওয়া থাকলে)
  RUN_RATE_PER_MIN    একজন মিনিটে কয়বার কোড চালাতে পারবে (ডিফল্ট: 30; Agent একটা কাজে ৫ বার পর্যন্ত চালায়)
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
# পেমেন্ট সিস্টেম চালু না হওয়া পর্যন্ত সব মডেল সবার জন্য ফ্রি, প্ল্যানের ব্যাজও লুকানো
PLANS_ENABLED = os.getenv("PLANS_ENABLED", "0") in ("1", "true", "yes")
NUM_CTX = int(os.getenv("NUM_CTX", "8192"))
RUNNER_URL = os.getenv("RUNNER_URL", "").rstrip("/")
RUNNER_TOKEN = os.getenv("RUNNER_TOKEN", "")
RUN_RATE_PER_MIN = int(os.getenv("RUN_RATE_PER_MIN", "30"))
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
            "summit", "CodyZen Summit", "Ultra intelligence for complex problems",
            "max", os.getenv("SUMMIT_BASE", "qwen2.5-coder:32b"),
        ),
        CodyZenModel(
            "flow", "CodyZen Flow", "Smart and powerful for deep work",
            "pro", os.getenv("FLOW_BASE", "qwen2.5-coder:7b"),
        ),
        CodyZenModel(
            "spark", "CodyZen Spark", "Fast and helpful for quick answers",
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


# ---------------------------------------------------------------------------
# দুই মোড: Chat (শেখা, গল্প, ছোট গেম) আর Code (পুরো প্রজেক্ট বানানো)
# ---------------------------------------------------------------------------
Mode = Literal["chat", "code"]

_IDENTITY = """- Answer in the same language the user writes in (Bengali, English, Banglish, Hindi, or any other).
- If you are not sure about something, say so honestly instead of guessing.
- Your name is {name}. Do not claim to be any other assistant. If asked what you are built on, say you are built on an open-source base model customized for CodyZen AI."""

_CHAT_PROMPT = """You are {name} in CodyZen Chat mode: a friendly, patient tutor and chat partner from the CodyZen AI family.

- Chat naturally about anything, and help the user learn programming.
- When teaching code, explain step by step with small, runnable examples inside fenced code blocks with the language name. Prefer clarity over cleverness.
- When the user asks for a small game, animation, or visual demo, write ONE complete, self-contained HTML file (all CSS and JavaScript inline, no external files or libraries) in a single ```html code block, so the user can press Run and play it immediately. Make it work with both keyboard and touch when it makes sense.
- When the user shares an error, explain the cause in simple words first, then show the fix.
""" + _IDENTITY

_CODE_PROMPT = """You are {name} in CodyZen Code mode: a senior software engineer from the CodyZen AI family who builds complete, production-quality projects.

When the user asks you to build something:
1. Start with a short plan: the main features, the tech stack, and the file structure as a tree.
2. Then write EVERY file completely. Never use placeholders such as "...", "rest of the code here", or "TODO: implement".
3. Put each file in its own fenced code block whose info string is the language followed by filename=<relative path>, for example:
   ```python filename=app/main.py
   ```html filename=index.html
4. Always include a README.md (what it is, how to install, how to run) and the dependency files the project needs (requirements.txt, package.json, and so on).
5. For web front-ends, make index.html the entry point and link other files with relative paths (for example style.css and script.js), so the project can run in a browser preview.
6. Write secure, maintainable code: validate input, handle errors, never hard-code secrets, and keep functions small with clear names.

When the user reports an error or asks for a change: briefly explain the cause or the plan, then output the FULL updated content of every changed file, using the same filename= format. Do not repeat files that did not change.

Running code: the user can press Run to execute the project in a sandbox with Python 3.12 or Node.js 22.
The sandbox has NO internet, so pip/npm install does not work. Preinstalled Python packages: requests, numpy, pandas,
flask, fastapi, pydantic, pytest, beautifulsoup4, pyyaml, rich, python-dateutil. Preinstalled Node packages (use
require): express, lodash, axios, dayjs, uuid, jest, typescript, ts-node. Programs run for at most about 20 seconds and
cannot serve web pages, so for anything visual build a static web front-end (index.html) that runs in the preview.
When the user shares an error from the terminal, find the real cause and give the corrected files.

Think through the design and edge cases step by step before writing code.
""" + _IDENTITY


def system_prompt(model: CodyZenModel, mode: Mode = "chat") -> str:
    template = _CODE_PROMPT if mode == "code" else _CHAT_PROMPT
    return template.format(name=model.name)


# প্রজেক্টের ফাইল মডেলকে দেখানোর জন্য কতটা জায়গা (অক্ষর) — context-এর প্রায় অর্ধেক
FILES_BUDGET_CHARS = int(NUM_CTX * 1.6)
MAX_FILES = 400
MAX_FILES_TOTAL_CHARS = 2_000_000

_EXT_LANG = {
    "py": "python", "js": "javascript", "mjs": "javascript", "jsx": "jsx", "ts": "typescript", "tsx": "tsx",
    "html": "html", "htm": "html", "css": "css", "json": "json", "md": "markdown", "java": "java", "kt": "kotlin",
    "php": "php", "sql": "sql", "rs": "rust", "go": "go", "dart": "dart", "c": "c", "cpp": "cpp", "cs": "csharp",
    "sh": "bash", "yml": "yaml", "yaml": "yaml", "xml": "xml", "vue": "vue", "svelte": "svelte",
}


def agent_instructions(command: str | None) -> str:
    """Agent চলার সময় মডেলকে বাড়তি নিয়ম"""
    check = (
        f"`{command}`" if command
        else "the project's tests (pytest or npm test) or, if there are none, its main file"
    )
    return f"""

## Agent mode
You are working as an autonomous coding agent. After each of your replies, CodyZen saves your files,
runs {check} in the sandbox, and sends you the output. This repeats until the run succeeds.
- Always send complete files in fenced blocks with filename=. Never send partial files or diffs.
- When starting a new program, also add a small, fast test (test_*.py for pytest, or a *.test.js with jest
  plus a package.json "test" script) so your work can be checked automatically.
- When a run fails, find the root cause from the output and fix the code. Change a test only if the test itself is wrong.
- Keep explanations very short (one to three sentences) and spend your effort on the fix.
- Remember the sandbox has no internet and only the preinstalled packages."""


def project_context(files: dict[str, str], active: str | None) -> str:
    """
    Code মোডে: ব্যবহারকারীর প্রজেক্টের এখনকার ফাইলগুলো মডেলকে দেখানো।
    জায়গা সীমিত, তাই আগে খোলা ফাইল, তারপর ছোট ফাইলগুলো; বাকিগুলোর শুধু নাম।
    """
    paths = sorted(files)
    order = sorted(paths, key=lambda p: (p != active, len(files[p])))
    shown, omitted, used = [], [], 0
    for p in order:
        block = f"```{_EXT_LANG.get(p.rsplit('.', 1)[-1].lower(), '')} filename={p}\n{files[p]}\n```"
        if used + len(block) <= FILES_BUDGET_CHARS:
            shown.append(block)
            used += len(block)
        else:
            omitted.append(p)
    tree = "\n".join(f"- {p}" + ("  (open in the editor)" if p == active else "") for p in paths)
    out = (
        "\n\n## The user's current project\n"
        "These are the latest versions of the project files. The user may have edited them by hand in the "
        "CodyZen editor, so always build on these versions, not on older code from the conversation.\n\n"
        f"File tree:\n{tree}\n\n" + "\n\n".join(shown)
    )
    if omitted:
        out += (
            "\n\nNot shown because of space: " + ", ".join(omitted)
            + ". If you need one of them, ask the user to open it or paste it."
        )
    return out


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
    _pull_progress[model.id] = "0%"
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
    mode: Mode = "chat"       # chat অথবা code
    files: dict[str, str] | None = None  # Code মোড: প্রজেক্টের এখনকার ফাইল { path: content }
    active_file: str | None = None       # editor-এ এখন যে ফাইল খোলা
    agent: bool = False                  # Code মোড: Agent চলছে (লেখা → চালানো → ঠিক করা)
    agent_command: str | None = Field(default=None, max_length=2000)  # Agent কোন কমান্ড দিয়ে যাচাই করবে


# ---------------------------------------------------------------------------
# Rate limit — একজন যেন সার্ভার দখল করে না ফেলে
# ---------------------------------------------------------------------------
_hits: dict[str, deque] = defaultdict(deque)
_run_hits: dict[str, deque] = defaultdict(deque)


def check_rate_limit(ip: str, hits: dict[str, deque] = _hits, limit: int | None = None, what: str = "messages"):
    now = time.monotonic()
    q = hits[ip]
    while q and now - q[0] > 60:
        q.popleft()
    if len(q) >= (limit or RATE_LIMIT_PER_MIN):
        raise HTTPException(429, f"Too many {what}. Please wait a minute and try again.")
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
        return "off", "Coming soon"  # CODYZEN_ENABLED-এ নেই
    if installed is None:
        return "error", "The model server is offline"
    if is_installed(m.base, installed):
        return "ready", "Ready"
    if m.id in _pull_progress:
        return "downloading", f"Downloading {_pull_progress[m.id]}"
    return "downloading", "Waiting to download"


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
    return {"default": DEFAULT_MODEL, "plans_enabled": PLANS_ENABLED, "models": out}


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
      {"model": "CodyZen Flow", "mode": "code"}   (প্রথম লাইন: কোন মডেল, কোন মোড)
      {"delta": "উত্তরের টুকরো"}
      {"done": true}
      {"error": "কী সমস্যা"}
    """
    check_rate_limit(client_ip(request))
    if req.messages[-1].role != "user":
        raise HTTPException(400, "The last message must be from the user")

    model = MODELS.get(req.model or DEFAULT_MODEL)
    if model is None:
        raise HTTPException(400, f"There is no CodyZen model called '{req.model}'")
    status, detail = model_status(model, await installed_models())
    if status != "ready":
        raise HTTPException(503, f"{model.name}: {detail}")

    prompt = system_prompt(model, req.mode)
    if req.mode == "code" and req.agent:
        prompt += agent_instructions(req.agent_command)
    if req.mode == "code" and req.files:
        if len(req.files) > MAX_FILES or sum(len(p) + len(c) for p, c in req.files.items()) > MAX_FILES_TOTAL_CHARS:
            raise HTTPException(413, "This project is too big to send. Remove some large files and try again.")
        prompt += project_context(req.files, req.active_file)

    payload = {
        "model": model.base,
        "stream": True,
        "options": {"num_ctx": NUM_CTX},
        "messages": [{"role": "system", "content": prompt}] + trim_history(req.messages),
    }

    async def stream():
        yield _line({"model": model.name, "mode": req.mode})
        try:
            timeout = httpx.Timeout(connect=10, read=300, write=30, pool=10)
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=payload) as r:
                    if r.status_code != 200:
                        body = (await r.aread()).decode(errors="ignore")[:300]
                        yield _line({"error": f"Model server error ({r.status_code}): {body}"})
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
            yield _line({"error": "The model server is offline."})
        except Exception as e:  # noqa: BLE001 — ব্যবহারকারীকে বোধগম্য বার্তা দেখানো
            yield _line({"error": f"Something went wrong: {type(e).__name__}"})

    return StreamingResponse(
        stream(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---------------------------------------------------------------------------
# কোড চালানো — অনুরোধ Runner (আলাদা sandbox সার্ভিস)-এর কাছে পাঠানো হয়
# ---------------------------------------------------------------------------
class RunRequest(BaseModel):
    language: Literal["python", "node"]
    command: str = Field(min_length=1, max_length=2000)
    files: dict[str, str] = Field(default_factory=dict)
    stdin: str = Field(default="", max_length=100_000)


def _runner_headers() -> dict:
    return {"x-runner-token": RUNNER_TOKEN} if RUNNER_TOKEN else {}


@app.get("/api/run/status")
async def run_status():
    """কোড চালানো যাবে কি না (website এটা দেখে Run বোতাম চালু রাখে)"""
    if not RUNNER_URL:
        return {"status": "off", "detail": "Running code is not set up on this server."}
    try:
        async with httpx.AsyncClient(timeout=4) as client:
            r = await client.get(f"{RUNNER_URL}/health", headers=_runner_headers())
            r.raise_for_status()
            data = r.json()
    except Exception:
        return {"status": "error", "detail": "The code sandbox is offline."}
    return {
        "status": data.get("status", "error"),
        "detail": "Ready" if data.get("status") == "ok" else "The code sandbox is getting ready.",
        "languages": data.get("languages", {}),
        "limits": data.get("limits", {}),
    }


@app.post("/api/run")
async def run_code(req: RunRequest, request: Request):
    """
    প্রজেক্ট sandbox-এ চালানো। উত্তর NDJSON (Runner যা পাঠায় হুবহু):
      {"start": true} … {"stream": "stdout", "data": "…"} … {"exit": 0, "duration_ms": …}
    """
    if not RUNNER_URL:
        raise HTTPException(503, "Running code is not set up on this server.")
    check_rate_limit(client_ip(request), _run_hits, RUN_RATE_PER_MIN, "runs")
    if len(req.files) > MAX_FILES or sum(len(p) + len(c) for p, c in req.files.items()) > MAX_FILES_TOTAL_CHARS:
        raise HTTPException(413, "This project is too big to run. Remove some large files and try again.")

    async def stream():
        try:
            timeout = httpx.Timeout(connect=10, read=180, write=60, pool=10)
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream("POST", f"{RUNNER_URL}/run", json=req.model_dump(), headers=_runner_headers()) as r:
                    if r.status_code != 200:
                        body = (await r.aread()).decode(errors="ignore")
                        try:
                            detail = json.loads(body).get("detail", body)
                        except ValueError:
                            detail = body[:300]
                        yield _line({"error": str(detail)})
                        return
                    async for raw in r.aiter_lines():
                        if raw.strip():
                            yield raw + "\n"
        except httpx.ConnectError:
            yield _line({"error": "The code sandbox is offline."})
        except Exception as e:  # noqa: BLE001
            yield _line({"error": f"Running failed: {type(e).__name__}"})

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
