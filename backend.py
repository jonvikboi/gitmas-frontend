import hashlib
import json
import os
import secrets
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated, Literal
from uuid import UUID

from analysis_rules import ACTIONS, classify, correlate

import psycopg
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import BaseModel, StringConstraints, ValidationError
from starlette.concurrency import run_in_threadpool

from contract import Envelope
import company_auth


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(company_auth.router)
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
        return RedirectResponse("/login", status_code=303, headers={"Cache-Control": "no-store"})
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
            "metrics": metrics, "incidents": correlate(incidents)}


class WorkspacePreferences(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
    time_zone: Literal["local", "UTC", "Asia/Kolkata", "Europe/London", "America/New_York"]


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
        "local_proof_available": company_auth.mode() == "demo" and tenant == "demo",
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
