import hashlib
import json
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID, uuid4

from analysis_rules import DEFAULT_THRESHOLDS, REMEDIATION_PLANS, correlate, evaluate_signal, signal_aiops_stats

import psycopg
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints, ValidationError
from starlette.concurrency import run_in_threadpool

from contract import Envelope, HeartbeatPayload
import company_auth
from app_monitor import target_address


CLOUD_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS receipts (
    tenant text NOT NULL,
    payload_id uuid NOT NULL,
    digest char(64) NOT NULL,
    PRIMARY KEY (tenant, payload_id)
);
CREATE TABLE IF NOT EXISTS observations (
    tenant text NOT NULL,
    payload_id uuid NOT NULL,
    ordinal integer NOT NULL,
    source_id char(32) NOT NULL,
    event_at timestamptz NOT NULL,
    value double precision NOT NULL,
    metric text NOT NULL DEFAULT 'rtt_ms',
    received_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (tenant, payload_id, ordinal),
    FOREIGN KEY (tenant, payload_id) REFERENCES receipts (tenant, payload_id)
);
CREATE INDEX IF NOT EXISTS observation_history ON observations (tenant, metric, source_id, event_at DESC);
CREATE INDEX IF NOT EXISTS recent_deliveries ON observations (tenant, received_at DESC, payload_id DESC) WHERE ordinal = 0;
CREATE TABLE IF NOT EXISTS collector_health (
    tenant text PRIMARY KEY,
    event_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL,
    agent_version text NOT NULL DEFAULT '1.0.0',
    cpu_pct double precision,
    memory_pct double precision,
    config_status text NOT NULL DEFAULT 'ready'
);
CREATE TABLE IF NOT EXISTS workspace_preferences (
    tenant text PRIMARY KEY,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    time_zone text NOT NULL
);
CREATE TABLE IF NOT EXISTS company_members (
    directory_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    tenant text NOT NULL,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
    active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (directory_id, subject_id)
);
CREATE TABLE IF NOT EXISTS company_sessions (
    token_digest bytea PRIMARY KEY,
    directory_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (directory_id, subject_id) REFERENCES company_members ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS company_login_flows (
    token_digest bytea PRIMARY KEY,
    flow jsonb NOT NULL,
    expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS monitored_apps (
    tenant text PRIMARY KEY,
    url text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS source_dependencies (
    tenant text NOT NULL,
    source_id varchar(32) NOT NULL,
    upstream_id varchar(32) NOT NULL,
    display_name text NOT NULL,
    PRIMARY KEY (tenant, source_id),
    CHECK (source_id <> upstream_id)
);
CREATE TABLE IF NOT EXISTS alert_thresholds (
    tenant text PRIMARY KEY,
    rtt_ms double precision NOT NULL DEFAULT 20,
    cpu_pct double precision NOT NULL DEFAULT 10,
    memory_pct double precision NOT NULL DEFAULT 10,
    disk_pct double precision NOT NULL DEFAULT 10,
    packet_loss_pct double precision NOT NULL DEFAULT 2,
    auth_failures_30s integer NOT NULL DEFAULT 5,
    collector_fair_s integer NOT NULL DEFAULT 25,
    collector_poor_s integer NOT NULL DEFAULT 50,
    stale_metric_s integer NOT NULL DEFAULT 15
);
CREATE TABLE IF NOT EXISTS state_transitions (
    id bigserial PRIMARY KEY,
    tenant text NOT NULL,
    entity_key text NOT NULL,
    entity_label text NOT NULL,
    previous_state text,
    new_state text NOT NULL,
    reason text NOT NULL,
    transitioned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS state_transitions_recent ON state_transitions (tenant, transitioned_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS remediation_audit (
    id uuid PRIMARY KEY,
    tenant text NOT NULL,
    incident_key text NOT NULL,
    metric text NOT NULL,
    action_title text NOT NULL,
    policy_check text NOT NULL,
    rollback_plan text NOT NULL,
    status text NOT NULL CHECK (status IN ('approved', 'rolled_back')),
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remediation_audit_recent ON remediation_audit (tenant, created_at DESC);
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON receipts;
CREATE POLICY scope ON receipts USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE observations FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON observations;
CREATE POLICY scope ON observations USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE collector_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE collector_health FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON collector_health;
CREATE POLICY scope ON collector_health USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE workspace_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspace_preferences FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON workspace_preferences;
CREATE POLICY scope ON workspace_preferences USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE monitored_apps ENABLE ROW LEVEL SECURITY;
ALTER TABLE monitored_apps FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON monitored_apps;
CREATE POLICY scope ON monitored_apps USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE source_dependencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_dependencies FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON source_dependencies;
CREATE POLICY scope ON source_dependencies USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE alert_thresholds ENABLE ROW LEVEL SECURITY;
ALTER TABLE alert_thresholds FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON alert_thresholds;
CREATE POLICY scope ON alert_thresholds USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE state_transitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE state_transitions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON state_transitions;
CREATE POLICY scope ON state_transitions USING (tenant = current_setting('gitmas.tenant', true));
ALTER TABLE remediation_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE remediation_audit FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON remediation_audit;
CREATE POLICY scope ON remediation_audit USING (tenant = current_setting('gitmas.tenant', true));
"""


@asynccontextmanager
async def lifespan(_app):
    if os.environ.get("DATABASE_URL"):
        with database() as conn:
            conn.execute(CLOUD_SCHEMA_SQL)
    yield


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.include_router(company_auth.router)
app.mount("/landing-fonts", StaticFiles(directory=Path(__file__).with_name("landing-fonts")), name="landing-fonts")
app.mount("/branding", StaticFiles(directory=Path(__file__).parent / "frontend/public/branding"), name="branding")
basic = HTTPBasic(auto_error=False)
accounts = {
    "operator": ("demo", "OPERATOR_PASSWORD"),
    "operator-second": ("second", "SECOND_OPERATOR_PASSWORD"),
}
session_cookie = "__Host-gitmas_session"
session_ttl = 8 * 60 * 60
sessions = {}
session_lock = Lock()
login_attempts = []


def account_tenant(username, password):
    tenant, key = accounts.get(username, ("", ""))
    expected = os.environ.get(key)
    if expected and secrets.compare_digest(password.encode(), expected.encode()):
        return tenant
    return None

def authenticate_collector(request):
    supplied = request.headers.get("authorization", "").encode()
    for tenant, name in (("demo", "COLLECTOR_TOKEN"), ("second", "SECOND_COLLECTOR_TOKEN")):
        token = os.environ.get(name)
        if token and secrets.compare_digest(supplied, ("Bearer " + token).encode()):
            return tenant
    raise HTTPException(401)


def operator_tenant(request, credentials):
    if company_auth.mode() != "demo":
        member = company_auth.identity(request)
        return member[0] if member else None
    token = request.cookies.get(session_cookie)
    if token:
        with session_lock:
            session = sessions.get(token)
            if session and session[1] > monotonic():
                return session[0]
    if credentials:
        return account_tenant(credentials.username, credentials.password)
    return None


def operator(request: Request, credentials: HTTPBasicCredentials | None = Depends(basic)):
    tenant = operator_tenant(request, credentials)
    if not tenant:
        raise HTTPException(401)
    return tenant


@app.get("/workspace.css", include_in_schema=False)
def workspace_style():
    return FileResponse("workspace.css", media_type="text/css")


@app.get("/login.js", include_in_schema=False)
def login_script():
    return FileResponse("login.js", media_type="text/javascript")


@app.get("/workspace.js", include_in_schema=False)
def workspace_script():
    return FileResponse("workspace.js", media_type="text/javascript")


@app.get("/login", include_in_schema=False)
def login_page(request: Request):
    if operator_tenant(request, None):
        return RedirectResponse("/", status_code=303)
    content = Path("login.html").read_text(encoding="utf-8")
    if company_auth.mode() != "demo":
        content = Path("company_login.html").read_text(encoding="utf-8")
        if company_auth.mode() == "keycloak":
            content = content.replace("Use your Microsoft work account.", "Use the account provided by your organization.")
            content = content.replace("Sign in with Microsoft", "Continue to company sign-in")
        if request.query_params.get("company") == "denied":
            content = content.replace('id="login-error" hidden', 'id="login-error"')
    return HTMLResponse(content, headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"})


@app.post("/api/session")
async def sign_in(request: Request):
    if company_auth.mode() != "demo":
        raise HTTPException(404)
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        raise HTTPException(415)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 4096:
            raise HTTPException(413)
        body.extend(chunk)
    try:
        data = json.loads(body)
        username, password = data["username"], data["password"]
        if not isinstance(username, str) or not isinstance(password, str):
            raise ValueError
        if len(username) > 80 or len(password) > 256:
            raise ValueError
        tenant = account_tenant(username, password)
    except (TypeError, KeyError, ValueError):
        raise HTTPException(400, "Invalid sign-in request") from None
    with session_lock:
        now = monotonic()
        login_attempts[:] = [attempt for attempt in login_attempts if now - attempt < 60]
        if len(login_attempts) >= 15:
            raise HTTPException(429, headers={"Retry-After": "60"})
        if not tenant:
            login_attempts.append(now)
            raise HTTPException(401)
        expired = [token for token, (_, expires) in sessions.items() if expires <= now]
        for token in expired:
            del sessions[token]
        sessions.pop(request.cookies.get(session_cookie), None)
        if len(sessions) >= 1024:
            raise HTTPException(503)
        token = secrets.token_urlsafe(32)
        sessions[token] = (tenant, now + session_ttl)
    response = JSONResponse({"status": "ok"}, headers={"Cache-Control": "no-store"})
    response.set_cookie(session_cookie, token, max_age=session_ttl, secure=True, httponly=True, samesite="strict")
    return response


@app.post("/logout", include_in_schema=False)
def sign_out(request: Request):
    if company_auth.mode() in ("entra", "keycloak"):
        company_auth.logout(request)
    with session_lock:
        sessions.pop(request.cookies.get(session_cookie), None)
    response = RedirectResponse("/login", status_code=303, headers={"Cache-Control": "no-store"})
    response.delete_cookie(session_cookie, secure=True, httponly=True, samesite="strict")
    return response


def database():
    url = os.environ.get("DATABASE_URL")
    if url:
        return psycopg.connect(url)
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


@app.get("/")
def dashboard(request: Request, credentials: HTTPBasicCredentials | None = Depends(basic)):
    if not operator_tenant(request, credentials):
        return FileResponse("landing.html", headers={"Cache-Control": "no-store"})
    return FileResponse("dashboard.html", headers={"Cache-Control": "no-store"})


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
async def heartbeat(request: Request):
    tenant = authenticate_collector(request)
    raw = await request.body()
    if raw:
        try:
            hb = HeartbeatPayload.model_validate_json(raw)
            version, cpu_pct, memory_pct, config_status = hb.agent_version, hb.cpu_pct, hb.memory_pct, hb.config_status
        except (ValueError, ValidationError):
            raise HTTPException(422, "Invalid heartbeat metadata") from None
    else:
        version, cpu_pct, memory_pct, config_status = "1.0.0", None, None, "ready"
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """
            INSERT INTO collector_health (tenant, event_at, received_at, agent_version, cpu_pct, memory_pct, config_status)
            VALUES (%s, now(), now(), %s, %s, %s, %s)
            ON CONFLICT (tenant) DO UPDATE
              SET event_at = EXCLUDED.event_at,
                  received_at = EXCLUDED.received_at,
                  agent_version = EXCLUDED.agent_version,
                  cpu_pct = EXCLUDED.cpu_pct,
                  memory_pct = EXCLUDED.memory_pct,
                  config_status = EXCLUDED.config_status
            """,
            (tenant, version, cpu_pct, memory_pct, config_status),
        )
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


def load_thresholds(cursor, tenant):
    cursor.execute(
        """SELECT rtt_ms, cpu_pct, memory_pct, disk_pct, packet_loss_pct,
                  auth_failures_30s, collector_fair_s, collector_poor_s, stale_metric_s
           FROM alert_thresholds WHERE tenant = %s""",
        (tenant,),
    )
    row = cursor.fetchone()
    if not row:
        return dict(DEFAULT_THRESHOLDS)
    keys = (
        "rtt_ms", "cpu_pct", "memory_pct", "disk_pct", "packet_loss_pct",
        "auth_failures_30s", "collector_fair_s", "collector_poor_s", "stale_metric_s",
    )
    return dict(zip(keys, row))


def record_transitions(cursor, tenant, current_states):
    if not current_states:
        return
    cursor.execute(
        """SELECT DISTINCT ON (entity_key) entity_key, new_state
           FROM state_transitions
           WHERE tenant = %s
           ORDER BY entity_key, id DESC""",
        (tenant,),
    )
    last_states = dict(cursor.fetchall())
    inserts = []
    for entity_key, entity_label, new_state, reason in current_states:
        prev = last_states.get(entity_key)
        if prev != new_state:
            inserts.append((tenant, entity_key, entity_label, prev, new_state, reason))
    if inserts:
        cursor.executemany(
            """INSERT INTO state_transitions
               (tenant, entity_key, entity_label, previous_state, new_state, reason)
               VALUES (%s, %s, %s, %s, %s, %s)""",
            inserts,
        )


@app.get("/api/fleet")
def fleet(tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        thresholds = load_thresholds(cursor, tenant)
        cursor.execute("SELECT now()")
        now = cursor.fetchone()[0]
        cursor.execute(
            "SELECT received_at, agent_version, cpu_pct, memory_pct, config_status FROM collector_health"
        )
        heartbeat_row = cursor.fetchone()
        cursor.execute("SELECT source_id, upstream_id, display_name FROM source_dependencies")
        dependencies = cursor.fetchall()
        upstream = {source: gateway for source, gateway, _ in dependencies}
        source_names = {source: name for source, _, name in dependencies}
        source_names.update({gateway: "Shared gateway" for gateway in upstream.values()})
        cursor.execute("""
            WITH primary_source AS (
                SELECT source_id FROM observations WHERE metric <> 'docker_service_up'
                AND NOT (source_id = ANY(%s))
                ORDER BY event_at DESC, payload_id DESC LIMIT 1
            )
            SELECT source_id, metric, event_at, value, payload_id FROM (
              SELECT source_id, metric, event_at, value, payload_id,
                row_number() OVER (PARTITION BY source_id, metric ORDER BY event_at DESC, payload_id DESC) AS position
              FROM observations WHERE (metric = 'docker_service_up' OR event_at > now() - interval '10 minutes')
                AND (metric NOT IN ('app_up', 'app_http_ms')
                    OR source_id <> (SELECT source_id FROM primary_source)
                    OR EXISTS (
                        SELECT 1 FROM monitored_apps WHERE url IS NOT NULL AND observations.event_at >= updated_at
                    ))
                AND (metric = 'docker_service_up'
                    OR source_id = (SELECT source_id FROM primary_source)
                    OR source_id IN (SELECT source_id FROM source_dependencies
                                     WHERE upstream_id = (SELECT source_id FROM primary_source))
                    OR event_at > now() - interval '2 minutes')
            ) AS recent WHERE position <= 120 ORDER BY event_at
            """, (list(upstream),))
        groups = {}
        for source, metric, event_at, value, payload_id in cursor.fetchall():
            groups.setdefault((source, metric), []).append((event_at, value, payload_id))

        last_seen = heartbeat_row[0] if heartbeat_row else None
        age = (now - last_seen).total_seconds() if last_seen else None
        fair_s = int(thresholds["collector_fair_s"])
        poor_s = int(thresholds["collector_poor_s"])
        stale_s = int(thresholds["stale_metric_s"])
        collector_state = "Poor" if age is None or age >= poor_s else "Fair" if age >= fair_s else "Excellent"
        collector_reason = (
            "No recent collector heartbeat" if age is None else
            f"Heartbeat older than {poor_s}s" if age >= poor_s else
            f"Heartbeat older than {fair_s}s" if age >= fair_s else
            "Collector reporting normally"
        )
        metrics, incidents = [], []
        current_states = [("collector", "Local Collector", collector_state, collector_reason)]
        for (source, metric), observations in sorted(groups.items()):
            (at, value, state, reason), incident = evaluate_signal(metric, observations, thresholds)
            if metric != "docker_service_up" and (now - at).total_seconds() >= stale_s:
                state, reason = "Fair", "Metric data is stale"
            label = f"{source_names[source]} · {metric}" if source in source_names else metric
            current_states.append((f"{source}:{metric}", label, state, reason))
            aiops_stats = signal_aiops_stats(metric, observations, thresholds)
            metrics.append({"source_id": source, "source_name": source_names.get(source), "metric": metric, "event_at": at,
                            "value": value, "state": state, "reason": reason, "aiops": aiops_stats})
            if incident and (now - incident["event_at"]).total_seconds() < 600:
                incidents.append({"source_id": source, "source_name": source_names.get(source), **incident})
        record_transitions(cursor, tenant, current_states)
        cursor.execute(
            """SELECT id, entity_label, previous_state, new_state, reason, transitioned_at
               FROM state_transitions
               WHERE tenant = %s
               ORDER BY transitioned_at DESC, id DESC LIMIT 20""",
            (tenant,),
        )
        transitions = [
            {
                "id": row[0],
                "entity": row[1],
                "previous_state": row[2],
                "new_state": row[3],
                "reason": row[4],
                "transitioned_at": row[5],
            }
            for row in cursor.fetchall()
        ]
    correlated = correlate(incidents, upstream)
    stat_metrics = [m for m in metrics if m["aiops"]["mode"] == "statistical"]
    calibrated = sum(1 for m in stat_metrics if m["aiops"]["calibrated"])
    return {
        "collector": {
            "state": collector_state,
            "last_seen": last_seen,
            "age_seconds": age,
            "version": heartbeat_row[1] if heartbeat_row else None,
            "cpu_pct": heartbeat_row[2] if heartbeat_row else None,
            "memory_pct": heartbeat_row[3] if heartbeat_row else None,
            "config_status": heartbeat_row[4] if heartbeat_row else None,
            "region": os.environ.get("SAAS_REGION", "ap-south-1"),
        },
        "aiops": {
            "engine": "Rolling Median + MAD (Deterministic AIOps)",
            "z_threshold": 3.5,
            "window_size": 30,
            "warmup_samples": 15,
            "confirmation_readings": 3,
            "correlation_window_s": 30,
            "total_signals": len(metrics),
            "statistical_signals": len(stat_metrics),
            "calibrated_signals": calibrated,
            "active_anomalies": sum(1 for m in metrics if m["state"] in ("Fair", "Poor")),
            "correlated_incidents": len(correlated),
            "grouped_evidence": sum(len(i["evidence"]) for i in correlated if len(i["evidence"]) > 1),
        },
        "metrics": metrics,
        "incidents": correlated,
        "transitions": transitions,
    }


class ThresholdSettings(BaseModel):
    rtt_ms: Annotated[float, Field(ge=1, le=5000)] = 20.0
    cpu_pct: Annotated[float, Field(ge=1, le=90)] = 10.0
    memory_pct: Annotated[float, Field(ge=1, le=90)] = 10.0
    disk_pct: Annotated[float, Field(ge=1, le=90)] = 10.0
    packet_loss_pct: Annotated[float, Field(ge=0.5, le=100)] = 2.0
    auth_failures_30s: Annotated[int, Field(ge=1, le=1000)] = 5
    collector_fair_s: Annotated[int, Field(ge=10, le=300)] = 25
    collector_poor_s: Annotated[int, Field(ge=15, le=600)] = 50
    stale_metric_s: Annotated[int, Field(ge=5, le=300)] = 15


@app.get("/api/thresholds")
def get_thresholds(tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        return load_thresholds(cursor, tenant)


@app.put("/api/thresholds")
def save_thresholds(settings: ThresholdSettings, request: Request, tenant: str = Depends(operator)):
    if company_auth.mode() != "demo":
        member = company_auth.identity(request)
        if not member or member[2] != "admin":
            raise HTTPException(403)
    if request.headers.get("content-type", "").partition(";")[0] != "application/json":
        raise HTTPException(415)
    if settings.collector_poor_s <= settings.collector_fair_s:
        raise HTTPException(422, "Collector Poor timeout must exceed Fair timeout.")
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """INSERT INTO alert_thresholds
               (tenant, rtt_ms, cpu_pct, memory_pct, disk_pct, packet_loss_pct,
                auth_failures_30s, collector_fair_s, collector_poor_s, stale_metric_s)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
               ON CONFLICT (tenant) DO UPDATE SET
                 rtt_ms = EXCLUDED.rtt_ms,
                 cpu_pct = EXCLUDED.cpu_pct,
                 memory_pct = EXCLUDED.memory_pct,
                 disk_pct = EXCLUDED.disk_pct,
                 packet_loss_pct = EXCLUDED.packet_loss_pct,
                 auth_failures_30s = EXCLUDED.auth_failures_30s,
                 collector_fair_s = EXCLUDED.collector_fair_s,
                 collector_poor_s = EXCLUDED.collector_poor_s,
                 stale_metric_s = EXCLUDED.stale_metric_s""",
            (
                tenant, settings.rtt_ms, settings.cpu_pct, settings.memory_pct, settings.disk_pct,
                settings.packet_loss_pct, settings.auth_failures_30s,
                settings.collector_fair_s, settings.collector_poor_s, settings.stale_metric_s,
            ),
        )
    return settings.model_dump()


class RemediationRequest(BaseModel):
    incident_key: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=160)]
    metric: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    action_title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)] | None = None


def operator_actor(request: Request, tenant: str) -> str:
    member = company_auth.identity(request)
    if member:
        return member[1]
    return "operator" if tenant == "demo" else "operator-second"


@app.get("/api/remediations")
def list_remediations(tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """SELECT id, incident_key, metric, action_title, policy_check, rollback_plan,
                      status, actor, created_at, updated_at
               FROM remediation_audit
               WHERE tenant = %s
               ORDER BY created_at DESC LIMIT 30""",
            (tenant,),
        )
        return [
            {
                "id": row[0],
                "incident_key": row[1],
                "metric": row[2],
                "action_title": row[3],
                "policy_check": row[4],
                "rollback_plan": row[5],
                "status": row[6],
                "actor": row[7],
                "created_at": row[8],
                "updated_at": row[9],
            }
            for row in cursor.fetchall()
        ]


@app.post("/api/remediations/approve")
def approve_remediation(body: RemediationRequest, request: Request, tenant: str = Depends(operator)):
    if company_auth.mode() != "demo":
        member = company_auth.identity(request)
        if not member or member[2] not in ("admin", "operator"):
            raise HTTPException(403)
    if request.headers.get("content-type", "").partition(";")[0] != "application/json":
        raise HTTPException(415)
    plan = REMEDIATION_PLANS.get(body.metric)
    if not plan:
        raise HTTPException(422, "Metric is not eligible for policy-bounded remediation simulation.")
    default_title, policy_check, rollback_plan = plan
    audit_id = uuid4()
    actor = operator_actor(request, tenant)
    title = body.action_title or default_title
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """INSERT INTO remediation_audit
               (id, tenant, incident_key, metric, action_title, policy_check, rollback_plan, status, actor)
               VALUES (%s, %s, %s, %s, %s, %s, %s, 'approved', %s)
               RETURNING created_at, updated_at""",
            (audit_id, tenant, body.incident_key, body.metric, title, policy_check, rollback_plan, actor),
        )
        created_at, updated_at = cursor.fetchone()
    return {
        "id": audit_id,
        "incident_key": body.incident_key,
        "metric": body.metric,
        "action_title": title,
        "policy_check": policy_check,
        "rollback_plan": rollback_plan,
        "status": "approved",
        "actor": actor,
        "created_at": created_at,
        "updated_at": updated_at,
    }


@app.post("/api/remediations/{audit_id}/rollback")
def rollback_remediation(audit_id: UUID, request: Request, tenant: str = Depends(operator)):
    if company_auth.mode() != "demo":
        member = company_auth.identity(request)
        if not member or member[2] not in ("admin", "operator"):
            raise HTTPException(403)
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """UPDATE remediation_audit
               SET status = 'rolled_back', updated_at = now()
               WHERE id = %s AND tenant = %s AND status = 'approved'
               RETURNING id, incident_key, metric, action_title, policy_check, rollback_plan,
                         status, actor, created_at, updated_at""",
            (audit_id, tenant),
        )
        row = cursor.fetchone()
    if not row:
        raise HTTPException(404, "Active approved remediation not found")
    return {
        "id": row[0],
        "incident_key": row[1],
        "metric": row[2],
        "action_title": row[3],
        "policy_check": row[4],
        "rollback_plan": row[5],
        "status": row[6],
        "actor": row[7],
        "created_at": row[8],
        "updated_at": row[9],
    }


class WorkspacePreferences(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    time_zone: Literal["local", "UTC", "Asia/Kolkata", "Europe/London", "America/New_York"]


class MonitoredApp(BaseModel):
    url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=256)] | None


def monitor_settings(tenant):
    with database() as conn, conn.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute("SELECT url FROM monitored_apps WHERE tenant = %s", (tenant,))
        row = cursor.fetchone()
    return {"url": row[0] if row else None}


@app.get("/api/monitor")
def monitored_app(tenant: str = Depends(operator)):
    return monitor_settings(tenant)


@app.get("/api/collector/monitor")
def collector_monitor(request: Request):
    return monitor_settings(authenticate_collector(request))


@app.put("/api/monitor")
def update_monitor(target: MonitoredApp, request: Request, tenant: str = Depends(operator)):
    if company_auth.mode() != "demo":
        member = company_auth.identity(request)
        if not member or member[2] != "admin":
            raise HTTPException(403)
    if request.headers.get("content-type", "").partition(";")[0] != "application/json":
        raise HTTPException(415)
    if target.url:
        try:
            target_address(target.url)
        except ValueError:
            raise HTTPException(422, "Enter a valid http:// or https:// application URL (e.g. https://api.github.com or http://localhost:3000/health).") from None
    with database() as conn, conn.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """INSERT INTO monitored_apps (tenant, url) VALUES (%s, %s)
               ON CONFLICT (tenant) DO UPDATE SET url = EXCLUDED.url, updated_at = now()
               WHERE monitored_apps.url IS DISTINCT FROM EXCLUDED.url""",
            (tenant, target.url or None),
        )
    return {"url": target.url or None}


@app.get("/api/workspace")
def workspace_preferences(request: Request, tenant: str = Depends(operator)):
    member = company_auth.identity(request)
    if not member and company_auth.mode() != "demo":
        raise HTTPException(401)
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute("SELECT name, time_zone FROM workspace_preferences WHERE tenant = %s", (tenant,))
        saved = cursor.fetchone()
    default_name = "Primary workspace" if tenant == "demo" else "Second workspace"
    name, time_zone = saved or (default_name, "local")
    return {
        "name": name,
        "time_zone": time_zone,
        "account": member[1] if member else ("operator" if tenant == "demo" else "operator-second"),
        "role": member[2] if member else "admin",
        "manage_team": company_auth.mode() == "keycloak" and bool(member and member[2] == "admin"),
        "local_proof_available": tenant == "demo" and (
            company_auth.mode() == "demo" or
            (company_auth.mode() == "keycloak" and bool(member and member[2] == "admin"))
        ),
    }


@app.put("/api/workspace")
def save_preferences(preferences: WorkspacePreferences, request: Request, tenant: str = Depends(operator)):
    if company_auth.mode() != "demo":
        member = company_auth.identity(request)
        if not member or member[2] != "admin":
            raise HTTPException(403)
    if request.headers.get("content-type", "").partition(";")[0] != "application/json":
        raise HTTPException(415)
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """
            INSERT INTO workspace_preferences (tenant, name, time_zone) VALUES (%s, %s, %s)
            ON CONFLICT (tenant) DO UPDATE SET name = EXCLUDED.name, time_zone = EXCLUDED.time_zone
            """,
            (tenant, preferences.name, preferences.time_zone),
        )
    return preferences


class TeamMember(BaseModel):
    subject_id: UUID
    display_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    role: Literal["admin", "operator", "viewer"]


def team_admin(request: Request):
    member = company_auth.identity(request)
    if company_auth.mode() != "keycloak" or not member or member[2] != "admin":
        raise HTTPException(403)
    return member


@app.get("/api/team")
def team(member=Depends(team_admin)):
    with database() as conn:
        rows = conn.execute(
            """SELECT subject_id, display_name, role FROM company_members
               WHERE directory_id = %s AND tenant = %s AND active ORDER BY display_name""",
            (company_auth.keycloak_auth.DIRECTORY_ID, member[0]),
        ).fetchall()
    return [{"subject_id": subject, "display_name": name, "role": role, "self": subject == member[3]}
            for subject, name, role in rows]


@app.post("/api/team")
def add_team_member(details: TeamMember, request: Request, member=Depends(team_admin)):
    if request.headers.get("content-type", "").partition(";")[0] != "application/json":
        raise HTTPException(415)
    with database() as conn:
        updated = conn.execute(
            """INSERT INTO company_members (directory_id, subject_id, tenant, display_name, role)
               VALUES (%s, %s, %s, %s, %s)
               ON CONFLICT (directory_id, subject_id) DO UPDATE
                 SET display_name = EXCLUDED.display_name, role = EXCLUDED.role, active = true
               WHERE company_members.tenant = EXCLUDED.tenant AND NOT company_members.active
               RETURNING subject_id""",
            (company_auth.keycloak_auth.DIRECTORY_ID, details.subject_id, member[0], details.display_name, details.role),
        ).fetchone()
        if not updated:
            raise HTTPException(409, "This account already has a workspace membership.")
    return {"status": "added"}


@app.delete("/api/team/{subject_id}")
def remove_team_member(subject_id: UUID, member=Depends(team_admin)):
    if subject_id == member[3]:
        raise HTTPException(409, "You cannot remove your own access.")
    directory = company_auth.keycloak_auth.DIRECTORY_ID
    with database() as conn:
        changed = conn.execute(
            """UPDATE company_members SET active = false
               WHERE directory_id = %s AND subject_id = %s AND tenant = %s AND active
               RETURNING subject_id""",
            (directory, subject_id, member[0]),
        ).fetchone()
        if not changed:
            raise HTTPException(404)
        conn.execute("DELETE FROM company_sessions WHERE directory_id = %s AND subject_id = %s",
                     (directory, subject_id))
    return {"status": "removed"}


@app.get("/api/sharing")
def shared_reports(tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """
            SELECT payload_id, event_at, received_at FROM observations
            WHERE tenant = %s AND ordinal = 0
            ORDER BY received_at DESC, payload_id DESC LIMIT 12
            """,
            (tenant,),
        )
        return [
            {"payload_id": payload_id, "event_at": event_at, "received_at": received_at}
            for payload_id, event_at, received_at in cursor.fetchall()
        ]


@app.get("/api/sharing/{payload_id}")
def shared_report(payload_id: UUID, tenant: str = Depends(operator)):
    with database() as connection, connection.cursor() as cursor:
        scope(cursor, tenant)
        cursor.execute(
            """
            SELECT o.metric, o.value, o.source_id, o.event_at, o.received_at, r.digest
            FROM observations o JOIN receipts r USING (tenant, payload_id)
            WHERE o.tenant = %s AND o.payload_id = %s ORDER BY o.ordinal
            """,
            (tenant, payload_id),
        )
        records = cursor.fetchall()
    if not records:
        raise HTTPException(404, "Report not found")
    return {
        "payload_id": payload_id,
        "received_at": records[0][4],
        "sha256": records[0][5],
        "signals": [
            {"metric": metric, "value": value, "source_id": source, "event_at": event}
            for metric, value, source, event, _, _ in records
        ],
    }
