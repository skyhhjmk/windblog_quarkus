--liquibase formatted sql

--changeset windblog:176-create-text-templates
CREATE TABLE IF NOT EXISTS text_templates (
    id BIGSERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    slug VARCHAR(120) NOT NULL,
    description VARCHAR(500),
    content TEXT NOT NULL,
    created_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    updated_by BIGINT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uk_text_templates_slug_active
    ON text_templates (slug)
    WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_text_templates_updated_at
    ON text_templates (updated_at DESC)
    WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS post_text_templates (
    post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    template_id BIGINT NOT NULL REFERENCES text_templates(id) ON DELETE CASCADE,
    occurrence_count INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (post_id, template_id)
);

CREATE INDEX IF NOT EXISTS idx_post_text_templates_template_id
    ON post_text_templates (template_id);

INSERT INTO admin_role_permissions (role_name, permission, enabled)
VALUES ('ADMIN', 'text_templates.*', TRUE)
ON CONFLICT (role_name, permission) DO NOTHING;

--rollback DELETE FROM admin_role_permissions WHERE role_name = 'ADMIN' AND permission = 'text_templates.*'; DROP TABLE IF EXISTS post_text_templates; DROP TABLE IF EXISTS text_templates;
