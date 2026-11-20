\getenv runtime_password RUNTIME_PASSWORD
CREATE ROLE gitmas_runtime LOGIN PASSWORD :'runtime_password';
CREATE TABLE receipts (
    tenant text NOT NULL,
    payload_id uuid NOT NULL,
    digest char(64) NOT NULL,
    PRIMARY KEY (tenant, payload_id)
);
CREATE TABLE observations (
    tenant text NOT NULL,
    payload_id uuid NOT NULL,
    ordinal integer NOT NULL,
    source_id char(32) NOT NULL,
    event_at timestamptz NOT NULL,
    value double precision NOT NULL,
    PRIMARY KEY (tenant, payload_id, ordinal),
    FOREIGN KEY (tenant, payload_id) REFERENCES receipts (tenant, payload_id)
);
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE observations ENABLE ROW LEVEL SECURITY;
CREATE POLICY scope ON receipts USING (tenant = current_setting('gitmas.tenant', true));
CREATE POLICY scope ON observations USING (tenant = current_setting('gitmas.tenant', true));
GRANT SELECT, INSERT ON receipts, observations TO gitmas_runtime;
\! touch /var/lib/postgresql/ready
