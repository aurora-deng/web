-- Run only against the explicitly approved synthetic database. All rows roll back.
BEGIN;
DO $test$
DECLARE
    actor bigint;
    conversation bigint;
    file bigint;
    message bigint;
    name text;
BEGIN
    INSERT INTO users(username,display_name,password_hash)
    VALUES('payload_' || txid_current()::text,'Synthetic payload contract','disabled') RETURNING id INTO actor;
    INSERT INTO conversations(kind,title,created_by,created_at)
    VALUES('group','Synthetic payload contract',actor,CURRENT_TIMESTAMP) RETURNING id INTO conversation;
    INSERT INTO file_objects(owner_id,original_name,media_type,expected_size,uploaded_size,sha256,state,created_at,ready_at)
    VALUES(actor,'synthetic.txt','text/plain',1,1,repeat('a',64),'ready',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
    RETURNING id INTO file;

    BEGIN
        INSERT INTO messages(conversation_id,conversation_seq,sender_id,client_message_id,body,created_at)
        VALUES(conversation,1,actor,'empty-text-rejected','',CURRENT_TIMESTAMP);
        SET CONSTRAINTS ALL IMMEDIATE;
        RAISE EXCEPTION 'empty text without an attachment was accepted';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS name = CONSTRAINT_NAME;
        IF name <> 'messages_payload_present' THEN RAISE; END IF;
    END;

    SET CONSTRAINTS ALL DEFERRED;
    INSERT INTO messages(conversation_id,conversation_seq,sender_id,client_message_id,body,created_at)
    VALUES(conversation,2,actor,'file-without-caption','',CURRENT_TIMESTAMP) RETURNING id INTO message;
    INSERT INTO message_attachments(message_id,file_id,position) VALUES(message,file,0);
    SET CONSTRAINTS ALL IMMEDIATE;
    SET CONSTRAINTS ALL DEFERRED;

    BEGIN
        DELETE FROM message_attachments WHERE message_id=message;
        SET CONSTRAINTS ALL IMMEDIATE;
        RAISE EXCEPTION 'removing the only file left an empty active message';
    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS name = CONSTRAINT_NAME;
        IF name <> 'messages_payload_present' THEN RAISE; END IF;
    END;

    INSERT INTO messages(conversation_id,conversation_seq,sender_id,client_message_id,body,created_at)
    VALUES(conversation,3,actor,'ordinary-text','synthetic text',CURRENT_TIMESTAMP);
    SET CONSTRAINTS ALL IMMEDIATE;
END;
$test$;
ROLLBACK;
SELECT 'PASS empty text rejected; file-only message accepted; attachment removal rejected; ordinary text accepted';
