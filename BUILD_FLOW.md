# Gitmas build flow

This is the proposed implementation guide for the agreed stack. The repository currently contains planning documentation. The steps below describe work to implement and verify. See [Phase 2 technical design](PHASE_2_DESIGN.md) for the judging checkpoint.

## Outcome

Build a local collector that protects raw telemetry, forwards approved metadata reliably, and powers a tenant-isolated dashboard with explainable incidents.

## Runtime flow

Organizer stream -> local adapter -> local raw retention -> normalization and two-second aggregation -> local anomaly/security detection -> strict metadata validation -> serialize once -> durable SQLite outbox -> HTTPS ingestion -> transactional PostgreSQL receipt and observations -> incident correlation and health evaluation -> dashboard.

The raw inspector and outbound proof panel run locally. SaaS receives only approved metadata. Tenant and collector scope come from authenticated enrollment.

## Suggested repository layout

- collector/ for source adapters, processing, SQLite outbox, sender, and local proof views.
- backend/ for API, tenant scope, PostgreSQL models, migrations, health evaluation, and incidents.
- frontend/ for React dashboard and browser tests.
- contracts/ for metadata schemas, accepted fixtures, and rejected fixtures shared across components.
- tests/ for integration scenarios and deterministic stream replay.
- compose.yaml, .env.example, and README.md for reproducible setup.
- docs/ for decisions and recorded verification results.

## Build step 1 - Agree on the contract and replay input

1. Obtain the organizer stream format and representative samples. If unavailable, create a clearly labeled development fixture and an adapter boundary.
2. Define versioned metric summaries, security summaries, heartbeats, anomaly evidence, and pseudonymous dependency edges.
3. Define UTC event time, receipt time, units, bounded windows, source timezone, stable payload IDs, and allowed reason codes.
4. Use strict Pydantic schemas with unknown fields forbidden recursively. Avoid arbitrary labels and free-text outbound context.
5. Define accepted payload fixtures and rejection cases, including secret-bearing extra fields.
6. Map every required signal to an input or local derivation, including CPU, memory, disk, bandwidth, latency, packet loss, connectivity, service availability, and failed logins.

Done when collector and backend accept the same fixtures and reject the same forbidden fields. Document missing organizer inputs.

## Build step 2 - Establish a reproducible foundation

1. Add declared Python and frontend dependencies.
2. Create separate collector, backend, PostgreSQL, frontend serving, and Caddy services in Compose.
3. Give PostgreSQL a project-specific named volume and health check. Use its Compose service name from the backend.
4. Keep PostgreSQL internal by default. Restrict local inspector and test controls to local access.
5. Add secret-free .env.example, documented migrations, setup commands, and health endpoints.
6. Provision separate demo tenants and collector credentials through a repeatable setup command. Read credentials from configuration and keep them out of Git and command output.
7. Configure HTTPS certificate validation, including trust setup for a local demo.
8. Verify Docker connectivity, cached images, and existing resources before starting services. Check whether existing Adminer is usable if database inspection is needed.

Done when a teammate can follow the README and start the stack, run migrations, and reach healthy services.

## Build step 3 - Secure ingestion and tenant scope

1. Map each collector credential to a tenant, collector, and assigned region.
2. Add an ingest endpoint that validates credentials, schema, size limits, and regional assignment.
3. Create tenant-scoped collectors, payload receipts, observations, and incident tables.
4. Enforce PostgreSQL RLS with a restricted application role and transaction-local tenant scope. Use a separate migration role.
5. Insert the receipt and observations in one transaction. Acknowledge only after commit.
6. Enforce unique tenant/collector/payload identity. A retry with matching bytes returns success. The same ID with different bytes raises an integrity error.

Done when valid ingestion works and invalid credentials, wrong-region requests, cross-tenant access, and conflicting retries are rejected.

## Build step 4 - Deliver one metric end to end

1. Implement the organizer adapter and one metric first.
2. Keep raw input in local storage under configurable retention and access controls.
3. Derive HMAC source pseudonyms using a local key and keep the original mapping local.
4. Project only approved values into a new metadata object.
5. Serialize once and persist the exact bytes, digest, ID, and pending status in SQLite.
6. Send those stored bytes over HTTPS. Independently hash the received body at SaaS ingress.
7. Render the stored observation in a React chart using two-second polling.
8. Match the outbound digest to the SaaS receipt and record actual browser latency.

Done when one live record can be traced from source event to rendered chart with matching payload identity and body digest.

## Build step 5 - Durable delivery and fleet health

1. Retry transient failures with capped exponential backoff and jitter, preserving IDs and bytes.
2. Retain pending data across collector restarts on a persistent local volume.
3. If the source supports replay, advance its checkpoint only with a durable handoff.
4. Surface permanent validation/authentication failures, queue depth, oldest pending age, and capacity exhaustion.
5. Send fresh heartbeats independently of backlog delivery.
6. Use server receipt time of fresh heartbeats for collector liveness. Show version, resource usage, last seen, and configuration state.
7. Mark collector health Poor within the proposed 60-second limit and track monitored-system freshness separately.
8. Put late records in charts by event time. Prevent old backlog from overwriting newer current health.
9. Define late-event incident handling and visibly flag implausible clock offsets.

Done when disconnect, process restart, reconnect, duplicate delivery, and reordered arrival preserve correct observations and health.

## Build step 6 - Full telemetry and explainable AIOps

1. Extend the local adapter and summaries to all required signals.
2. Detect repeated failed logins locally and export bounded counts and reason codes.
3. Maintain rolling median/MAD baselines per source and metric, with warm-up, minimum spread, practical change limits, and persistence.
4. Freeze or control baseline updates during an active incident.
5. Export bounded anomaly evidence, including observed value, expected range, window, and detector version.
6. Correlate by tenant, pseudonymous dependency, site, event time, and symptom type.
7. Merge duplicate evidence idempotently. Keep unrelated simultaneous security and network events separate.
8. Generate recommendations from explicit evidence and rules. Show the leading hypothesis, supporting signals, and next diagnostic step.
9. Configure Excellent, Good, Fair, and Poor health rules with timestamped reasons and recovery hysteresis.

Done when a gateway fault explains dependent-service slowdown, an unrelated login burst stays separate, and recovery does not cause state flapping.

## Build step 7 - Operator experience and authentication

1. Add operator authentication with a maintained authentication library or provider selected during implementation. Store password hashes if using local accounts and use secure session handling.
2. Resolve tenant membership server-side and protect every dashboard/API lookup.
3. Build fleet overview, source trends, incident evidence, and delivery status.
4. Build the local-only raw inspector and exact outbound proof panel.
5. Let the operator match a payload ID and digest with its SaaS receipt without forwarding raw data to SaaS.
6. Show stale data, warm-up, pending delivery, and data-quality problems explicitly.

Done when two tenant sessions remain isolated and each incident can be explained from its displayed evidence.

## Build step 8 - Run adversarial verification

Use pytest for policy and integration behavior, Playwright for actual browser behavior, and Toxiproxy for connection faults. Use isolated test resources.

- Inject a fake secret and inspect the actual collector-to-SaaS body.
- Reject extra fields and invalid values at both boundaries.
- Verify tenant isolation using direct record IDs as well as list endpoints.
- Disconnect one collector while another stays online.
- Restart a collector with a pending queue.
- Drop the response after a committed ingest using a test-only hook. Confirm the retry adds no duplicate observation or incident evidence.
- Replay duplicate and out-of-order payloads and compare ID sets.
- Inject related network/service symptoms and an independent login burst.
- Verify health recovery and baseline warm-up.
- Measure source-event-to-browser-render p95, breach-to-alert delay, and offline detection.

Proposed targets from the brief are p95 at most 10 seconds, alert creation within 15 seconds, and offline detection within 60 seconds. Confirm organizer values. Report steady-state latency separately from intentional outage recovery. Record clock alignment or measured offsets.

Done when results include actual timestamps, sample counts, missing IDs, duplicate counts, and known limits.

## Build step 9 - Rehearse and deliver

1. Run the organizer stream through the real application.
2. Rehearse secret injection, network degradation, login burst, outage, replay, and tenant isolation.
3. Show the exact outbound body, matching receipt, incident reasoning, and measured results.
4. Verify a fresh-clone setup and document remaining external requirements.
5. Deploy only with available hosting credentials and verified regional configuration. Each residency region needs appropriate storage, backups, and supporting services.
6. Add a safe approval/remediation simulation only after required scenarios pass.

Done when the complete flow runs live and the team can state what is implemented, measured, and still pending.

## Suggested 24-hour allocation

| Hours | Focus |
|---|---|
| 0-2 | Contracts, stream samples, responsibilities |
| 2-6 | Foundation, collector authentication, one metric end to end |
| 6-11 | Durable delivery, isolation, fleet health |
| 11-16 | Full telemetry, anomalies, correlation, operator access |
| 16-21 | Browser measurements and fault injection |
| 21-24 | Fixes, fresh setup verification, demo rehearsal |

Three suggested owners are collector/privacy, backend/database/security, and dashboard/replay/verification. They can work concurrently once the contract is agreed. Authentication for ingestion belongs in the first working flow. Operator login must be ready before tenant dashboards are exposed.