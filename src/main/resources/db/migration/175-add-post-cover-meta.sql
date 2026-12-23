-- liquibase formatted sql

-- changeset biliwind:175-add-post-cover-meta
ALTER TABLE posts
    ADD COLUMN IF NOT EXISTS cover_meta JSONB;

COMMENT ON COLUMN posts.cover_meta IS '手动设置的文章封面配置 (JSONB): 图片或视频及视频封面图';

-- rollback ALTER TABLE posts DROP COLUMN IF EXISTS cover_meta;
