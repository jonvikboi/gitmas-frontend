# Gitmas latency prototype

## Live collection

Live mode is the default. The collector samples CPU and memory visible inside Docker's Linux environment, the collector volume's disk usage, and the collector's network interface counters every two seconds. It measures TCP connection time to Caddy and checks SaaS health through HTTPS. These measurements describe the Docker environment and the ingest path. The collector does not have access to Windows-wide utilization, packet-loss telemetry, or real sign-in audit logs in this setup.

To run the synthetic scenarios, set COLLECTOR_MODE=replay in .env and run the startup command below. Set it back to live and rerun to resume live samples. The dashboard selects the newest source's chart and signals when modes change. The synthetic privacy example remains available locally in either mode.

Run pwsh -File ./apply-phase3.ps1 with Docker Desktop running. The script builds the services, creates local credentials in the ignored .env file, and copies the public Caddy CA certificate so the collector can validate HTTPS.

- Dashboard: https://localhost:8443. Trust the local CA at .gitmas-ca/root.crt in the demo browser. Sign in as operator using OPERATOR_PASSWORD from your local .env.
- Exact outbound metadata and matching delivery status: http://127.0.0.1:8091.
- In replay mode the collector emits 25 fixture windows at startup. Run docker compose restart collector to replay a fresh set. PostgreSQL and SQLite use project-specific persistent volumes.
- Use docker compose stop to stop the demo while preserving the data.

The Phase 3 prototype includes a latency chart, nine signal summaries, independent 10-second collector heartbeats, and grouped network incidents with evidence and suggested checks. It uses a synthetic development fixture with stable baselines, a gateway slowdown, a service interruption, and failed sign-ins. The official organizer stream must still be mapped and tested.

For the second tenant, run docker compose --profile second-tenant up -d --build collector-second. Use a separate browser profile and sign in as operator-second with SECOND_OPERATOR_PASSWORD from .env. The credentials determine the tenant on the server, and PostgreSQL limits each transaction to that tenant. Basic authentication and the lightweight chart are demo choices.

A collector becomes Fair 25 seconds after its last heartbeat and Poor at 50 seconds. Signal data becomes Fair when over 15 seconds old. New signals show Good while the baseline warms up. Healthy signals show Excellent.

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
