# Gitmas Phase 2 | Architecture and technical design

## Trust boundary

```mermaid
flowchart LR
  subgraph Local["Customer environment"]
    A["Organizer stream"] --> B["Collector adapter"]
    B --> R["Local raw store"]
    B --> C["Project safe fields, aggregate, detect"]
    C --> P["Validate outbound policy"]
    P --> Q["SQLite outbox"]
    Q --> L["Local proof panel"]
  end
  subgraph Region["Assigned SaaS region"]
    I["Caddy and FastAPI"] --> D["Private PostgreSQL"]
    D --> W["Incident worker"]
    W --> D
    D --> I
  end
  Q -->|"HTTPS with collector credential"| I
  U["Operator browser"] -->|"HTTPS with operator session"| I
```

The collector drops raw messages, hostnames, addresses, credentials, and arbitrary labels from outbound records. Derive source IDs as the first 128 bits of HMAC-SHA-256 over a canonical source identifier with a tenant-specific local key. Keep raw records local for 24 hours by default and acknowledged proof records for seven days. Pending payloads use a separately monitored capacity limit. Show the exact queued bytes and their SHA-256 digest locally before sending. SaaS hashes the received bytes and records its own digest.

## Metadata contract v1

Use UTF-8 JSON over HTTPS. Reject unknown fields at every level, duplicate JSON keys, invalid discriminator values, and non-finite numbers. Limit bodies to 64 KiB and envelopes to 128 records. Every field listed for a type is required. Reject unsupported schema versions.

```json
{
  "schema_version": 1,
  "payload_id": "7f22f0e4-725a-4c03-9e3f-fe258c1b624d",
  "records": [
    {
      "kind": "metric",
      "source_id": "b80a1f237afd2d9c1eb32d48e17a87d4",
      "event_at": "2026-11-20T09:30:06Z",
      "source_timezone": "Asia/Kolkata",
      "metric": "rtt_ms",
      "value": 188,
      "samples": 4
    }
  ]
}
```

Envelope fields are exactly those shown. Generate a UUID once per serialized envelope and reuse it on retry. Every record requires kind, event_at (UTC RFC 3339 ending in Z), and source_timezone (validated IANA zone or UTC). Metric, security, anomaly, and dependency records also require source_id (32 lowercase hex characters).

| Kind | Additional allowed fields |
|---|---|
| metric | metric from the mapping below, value finite and within the metric range, samples integer 1–10000 |
| security | reason fixed to auth_failure_burst, count integer 1–1000000, window_s fixed to 30 |
| anomaly | metric from mapping, observed and baseline within that metric range, deviation finite and nonnegative, detector_version fixed to 1 |
| dependency | upstream_id in source ID format and distinct from source_id. source_id identifies the dependent service |
| heartbeat | agent_version as three dot-separated integers of 1–5 digits each, cpu_pct and memory_pct in 0–100, config_status in ready/degraded |

Metric event time is the two-second window end. Security event time is the trailing-window evaluation time. Heartbeat event time is emission time. UTC is the fallback only when the source timezone is unavailable and the event timestamp itself is unambiguous.

## Signal adapter

| Metric | Organizer adapter input | Local summary every 2 s and valid range |
|---|---|---|
| cpu_pct | CPU utilization sample | Mean, 0–100 |
| memory_pct | Memory utilization sample | Mean, 0–100 |
| disk_pct | Disk utilization sample | Max, 0–100 |
| bandwidth_bps | Cumulative interface bytes or explicit rate | Counter delta × 8 / elapsed seconds or mean rate, ≥0 |
| rtt_ms | Latency samples | Nearest-rank p95, ≥0 |
| packet_loss_pct | Sent/lost counts or reported loss samples | 100 × total lost / total sent when counts exist and total sent is positive, otherwise mean reported loss, 0–100 |
| reachable | Probe result | Latest 0 or 1 |
| service_up | Availability result | Latest 0 or 1 |

Use event-time windows. Emit only populated summaries. Skip counter resets and zero-duration intervals. Count normalized failed sign-ins over a rolling 30 seconds, emit on crossing five and suppress repeats for 30 seconds. The organizer's field names, cadence, and availability still need confirmation against a sample. Use a clearly labeled fixture during development.

## Authentication, delivery, and residency

- Enroll each collector with a unique bearer credential whose digest is stored server-side. Resolve tenant, site, collector, and assigned region from enrollment. Use certificate-validated HTTPS and separate authenticated operator sessions.
- Set tenant scope per PostgreSQL transaction. Enforce RLS on tenant-owned tables with a runtime role that cannot bypass policies. Keep PostgreSQL private to the Compose network.
- Write receipts and observations in one database transaction keyed by tenant, collector, and payload ID. Acknowledge after commit. A repeat with the same digest succeeds without another insert. A repeat with a changed digest returns 409.
- The SQLite sender retries transient errors with capped backoff, preserving the body and ID. Surface permanent failures and queue capacity errors locally. Keep source checkpoints with the durable handoff when replay is supported.
- Collectors use the region URL assigned at enrollment. Reject a collector at any other region before writing. Use one assigned region in the demo. For multiple regions, deploy each API, database, worker, and backup set in its assigned region with cross-region replication disabled by default.
- Display history by UTC event time, with receipt time kept separately. Late data fills historical charts. Reevaluate recent incident evidence up to two minutes late. Older backlog never replaces fresher live health.
- Start sizing against 100 collectors sending one window batch every two seconds, or about 50 ingest requests per second before retries and heartbeats. Measure that workload before claiming capacity. Use indexed tenant/time queries and a database-backed incident worker with persistent work items and idempotent processing.

## Detection and health defaults

For CPU, memory, latency, and loss, compare a sample with the median of the previous 30 eligible windows. Require 15 windows for warm-up. Flag sustained deviations for two windows when the robust score exceeds 3.5 and the absolute change exceeds 10 percentage points for CPU/memory, 20 ms for latency, or 2 percentage points for loss. Divide absolute deviation by the greater of 1.4826 × MAD and 1 in metric units. Exclude active anomaly windows from baseline updates. Service-down and connectivity loss can raise immediate critical evidence.

Correlate alerts in the same tenant and site when a configured dependency and a 30-second event-time window connect them. Use unique evidence IDs so retries cannot duplicate incident entries. Keep independent authentication bursts separate. For a gateway incident, show the baseline, observed latency/loss, affected services, and the dependency supporting the recommendation to check gateway interface errors and compare a second probe.

| State | Initial rule |
|---|---|
| Excellent | Fresh data, baseline ready, and no active symptoms |
| Good | Fresh data with warm-up or an isolated mild deviation |
| Fair | Sustained anomaly or collector heartbeat age ≥25 seconds |
| Poor | Critical service failure or collector heartbeat age ≥50 seconds |

Heartbeat every 10 seconds without backlog replay. Verify freshness before advancing liveness, then use server receipt time. Evaluate stale state at least every two seconds. Track monitored service freshness independently using a threshold appropriate to the input cadence. Require two fresh healthy observations before clearing a metric warning and record each transition with its UTC timestamp and reason.

## First prototype and judging checks

Start with organizer-shaped RTT data, authenticated ingestion, one dashboard chart, and a local proof panel. Demonstrate a fake secret stays local and match the exact body digest at both ends. Disconnect and restart the collector, drop an ACK after database commit, then compare missing IDs and duplicate observations. Verify a second tenant cannot read the first tenant's records. Measure event-to-browser p95 ≤10 s, injected breach-to-alert ≤15 s, and offline detection ≤60 s on the organizer stream. These are acceptance targets, with actual measurements pending implementation.