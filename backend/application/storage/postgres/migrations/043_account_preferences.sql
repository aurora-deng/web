BEGIN;
CREATE TABLE account_preferences (
    owner_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    revision BIGINT NOT NULL CHECK(revision>0),
    theme VARCHAR(8) NOT NULL CHECK(theme IN ('dark','light')),
    reduced_motion BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO phase11_schema_migrations(version,description) VALUES(43,'Allowlisted account appearance preferences');
COMMIT;
