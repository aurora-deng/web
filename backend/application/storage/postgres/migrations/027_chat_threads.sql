BEGIN;

ALTER TABLE messages ADD COLUMN thread_root_id BIGINT;
ALTER TABLE messages ADD CONSTRAINT messages_conversation_and_id_unique UNIQUE (conversation_id,id);
ALTER TABLE messages ADD CONSTRAINT messages_thread_root_same_conversation
    FOREIGN KEY (conversation_id,thread_root_id) REFERENCES messages(conversation_id,id);
ALTER TABLE messages ADD CONSTRAINT messages_thread_root_precedes_reply
    CHECK (thread_root_id IS NULL OR thread_root_id < id);
CREATE INDEX messages_thread_replies_idx ON messages(conversation_id,thread_root_id,conversation_seq DESC)
    WHERE thread_root_id IS NOT NULL;

CREATE TABLE chat_thread_follows (
    conversation_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    root_id BIGINT NOT NULL,
    PRIMARY KEY (conversation_id,user_id,root_id),
    FOREIGN KEY (conversation_id,user_id) REFERENCES conversation_members(conversation_id,user_id) ON DELETE CASCADE,
    FOREIGN KEY (conversation_id,root_id) REFERENCES messages(conversation_id,id) ON DELETE CASCADE
);

INSERT INTO phase11_schema_migrations(version,description) VALUES(27,'chat thread replies and per-member follows');
COMMIT;
