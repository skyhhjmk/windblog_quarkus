--liquibase formatted sql

--changeset windblog:174-create-ad-management
CREATE TABLE IF NOT EXISTS ads (
    id BIGSERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    creative_type VARCHAR(32) NOT NULL DEFAULT 'IMAGE',
    image_url VARCHAR(2048),
    media_id BIGINT,
    target_url VARCHAR(2048) NOT NULL,
    badge_text VARCHAR(40) DEFAULT '推广',
    cta_text VARCHAR(60),
    open_in_new_tab BOOLEAN NOT NULL DEFAULT TRUE,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ,
    raw_promo_text TEXT,
    click_count BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ads_enabled_created ON ads (enabled, created_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS ad_placements (
    id BIGSERIAL PRIMARY KEY,
    slot_key VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(120) NOT NULL,
    description VARCHAR(500),
    page_scope VARCHAR(32) NOT NULL DEFAULT 'global',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    rotation_mode VARCHAR(32) NOT NULL DEFAULT 'CAROUSEL',
    autoplay_interval_ms INTEGER NOT NULL DEFAULT 5000,
    show_indicators BOOLEAN NOT NULL DEFAULT TRUE,
    show_controls BOOLEAN NOT NULL DEFAULT TRUE,
    max_height INTEGER NOT NULL DEFAULT 220,
    device VARCHAR(16) NOT NULL DEFAULT 'all',
    in_feed_start_index INTEGER NOT NULL DEFAULT 2,
    in_feed_interval INTEGER NOT NULL DEFAULT 3,
    in_feed_max_count INTEGER NOT NULL DEFAULT 3,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ad_placement_items (
    id BIGSERIAL PRIMARY KEY,
    placement_id BIGINT NOT NULL REFERENCES ad_placements(id) ON DELETE CASCADE,
    ad_id BIGINT NOT NULL REFERENCES ads(id) ON DELETE CASCADE,
    sort_order INTEGER NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uk_ad_placement_items_pair UNIQUE (placement_id, ad_id)
);

CREATE INDEX IF NOT EXISTS idx_ad_placement_items_placement_sort ON ad_placement_items (placement_id, sort_order ASC, id ASC);

INSERT INTO ad_placements (slot_key, name, description, page_scope, enabled, rotation_mode, autoplay_interval_ms, max_height, device)
VALUES
    ('header_banner', '全站顶部通栏', '位于导航栏下方、主内容区与侧边栏上方，适合横幅轮播海报', 'global', TRUE, 'CAROUSEL', 5000, 180, 'all'),
    ('content_top', '主内容区顶部', '位于主栏面包屑下方、页面正文/文章列表之前，曝光率最高', 'global', TRUE, 'CAROUSEL', 5000, 220, 'all'),
    ('feed_in_stream', '文章列表信息流', '嵌入首页、分类页、标签页文章列表流中，按间隔自然穿插展示', 'list', TRUE, 'CAROUSEL', 6000, 220, 'all'),
    ('post_top', '文章正文顶部', '位于文章详情页标题与元信息下方、正文内容之前', 'post', TRUE, 'CAROUSEL', 5000, 200, 'all'),
    ('post_mid', '文章正文中段', '自动插入长文章正文中间段落，兼顾阅读连贯性与高点击率', 'post', TRUE, 'CAROUSEL', 5000, 200, 'all'),
    ('post_bottom', '文章正文底部', '位于文章正文结束、标签与点赞互动区域上方', 'post', TRUE, 'CAROUSEL', 5000, 220, 'all'),
    ('comments_top', '评论区上方', '位于文章详情卡片与评论区之间的独立展示位', 'post', TRUE, 'CAROUSEL', 5000, 200, 'all'),
    ('content_bottom', '主内容区底部', '位于主栏底部、分页或评论区之后', 'global', TRUE, 'CAROUSEL', 5000, 220, 'all'),
    ('sidebar_top', '侧边栏顶部', '位于右侧边栏最顶部，桌面端吸顶区域，兼容原 sidebar 位置', 'global', TRUE, 'CAROUSEL', 5000, 260, 'all'),
    ('sidebar_mid', '侧边栏中段', '自动插入右侧边栏小组件之间', 'global', TRUE, 'CAROUSEL', 5000, 240, 'all'),
    ('sidebar_bottom', '侧边栏底部', '位于右侧边栏所有小组件之后', 'global', TRUE, 'CAROUSEL', 5000, 260, 'all'),
    ('footer_top', '页脚上方通栏', '位于全站主内容区下方、页脚上方，适合宽幅横幅轮播', 'global', TRUE, 'CAROUSEL', 5000, 180, 'all'),
    ('floating_corner', '右下角悬浮推广', '页面右下角轻量可关闭悬浮推广卡片/轮播', 'global', TRUE, 'CAROUSEL', 6000, 180, 'desktop')
ON CONFLICT (slot_key) DO NOTHING;

INSERT INTO admin_role_permissions (role_name, permission, enabled)
VALUES ('ADMIN', 'ad.*', TRUE)
ON CONFLICT (role_name, permission) DO NOTHING;

--rollback DELETE FROM admin_role_permissions WHERE role_name = 'ADMIN' AND permission = 'ad.*'; DROP TABLE IF EXISTS ad_placement_items; DROP TABLE IF EXISTS ad_placements; DROP TABLE IF EXISTS ads;
