# Gitmas — Final Tech Stack

| Layer | Stack | Purpose |
|---|---|---|
| Local collector | Python 3.12, FastAPI, Pydantic, SQLite WAL | Read the organizer stream, keep raw telemetry local, and store the exact approved payloads for the egress proof panel and retries. |
| SaaS backend | Python 3.12, FastAPI, SQLAlchemy, Alembic, PostgreSQL 18 | Authenticate collectors, isolate tenants with row-level security, and deduplicate retried payloads. |
| AIOps | Python, rolling median/MAD, dependency-based correlation | Detect abnormal behavior, group related alerts, and explain what operators should check first. |
| Dashboard | React, TypeScript, Vite, Apache ECharts | Show fleet health, charts, and incident evidence. Start with two-second polling. |
| Deployment | Docker Compose, Caddy | Run the stack reproducibly with a dedicated PostgreSQL service and HTTPS for ingestion. |
| Testing | pytest, Playwright, Toxiproxy | Verify payload rules and tenant isolation, measure browser latency, and simulate network failures to prove recovery. |

## First build milestone

Get one metric from the organizer stream into the dashboard. Match the collector's outbound SHA-256 digest to the SaaS receipt, then cut the connection and verify that every queued payload arrives without duplicates.

## Environment status

Docker Engine and Compose were verified on the laptop, and the PostgreSQL 18 and Node 24 images are cached. The application and test tooling still need setup and verification.

## What each technology does

| Technology | Simple description | Role in Gitmas |
|---|---|---|
| Python 3.12 | The programming language used to write the collector, backend, and analysis logic. | Reads telemetry, prepares safe metadata, detects anomalies, and serves API requests. |
| FastAPI | A Python framework for building HTTP APIs. | Provides local collector endpoints and SaaS endpoints for ingestion, health, incidents, and dashboard queries. |
| Pydantic | Validates structured data against explicitly defined types and rules. | Enforces the approved metadata schema, rejects unexpected fields, and checks values before transmission and at ingestion. |
| SQLite | A small database stored in files on the collector's local disk. | Stores local raw records and the durable outbox containing approved payloads awaiting delivery. |
| SQLite WAL | SQLite's write-ahead logging mode, which records database changes in a separate log before checkpointing. | Supports local reads while the collector writes. Persistent storage, appropriate durability settings, and correct transactions are also required for recovery. |
| SQLAlchemy | A Python library for working with SQL databases through models and SQL expressions. | Implements backend database access and transactions for observations, receipts, collectors, and incidents. |
| Alembic | A database migration tool used with SQLAlchemy. | Records and applies schema changes so every teammate can create the same database structure. |
| PostgreSQL 18 | The relational database used by the central SaaS. | Stores approved metadata, collector status, incidents, and delivery receipts. Unique constraints prevent duplicate processing. |
| PostgreSQL row-level security (RLS) | Database policies that control which rows an application role can read or modify. | Restricts access to the authenticated tenant. Requires correctly scoped transactions and an application role that cannot bypass the policies. |
| Rolling median | The middle value of a recent window of measurements. | Estimates a source's normal behavior while reducing the influence of occasional spikes. |
| Median absolute deviation (MAD) | Measures the typical distance of observations from their median. | Measures how unusual a new metric is compared with its recent baseline. Warm-up, minimum spread, and persistence rules handle sparse or constant data. |
| Dependency-based correlation | Rules that connect alerts using known relationships between components and their event times. | Groups gateway and dependent-service symptoms into an incident and records the evidence supporting the suspected cause. |
| React | A JavaScript library for building interactive interfaces from reusable components. | Builds the fleet dashboard, incident details, health indicators, and evidence views. |
| TypeScript | JavaScript with static type checking during development. | Helps keep frontend API responses, chart data, and UI state consistent. |
| Vite | A frontend development server and production build tool. | Runs the React development workflow and builds the dashboard's static assets. |
| Apache ECharts | A library for interactive charts and visualizations. | Displays metric trends, anomaly markers, and incident timelines. |
| Docker | Packages applications and their dependencies into containers. | Provides consistent service environments across teammates' machines. |
| Docker Compose | Defines and runs several related containers from one configuration. | Starts the collector, SaaS, private project database, HTTPS proxy, and optional test services with persistent volumes. |
| Caddy | A web server and reverse proxy with automated HTTPS support. | Accepts HTTPS connections and forwards approved requests to the SaaS API. Public certificates require suitable domain and network configuration. Local certificates require explicit client trust. |
| pytest | A Python framework for running automated tests. | Checks metadata filtering, anomaly rules, tenant isolation, deduplication, and database behavior using isolated test resources. |
| Playwright | A browser automation and end-to-end testing tool. | Exercises the dashboard and measures when a known telemetry event appears on screen. |
| Toxiproxy | A controllable TCP proxy for simulating connection failures and degraded networks. | Tests buffering, retry behavior, and recovery during outages. A separate test-only backend hook deterministically tests a lost response after a database commit. |

## Supporting mechanisms

| Mechanism | Simple description | Role in Gitmas |
|---|---|---|
| HTTPS / TLS | Encrypts traffic and verifies the server's identity when certificates are properly validated. | Protects collector-to-SaaS communication. |
| Per-collector credentials | A separate revocable credential for each enrolled collector. | Lets SaaS authenticate the collector and determine its tenant and permitted region. Store credentials outside source code. |
| HMAC source pseudonyms | A keyed transformation of local source identifiers into stable pseudonyms. | Allows SaaS to relate signals without receiving original hostnames or IP addresses. Keep the mapping and key local. |
| SHA-256 digest | A fingerprint of a specific sequence of bytes. | Lets operators compare the stored outbound body with the body SaaS received. A digest alone does not establish that a ledger is tamper-proof. |
| Payload IDs | Stable identifiers retained across retries of the same approved payload. | Let SaaS acknowledge retries without inserting observations twice. |
| Two-second polling | The dashboard requests updates every two seconds. | Provides a simple initial update mechanism whose actual browser latency is measured. |

Descriptions explain the planned implementation. Tooling installation and end-to-end behavior still require verification.
