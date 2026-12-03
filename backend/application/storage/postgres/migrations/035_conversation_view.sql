BEGIN;

CREATE TABLE conversation_view_preferences (
    conversation_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    pinned BOOLEAN NOT NULL DEFAULT FALSE,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    revision BIGINT NOT NULL DEFAULT 1 CHECK (revision > 0),
    PRIMARY KEY (user_id,conversation_id),
    FOREIGN KEY (conversation_id,user_id) REFERENCES conversation_members(conversation_id,user_id) ON DELETE CASCADE
);

INSERT INTO phase11_schema_migrations(version,description) VALUES(35,'Private conversation list view preferences');

COMMIT;
