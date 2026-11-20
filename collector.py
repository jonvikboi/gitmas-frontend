import hashlib
import hmac
import json
import os
import random
import socket
import sqlite3
import ssl
import threading
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from time import monotonic, perf_counter
from uuid import NAMESPACE_URL, uuid4, uuid5

import psutil

from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal

from contract import Envelope
from app_monitor import probe, target_address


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
            request = Request("https://proxy/api/ingest", data=body, headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + os.environ["COLLECTOR_TOKEN"],
            })
            try:
                context = ssl.create_default_context(cafile="/trust/root.crt")
                with urlopen(request, context=context, timeout=3) as response:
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
            probe_started = perf_counter()
            try:
                with socket.create_connection(("proxy", 443), timeout=0.6):
                    values["tcp_connect_ms"] = (perf_counter() - probe_started) * 1000
                values["reachable"] = 1
            except OSError:
                values["reachable"] = 0
            try:
                context = ssl.create_default_context(cafile="/trust/root.crt")
                with urlopen("https://proxy/health", context=context, timeout=0.8) as response:
                    values["service_up"] = int(response.status == 200)
            except (URLError, OSError):
                values["service_up"] = 0
            monitor = Request("https://proxy/api/collector/monitor", headers={
                "Authorization": "Bearer " + os.environ["COLLECTOR_TOKEN"],
            })
            try:
                with urlopen(monitor, context=context, timeout=0.8) as response:
                    target = json.load(response)["url"]
                if target:
                    values.update(probe_app(target))
            except (URLError, OSError, ValueError, KeyError):
                pass
            produce(db, "live:collector", values)


def probe_app(target):
    token = os.environ.get("MONITOR_RELAY_TOKEN")
    if not token:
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
        request = Request("https://proxy/api/heartbeat", data=b"", headers={
            "Authorization": "Bearer " + os.environ["COLLECTOR_TOKEN"],
        })
        try:
            context = ssl.create_default_context(cafile="/trust/root.crt")
            with urlopen(request, context=context, timeout=3):
                pass
        except (URLError, OSError):
            pass
        stop.wait(10)


@asynccontextmanager
async def lifespan(app):
    with closing(database()) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE IF NOT EXISTS outbox (id TEXT PRIMARY KEY, body BLOB, digest TEXT, status TEXT)")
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
    <title>Gitmas local proof</title><style>
    body{font:16px system-ui;max-width:75rem;margin:3rem auto;padding:0 1rem;background:#f3f6f9;color:#172d3d}
    pre{background:white;padding:1.5rem;white-space:pre-wrap;overflow-wrap:anywhere}
    </style><h1>Gitmas local proof</h1><p>Exact outbound body and SaaS acknowledgement</p>
    <details><summary>Synthetic privacy example</summary><pre id="local-fixture"></pre></details><p id="delivery" aria-live="polite"></p><pre id="proof">Loading…</pre><script>
    async function refresh(){
      const view = document.querySelector('#proof');
      try {
        const [rows, delivery] = await Promise.all([
          fetch('/api/proof').then(r => r.json()),
          fetch('/api/delivery').then(r => r.json()),
        ]);
        document.querySelector('#delivery').textContent =
          delivery.pending + ' pending · ' + delivery.acknowledged + ' acknowledged · ' + delivery.failed + ' failed';
        view.textContent = rows.map(r => [r.status, r.payload_id, r.sha256, r.body].join('\\n')).join('\\n\\n');
      } catch { view.textContent = 'Could not load local payloads.'; }
    }
    fetch('/api/local-fixture').then(r => r.json()).then(raw => {
      document.querySelector('#local-fixture').textContent = JSON.stringify(raw, null, 2);
    }).catch(() => {
      document.querySelector('#local-fixture').textContent = 'Could not load fixture.';
    });
    refresh(); setInterval(refresh, 2000);
    </script></html>"""
