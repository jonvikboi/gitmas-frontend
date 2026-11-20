# Gitmas latency prototype

## Live collection

Live mode is the default. The collector samples CPU and memory visible inside Docker's Linux environment, the collector volume's disk usage, and the collector's network interface counters every two seconds. It measures TCP connection time to Caddy and checks SaaS health through HTTPS. These measurements describe the Docker environment and the ingest path. The collector does not have access to Windows-wide utilization, packet-loss telemetry, or real sign-in audit logs in this setup.

Keep COLLECTOR_MODE=live in .env. To run the synthetic scenarios, use `.\start-ai-replay.ps1` and leave its terminal open. It switches to replay temporarily and restores live collection after 60 seconds. The dashboard selects the newest source's chart and signals when modes change. The synthetic privacy example remains available locally in either mode.

Run pwsh -File ./apply-phase3.ps1 with Docker Desktop running. The script builds the services, creates local credentials in the ignored .env file, and copies the public Caddy CA certificate so the collector can validate HTTPS.

- Dashboard: https://localhost:8443. Trust the local CA at .gitmas-ca/root.crt in the demo browser. The Gitmas sign-in page accepts the operator username and OPERATOR_PASSWORD from your local .env.
- Exact outbound metadata and matching delivery status: http://127.0.0.1:8091.
- In replay mode the collector emits 25 fixture windows at startup. Run docker compose restart collector to replay a fresh set. PostgreSQL and SQLite use project-specific persistent volumes.
- Use docker compose stop to stop the demo while preserving the data.

The Phase 3 prototype includes a latency chart, nine signal summaries, independent 10-second collector heartbeats, and grouped network incidents with evidence and suggested checks. It uses a synthetic development fixture with stable baselines, a gateway slowdown, a service interruption, and failed sign-ins. The official organizer stream must still be mapped and tested.

For the second tenant, run docker compose --profile second-tenant up -d --build collector-second. Use a separate browser profile and sign in as operator-second with SECOND_OPERATOR_PASSWORD from .env. The credentials determine the tenant on the server, and PostgreSQL limits each transaction to that tenant. The browser uses a server-side session with a secure cookie and an eight-hour expiration. Restarting the API signs users out. The two demo operator accounts are configured locally. Existing API clients can still authenticate with HTTP Basic.

A collector becomes Fair 25 seconds after its last heartbeat and Poor at 50 seconds. Signal data becomes Fair when over 15 seconds old. New signals show Good while the baseline warms up. Healthy signals show Excellent.

## Operator workspace

### Monitor an app on a Windows laptop

Connect both laptops to the same private Wi-Fi. On the laptop to monitor, keep Start-Windows-App.cmd and windows-health-app.ps1 in the same folder and double-click Start-Windows-App.cmd. The launcher finds the Wi-Fi address, prints the URL, and copies it to the clipboard. Keep the window open and paste the URL into Gitmas.

If automatic detection cannot find the Wi-Fi address, use ipconfig and run the script with the address explicitly:

```powershell
powershell -File .\windows-health-app.ps1 -BindAddress <that-laptop-Wi-Fi-IPv4>
```

If Windows Firewall blocks access, allow inbound TCP port 8787 on the Private profile for your local subnet using your organization's normal firewall controls.

On the Gitmas host, set MONITOR_LAN_CIDR in .env to the approved Wi-Fi subnet. For Windows Docker Desktop, generate a local MONITOR_RELAY_TOKEN, keep it in .env, and start the loopback relay with python windows_probe_relay.py. The relay lets Docker use Windows networking when its virtual network overlaps with the Wi-Fi subnet. Restart or rebuild the Gitmas services after changing these values. Keep the collector in live mode.

As a Gitmas admin, open **Systems → Monitored app** and paste the printed address. Only plain HTTP to a numeric private IPv4 address in the configured subnet, on port 8787 and path /health, is accepted. The probe follows no redirects. Gitmas sends app availability and response time in telemetry. The URL is held in the workspace's monitoring settings. You can clear the field and save to stop monitoring the app.

### Local company sign-in with Keycloak

Run `pwsh -File ./start-keycloak.ps1` to start Keycloak, initialize its private PostgreSQL database, and enable company sign-in. Open [Gitmas](https://localhost:8443/login) and choose **Continue to company sign-in**. Trust the local Caddy CA on your browser before signing in.

New realms use the Gitmas login theme. For an existing realm initialized before the theme was added, choose **Realm settings → Themes → Login theme → gitmas** in the Keycloak admin console.

Use `operator` and `OPERATOR_PASSWORD` from .env for the first workspace's admin. Use `operator-second` and `SECOND_OPERATOR_PASSWORD` for the second workspace's viewer. These accounts are imported once. Changing their passwords afterwards requires updating them in Keycloak.

The local identity console is at https://localhost:8443/identity/admin/ with username `gitmas-identity-admin` and the generated `KEYCLOAK_ADMIN_PASSWORD` from .env. To onboard someone, an identity administrator creates a user in the gitmas realm. Copy the user's ID from Keycloak. A workspace admin can then assign access in **Settings → Team access**. This also lets an admin revoke a member's Gitmas sessions. Each Keycloak account is linked to one workspace. A deployment administrator creates new workspace assignments with the membership script and configures their collectors separately.

The supplied realm and proxy are for local testing. A customer deployment needs a configured public issuer and redirect, private access to the identity admin console, customer-specific credentials, backups, and an account recovery procedure.

### Company sign-in with Microsoft Entra

Company mode uses a single Entra directory per deployment. In Entra, register a single-tenant web application and add the exact HTTPS redirect URL ending in /auth/company/callback. Assign the pilot employees to the enterprise application if your directory requires assignment.

Configure these values in the ignored local .env file or in your deployment's secret store:

```dotenv
AUTH_MODE=entra
ENTRA_TENANT_ID=
ENTRA_CLIENT_ID=
ENTRA_CLIENT_SECRET=
ENTRA_REDIRECT_URI=https://localhost:8443/auth/company/callback
```

Apply the database migration with pwsh -File ./apply-phase3.ps1. Run the following with deployment administrator access, supplying the employee's Entra user object ID from the registered directory. Use the demo workspace only for a local pilot with demo telemetry.

```powershell
./manage-company-member.ps1 -Action Grant -DirectoryId <directory-guid> -ObjectId <user-object-guid> -Workspace demo -Role viewer -DisplayName 'Pilot viewer'
./manage-company-member.ps1 -Action Revoke -DirectoryId <directory-guid> -ObjectId <user-object-guid>
```

Admins can update workspace preferences. Operators and viewers have read access to the current workspace screens. Membership is checked on protected requests, and revocation removes active Gitmas sessions. Grant and revoke are deployment administrator commands. AUTH_MODE=demo enables the local demo accounts for development.

Use Overview for a quick health check and Systems for the latest readings and check-in status. Incident evidence links to its original report in Data sharing. Each received report shows stored measurements and a verification code. The local proof panel shows the exact outgoing message and its delivery status. On localhost, the primary demo workspace can open that panel from Data sharing. In Keycloak mode, the shortcut is limited to that workspace's admins.

Settings writes the workspace display name and time display to PostgreSQL. Each workspace has its own settings and received reports. Run the startup command after pulling updates so it applies the settings migration.

## Use actual Docker lifecycle events

## Test incident detection and recovery

Run `python -m unittest -v test_analysis_rules` for normal readings, short and spaced spikes, sustained changes, recovery, immediate Docker events, and separation of unrelated faults.

To see the same behavior in Gitmas, apply the database migration with `pwsh -File ./apply-phase3.ps1`, then run `pwsh -File ./start-ai-replay.ps1` and open **Incidents**. The fixture produces a brief latency spike, then a longer gateway fault with two dependent app slowdowns. The sign-in burst stays separate. Open the network incident to see the expected ranges, source reports, and recovery time. Switch back to live collection with the live-mode instructions above.

Noisy signals require three unusual readings within the expected cadence and three normal readings for recovery. Explicit service stops remain immediate. Incident history is calculated from recent observations, with one recent episode per signal. The dependency map is configured per workspace. The sample map applies only to the replay gateway and its two sample apps.

## Use actual Docker lifecycle events

From the Gitmas folder on the Windows Docker host, run `.\start-docker-events.ps1` to start the relay in the background. Run it again after signing back into Windows. It creates a labeled, isolated test container if needed and listens for its Docker start and exit events. Logs are in .gitmas-logs. Then use:

```powershell
docker start gitmas-event-demo
docker stop -t 1 gitmas-event-demo
docker start gitmas-event-demo
```

In Gitmas, **Systems** shows the last reported container state and **Incidents** shows a stop with a link to its source report. The collector preserves Docker's event time and sends only the approved running or stopped state and a pseudonymous source ID. The raw Docker event and container name stay local. The relay uses the host's Docker CLI and sends to the loopback collector endpoint, so the collector container needs no Docker socket. Docker's retained events are bounded, so keep the relay running for live coverage.

## Demonstrate outage recovery

1. Open the local proof panel and wait for pending deliveries to reach zero.
2. Run docker compose stop proxy, then docker compose restart collector to start a fresh replay while HTTPS ingestion is unavailable.
3. Watch the pending count rise. Restart the collector again to demonstrate that queued payloads survive a process restart.
4. Run docker compose start proxy. Watch the pending count fall and compare the payload IDs and digests with the SaaS receipts.

Each collector restart replays the development fixture as new observations. An actual delivery retry preserves the stored ID and body. The proof panel shows cumulative counts and the most recent 20 payloads.

## Judge demo input

The included replay is synthetic and generates fresh event timestamps as it runs. Use the local fixture section of the proof panel to show the example private record. Compare it with the exact approved JSON and the independent SaaS receipt digest. The collector image contains the fixture. The SaaS image contains the API and dashboard.

The official organizer stream format and sample records are needed to replace this fixture and repeat the scored tests.

## Phase 3 verification on the development fixture

| Check | Result |
|---|---|
| Event to browser render | p95 0.98 s across 25 readings |
| Injected RTT anomaly to visible alert | 0.90 s |
| Last heartbeat to Poor in browser | 53.11 s, with the second tenant still Excellent |
| Outage recovery on nine-signal batches | 5 of 5 queued batches recovered, 45 observations, zero missing or duplicate observations |
| Local privacy and tenant isolation | Receipt digests matched. The fake private data stayed in the collector fixture. The second tenant could neither list nor fetch the primary tenant's receipt. |

The figures are local fixture measurements. Shared organizer-stream validation remains open.

See [Phase 4 demo walkthrough](PHASE_4_DEMO.md) for the judge presentation and evidence.
