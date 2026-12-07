BEGIN;

-- File-only messages may have no caption. Check their final transaction state,
-- after the attachment is inserted; empty text-only messages remain forbidden.
ALTER TABLE messages DROP CONSTRAINT messages_body_size;
ALTER TABLE messages ADD CONSTRAINT messages_body_size
    CHECK (octet_length(body) BETWEEN 0 AND 16384);

CREATE FUNCTION phase11_check_message_payload() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE target_message bigint;
BEGIN
    IF TG_TABLE_NAME = 'messages' THEN
        IF NEW.state <> 'active' OR octet_length(NEW.body) > 0 THEN
            RETURN NULL;
        END IF;
        target_message := NEW.id;
    ELSE
        target_message := OLD.message_id;
    END IF;
    IF EXISTS (
        SELECT 1 FROM messages m
        WHERE m.id = target_message AND m.state = 'active'
          AND octet_length(m.body) = 0
          AND NOT EXISTS (SELECT 1 FROM message_attachments a WHERE a.message_id = m.id)
    ) THEN
        RAISE EXCEPTION 'active messages require text or an attachment'
            USING ERRCODE = '23514', CONSTRAINT = 'messages_payload_present';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER messages_payload_present
AFTER INSERT OR UPDATE ON messages
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION phase11_check_message_payload();

CREATE CONSTRAINT TRIGGER attachments_preserve_message_payload
AFTER DELETE OR UPDATE ON message_attachments
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
EXECUTE FUNCTION phase11_check_message_payload();

INSERT INTO phase11_schema_migrations(version,description)
VALUES (44,'File-only messages and deferred message payload integrity');
COMMIT;
