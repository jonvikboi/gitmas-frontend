import hashlib
import json
import os
import secrets
from pathlib import Path
from uuid import UUID

from analysis_rules import ACTIONS, classify

import psycopg
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from contract import Envelope


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
basic = HTTPBasic()
def authenticate_collector(request):
    supplied = request.headers.get("authorization", "").encode()
    for tenant, name in (("demo", "COLLECTOR_TOKEN"), ("second", "SECOND_COLLECTOR_TOKEN")):
        token = os.environ.get(name)
        if token and secrets.compare_digest(supplied, ("Bearer " + token).encode()):
            return tenant
    raise HTTPException(401)


def operator(credentials: HTTPBasicCredentials = Depends(basic)):
    accounts = {"operator": ("demo", "OPERATOR_PASSWORD"), "operator-second": ("second", "SECOND_OPERATOR_PASSWORD")}
    tenant, key = accounts.get(credentials.username, ("", ""))
    password = os.environ.get(key)
    if not password or not secrets.compare_digest(credentials.password.encode(), password.encode()):
        raise HTTPException(401, headers={"WWW-Authenticate": "Basic"})
    return tenant


def database():
    return psycopg.connect(host="db", dbname="postgres", user="gitmas_runtime", password=os.environ["RUNTIME_PASSWORD"])


def scope(cursor, tenant):
    cursor.execute("SELECT set_config('gitmas.tenant', %s, true)", (tenant,))


def unique_keys(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON key")
    return result


@app.get("/health")
def health():
    with database() as connection:
        connection.execute("SELECT 1")
    return {"status": "ok"}


@app.post("/api/ingest")
async def ingest(request: Request):
    tenant = authenticate_collector(request)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 65536:
            raise HTTPException(413)
        body.extend(chunk)
    try:
        raw = bytes(body)
        json.loads(raw, object_pairs_hook=unique_keys)
        envelope = Envelope.model_validate_json(raw)
    except (ValueError, ValidationError):
        raise HTTPException(422, "Invalid metadata") from None

    return await run_in_threadpool(persist, tenant, envelope, hashlib.sha256(raw).hexdigest())


def persist(tenant, envelope, digest):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            "INSERT INTO receipts VALUES (%s, %s, %s) ON CONFLICT DO NOTHING RETURNING digest",
            (tenant, envelope.payload_id, digest),
        )
        if cursor.fetchone():
            cursor.executemany(
                "INSERT INTO observations (tenant,payload_id,ordinal,source_id,event_at,value,metric) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                [
                    (tenant, envelope.payload_id, index, row.source_id, row.event_at, row.value, row.metric)
                    for index, row in enumerate(envelope.records)
                ],
            )
        else:
            cursor.execute("SELECT digest FROM receipts WHERE payload_id = %s", (envelope.payload_id,))
            if cursor.fetchone()[0] != digest:
                raise HTTPException(409, "Payload ID already used with different bytes")
    return {"payload_id": envelope.payload_id, "sha256": digest}


@app.get("/", dependencies=[Depends(operator)])
def dashboard():
    return HTMLResponse(Path("dashboard.html").read_text(encoding="utf-8"))


@app.get("/api/readings")
def readings(tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """
            SELECT o.event_at, o.value, o.source_id, o.payload_id, r.digest, o.metric
            FROM observations o JOIN receipts r USING (tenant, payload_id) WHERE (o.source_id, o.metric) = (
                SELECT source_id, metric FROM observations
                WHERE metric IN ('rtt_ms', 'tcp_connect_ms')
                ORDER BY event_at DESC, payload_id DESC LIMIT 1
            )
            ORDER BY o.event_at DESC, o.payload_id DESC, o.ordinal DESC LIMIT 60
            """
        )
        return [
            {"event_at": at, "value": value, "source_id": source, "payload_id": pid, "sha256": digest, "metric": metric}
            for at, value, source, pid, digest, metric in reversed(cursor.fetchall())
        ]


@app.post("/api/heartbeat")
def heartbeat(request: Request):
    tenant = authenticate_collector(request)
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute("""
            INSERT INTO collector_health VALUES (%s, now(), now())
            ON CONFLICT (tenant) DO UPDATE
              SET event_at = EXCLUDED.event_at, received_at = EXCLUDED.received_at
            """, (tenant,))
    return {"status": "ok"}


@app.get("/api/receipts/{payload_id}")
def receipt(payload_id: UUID, tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute("SELECT digest FROM receipts WHERE payload_id = %s", (payload_id,))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(404)
        return {"payload_id": payload_id, "sha256": row[0]}


@app.get("/api/fleet")
def fleet(tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute("SELECT now()")
        now = cursor.fetchone()[0]
        cursor.execute("SELECT received_at FROM collector_health")
        heartbeat_row = cursor.fetchone()
        cursor.execute("""
            SELECT source_id, metric, event_at, value FROM (
              SELECT source_id, metric, event_at, value,
                row_number() OVER (PARTITION BY source_id, metric ORDER BY event_at DESC, payload_id DESC) AS position
              FROM observations WHERE event_at > now() - interval '10 minutes'
                AND source_id = (
                    SELECT source_id FROM observations ORDER BY event_at DESC, payload_id DESC LIMIT 1
                )
            ) AS recent WHERE position <= 45 ORDER BY event_at
            """)
        groups = {}
        for source, metric, event_at, value in cursor.fetchall():
            groups.setdefault((source, metric), []).append((event_at, value))
    last_seen = heartbeat_row[0] if heartbeat_row else None
    age = (now - last_seen).total_seconds() if last_seen else None
    collector_state = "Poor" if age is None or age >= 50 else "Fair" if age >= 25 else "Excellent"
    metrics, incidents = [], []
    for (source, metric), observations in sorted(groups.items()):
        flagged = []
        evaluated = []
        baseline_history = []
        for event_at, value in observations:
            state, baseline, reason = classify(metric, value, baseline_history[-30:])
            evaluated.append((event_at, value, state, reason))
            if state in ("Fair", "Poor"):
                flagged.append({"event_at": event_at, "metric": metric, "value": value,
                                "baseline": baseline, "reason": reason, "action": ACTIONS[metric]})
            else:
                baseline_history.append(value)
        at, value, state, reason = evaluated[-1]
        if (now - at).total_seconds() >= 15:
            state, reason = "Fair", "Metric data is stale"
        metrics.append({"source_id": source, "metric": metric, "event_at": at,
                        "value": value, "state": state, "reason": reason})
        if flagged:
            incidents.append({"source_id": source, **flagged[-1]})
    return {"collector": {"state": collector_state, "last_seen": last_seen, "age_seconds": age},
            "metrics": metrics, "incidents": sorted(incidents, key=lambda item: item["event_at"], reverse=True)}
