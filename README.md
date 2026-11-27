<div align="center">

# 🛡️ Gitmas
### Privacy-Preserving Telemetry, Deterministic AIOps & Multi-Tenant Observability

[![React 19](https://img.shields.io/badge/React-19-2b4379?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-385693?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-Python%203.12-0ea5e9?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18%20RLS-1d2d49?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Apache ECharts](https://img.shields.io/badge/Apache%20ECharts-6.1-243755?style=for-the-badge&logo=apacheecharts&logoColor=white)](https://echarts.apache.org/)
[![Vercel Ready](https://img.shields.io/badge/Vercel-Frontend%20Demo-000000?style=for-the-badge&logo=vercel&logoColor=white)](vercel.json)

**Gitmas** separates *raw local telemetry* from *approved central observability* — keeping hostnames, IP addresses, and private records inside a local SQLite WAL collector while streaming pseudonymous, schema-validated, SHA-256-verifiable metrics to a row-level-security (RLS) isolated SaaS workspace.

</div>

---

## ✨ Key Capabilities

- **🔒 Privacy-First Edge Collection:** Raw telemetry stays local in SQLite WAL; only strict Pydantic-approved metadata with HMAC pseudonyms leaves the host.
- **🧠 Deterministic AIOps Engine:** Rolling Median + MAD (`z = 3.5`, 30-sample window, 3-reading confirmation) detects anomalies, correlates dependent services, and surfaces remediation plans with policy checks & rollback steps.
- **🏢 Multi-Tenant PostgreSQL RLS:** Each workspace (`operator`, `operator-second`) is isolated at the database transaction layer, with optional **Keycloak** or **Microsoft Entra** company sign-in.
- **📦 Outage-Resilient Delivery & Proof:** Local outbox queues survive proxy/network outages and collector restarts without missing or duplicating observations, verifiable via matching SHA-256 payload digests.
- **🎨 Interactive Frontend:** Sculpted 3D-inspired landing experience, gliding silk sign-in canvas, live animated wavy pillar sidebar, Apache ECharts latency & health visualizations, and a zero-backend Vercel demo mode.

---

## 🏗️ Architecture

```mermaid
flowchart LR
  Host["Host / Docker / Windows App"] -->|"Raw telemetry (stays local)"| Collector["Local Collector (FastAPI + SQLite WAL)"]
  Collector -->|"Approved JSON + HMAC pseudonym + SHA-256"| Proxy["Caddy HTTPS Proxy"]
  Proxy -->|"mTLS / Per-collector token"| SaaS["SaaS API (FastAPI + AIOps Engine)"]
  SaaS -->|"Tenant-scoped transactions"| DB[("PostgreSQL 18 (RLS)")]
  SaaS -->|"2s live polling"| UI["React 19 + ECharts Workspace"]
```

---

## 🚀 Quick Start

### Option A: Frontend-Only Demo (Vercel / Local Node)
Deploy `jonvikboi/gitmas-frontend` directly to **Vercel** using the included [vercel.json](vercel.json), [scripts/build-vercel.mjs](scripts/build-vercel.mjs), and serverless demo API [api/[...path].mjs](api/%5B...path%5D.mjs) — no Docker or PostgreSQL required.

```powershell
# Build both embedded React bundles and assemble dist/
npm --prefix frontend install
npm --prefix frontend run build:embed
npm --prefix frontend run build:workspace
node scripts/build-vercel.mjs
```

- **Landing page:** `/` (`dist/index.html`)
- **Sign-in page:** `/login` (`dist/login.html` — any non-empty username/password works in demo mode)
- **Workspace dashboard:** `/dashboard` (`dist/dashboard.html`)

---

### Option B: Full Stack (Docker Compose + PostgreSQL 18 + Caddy)

Run `pwsh -File ./apply-phase3.ps1` with Docker Desktop running. The script builds the services, creates local credentials in the ignored `.env` file, and copies the public Caddy CA certificate so the collector can validate HTTPS.

- **Dashboard:** `https://localhost:8443` — trust the local CA at `.gitmas-ca/root.crt` in your browser and sign in with `operator` and `OPERATOR_PASSWORD` from `.env`.
- **Local Proof Panel:** `http://127.0.0.1:8091` — inspect exact outbound metadata and delivery status.
- **Stop while preserving data:** `docker compose stop`

#### Live Collection vs. Synthetic Replay
- **Live mode (`COLLECTOR_MODE=live`, default):** Samples Docker Linux CPU, memory, disk usage, network interface counters every 2 seconds, TCP connect time to Caddy, and SaaS HTTPS health.
- **Synthetic replay (`.\start-ai-replay.ps1`):** Emits 25 fixture windows (stable baselines, gateway slowdown, service interruption, failed sign-ins) for 60 seconds before restoring live mode. Run `docker compose restart collector` to replay a fresh batch.

#### Multi-Tenant Isolation
Start the second tenant with:
```powershell
docker compose --profile second-tenant up -d --build collector-second
```
Sign in on a separate browser profile as `operator-second` (`SECOND_OPERATOR_PASSWORD` from `.env`). Credentials determine the tenant on the server, and PostgreSQL RLS limits each transaction to that tenant (8-hour secure session cookies; HTTP Basic supported for API clients).

> **Health Cadence:** Collectors turn `Fair` after **25s** without a heartbeat and `Poor` after **50s**. Signals turn `Fair` when older than **15s**, show `Good` during baseline warm-up, and `Excellent` when healthy.

---

## 🛠️ Operator & Enterprise Workflows

<details>
<summary><strong>1. Monitor an app on another Windows laptop</strong></summary>

1. Connect both laptops to the same private Wi-Fi.
2. On the target laptop, keep `Start-Windows-App.cmd` and `windows-health-app.ps1` in the same folder and double-click `Start-Windows-App.cmd` (or run explicitly if auto-detection fails):
   ```powershell
   powershell -File .\windows-health-app.ps1 -BindAddress <that-laptop-Wi-Fi-IPv4>
   ```
3. Allow inbound TCP port `8787` on the **Private** firewall profile for your local subnet if blocked.
4. On the Gitmas host, set `MONITOR_LAN_CIDR` in `.env` to your Wi-Fi subnet. On Windows Docker Desktop, generate `MONITOR_RELAY_TOKEN` in `.env` and start `python windows_probe_relay.py`, then rebuild/restart services.
5. In **Systems → Monitored app**, paste the printed URL (`http://<private-ipv4>:8787/health`). Clear and save to stop monitoring.

</details>

<details>
<summary><strong>2. Local company sign-in with Keycloak</strong></summary>

1. Run `pwsh -File ./start-keycloak.ps1` to launch Keycloak with its private PostgreSQL database.
2. Open `https://localhost:8443/login` (with Caddy CA trusted) and choose **Continue to company sign-in**.
3. For realms created before the theme was added, set **Realm settings → Themes → Login theme → `gitmas`**.
4. Default imported accounts: `operator` (`OPERATOR_PASSWORD`) as workspace admin and `operator-second` (`SECOND_OPERATOR_PASSWORD`) as second-workspace viewer.
5. Admin console: `https://localhost:8443/identity/admin/` (`gitmas-identity-admin` / `KEYCLOAK_ADMIN_PASSWORD`). Onboard users in Keycloak, then assign workspace access in **Settings → Team access**.

</details>

<details>
<summary><strong>3. Company sign-in with Microsoft Entra</strong></summary>

Register a single-tenant web application in Entra with redirect URI `https://localhost:8443/auth/company/callback` and configure `.env`:

```dotenv
AUTH_MODE=entra
ENTRA_TENANT_ID=
ENTRA_CLIENT_ID=
ENTRA_CLIENT_SECRET=
ENTRA_REDIRECT_URI=https://localhost:8443/auth/company/callback
```

Apply migrations (`pwsh -File ./apply-phase3.ps1`) and manage workspace access with:

```powershell
./manage-company-member.ps1 -Action Grant -DirectoryId <directory-guid> -ObjectId <user-object-guid> -Workspace demo -Role viewer -DisplayName 'Pilot viewer'
./manage-company-member.ps1 -Action Revoke -DirectoryId <directory-guid> -ObjectId <user-object-guid>
```

</details>

<details>
<summary><strong>4. Docker lifecycle events relay</strong></summary>

Run `.\start-docker-events.ps1` on the Windows Docker host (logs in `.gitmas-logs/`), then test lifecycle transitions:

```powershell
docker start gitmas-event-demo
docker stop -t 1 gitmas-event-demo
docker start gitmas-event-demo
```

**Systems** displays the last reported container state and **Incidents** records stops with links to source reports while keeping raw Docker events and container names local.

</details>

<details>
<summary><strong>5. Outage recovery & judge verification</strong></summary>

1. Open the local proof panel (`http://127.0.0.1:8091`) and confirm pending deliveries are `0`.
2. Stop the proxy and restart the collector: `docker compose stop proxy` → `docker compose restart collector`.
3. Observe pending counts rise; restart the collector again to prove queued payloads survive process restarts.
4. Restore the proxy (`docker compose start proxy`) and verify pending counts drop to zero with matching payload IDs and SHA-256 digests.

</details>

---

## 🧪 Testing & Verification

Run the AIOps unit test suite (normal readings, spikes, sustained changes, recovery, Docker events, fault separation):

```powershell
python -m unittest -v test_analysis_rules
```

| Check | Measured Result (Development Fixture) |
|---|---|
| Event to browser render | **p95 0.98 s** across 25 readings |
| Injected RTT anomaly to visible alert | **0.90 s** |
| Last heartbeat to `Poor` in browser | **53.11 s** (second tenant remained `Excellent`) |
| Outage recovery (9-signal batches) | **5 / 5** queued batches recovered (45 observations, 0 missing/duplicate) |
| Local privacy & tenant isolation | Receipt digests matched; fake private data stayed local; cross-tenant listing/fetching blocked |

---

## 📚 Additional Docs

- [TECH_STACK.md](TECH_STACK.md) — full breakdown of every layer and security mechanism
- [PHASE_4_DEMO.md](PHASE_4_DEMO.md) — judge walkthrough & presentation evidence
