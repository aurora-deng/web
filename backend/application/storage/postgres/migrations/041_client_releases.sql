BEGIN;
CREATE TABLE client_releases (
    version VARCHAR(32) NOT NULL,
    platform VARCHAR(16) NOT NULL CHECK(platform='windows'),
    architecture VARCHAR(8) NOT NULL CHECK(architecture='x64'),
    released_at TIMESTAMPTZ NOT NULL,
    minimum_version VARCHAR(32) NOT NULL,
    minimum_os VARCHAR(32) NOT NULL,
    installer_url VARCHAR(256) NOT NULL CHECK(installer_url ~ '^/downloads/[a-zA-Z0-9._-]+[.]msi$'),
    installer_bytes BIGINT NOT NULL CHECK(installer_bytes BETWEEN 1 AND 62914560),
    installer_sha256 CHAR(64) NOT NULL CHECK(installer_sha256 ~ '^[0-9a-f]{64}$'),
    signature_subject VARCHAR(160) NOT NULL,
    signature_thumbprint VARCHAR(64) NOT NULL,
    signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
    timestamped BOOLEAN NOT NULL DEFAULT FALSE,
    published BOOLEAN NOT NULL DEFAULT FALSE,
    note1 VARCHAR(240) NOT NULL DEFAULT '',note2 VARCHAR(240) NOT NULL DEFAULT '',note3 VARCHAR(240) NOT NULL DEFAULT '',
    PRIMARY KEY(platform,architecture,version),
    CHECK(NOT published OR (signature_verified AND timestamped AND signature_subject<>''))
);
INSERT INTO phase11_schema_migrations(version,description) VALUES(41,'Signed desktop client release catalog');
COMMIT;
