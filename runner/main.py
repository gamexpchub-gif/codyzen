"""
CodyZen Runner — কোড চালানোর sandbox
=====================================

ব্যবহারকারীর কোড প্রতিবার একটা নতুন, আলাদা Docker কন্টেইনারে চলে, তারপর মুছে যায়।

নিরাপত্তা (প্রতিটা কন্টেইনারে):
  - নেটওয়ার্ক বন্ধ (--network none)
  - root না, "nobody" ইউজার হিসেবে চলে; সব Linux capability বাদ; নতুন privilege নেওয়া বন্ধ
  - পুরো ফাইল-সিস্টেম read-only; শুধু /work আর /tmp-এ লেখা যায় (ছোট tmpfs, মেমোরিতে)
  - CPU, মেমোরি, process-সংখ্যা আর সময়ের সীমা; আউটপুটের সীমা
  - একসাথে কয়টা চলবে তার সীমা

এই সার্ভিসের কাছে Docker socket থাকে, তাই এটাকে কখনো ইন্টারনেটে খোলা রাখবেন না —
শুধু CodyZen সার্ভার ভেতরের নেটওয়ার্ক থেকে ডাকে। আরও শক্ত আড়ালের জন্য gVisor
ইনস্টল করে SANDBOX_RUNTIME=runsc দিন।

সেটিংস (environment variable):
  RUN_TIMEOUT        একবার চালানোর সর্বোচ্চ সময়, সেকেন্ড   (ডিফল্ট: 20)
  RUN_MEMORY         মেমোরি সীমা                          (ডিফল্ট: 512m)
  RUN_CPUS           CPU সীমা                              (ডিফল্ট: 1)
  RUN_PIDS           process সীমা                          (ডিফল্ট: 128)
  RUN_OUTPUT_LIMIT   সর্বোচ্চ আউটপুট, বাইট                  (ডিফল্ট: 262144)
  RUN_CONCURRENCY    একসাথে কয়টা চলবে                      (ডিফল্ট: 4)
  SANDBOX_RUNTIME    Docker runtime: runc বা runsc (gVisor) (ডিফল্ট: runc)
  RUNNER_TOKEN       দিলে, সার্ভারকে এই token পাঠাতে হবে
  BUILD_IMAGES       1 হলে চালুর সময় প্যাকেজসহ image বানায় (ডিফল্ট: 1)
"""

import asyncio
import io
import json
import logging
import os
import tarfile
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

logging.basicConfig(level=logging.INFO, format="%(levelname)s:     %(message)s")
log = logging.getLogger("runner")

TIMEOUT = min(int(os.getenv("RUN_TIMEOUT", "20")), 120)
MEMORY = os.getenv("RUN_MEMORY", "512m")
CPUS = os.getenv("RUN_CPUS", "1")
PIDS = os.getenv("RUN_PIDS", "128")
OUTPUT_LIMIT = int(os.getenv("RUN_OUTPUT_LIMIT", str(256 * 1024)))
CONCURRENCY = int(os.getenv("RUN_CONCURRENCY", "4"))
RUNTIME = os.getenv("SANDBOX_RUNTIME", "runc")
TOKEN = os.getenv("RUNNER_TOKEN", "")
BUILD_IMAGES = os.getenv("BUILD_IMAGES", "1") not in ("0", "false", "no")
IMAGES_DIR = Path(__file__).resolve().parent / "images"

Language = Literal["python", "node"]

# প্রতিটা ভাষার জন্য: আমাদের বানানো image (প্যাকেজসহ), না পেলে অফিসিয়াল image
LANGS: dict[str, dict] = {
    "python": {"custom": "codyzen-sandbox-python:1", "base": "python:3.12-slim", "dockerfile": "python.Dockerfile"},
    "node": {"custom": "codyzen-sandbox-node:1", "base": "node:22-slim", "dockerfile": "node.Dockerfile"},
}
image_for: dict[str, str | None] = {lang: None for lang in LANGS}  # এখন কোন image ব্যবহার হবে
image_state: dict[str, str] = {lang: "preparing" for lang in LANGS}

_slots = asyncio.Semaphore(CONCURRENCY)
_background: set[asyncio.Task] = set()


def kill_later(name: str):
    """কন্টেইনার বন্ধ করা — অনুরোধ বাতিল হয়ে গেলেও যেন হয়"""
    t = asyncio.create_task(docker("kill", name, timeout=15))
    _background.add(t)
    t.add_done_callback(_background.discard)


# ---------------------------------------------------------------------------
# Docker CLI চালানো
# ---------------------------------------------------------------------------
async def docker(*args: str, timeout: float = 600) -> tuple[int, str]:
    proc = await asyncio.create_subprocess_exec(
        "docker", *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
    )
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), timeout)
    except TimeoutError:
        proc.kill()
        return 124, "timed out"
    return proc.returncode or 0, out.decode(errors="replace")


async def image_exists(name: str) -> bool:
    code, _ = await docker("image", "inspect", name, timeout=30)
    return code == 0


async def prepare_images():
    """চালুর সময়: প্যাকেজসহ image বানানো (না পারলে অফিসিয়াল image নামানো)।"""
    for lang, cfg in LANGS.items():
        try:
            if await image_exists(cfg["custom"]):
                image_for[lang] = cfg["custom"]
            elif BUILD_IMAGES and (IMAGES_DIR / cfg["dockerfile"]).exists():
                log.info("Building %s sandbox image (first start only)…", lang)
                code, out = await docker(
                    "build", "-q", "-t", cfg["custom"], "-f", str(IMAGES_DIR / cfg["dockerfile"]), str(IMAGES_DIR),
                    timeout=1800,
                )
                if code == 0:
                    image_for[lang] = cfg["custom"]
                else:
                    log.warning("Could not build %s image, using %s: %s", lang, cfg["base"], out[-400:])
            if image_for[lang] is None:
                if not await image_exists(cfg["base"]):
                    await docker("pull", "-q", cfg["base"], timeout=1800)
                image_for[lang] = cfg["base"] if await image_exists(cfg["base"]) else None
            image_state[lang] = "ready" if image_for[lang] else "error"
        except Exception as e:  # noqa: BLE001
            log.error("Preparing %s failed: %s", lang, e)
            image_state[lang] = "error"
        log.info("%s sandbox: %s (%s)", lang, image_state[lang], image_for[lang])


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(prepare_images())
    yield
    task.cancel()


app = FastAPI(title="CodyZen Runner", version="0.1.0", lifespan=lifespan)


# ---------------------------------------------------------------------------
class RunRequest(BaseModel):
    language: Language
    command: str = Field(min_length=1, max_length=2000)
    files: dict[str, str] = Field(default_factory=dict)
    stdin: str = Field(default="", max_length=100_000)
    timeout: int | None = Field(default=None, ge=1, le=120)


def safe_path(p: str) -> str | None:
    parts = [s for s in p.replace("\\", "/").split("/") if s not in ("", ".")]
    if not parts or ".." in parts:
        return None
    return "/".join(parts)


def build_tar(files: dict[str, str], stdin: str) -> bytes:
    """প্রজেক্টের ফাইল → work/... আর stdin → tmp/.codyzen-stdin (কন্টেইনারে / -তে খোলা হয়)"""
    buf = io.BytesIO()
    now = time.time()
    with tarfile.open(fileobj=buf, mode="w") as tar:
        def add(name: str, data: bytes):
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            info.mtime = now
            tar.addfile(info, io.BytesIO(data))

        for path, content in files.items():
            sp = safe_path(path)
            if sp:
                add(f"work/{sp}", content.encode())
        add("tmp/.codyzen-stdin", stdin.encode())
    return buf.getvalue()


def docker_run_args(name: str, image: str, command: str) -> list[str]:
    args = [
        "run", "-i", "--rm", "--name", name,
        "--network", "none",
        "--user", "65534:65534",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--read-only",
        "--tmpfs", "/work:rw,exec,size=64m,uid=65534,gid=65534,mode=0700",
        "--tmpfs", "/tmp:rw,exec,size=64m,mode=1777",
        "--memory", MEMORY, "--memory-swap", MEMORY,
        "--cpus", CPUS,
        "--pids-limit", PIDS,
        "--ulimit", "nofile=256:256",
        "--ulimit", "fsize=33554432",
        "-w", "/work",
        "-e", "HOME=/tmp", "-e", "PYTHONUNBUFFERED=1", "-e", "PYTHONDONTWRITEBYTECODE=1",
        "-e", "NODE_PATH=/usr/local/lib/node_modules", "-e", "TERM=dumb",
        "-e", f"CODYZEN_CMD={command}",
        "--label", "codyzen.sandbox=1",
    ]
    if RUNTIME and RUNTIME != "runc":
        args += ["--runtime", RUNTIME]
    # আগে ফাইলগুলো খোলা, তারপর ব্যবহারকারীর কমান্ড (stdin হিসেবে দেওয়া লেখা)
    args += [image, "sh", "-c", 'tar -x -f - -C / && exec sh -c "$CODYZEN_CMD" < /tmp/.codyzen-stdin']
    return args


def line(obj: dict) -> str:
    return json.dumps(obj, ensure_ascii=False) + "\n"


# ---------------------------------------------------------------------------
@app.get("/health")
async def health():
    return {
        "status": "ok" if any(v == "ready" for v in image_state.values()) else "preparing",
        "languages": image_state,
        "limits": {"timeout": TIMEOUT, "memory": MEMORY, "cpus": CPUS, "network": False},
    }


@app.post("/run")
async def run(req: RunRequest, x_runner_token: str = Header(default="")):
    """
    উত্তর NDJSON — প্রতি লাইনে একটা:
      {"start": true, "image": "..."}
      {"stream": "stdout" | "stderr", "data": "..."}
      {"exit": 0, "duration_ms": 123, "timed_out": false, "truncated": false, "killed": false}
      {"error": "..."}
    """
    if TOKEN and x_runner_token != TOKEN:
        raise HTTPException(401, "Bad runner token")
    image = image_for.get(req.language)
    if not image:
        raise HTTPException(503, f"The {req.language} sandbox is still getting ready. Try again in a minute.")

    timeout = min(req.timeout or TIMEOUT, TIMEOUT)
    name = f"codyzen-run-{uuid.uuid4().hex[:12]}"
    payload = build_tar(req.files, req.stdin)

    async def stream():
        # জায়গা খালি না হলে অপেক্ষা (এখানে নেওয়া হয়, যাতে অনুরোধ বাতিল হলে জায়গা আটকে না থাকে)
        try:
            await asyncio.wait_for(_slots.acquire(), timeout=15)
        except TimeoutError:
            yield line({"error": "The sandbox is busy. Please try again in a few seconds."})
            return
        started = time.monotonic()
        proc = None
        sent = 0
        truncated = timed_out = False
        queue: asyncio.Queue = asyncio.Queue()
        try:
            proc = await asyncio.create_subprocess_exec(
                "docker", *docker_run_args(name, image, req.command),
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
            proc.stdin.write(payload)
            await proc.stdin.drain()
            proc.stdin.close()
            yield line({"start": True, "image": image, "timeout": timeout})

            async def pump(reader, label):
                while chunk := await reader.read(4096):
                    await queue.put((label, chunk))
                await queue.put((label, None))

            pumps = [asyncio.create_task(pump(proc.stdout, "stdout")), asyncio.create_task(pump(proc.stderr, "stderr"))]
            open_streams = 2
            deadline = started + timeout
            decoders = {"stdout": _decoder(), "stderr": _decoder()}
            while open_streams:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    timed_out = True
                    break
                try:
                    label, chunk = await asyncio.wait_for(queue.get(), remaining)
                except TimeoutError:
                    timed_out = True
                    break
                if chunk is None:
                    open_streams -= 1
                    continue
                if sent >= OUTPUT_LIMIT:
                    truncated = True
                    break
                text = decoders[label].decode(chunk[: OUTPUT_LIMIT - sent])
                sent += len(chunk)
                if text:
                    yield line({"stream": label, "data": text})
            if timed_out or truncated:
                kill_later(name)   # কন্টেইনার বন্ধ (--rm থাকায় মুছেও যাবে)
                proc.kill()        # docker CLI-ও বন্ধ, নইলে না-পড়া আউটপুটে আটকে থাকে
            for t in pumps:
                t.cancel()
            code = await asyncio.wait_for(proc.wait(), 20)
            if timed_out or truncated:
                code = 137
            yield line({
                "exit": code,
                "duration_ms": int((time.monotonic() - started) * 1000),
                "timed_out": timed_out,
                "truncated": truncated,
                # 137 = মেমোরি শেষ হলে বা জোর করে বন্ধ করলে
                "killed": code == 137 and not timed_out and not truncated,
            })
        except Exception as e:  # noqa: BLE001
            log.exception("run failed")
            yield line({"error": f"The sandbox failed: {type(e).__name__}"})
        finally:
            if proc and proc.returncode is None:
                kill_later(name)
            _slots.release()

    return StreamingResponse(stream(), media_type="application/x-ndjson", headers={"Cache-Control": "no-cache"})


def _decoder():
    import codecs
    return codecs.getincrementaldecoder("utf-8")(errors="replace")
