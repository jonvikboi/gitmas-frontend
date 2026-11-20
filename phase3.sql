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
COMMIT;
