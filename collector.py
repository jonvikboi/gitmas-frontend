import hashlib
import hmac
import json
import os
import random
import re
import socket
import sqlite3
import ssl
import threading
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
from time import monotonic, perf_counter
from uuid import NAMESPACE_URL, uuid4, uuid5

import psutil

from fastapi import FastAPI, Header, HTTPException, Request as FastAPIRequest
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal

from contract import Envelope, HeartbeatPayload
from app_monitor import is_lan_windows_probe, probe, target_address

AGENT_VERSION = "1.0.0"
SECRET_PATTERNS = [
    ("password", re.compile(r"""(?i)(["']?)\b(password|passwd|pwd)\1\s*[:=]\s*(["']?)([^\s,;"'}\]]+)\3""")),
    ("api_key", re.compile(r"""(?i)(["']?)\b(api[_-]?key|secret|token|auth[_-]?token)\1\s*[:=]\s*(["']?)([^\s,;"'}\]]+)\3""")),
    ("bearer_token", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9\-._~+/]+=*")),
    ("prefixed_key", re.compile(r"\b(?:sk|pk|ghp|gho|xoxb|AKIA)[A-Za-z0-9_\-]{8,}\b")),
    ("email", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    ("ip_address", re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")),
]
AUTH_FAIL_LOCK = threading.Lock()
AUTH_FAIL_TIMESTAMPS: dict[str, list[float]] = {}


def scrub_secrets(raw_text: str) -> tuple[str, list[str]]:
    found = []
    redacted = raw_text
    for label, pattern in SECRET_PATTERNS:
        if pattern.search(redacted):
            found.append(label)
            if label in ("password", "api_key"):
                redacted = pattern.sub(
                    lambda m: f"{m.group(1)}{m.group(2)}{m.group(1)}:{m.group(3)}[REDACTED:{label.upper()}]{m.group(3)}",
                    redacted,
                )
            else:
                redacted = pattern.sub(f"[REDACTED:{label.upper()}]", redacted)
    return redacted, found


def database():
    return sqlite3.connect("/state/outbox.db")


def produce(db, source, values, *, event_at=None, event_key=None):
    now = (event_at or datetime.now(timezone.utc)).isoformat().replace("+00:00", "Z")
    source_id = hmac.new(
        os.environ["SOURCE_KEY"].encode(), source.encode(), "sha256"
    ).hexdigest()[:32]
    payload_id = str(uuid5(NAMESPACE_URL, f"gitmas:{source_id}:{event_key}")) if event_key else str(uuid4())
    body = json.dumps({
        "schema_version": 1,
        "payload_id": payload_id,
        "records": [{
            "kind": "metric", "source_id": source_id, "event_at": now,
            "source_timezone": "UTC", "metric": metric,
            "value": value, "samples": 1,
        } for metric, value in values.items()],
    }, separators=(",", ":")).encode()
    Envelope.model_validate_json(body)
    digest = hashlib.sha256(body).hexdigest()
    with db:
        db.execute("INSERT INTO outbox VALUES (?, ?, ?, 'pending') ON CONFLICT(id) DO NOTHING",
                   (payload_id, body, digest))
    return payload_id


def saas_base() -> str:
    return os.environ.get("SAAS_URL", "https://proxy").rstrip("/")


def tls_context():
    parsed = urlsplit(saas_base())
    if parsed.hostname == "proxy" and Path("/trust/root.crt").exists():
        return ssl.create_default_context(cafile="/trust/root.crt")
    return ssl.create_default_context()


def deliver(stop):
    delay = 0.5
    with closing(database()) as db:
        while not stop.is_set():
            queued = db.execute(
                "SELECT id, body, digest FROM outbox WHERE status = 'pending' ORDER BY rowid LIMIT 1"
            ).fetchone()
            if not queued:
                stop.wait(0.5)
                continue
            payload_id, body, digest = queued
            request = Request(saas_base() + "/api/ingest", data=body, headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + os.environ["COLLECTOR_TOKEN"],
            })
            try:
                context = tls_context()
                with urlopen(request, context=context, timeout=8) as response:
                    receipt = json.load(response)
                status = "acknowledged" if receipt == {"payload_id": payload_id, "sha256": digest} else "receipt mismatch"
            except HTTPError as error:
                if error.code >= 500 or error.code in (408, 429):
                    stop.wait(random.uniform(delay / 2, delay))
                    delay = min(8, delay * 2)
                    continue
                status = f"rejected ({error.code})"
            except (URLError, OSError, ValueError):
                stop.wait(random.uniform(delay / 2, delay))
                delay = min(8, delay * 2)
                continue
            delay = 0.5
            with db:
                db.execute("UPDATE outbox SET status = ? WHERE id = ?", (status, payload_id))


def replay(stop):
    fixture = json.loads(Path("replay.json").read_text())
    with closing(database()) as db:
        for index in range(len(fixture[os.environ.get("FIXTURE_VARIANT", "primary")])):
            if stop.is_set():
                break
            variant = os.environ.get("FIXTURE_VARIANT", "primary")
            values = dict(fixture[variant][index])
            values["auth_failures_30s"] = sum(
                1 for offset in fixture["failed_login_offsets"].get(variant, [])
                if index * 2 - 30 < offset <= index * 2
            )
            if variant == "primary":
                if index == 16:
                    values["rtt_ms"] = 150
                for source, offset in (("fixture-orders", 8), ("fixture-inventory", 12)):
                    produce(db, source, {"rtt_ms": values["rtt_ms"] + offset})
            produce(db, fixture["source"], values)
            stop.wait(2)


def live(stop):
    psutil.cpu_percent()
    last_network = psutil.net_io_counters()
    last_sample = monotonic()
    with closing(database()) as db:
        while not stop.wait(max(0, 2 - (monotonic() - last_sample))):
            sampled_at = monotonic()
            network = psutil.net_io_counters()
            values = {
                "cpu_pct": psutil.cpu_percent(),
                "memory_pct": psutil.virtual_memory().percent,
                "disk_pct": psutil.disk_usage("/state").percent,
            }
            if network and last_network and sampled_at > last_sample:
                delta = network.bytes_recv + network.bytes_sent - last_network.bytes_recv - last_network.bytes_sent
                if delta >= 0:
                    values["bandwidth_bps"] = 8 * delta / (sampled_at - last_sample)
            last_network, last_sample = network, sampled_at
            base = saas_base()
            parsed = urlsplit(base)
            probe_host = parsed.hostname or "proxy"
            probe_port = parsed.port or (443 if parsed.scheme == "https" else 80)
            probe_started = perf_counter()
            try:
                with socket.create_connection((probe_host, probe_port), timeout=2.0):
                    values["tcp_connect_ms"] = (perf_counter() - probe_started) * 1000
                values["reachable"] = 1
            except OSError:
                values["reachable"] = 0
            context = tls_context()
            try:
                with urlopen(base + "/health", context=context, timeout=2.5) as response:
                    values["service_up"] = int(response.status == 200)
            except (URLError, OSError):
                values["service_up"] = 0
            monitor = Request(base + "/api/collector/monitor", headers={
                "Authorization": "Bearer " + os.environ["COLLECTOR_TOKEN"],
            })
            try:
                with urlopen(monitor, context=context, timeout=2.5) as response:
                    target = json.load(response)["url"]
                if target:
                    values.update(probe_app(target))
            except (URLError, OSError, ValueError, KeyError):
                pass
            produce(db, "live:collector", values)


def probe_app(target):
    token = os.environ.get("MONITOR_RELAY_TOKEN")
    if not token or not is_lan_windows_probe(target):
        return probe(target)
    target_address(target)
    request = Request("http://host.docker.internal:8788/probe",
                      data=json.dumps({"url": target}).encode(), headers={
        "Authorization": "Bearer " + token, "Content-Type": "application/json",
    })
    with urlopen(request, timeout=1.2) as response:
        readings = json.load(response)
    return {name: readings[name] for name in ("app_up", "app_http_ms") if name in readings}


def heartbeat(stop):
    while not stop.is_set():
        config_status = "ready"
        try:
            with closing(database()) as db:
                counts = dict(db.execute("SELECT status, count(*) FROM outbox GROUP BY status"))
            failed = sum(c for s, c in counts.items() if s not in ("pending", "acknowledged"))
            if counts.get("pending", 0) > 5 or failed > 0:
                config_status = "degraded"
        except sqlite3.Error:
            config_status = "degraded"
        payload = HeartbeatPayload(
            agent_version=AGENT_VERSION,
            cpu_pct=round(float(psutil.cpu_percent()), 2),
            memory_pct=round(float(psutil.virtual_memory().percent), 2),
            config_status=config_status,
        )
        request = Request(saas_base() + "/api/heartbeat", data=payload.model_dump_json().encode(), headers={
            "Authorization": "Bearer " + os.environ["COLLECTOR_TOKEN"],
            "Content-Type": "application/json",
        })
        try:
            context = tls_context()
            with urlopen(request, context=context, timeout=8):
                pass
        except (URLError, OSError):
            pass
        stop.wait(10)


@asynccontextmanager
async def lifespan(app):
    with closing(database()) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, body BLOB, digest TEXT, status TEXT)")
        db.execute(
            """CREATE TABLE IF NOT EXISTS local_raw (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                received_at TEXT NOT NULL,
                source TEXT NOT NULL,
                raw_text TEXT NOT NULL,
                redacted_text TEXT NOT NULL,
                secrets_found TEXT NOT NULL,
                payload_id TEXT
            )"""
        )
        db.commit()
    stop = threading.Event()
    workers = [threading.Thread(target=task, args=(stop,), daemon=True) for task in ({"live": live, "replay": replay}[os.environ.get("COLLECTOR_MODE", "live")], deliver, heartbeat)]
    for worker in workers:
        worker.start()
    yield
    stop.set()
    for worker in workers:
        worker.join(timeout=4)


app = FastAPI(lifespan=lifespan)


class RawLogEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: str = Field(default="live:collector", min_length=1, max_length=120)
    raw_log: str = Field(min_length=1, max_length=4096)
    event_type: Literal["auto", "auth_failure", "metric"] = "auto"
    metric: str | None = None
    value: float | None = None


@app.post("/api/raw-ingest", status_code=202)
def raw_ingest(event: RawLogEvent):
    received_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    redacted, secrets_found = scrub_secrets(event.raw_log)
    is_auth_fail = event.event_type == "auth_failure" or (
        event.event_type == "auto"
        and bool(re.search(r"(?i)(failed\s+login|invalid\s+password|auth(?:entication)?\s+fail|unauthorized|401)", event.raw_log))
    )
    if is_auth_fail:
        now_m = monotonic()
        with AUTH_FAIL_LOCK:
            bucket = AUTH_FAIL_TIMESTAMPS.setdefault(event.source, [])
            bucket.append(now_m)
            bucket[:] = [t for t in bucket if now_m - t <= 30.0]
            fail_count = len(bucket)
        values = {"auth_failures_30s": fail_count}
    elif event.metric is not None and event.value is not None:
        values = {event.metric: float(event.value)}
    else:
        values = {"reachable": 1}

    with closing(database()) as db:
        try:
            payload_id = produce(db, event.source, values)
        except Exception:
            raise HTTPException(422, "Metric or value failed strict outbound metadata policy") from None
        row = db.execute("SELECT body, digest FROM outbox WHERE id = ?", (payload_id,)).fetchone()
        with db:
            db.execute(
                "INSERT INTO local_raw (received_at, source, raw_text, redacted_text, secrets_found, payload_id) VALUES (?, ?, ?, ?, ?, ?)",
                (received_at, event.source, event.raw_log, redacted, json.dumps(secrets_found), payload_id),
            )
    return {
        "payload_id": payload_id,
        "received_at": received_at,
        "secrets_blocked": secrets_found,
        "redacted_preview": redacted,
        "outbound_body": row[0].decode() if row else "",
        "sha256": row[1] if row else "",
    }


JSON_METRIC_ALIASES = {
    "cpu": ("cpu_pct", 0.0, 100.0),
    "cpu_pct": ("cpu_pct", 0.0, 100.0),
    "cpu_percent": ("cpu_pct", 0.0, 100.0),
    "cpu_usage": ("cpu_pct", 0.0, 100.0),
    "memory": ("memory_pct", 0.0, 100.0),
    "mem": ("memory_pct", 0.0, 100.0),
    "memory_pct": ("memory_pct", 0.0, 100.0),
    "memory_percent": ("memory_pct", 0.0, 100.0),
    "ram_pct": ("memory_pct", 0.0, 100.0),
    "disk": ("disk_pct", 0.0, 100.0),
    "disk_pct": ("disk_pct", 0.0, 100.0),
    "disk_percent": ("disk_pct", 0.0, 100.0),
    "storage_pct": ("disk_pct", 0.0, 100.0),
    "latency": ("app_http_ms", 0.0, None),
    "latency_ms": ("app_http_ms", 0.0, None),
    "response_ms": ("app_http_ms", 0.0, None),
    "duration_ms": ("app_http_ms", 0.0, None),
    "app_http_ms": ("app_http_ms", 0.0, None),
    "rtt": ("rtt_ms", 0.0, None),
    "rtt_ms": ("rtt_ms", 0.0, None),
    "ping_ms": ("rtt_ms", 0.0, None),
    "packet_loss": ("packet_loss_pct", 0.0, 100.0),
    "packet_loss_pct": ("packet_loss_pct", 0.0, 100.0),
    "bandwidth": ("bandwidth_bps", 0.0, None),
    "bandwidth_bps": ("bandwidth_bps", 0.0, None),
    "bytes_per_sec": ("bandwidth_bps", 0.0, None),
}

AUTH_FAIL_RE = re.compile(r"(?i)(failed\s+login|invalid\s+password|auth(?:entication)?\s+fail|unauthorized|401)")
ERROR_LOG_RE = re.compile(r"(?i)\b(500|502|503|504|critical|fatal|unhandled\s+exception|service\s+down|outage)\b")
INLINE_METRIC_PATTERNS = [
    ("cpu_pct", re.compile(r"(?i)\bcpu(?:_pct)?\s*[:=]\s*(\d+(?:\.\d+)?)%?"), 100.0),
    ("memory_pct", re.compile(r"(?i)\b(?:memory|mem|ram)(?:_pct)?\s*[:=]\s*(\d+(?:\.\d+)?)%?"), 100.0),
    ("disk_pct", re.compile(r"(?i)\bdisk(?:_pct)?\s*[:=]\s*(\d+(?:\.\d+)?)%?"), 100.0),
    ("app_http_ms", re.compile(r"(?i)\b(?:latency|response_ms|duration)\s*[:=]\s*(\d+(?:\.\d+)?)\s*(?:ms)?"), None),
    ("rtt_ms", re.compile(r"(?i)\brtt(?:_ms)?\s*[:=]\s*(\d+(?:\.\d+)?)\s*(?:ms)?"), None),
]


def extract_universal_metrics(raw_text: str, parsed_json: dict | None, source: str) -> dict[str, float | int]:
    values: dict[str, float | int] = {}
    if isinstance(parsed_json, dict):
        for key, raw_val in parsed_json.items():
            lower_key = str(key).lower()
            if lower_key in JSON_METRIC_ALIASES and isinstance(raw_val, (int, float)) and not isinstance(raw_val, bool):
                metric, lo, hi = JSON_METRIC_ALIASES[lower_key]
                num = max(lo, float(raw_val))
                if hi is not None:
                    num = min(hi, num)
                values[metric] = round(num, 3)
            elif lower_key in ("status", "status_code", "http_status") and isinstance(raw_val, int):
                values["app_up"] = int(200 <= raw_val < 500)
                if raw_val == 401:
                    values["_auth_fail"] = 1
            elif lower_key in ("up", "healthy", "service_up", "app_up") and isinstance(raw_val, (bool, int)):
                values["service_up"] = 1 if raw_val else 0

    for metric, pat, hi in INLINE_METRIC_PATTERNS:
        if metric not in values:
            match = pat.search(raw_text)
            if match:
                num = float(match.group(1))
                if hi is not None:
                    num = min(hi, num)
                values[metric] = round(max(0.0, num), 3)

    is_auth_fail = bool(values.pop("_auth_fail", 0)) or bool(AUTH_FAIL_RE.search(raw_text))
    if is_auth_fail:
        now_m = monotonic()
        with AUTH_FAIL_LOCK:
            bucket = AUTH_FAIL_TIMESTAMPS.setdefault(source, [])
            bucket.append(now_m)
            bucket[:] = [t for t in bucket if now_m - t <= 30.0]
            values["auth_failures_30s"] = len(bucket)
    elif not values:
        values["service_up"] = 0 if ERROR_LOG_RE.search(raw_text) else 1
    return values


@app.post("/api/universal-ingest", status_code=202)
async def universal_ingest(request: FastAPIRequest, source: str | None = None):
    raw_bytes = await request.body()
    if not raw_bytes or len(raw_bytes) > 65536:
        raise HTTPException(400, "Body must be between 1 byte and 64 KiB")
    raw_text = raw_bytes.decode("utf-8", errors="replace").strip()
    if not raw_text:
        raise HTTPException(400, "Empty event body")
    parsed_json = None
    try:
        candidate = json.loads(raw_text)
        if isinstance(candidate, dict):
            parsed_json = candidate
    except ValueError:
        pass

    resolved_source = (
        source
        or request.headers.get("x-gitmas-source")
        or (str(parsed_json.get("source") or parsed_json.get("service") or parsed_json.get("app") or "") if parsed_json else "")
        or "live:collector"
    ).strip()[:120] or "live:collector"

    received_at = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    redacted, secrets_found = scrub_secrets(raw_text)
    values = extract_universal_metrics(raw_text, parsed_json, resolved_source)

    with closing(database()) as db:
        payload_id = produce(db, resolved_source, values)
        row = db.execute("SELECT body, digest FROM outbox WHERE id = ?", (payload_id,)).fetchone()
        with db:
            db.execute(
                "INSERT INTO local_raw (received_at, source, raw_text, redacted_text, secrets_found, payload_id) VALUES (?, ?, ?, ?, ?, ?)",
                (received_at, resolved_source, raw_text, redacted, json.dumps(secrets_found), payload_id),
            )
    return {
        "payload_id": payload_id,
        "source": resolved_source,
        "received_at": received_at,
        "extracted_metrics": values,
        "secrets_blocked": secrets_found,
        "redacted_preview": redacted,
        "outbound_body": row[0].decode() if row else "",
        "sha256": row[1] if row else "",
    }


@app.get("/api/raw-events")
def raw_events():
    with closing(database()) as db:
        rows = db.execute(
            """SELECT r.id, r.received_at, r.source, r.raw_text, r.redacted_text, r.secrets_found,
                      r.payload_id, o.body, o.digest, o.status
               FROM local_raw r
               LEFT JOIN outbox o ON o.id = r.payload_id
               ORDER BY r.id DESC LIMIT 20"""
        ).fetchall()
    return [
        {
            "id": row[0],
            "received_at": row[1],
            "source": row[2],
            "raw_text": row[3],
            "redacted_text": row[4],
            "secrets_found": json.loads(row[5]),
            "payload_id": row[6],
            "outbound_body": row[7].decode() if row[7] else "",
            "sha256": row[8] or "",
            "status": row[9] or "local-only",
        }
        for row in rows
    ]


class DockerEvent(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    container_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    action: Literal["start", "die"]
    time_nano: int = Field(ge=1, le=9223372036854775807)


@app.post("/api/docker-event", status_code=202)
def docker_event(event: DockerEvent, authorization: str = Header(default="")):
    expected = "Bearer " + os.environ["COLLECTOR_TOKEN"]
    if not hmac.compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(401)
    seconds, nano = divmod(event.time_nano, 1_000_000_000)
    timestamp = datetime.fromtimestamp(seconds, timezone.utc).replace(microsecond=nano // 1000)
    with closing(database()) as db:
        payload_id = produce(db, "docker:" + event.container_id,
                             {"docker_service_up": int(event.action == "start")},
                             event_at=timestamp, event_key=f"{event.time_nano}:{event.action}")
    return {"payload_id": payload_id}


@app.get("/api/delivery")
def delivery():
    with closing(database()) as db:
        counts = dict(db.execute("SELECT status, count(*) FROM outbox GROUP BY status"))
        return {
            "agent_version": AGENT_VERSION,
            "mode": os.environ.get("COLLECTOR_MODE", "live"),
            "pending": counts.get("pending", 0),
            "acknowledged": counts.get("acknowledged", 0),
            "failed": sum(count for status, count in counts.items()
                          if status not in ("pending", "acknowledged")),
        }


@app.get("/api/proof")
def proof():
    with closing(database()) as db:
        rows = db.execute("SELECT id, body, digest, status FROM outbox ORDER BY rowid DESC LIMIT 20")
        return [{"payload_id": key, "body": body.decode(), "sha256": digest, "status": status}
                for key, body, digest, status in rows]


@app.get("/api/local-fixture")
def local_fixture():
    fixture = json.loads(Path("replay.json").read_text())
    return {"source": fixture["source"], "fake_secret": fixture["private_note"],
            "example": fixture["primary"][0]}


@app.get("/", response_class=HTMLResponse)
def panel():
    return """<!doctype html><html lang="en"><meta charset="utf-8">
    <title>Gitmas Local Egress Proof</title><style>
    :root{color-scheme:only light}
    body{font:15px/1.5 Inter,"Segoe UI",system-ui,-apple-system,sans-serif;max-width:78rem;margin:2rem auto;padding:0 1.25rem;background:radial-gradient(ellipse 65% 45% at 62% -5%,rgba(174,197,240,.22),transparent 62%),radial-gradient(ellipse 55% 40% at 96% 96%,rgba(43,67,121,.12),transparent 60%),linear-gradient(160deg,#f8f7f3 0%,#f8f7f3 50%,#f1eee8 100%);min-height:100vh;color:#17202e}
    h1,h2{margin:0 0 .5rem;color:#17202e} p.sub{color:#505b69;margin-top:0}
    .card{background:linear-gradient(165deg,rgba(255,255,255,.96) 0%,rgba(253,253,252,.96) 100%);border:1px solid #dde4ef;border-radius:12px;padding:1.25rem;margin-bottom:1.25rem;box-shadow:0 14px 32px -18px rgba(28,43,69,.18)}
    .row{display:flex;gap:.75rem;flex-wrap:wrap;align-items:center}
    input,textarea{width:100%;box-sizing:border-box;background:#f8faff;color:#17202e;border:1px solid #cbd6e6;border-radius:8px;padding:.65rem .8rem;font:14px ui-monospace,Consolas,monospace}
    input:focus,textarea:focus{outline:none;border-color:#385693;box-shadow:0 0 0 3px rgba(56,86,147,.14)}
    button{background:linear-gradient(180deg,#48659f 0%,#2b4379 100%);color:#ffffff;font-weight:700;border:0;border-radius:8px;padding:.6rem 1rem;cursor:pointer}
    button.sec{background:#f8faff;color:#24344e;border:1px solid #cbd6e6}
    .pill{display:inline-block;padding:.15rem .55rem;border-radius:999px;font-size:12px;font-weight:600;background:rgba(40,117,80,.13);color:#1f6342;border:1px solid rgba(40,117,80,.24);margin-right:.35rem}
    .pill.warn{background:#fdecec;color:#9f2b2b;border:1px solid #f4c2c2}
    .grid{display:grid;grid-template-columns:1fr 1fr;gap:1rem}
    @media(max-width:800px){.grid{grid-template-columns:1fr}}
    pre{background:#f8faff;color:#17202e;border:1px solid #dde4ef;border-radius:8px;padding:.9rem;white-space:pre-wrap;overflow-wrap:anywhere;margin:.4rem 0 0;font-size:12.5px}
    .muted{color:#505b69;font-size:13px}
    </style>
    <h1>Gitmas Local Egress Proof Panel (Tier 1)</h1>
    <p class="sub">Verifies what stays inside the customer environment versus the exact approved metadata transmitted to SaaS.</p>
    <div class="card">
      <div class="row" style="justify-content:space-between">
        <div id="delivery" aria-live="polite" style="font-weight:600">Loading status…</div>
        <span class="pill">Trust Boundary: Active</span>
      </div>
    </div>
    <div class="card">
      <h2>Live Secret Redaction &amp; Local Raw Log Test</h2>
      <p class="muted">Type or paste any raw log containing a password, API key, Bearer token, email, or IP. Raw text stays in local SQLite; only allow-listed metadata crosses the boundary.</p>
      <div style="margin-bottom:.6rem">
        <input id="raw-source" value="live:collector" aria-label="Source name" style="max-width:22rem;margin-bottom:.5rem">
        <textarea id="raw-input" rows="2">2026-11-21T05:30:00Z ERROR Failed login for user alice@corp.internal from 10.24.8.19 password=SuperSecret99! api_key=sk-live-9988776655</textarea>
      </div>
      <div class="row">
        <button id="send-raw" type="button">Ingest Raw Log Locally</button>
        <button id="burst-auth" type="button" class="sec">Inject 5 Failed Logins (Trigger Security Alert)</button>
        <span id="ingest-msg" class="muted"></span>
      </div>
    </div>
    <div class="card">
      <h2>Side-by-Side Egress Comparison (Latest Ingested Raw Events)</h2>
      <div id="side-by-side" class="muted">No live raw logs ingested yet. Use the button above to test secret scrubbing live.</div>
    </div>
    <div class="card">
      <details><summary style="cursor:pointer;font-weight:600">Synthetic privacy example (replay.json)</summary><pre id="local-fixture"></pre></details>
    </div>
    <div class="card">
      <h2>Latest 20 Approved Outbound Payloads</h2>
      <pre id="proof">Loading…</pre>
    </div>
    <script>
    const esc = s => String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
    async function ingestOne(rawLog, eventType='auto'){
      const source = document.querySelector('#raw-source').value.trim() || 'live:collector';
      const res = await fetch('/api/raw-ingest', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({source, raw_log: rawLog, event_type: eventType})
      });
      return res.json();
    }
    document.querySelector('#send-raw').onclick = async () => {
      const msg = document.querySelector('#ingest-msg');
      msg.textContent = 'Processing locally…';
      try {
        const out = await ingestOne(document.querySelector('#raw-input').value);
        msg.textContent = 'Blocked secrets: ' + (out.secrets_blocked.length ? out.secrets_blocked.join(', ') : 'none') + ' · Sent metadata ID ' + out.payload_id;
        refresh();
      } catch { msg.textContent = 'Failed to ingest.'; }
    };
    document.querySelector('#burst-auth').onclick = async () => {
      const msg = document.querySelector('#ingest-msg');
      msg.textContent = 'Injecting 5 failed logins locally…';
      try {
        for (let i = 1; i <= 5; i++) {
          await ingestOne(`Failed login attempt #${i} user=admin@corp.local ip=192.168.10.44 password=WrongPass${i}! token=Bearer eyJhbGciOi`, 'auth_failure');
        }
        msg.textContent = '5 raw login failures scrubbed locally; summary count (auth_failures_30s=5) queued for SaaS.';
        refresh();
      } catch { msg.textContent = 'Failed to inject burst.'; }
    };
    async function refresh(){
      const view = document.querySelector('#proof');
      const sbs = document.querySelector('#side-by-side');
      try {
        const [rows, delivery, rawRows] = await Promise.all([
          fetch('/api/proof').then(r => r.json()),
          fetch('/api/delivery').then(r => r.json()),
          fetch('/api/raw-events').then(r => r.json()),
        ]);
        document.querySelector('#delivery').textContent =
          `Agent v${delivery.agent_version} (${delivery.mode} mode) · ${delivery.pending} pending · ${delivery.acknowledged} acknowledged · ${delivery.failed} failed`;
        view.textContent = rows.map(r => [r.status, r.payload_id, r.sha256, r.body].join('\\n')).join('\\n\\n');
        if (rawRows.length) {
          sbs.innerHTML = rawRows.slice(0, 6).map(r => `
            <div class="grid" style="margin-top:.85rem;padding-top:.85rem;border-top:1px solid #dde4ef">
              <div>
                <div class="muted"><strong>Kept Strictly Local</strong> · ${esc(r.received_at)}</div>
                <div style="margin:.3rem 0">${(r.secrets_found.length ? r.secrets_found : ['no secrets']).map(s => `<span class="pill warn">Blocked: ${esc(s)}</span>`).join('')}</div>
                <pre>${esc(r.raw_text)}</pre>
                <div class="muted" style="margin-top:.3rem">Local redacted view: ${esc(r.redacted_text)}</div>
              </div>
              <div>
                <div class="muted"><strong>Exact Outbound Metadata Sent to SaaS</strong> · <span class="pill">${esc(r.status)}</span></div>
                <div class="muted" style="margin:.25rem 0">Payload ID: <code>${esc(r.payload_id)}</code></div>
                <pre>${esc(r.outbound_body)}</pre>
                <div class="muted" style="margin-top:.3rem">SHA-256: <code>${esc(r.sha256)}</code></div>
              </div>
            </div>`).join('');
        }
      } catch { view.textContent = 'Could not load local payloads.'; }
    }
    fetch('/api/local-fixture').then(r => r.json()).then(raw => {
      document.querySelector('#local-fixture').textContent = JSON.stringify(raw, null, 2);
    }).catch(() => {
      document.querySelector('#local-fixture').textContent = 'Could not load fixture.';
    });
    refresh(); setInterval(refresh, 2000);
    </script></html>"""
