BEGIN;
CREATE TABLE account_device_limits (
    owner_id BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    pc_limit INTEGER NOT NULL DEFAULT 2 CHECK(pc_limit BETWEEN 1 AND 100),
    mobile_limit INTEGER NOT NULL DEFAULT 3 CHECK(mobile_limit BETWEEN 1 AND 100),
    total_limit INTEGER NOT NULL DEFAULT 5 CHECK(total_limit BETWEEN 1 AND 200)
);
CREATE TABLE account_devices (
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id CHAR(64) NOT NULL CHECK(id ~ '^[0-9a-f]{64}$'),
    device_class VARCHAR(8) NOT NULL CHECK(device_class IN ('pc','mobile')),
    label VARCHAR(64) NOT NULL,
    last_activity_ms BIGINT NOT NULL,
    lease_until_ms BIGINT NOT NULL,
    connected BOOLEAN NOT NULL DEFAULT FALSE,
    sharing_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    revision BIGINT NOT NULL DEFAULT 1,
    PRIMARY KEY(owner_id,id)
);
CREATE TABLE device_session_bindings (
    session_id VARCHAR(128) PRIMARY KEY REFERENCES user_sessions(id) ON DELETE CASCADE,
    owner_id BIGINT NOT NULL,
    device_id CHAR(64) NOT NULL,
    revocation_reason VARCHAR(32) NOT NULL DEFAULT '',
    FOREIGN KEY(owner_id,device_id) REFERENCES account_devices(owner_id,id) ON DELETE CASCADE
);
CREATE INDEX account_devices_active ON account_devices(owner_id,connected,last_activity_ms);
CREATE INDEX device_bindings_owner_device ON device_session_bindings(owner_id,device_id);
INSERT INTO phase11_schema_migrations(version,description) VALUES(42,'Account device slots and session revocation');
COMMIT;
