BEGIN;

ALTER TABLE model_versions
  ADD COLUMN IF NOT EXISTS parameter_count BIGINT CHECK (parameter_count > 0),
  ADD COLUMN IF NOT EXISTS context_window INTEGER CHECK (context_window > 0);

CREATE TABLE assistant_model_connections (
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id UUID NOT NULL,
    source VARCHAR(8) NOT NULL CHECK (source IN ('ollama','custom')),
    display_name VARCHAR(80) NOT NULL,
    model_id VARCHAR(160) NOT NULL,
    base_url VARCHAR(2048) NOT NULL,
    secret_ref UUID,
    version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
    PRIMARY KEY (owner_id,id),
    CHECK (source='custom' OR secret_ref IS NULL)
);

CREATE TABLE assistant_model_defaults (
    owner_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    ai_account_id BIGINT REFERENCES users(id) ON DELETE CASCADE,
    connection_id UUID,
    FOREIGN KEY (owner_id,connection_id) REFERENCES assistant_model_connections(owner_id,id) ON DELETE CASCADE,
    CHECK ((ai_account_id IS NULL) <> (connection_id IS NULL))
);

INSERT INTO phase11_schema_migrations(version, description) VALUES (40, 'Assistant model registry');

COMMIT;
