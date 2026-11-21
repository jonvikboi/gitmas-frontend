BEGIN;
ALTER TABLE observations ADD COLUMN IF NOT EXISTS metric text NOT NULL DEFAULT 'rtt_ms';
ALTER TABLE observations ADD COLUMN IF NOT EXISTS received_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS observation_history ON observations (tenant, metric, source_id, event_at DESC);
CREATE TABLE IF NOT EXISTS collector_health (
    tenant text PRIMARY KEY,
    event_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL
);
ALTER TABLE collector_health ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON collector_health;
CREATE POLICY scope ON collector_health USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT, UPDATE ON collector_health TO gitmas_runtime;
CREATE INDEX IF NOT EXISTS recent_deliveries
    ON observations (tenant, received_at DESC, payload_id DESC) WHERE ordinal = 0;
CREATE TABLE IF NOT EXISTS workspace_preferences (
    tenant text PRIMARY KEY,
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
    time_zone text NOT NULL
);
ALTER TABLE workspace_preferences ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON workspace_preferences;
CREATE POLICY scope ON workspace_preferences USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT, UPDATE ON workspace_preferences TO gitmas_runtime;
CREATE TABLE IF NOT EXISTS company_members (
    directory_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    tenant text NOT NULL,
    display_name text NOT NULL,
    role text NOT NULL CHECK (role IN ('admin', 'operator', 'viewer')),
    active boolean NOT NULL DEFAULT true,
    PRIMARY KEY (directory_id, subject_id)
);
CREATE TABLE IF NOT EXISTS company_sessions (
    token_digest bytea PRIMARY KEY,
    directory_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    FOREIGN KEY (directory_id, subject_id) REFERENCES company_members ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS company_login_flows (
    token_digest bytea PRIMARY KEY,
    flow jsonb NOT NULL,
    expires_at timestamptz NOT NULL
);
GRANT SELECT ON company_members TO gitmas_runtime;
GRANT INSERT, UPDATE (display_name, role, active) ON company_members TO gitmas_runtime;
GRANT SELECT, INSERT, DELETE ON company_sessions, company_login_flows TO gitmas_runtime;
CREATE TABLE IF NOT EXISTS monitored_apps (
    tenant text PRIMARY KEY,
    url text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE monitored_apps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON monitored_apps;
CREATE POLICY scope ON monitored_apps USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT, UPDATE ON monitored_apps TO gitmas_runtime;
CREATE TABLE IF NOT EXISTS source_dependencies (
    tenant text NOT NULL,
    source_id varchar(32) NOT NULL,
    upstream_id varchar(32) NOT NULL,
    display_name text NOT NULL,
    PRIMARY KEY (tenant, source_id),
    CHECK (source_id <> upstream_id)
);
ALTER TABLE source_dependencies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON source_dependencies;
CREATE POLICY scope ON source_dependencies USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT ON source_dependencies TO gitmas_runtime;
ALTER TABLE collector_health ADD COLUMN IF NOT EXISTS agent_version text NOT NULL DEFAULT '1.0.0';
ALTER TABLE collector_health ADD COLUMN IF NOT EXISTS cpu_pct double precision;
ALTER TABLE collector_health ADD COLUMN IF NOT EXISTS memory_pct double precision;
ALTER TABLE collector_health ADD COLUMN IF NOT EXISTS config_status text NOT NULL DEFAULT 'ready';
CREATE TABLE IF NOT EXISTS alert_thresholds (
    tenant text PRIMARY KEY,
    rtt_ms double precision NOT NULL DEFAULT 20,
    cpu_pct double precision NOT NULL DEFAULT 10,
    memory_pct double precision NOT NULL DEFAULT 10,
    disk_pct double precision NOT NULL DEFAULT 10,
    packet_loss_pct double precision NOT NULL DEFAULT 2,
    auth_failures_30s integer NOT NULL DEFAULT 5,
    collector_fair_s integer NOT NULL DEFAULT 25,
    collector_poor_s integer NOT NULL DEFAULT 50,
    stale_metric_s integer NOT NULL DEFAULT 15
);
ALTER TABLE alert_thresholds ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON alert_thresholds;
CREATE POLICY scope ON alert_thresholds USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT, UPDATE ON alert_thresholds TO gitmas_runtime;
CREATE TABLE IF NOT EXISTS state_transitions (
    id bigserial PRIMARY KEY,
    tenant text NOT NULL,
    entity_key text NOT NULL,
    entity_label text NOT NULL,
    previous_state text,
    new_state text NOT NULL,
    reason text NOT NULL,
    transitioned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS state_transitions_recent ON state_transitions (tenant, transitioned_at DESC, id DESC);
ALTER TABLE state_transitions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON state_transitions;
CREATE POLICY scope ON state_transitions USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT ON state_transitions TO gitmas_runtime;
GRANT USAGE, SELECT ON SEQUENCE state_transitions_id_seq TO gitmas_runtime;
CREATE TABLE IF NOT EXISTS remediation_audit (
    id uuid PRIMARY KEY,
    tenant text NOT NULL,
    incident_key text NOT NULL,
    metric text NOT NULL,
    action_title text NOT NULL,
    policy_check text NOT NULL,
    rollback_plan text NOT NULL,
    status text NOT NULL CHECK (status IN ('approved', 'rolled_back')),
    actor text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS remediation_audit_recent ON remediation_audit (tenant, created_at DESC);
ALTER TABLE remediation_audit ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS scope ON remediation_audit;
CREATE POLICY scope ON remediation_audit USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT, UPDATE ON remediation_audit TO gitmas_runtime;
COMMIT;
