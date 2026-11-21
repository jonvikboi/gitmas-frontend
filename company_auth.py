import hashlib
import os
import secrets
from functools import lru_cache
from urllib.parse import urlsplit
from uuid import UUID

import msal
import psycopg
from authlib.common.errors import AuthlibBaseError
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from psycopg.types.json import Jsonb
from requests import RequestException
import keycloak_auth

router = APIRouter()
SESSION = "__Host-gitmas_session"
FLOW = "__Host-gitmas_sso"


def database():
    url = os.environ.get("DATABASE_URL")
    if url:
        return psycopg.connect(url)
    return psycopg.connect(host="db", dbname="postgres", user="gitmas_runtime",
                           password=os.environ["RUNTIME_PASSWORD"])


def mode():
    return os.getenv("AUTH_MODE", "demo")


def digest(value):
    return hashlib.sha256(value.encode()).digest()


@lru_cache
def provider():
    if mode() == "keycloak":
        if not os.environ.get("KEYCLOAK_CLIENT_SECRET"):
            raise HTTPException(503, "Company sign-in needs configuration.")
        return keycloak_auth.KeycloakProvider(), keycloak_auth.DIRECTORY_ID, keycloak_auth.REDIRECT
    try:
        directory = str(UUID(os.environ["ENTRA_TENANT_ID"]))
        client = str(UUID(os.environ["ENTRA_CLIENT_ID"]))
        redirect = os.environ["ENTRA_REDIRECT_URI"]
        parsed = urlsplit(redirect)
        secret = os.environ["ENTRA_CLIENT_SECRET"]
        if (parsed.scheme != "https" or not parsed.hostname or parsed.username
                or parsed.password or parsed.query or parsed.fragment
                or parsed.path != "/auth/company/callback" or not secret):
            raise ValueError
    except (KeyError, ValueError):
        raise HTTPException(503, "Company sign-in needs configuration.") from None
    return msal.ConfidentialClientApplication(
        client, authority="https://login.microsoftonline.com/" + directory,
        client_credential=secret, exclude_scopes=["offline_access"], timeout=8,
    ), directory, redirect


def identity(request):
    token = request.cookies.get(SESSION, "")
    if mode() not in ("entra", "keycloak") or len(token) != 43:
        return None
    directory = keycloak_auth.DIRECTORY_ID if mode() == "keycloak" else os.getenv("ENTRA_TENANT_ID")
    if not directory:
        return None
    with database() as conn:
        return conn.execute(
            """SELECT m.tenant, m.display_name, m.role, m.subject_id FROM company_sessions s
               JOIN company_members m USING (directory_id, subject_id)
               WHERE s.token_digest = %s AND s.directory_id = %s AND s.expires_at > now() AND m.active""",
            (digest(token), directory),
        ).fetchone()


def logout(request):
    token = request.cookies.get(SESSION, "")
    if len(token) == 43:
        with database() as conn:
            conn.execute("DELETE FROM company_sessions WHERE token_digest = %s", (digest(token),))


@router.get("/auth/company")
def start(request: Request):
    if mode() not in ("entra", "keycloak"):
        raise HTTPException(404)
    try:
        client, _, redirect = provider()
        flow = client.initiate_auth_code_flow([], redirect_uri=redirect, response_mode="query")
    except (RequestException, ValueError):
        raise HTTPException(503, "Company sign-in is temporarily unavailable.") from None
    token = secrets.token_urlsafe(32)
    with database() as conn:
        conn.execute("DELETE FROM company_login_flows WHERE expires_at <= now()")
        old = request.cookies.get(FLOW, "")
        if len(old) == 43:
            conn.execute("DELETE FROM company_login_flows WHERE token_digest = %s", (digest(old),))
        conn.execute("INSERT INTO company_login_flows VALUES (%s, %s, now() + interval '10 minutes')",
                     (digest(token), Jsonb(flow)))
    response = RedirectResponse(flow["auth_uri"], 303, headers={"Cache-Control": "no-store"})
    response.set_cookie(FLOW, token, max_age=600, secure=True, httponly=True, samesite="lax")
    return response


@router.get("/auth/company/callback")
def finish(request: Request):
    if mode() not in ("entra", "keycloak"):
        raise HTTPException(404)
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    response = RedirectResponse("/login?company=denied", 303, headers=headers)
    response.delete_cookie(FLOW, secure=True, httponly=True, samesite="lax")
    token = request.cookies.get(FLOW, "")
    if len(token) != 43:
        return response
    with database() as conn:
        row = conn.execute(
            "DELETE FROM company_login_flows WHERE token_digest = %s AND expires_at > now() RETURNING flow",
            (digest(token),),
        ).fetchone()
    if not row:
        return response
    try:
        client, directory, _ = provider()
        result = client.acquire_token_by_auth_code_flow(row[0], dict(request.query_params))
        claims = result["id_token_claims"]
        if str(UUID(claims["tid"])) != directory:
            return response
        subject = UUID(claims["oid"])
    except (KeyError, TypeError, ValueError, RequestException, AuthlibBaseError):
        return response
    session = secrets.token_urlsafe(32)
    with database() as conn:
        conn.execute("DELETE FROM company_sessions WHERE expires_at <= now()")
        enrolled = conn.execute(
            """INSERT INTO company_sessions SELECT %s, directory_id, subject_id, now() + interval '8 hours'
               FROM company_members WHERE directory_id = %s AND subject_id = %s AND active
               RETURNING token_digest""",
            (digest(session), directory, subject),
        ).fetchone()
    if enrolled:
        logout(request)
        response = RedirectResponse("/", 303, headers=headers)
        response.set_cookie(SESSION, session, max_age=28800, secure=True, httponly=True, samesite="lax")
        response.delete_cookie(FLOW, secure=True, httponly=True, samesite="lax")
    return response
