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
@Table(name = "ad_placements")
public class AdPlacement extends PanacheEntityBase {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;

    @Column(name = "slot_key", nullable = false, unique = true, length = 64)
    public String slotKey;

    @Column(nullable = false, length = 120)
    public String name;

    @Column(length = 500)
    public String description;

    @Column(name = "page_scope", nullable = false, length = 32)
    public String pageScope = "global";

    @Column(nullable = false)
    public boolean enabled = true;

    @Column(name = "rotation_mode", nullable = false, length = 32)
    public String rotationMode = "CAROUSEL";

    @Column(name = "autoplay_interval_ms", nullable = false)
    public int autoplayIntervalMs = 5000;

    @Column(name = "show_indicators", nullable = false)
    public boolean showIndicators = true;

    @Column(name = "show_controls", nullable = false)
    public boolean showControls = true;

    @Column(name = "max_height", nullable = false)
    public int maxHeight = 220;

    @Column(nullable = false, length = 16)
    public String device = "all";

    @Column(name = "in_feed_start_index", nullable = false)
    public int inFeedStartIndex = 2;

    @Column(name = "in_feed_interval", nullable = false)
    public int inFeedInterval = 3;

    @Column(name = "in_feed_max_count", nullable = false)
    public int inFeedMaxCount = 3;

    @Column(name = "updated_at", nullable = false)
    public OffsetDateTime updatedAt;

    @PrePersist
    @PreUpdate
    public void touch() {
        updatedAt = OffsetDateTime.now(ZoneOffset.UTC);
    }

    public static AdPlacement findBySlotKey(String slotKey) {
        return find("slotKey", slotKey).firstResult();
    }
}
