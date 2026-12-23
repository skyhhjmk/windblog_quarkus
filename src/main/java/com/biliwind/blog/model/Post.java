package com.biliwind.blog.model;

import io.quarkus.hibernate.orm.panache.PanacheEntityBase;
import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UpdateTimestamp;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.Map;
import java.util.ArrayList;
import java.util.List;

/**
 * 文章主表实体，对应 posts
 */
@Entity
@Table(name = "posts")
public class Post extends PanacheEntityBase {

    /** 主键ID */
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;

    /** 唯一文章标识 */
    @Column(nullable = false, length = 160, unique = true)
    public String slug;

    /** 多语言标题（JSONB） */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb", nullable = false)
    public Map<String, String> title;

    /** 多语言摘要（JSONB） */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "jsonb")
    public Map<String, String> summary;

    /** 多语言AI摘要（JSONB） */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "ai_summary", columnDefinition = "jsonb")
    public Map<String, String> aiSummary;

    /**
     * AI摘要状态：0-自动，1-冻结，2-关闭
     */
    @Column(name = "ai_summary_status", nullable = false)
    public Short aiSummaryStatus = 0;

    /**
     * 后台当前编辑草稿版本
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "current_revision_id")
    public PostRevision currentRevision;

    /**
     * 前台公开展示版本
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "published_revision_id")
    public PostRevision publishedRevision;

    /** 文章状态：参考 `PostStatus` 枚举 */
    @Column(nullable = false)
    public PostStatus status;

    /** 可见性：0公开，1私密，2密码 */
    @Column(nullable = false)
    public short visibility;

    /** 访问密码；禁止出现在实体默认 JSON 序列化中。 */
    @com.fasterxml.jackson.annotation.JsonIgnore
    @Column(length = 100)
    public String password;

    /** SEO 标题（多语言） */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "seo_title", columnDefinition = "jsonb")
    public Map<String, String> seoTitle;

    /** SEO 关键词（多语言） */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "seo_keywords", columnDefinition = "jsonb")
    public Map<String, String> seoKeywords;

    /** SEO 描述（多语言） */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "seo_description", columnDefinition = "jsonb")
    public Map<String, String> seoDescription;


    /**
     * 前端渲染器类型
     */
    @Convert(converter = PostRenderTypeConverter.class)
    @Column(name = "render_type", nullable = false)
    public PostRenderType renderType;

    /**
     * 文章模式：0=常规(STANDARD), 1=教程(TUTORIAL), 2=资源(RESOURCE)
     */
    @Convert(converter = ArticleModeConverter.class)
    @Column(name = "article_mode", nullable = false)
    public ArticleMode articleMode = ArticleMode.STANDARD;

    /**
     * 教程模式专属元数据
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "tutorial_meta", columnDefinition = "jsonb")
    public TutorialMeta tutorialMeta;

    /**
     * 资源模式专属元数据
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "resource_meta", columnDefinition = "jsonb")
    public ResourceMeta resourceMeta;

    /**
     * 手动设置的文章封面配置（图片/视频及视频封面图）
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "cover_meta", columnDefinition = "jsonb")
    public CoverMeta coverMeta;

    /** 作者 */
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "user_id", nullable = false)
    public User user;

    /** Optional public author label, used for AI-generated articles. */
    @Column(name = "author_name", length = 200)
    public String authorName;

    /**
     * 所属分类
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "category_id")
    public Category category;

    /** All categories assigned to this post; category remains the primary compatibility field. */
    @ManyToMany(fetch = FetchType.LAZY)
    @JoinTable(name = "post_categories",
            joinColumns = @JoinColumn(name = "post_id"),
            inverseJoinColumns = @JoinColumn(name = "category_id"))
    @OrderColumn(name = "position")
    public List<Category> categories = new ArrayList<>();

    /** 发布时间 */
    @Column(name = "published_at")
    public OffsetDateTime publishedAt;

    /** 用户投稿提交审核时间 */
    @Column(name = "submitted_at")
    public OffsetDateTime submittedAt;

    /** 最近一次审核时间 */
    @Column(name = "reviewed_at")
    public OffsetDateTime reviewedAt;

    /** 最近一次审核人 */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "reviewed_by")
    public User reviewedBy;

    /** 审核意见 */
    @Column(name = "review_note", columnDefinition = "text")
    public String reviewNote;

    /** 创建时间 */
    @Column(name = "created_at", nullable = false)
    @CreationTimestamp
    public OffsetDateTime createdAt;

    /** 更新时间 */
    @Column(name = "updated_at", nullable = false)
    @UpdateTimestamp
    public OffsetDateTime updatedAt;

    /** 软删除时间 */
    @Column(name = "deleted_at")
    public OffsetDateTime deletedAt;

    /**
     * 阅读数量
     */
    @Column(name = "view_count", nullable = false)
    public Long viewCount = 0L;

    /**
     * 是否为特色文章
     */
    @Column(nullable = false)
    public Boolean featured = false;

    /**
     * 是否允许评论
     */
    @Column(name = "allow_comment", nullable = false)
    public Boolean allowComment = true;

    /**
     * 扩展元数据（如买断价格等）
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "extra_info", columnDefinition = "jsonb")
    public Object extraInfo;

    /**
     * 区域可见性设置 (JSON数组)，为 null 或包含当前区域时可见
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "visibility_regions", columnDefinition = "jsonb")
    public java.util.List<String> visibilityRegions;

    /**
     * 文章内容声明代码，用于向读者明确广告、AI、观点、自动化使用和授权限制。
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "content_declarations", columnDefinition = "jsonb")
    public java.util.List<String> contentDeclarations;

    /**
     * 文章转载协议代码；为空时由 RepostPolicyCatalog 按旧数据兼容规则解析。
     */
    @Column(name = "repost_policy_code", length = 64)
    public String repostPolicyCode;

    /** 文章发布 IP */
    @Column(name = "publish_ip", length = 64)
    public String publishIp;

    /** 文章发布地理位置 */
    @Column(name = "publish_location", length = 255)
    public String publishLocation;

    /** 乐观锁版本号 */
    @Version
    @Column(nullable = false)
    public Integer version;
}
