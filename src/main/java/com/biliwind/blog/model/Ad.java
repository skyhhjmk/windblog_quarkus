package com.biliwind.blog.model;

import io.quarkus.hibernate.orm.panache.PanacheEntityBase;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;

@Entity
@Table(name = "ads")
public class Ad extends PanacheEntityBase {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;

    @Column(nullable = false, length = 200)
    public String title;

    @Column(columnDefinition = "TEXT")
    public String description;

    @Column(name = "creative_type", nullable = false, length = 32)
    public String creativeType = "IMAGE";

    @Column(name = "image_url", length = 2048)
    public String imageUrl;

    @Column(name = "media_id")
    public Long mediaId;

    @Column(name = "target_url", nullable = false, length = 2048)
    public String targetUrl;

    @Column(name = "badge_text", length = 40)
    public String badgeText = "推广";

    @Column(name = "cta_text", length = 60)
    public String ctaText;

    @Column(name = "open_in_new_tab", nullable = false)
    public boolean openInNewTab = true;

    @Column(nullable = false)
    public boolean enabled = true;

    @Column(name = "starts_at")
    public OffsetDateTime startsAt;

    @Column(name = "ends_at")
    public OffsetDateTime endsAt;

    @Column(name = "raw_promo_text", columnDefinition = "TEXT")
    public String rawPromoText;

    @Column(name = "click_count", nullable = false)
    public long clickCount = 0L;

    @Column(name = "created_at", nullable = false)
    public OffsetDateTime createdAt;

    @Column(name = "updated_at", nullable = false)
    public OffsetDateTime updatedAt;

    @Column(name = "deleted_at")
    public OffsetDateTime deletedAt;

    @PrePersist
    public void onCreate() {
        OffsetDateTime now = OffsetDateTime.now(ZoneOffset.UTC);
        if (createdAt == null) {
            createdAt = now;
        }
        updatedAt = now;
    }

    @PreUpdate
    public void onUpdate() {
        updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
    }

    public boolean isActiveAt(OffsetDateTime now) {
        if (!enabled || deletedAt != null) {
            return false;
        }
        if (startsAt != null && now.isBefore(startsAt)) {
            return false;
        }
        return endsAt == null || !now.isAfter(endsAt);
    }
}
