BEGIN;

CREATE TABLE reading_progress (
    account_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    document_id CHAR(64) NOT NULL CHECK (document_id ~ '^[0-9a-f]{64}$'),
    mode VARCHAR(6) NOT NULL CHECK (mode IN ('read','listen')),
    chapter INTEGER NOT NULL CHECK (chapter BETWEEN 0 AND 1000000),
    position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 1000000),
    position_ms BIGINT NOT NULL CHECK (position_ms > 0),
    PRIMARY KEY (account_id, document_id, mode)
);

INSERT INTO phase11_schema_migrations(version,description) VALUES(34,'Account reading and listening progress');

COMMIT;
