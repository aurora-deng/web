BEGIN;

CREATE TABLE direct_call_consent (
    conversation_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    audio BOOLEAN NOT NULL DEFAULT FALSE,
    video BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (conversation_id, user_id),
    FOREIGN KEY (conversation_id, user_id)
        REFERENCES conversation_members(conversation_id, user_id) ON DELETE CASCADE
);

INSERT INTO phase11_schema_migrations(version, description)
VALUES (30, 'independent per-member consent for direct audio and video calls');

COMMIT;
