BEGIN;

ALTER TABLE chat_thread_follows ADD COLUMN read_through BIGINT NOT NULL DEFAULT 0 CHECK (read_through >= 0);

UPDATE chat_thread_follows f
SET read_through = COALESCE((SELECT MAX(m.conversation_seq) FROM messages m
    WHERE m.conversation_id=f.conversation_id AND m.thread_root_id=f.root_id), 0);

CREATE INDEX chat_thread_follows_user_root_idx ON chat_thread_follows(user_id, root_id DESC);

INSERT INTO phase11_schema_migrations(version,description) VALUES(28,'independent read cursors and personal thread inbox');
COMMIT;
