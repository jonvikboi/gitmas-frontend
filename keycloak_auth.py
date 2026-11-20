import hmac
import os
import secrets
from uuid import UUID

from authlib.integrations.requests_client import OAuth2Session
from authlib.jose import JsonWebToken

DIRECTORY_ID = "c32fc6b6-a898-466c-be91-05af85b57ee8"
CLIENT_ID = "gitmas"
ISSUER = "https://localhost:8443/identity/realms/gitmas"
INTERNAL = "http://keycloak:8080/identity/realms/gitmas/protocol/openid-connect"
REDIRECT = "https://localhost:8443/auth/company/callback"


class KeycloakProvider:
    def session(self):
        return OAuth2Session(
            CLIENT_ID, os.environ["KEYCLOAK_CLIENT_SECRET"], scope="openid",
            redirect_uri=REDIRECT, code_challenge_method="S256",
        )

    def initiate_auth_code_flow(self, scopes, **options):
        state = secrets.token_urlsafe(32)
        nonce = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(48)
        with self.session() as client:
            uri, _ = client.create_authorization_url(
                ISSUER + "/protocol/openid-connect/auth",
                state=state, nonce=nonce, code_verifier=verifier,
            )
        return {"auth_uri": uri, "state": state, "nonce": nonce, "verifier": verifier}

    def acquire_token_by_auth_code_flow(self, flow, query):
        if query.get("iss") != ISSUER or not hmac.compare_digest(
            query.get("state", "").encode(), flow["state"].encode()
        ):
            raise ValueError("Sign-in response doesn't match the request")
        with self.session() as client:
            token = client.fetch_token(
                INTERNAL + "/token", code=query["code"],
                code_verifier=flow["verifier"], timeout=8,
            )
        # The issuer is the browser-facing URL. Fetch its key set on the private Compose network.
        import requests
        keys = requests.get(INTERNAL + "/certs", timeout=8)
        keys.raise_for_status()
        claims = JsonWebToken(["RS256"]).decode(
            token["id_token"], keys.json(),
            claims_options={
                "iss": {"essential": True, "value": ISSUER},
                "aud": {"essential": True, "value": CLIENT_ID},
                "exp": {"essential": True},
                "sub": {"essential": True},
                "nonce": {"essential": True, "value": flow["nonce"]},
            },
        )
        claims.validate(leeway=15)
        if claims.get("azp", CLIENT_ID) != CLIENT_ID or (
            isinstance(claims["aud"], list) and len(claims["aud"]) > 1 and claims.get("azp") != CLIENT_ID
        ):
            raise ValueError("Wrong authorized party")
        return {"id_token_claims": {"tid": DIRECTORY_ID, "oid": str(UUID(claims["sub"]))}}
