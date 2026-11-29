--liquibase formatted sql

--changeset windblog:172-create-mofh-hosting
CREATE TABLE IF NOT EXISTS mofh_accounts (
    id BIGSERIAL PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mofh_username VARCHAR(32) NOT NULL UNIQUE,
    vp_username VARCHAR(64),
    label VARCHAR(100),
    primary_domain VARCHAR(255) NOT NULL,
    plan_name VARCHAR(100) NOT NULL,
    contact_email VARCHAR(255) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    encrypted_password TEXT,
    sql_server VARCHAR(128),
    main_domain_ip VARCHAR(64),
    domains_cache JSONB NOT NULL DEFAULT '[]'::jsonb,
    domains_synced_at TIMESTAMPTZ,
    status_reason TEXT,
    last_api_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mofh_accounts_user_created ON mofh_accounts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mofh_accounts_vp_username ON mofh_accounts (vp_username);
CREATE INDEX IF NOT EXISTS idx_mofh_accounts_primary_domain ON mofh_accounts (primary_domain);
CREATE INDEX IF NOT EXISTS idx_mofh_accounts_status ON mofh_accounts (status);

CREATE TABLE IF NOT EXISTS mofh_events (
    id BIGSERIAL PRIMARY KEY,
    account_id BIGINT REFERENCES mofh_accounts(id) ON DELETE SET NULL,
    user_id BIGINT,
    mofh_username VARCHAR(64),
    event_type VARCHAR(64) NOT NULL,
    status VARCHAR(32) NOT NULL,
    message TEXT,
    payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_mofh_events_account_created ON mofh_events (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mofh_events_created ON mofh_events (created_at DESC);

INSERT INTO admin_role_permissions (role_name, permission, enabled)
VALUES ('ADMIN', 'mofh.*', TRUE)
ON CONFLICT (role_name, permission) DO NOTHING;

--rollback DELETE FROM admin_role_permissions WHERE role_name = 'ADMIN' AND permission = 'mofh.*'; DROP TABLE IF EXISTS mofh_events; DROP TABLE IF EXISTS mofh_accounts;
