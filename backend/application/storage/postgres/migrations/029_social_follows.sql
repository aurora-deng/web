BEGIN;

CREATE TABLE user_follows (
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (owner_id, target_id),
    CHECK (owner_id <> target_id)
);
CREATE INDEX user_follows_target_owner ON user_follows(target_id, owner_id);

CREATE TABLE direct_message_privacy (
    user_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    audience TEXT NOT NULL CHECK (audience IN ('friends', 'followers', 'everyone'))
);

-- A mutual follow is computed from its two directions. Accepted legacy
-- invitations remain an independent source of friendship.
CREATE VIEW active_friendships AS
SELECT user_low_id, user_high_id FROM friendships
UNION ALL
SELECT outgoing.owner_id, outgoing.target_id
FROM user_follows outgoing
JOIN user_follows incoming
  ON incoming.owner_id = outgoing.target_id AND incoming.target_id = outgoing.owner_id
WHERE outgoing.owner_id < outgoing.target_id;

CREATE FUNCTION lock_social_pair(first_id BIGINT, second_id BIGINT)
RETURNS VOID LANGUAGE SQL AS $$
    SELECT pg_advisory_xact_lock(hashtextextended(
        'contacts:' || LEAST(first_id, second_id) || ':' || GREATEST(first_id, second_id), 0))
$$;

-- The checks run after obtaining the same pair lock as a block or explicit
-- removal, so a concurrent follow cannot survive a newly committed block.
CREATE FUNCTION write_user_follow(actor BIGINT, peer BIGINT, enabled BOOLEAN)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
BEGIN
    IF actor = peer THEN
        RETURN FALSE;
    END IF;
    PERFORM lock_social_pair(actor, peer);
    IF enabled THEN
        IF (SELECT count(*) FROM users WHERE id IN (actor, peer) AND NOT disabled AND NOT ai_account) <> 2
           OR EXISTS (SELECT 1 FROM user_blocks WHERE
               (blocker_id = actor AND blocked_id = peer) OR
               (blocker_id = peer AND blocked_id = actor)) THEN
            RETURN FALSE;
        END IF;
        INSERT INTO user_follows(owner_id, target_id) VALUES (actor, peer)
        ON CONFLICT DO NOTHING;
    ELSE
        DELETE FROM user_follows WHERE owner_id = actor AND target_id = peer;
        IF FOUND AND NOT EXISTS (SELECT 1 FROM friendships
           WHERE user_low_id = LEAST(actor, peer) AND user_high_id = GREATEST(actor, peer)) THEN
            DELETE FROM contact_preferences WHERE
                (owner_id = actor AND contact_id = peer) OR
                (owner_id = peer AND contact_id = actor);
        END IF;
    END IF;
    RETURN TRUE;
END;
$$;

CREATE FUNCTION remove_follows_on_block()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    PERFORM lock_social_pair(NEW.blocker_id, NEW.blocked_id);
    DELETE FROM user_follows WHERE
        (owner_id = NEW.blocker_id AND target_id = NEW.blocked_id) OR
        (owner_id = NEW.blocked_id AND target_id = NEW.blocker_id);
    RETURN NEW;
END;
$$;

CREATE TRIGGER user_blocks_remove_follows BEFORE INSERT ON user_blocks
FOR EACH ROW EXECUTE FUNCTION remove_follows_on_block();

CREATE FUNCTION remove_social_friend(actor BIGINT, peer BIGINT)
RETURNS BOOLEAN LANGUAGE plpgsql AS $$
DECLARE
    exists_friend BOOLEAN;
BEGIN
    PERFORM lock_social_pair(actor, peer);
    SELECT EXISTS (SELECT 1 FROM active_friendships
        WHERE user_low_id = LEAST(actor, peer) AND user_high_id = GREATEST(actor, peer))
    INTO exists_friend;
    IF NOT exists_friend THEN
        RETURN FALSE;
    END IF;
    DELETE FROM friendships
        WHERE user_low_id = LEAST(actor, peer) AND user_high_id = GREATEST(actor, peer);
    DELETE FROM user_follows WHERE owner_id = actor AND target_id = peer;
    DELETE FROM contact_preferences WHERE
        (owner_id = actor AND contact_id = peer) OR
        (owner_id = peer AND contact_id = actor);
    RETURN TRUE;
END;
$$;

INSERT INTO phase11_schema_migrations(version, description)
VALUES (29, 'directional account follows, reciprocal friendship and direct-message privacy');

COMMIT;
