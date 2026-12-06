--liquibase formatted sql

--changeset biliwind:173-add-tool-navigation-link-type
ALTER TABLE links
    DROP CONSTRAINT IF EXISTS chk_links_type;

ALTER TABLE links
    ADD CONSTRAINT chk_links_type
        CHECK (type IN (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 99));

COMMENT ON COLUMN links.type IS '链接类型：0=友情链接，1=网盘资源，2=文章内部链接，3=文章外部链接，4=直链下载链接，5=工具链接，6=文档链接，7=社交媒体链接，8=开源项目链接，9=工具导航，99=其他链接';

--rollback ALTER TABLE links DROP CONSTRAINT IF EXISTS chk_links_type;
--rollback ALTER TABLE links ADD CONSTRAINT chk_links_type CHECK (type IN (0, 1, 2, 3, 4, 5, 6, 7, 8, 99));
