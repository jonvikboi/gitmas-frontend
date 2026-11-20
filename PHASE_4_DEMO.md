# Phase 4 | Gitmas judge demo

## Before judging

Open the SaaS dashboard at https://localhost:8443 and the local proof panel at http://127.0.0.1:8091. Follow the README for local certificate trust and operator sign-in. Prepare a second browser profile for the second tenant. Keep credential values off the shared screen.

Start in live mode to show actual measurements from Docker and the connection to Gitmas. Switch to replay mode for repeatable fault scenarios. Label the input aloud. The official organizer stream still needs its format and sample records before a scored run.

## Five-minute walkthrough

1. Explain the problem. Teams need one view of their systems while keeping private records inside the customer environment.
2. Open the proof panel and expand the synthetic privacy example. Show the fake secret locally. Select an approved outbound payload and match its ID and SHA-256 digest to the SaaS receipt. Open Data sharing, paste the report reference into Find a report, and expand Verification details to compare the code.
3. In replay mode, restart the primary collector with docker compose restart collector. The fixture builds a latency baseline, then injects a spike around 36 seconds into the replay. Open Incidents and show the suggested check. Expand the readings to show the observed connection time beside its usual value. Show the separate failed sign-in evidence. Point to the grouped incident to read the latency, packet loss, and availability evidence together. Gitmas groups those signals when they share a source and occur within 30 seconds. Sign-in evidence remains separate.
4. Pause the primary collector with docker compose stop collector. Show Fair after 25 seconds and Poor after 50 seconds from its last heartbeat. Check the second tenant remains online. Restore the primary collector with docker compose start collector.
5. To demonstrate buffered delivery separately, run docker compose stop proxy while the collector is producing samples. Watch the local pending count increase. Run docker compose start proxy to restore ingress. Show pending returning to zero and compare queued IDs against SaaS receipts. Keep this interruption short so the affected payloads remain in the proof panel's latest 20 entries.

## Local evidence to cite

| Check | Measured result using the synthetic fixture |
|---|---|
| Event to dashboard | 0.98 s p95 over 25 readings |
| Injected RTT spike to visible alert | 0.90 s |
| Last heartbeat to Poor in the browser | 53.11 s |
| Outage delivery | 5 of 5 batches and 45 observations recovered, zero missing or duplicates |
| Isolation | Second tenant received 404 for the first tenant's receipt and could not list its readings |

## Judge questions

- **What leaves the customer environment?** Approved numeric summaries, timestamps, and pseudonymous source IDs. The local proof panel displays the exact approved body.
- **How do you know an outage did not lose data?** Compare the pending payload IDs and digests with the received IDs and digests after reconnect. The server creates observations only for a new receipt.
- **Why this recommendation?** The observed value exceeded the historical median and the allowed variation. The suggested check helps an operator distinguish possible causes.
- **What remains?** Validate the official organizer input and measure the scored targets again. Live local metrics cover Docker and the ingest path. The prototype groups evidence from the same source within a short time window. Correlating signals across dependency graphs and deploying to an external customer remain future work.

## Materials by judging phase

| Phase | Material |
|---|---|
| 1. Problem and ideation | [Plain-language project brief](SIMPLE_EXPLANATION.md) and [build flow](BUILD_FLOW.md) |
| 2. Architecture and technical design | [Trust boundaries, metadata rules, and reliability design](PHASE_2_DESIGN.md) |
| 3. Working prototype | [Setup and recorded verification](README.md) |
| 4. Final demo and validation | This walkthrough, live dashboard, and local proof panel |

For Phase 1, describe the situation before monitoring as a scenario. Local logs and health checks were scattered across machines, so operators had to assemble the evidence manually. Gitmas gives them a shared view of approved measurements, collector status, and related anomalies.
