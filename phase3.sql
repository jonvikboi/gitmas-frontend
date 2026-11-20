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
COMMIT;
