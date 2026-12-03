BEGIN;

CREATE TABLE hot_topic_clicks (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id BIGINT NOT NULL REFERENCES tree_categories(id) ON DELETE CASCADE,
    hour BIGINT NOT NULL CHECK (hour >= 0),
    clicked_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, hour, category_id)
);
CREATE INDEX hot_topic_clicks_by_hour ON hot_topic_clicks(hour, category_id);
CREATE INDEX hot_topic_clicks_recent_by_user ON hot_topic_clicks(user_id, category_id, clicked_at DESC);

CREATE TABLE hot_topic_ignores (
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id BIGINT NOT NULL REFERENCES tree_categories(id) ON DELETE CASCADE,
    hidden_until TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (user_id, category_id)
);
CREATE INDEX hot_topic_ignores_expiry ON hot_topic_ignores(hidden_until);

CREATE TABLE hot_topic_runs (
    hour BIGINT PRIMARY KEY CHECK (hour >= 0),
    refreshed_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE hot_topic_entries (
    hour BIGINT NOT NULL REFERENCES hot_topic_runs(hour) ON DELETE CASCADE,
    rank SMALLINT NOT NULL CHECK (rank BETWEEN 1 AND 50),
    category_id BIGINT NOT NULL REFERENCES tree_categories(id) ON DELETE CASCADE,
    heat_tenths BIGINT NOT NULL CHECK (heat_tenths > 0),
    PRIMARY KEY (hour, rank),
    UNIQUE (hour, category_id)
);

INSERT INTO phase11_schema_migrations(version, description)
VALUES (31, 'hourly public topic search snapshots with bounded unique clicks and private dismissals');

COMMIT;
