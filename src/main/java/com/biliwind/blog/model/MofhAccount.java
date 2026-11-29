package com.biliwind.blog.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import io.quarkus.hibernate.orm.panache.PanacheEntityBase;
import jakarta.persistence.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UpdateTimestamp;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * MyOwnFreeHost (MOFH) 免费主机账号实体，对应表 mofh_accounts。
 */
@Entity
@Table(name = "mofh_accounts")
public class MofhAccount extends PanacheEntityBase {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long id;

    @Column(name = "user_id", nullable = false)
    public Long userId;

    @Column(name = "mofh_username", nullable = false, length = 32, unique = true)
    public String mofhUsername;

    @Column(name = "vp_username", length = 64)
    public String vpUsername;

    @Column(length = 100)
    public String label;

    @Column(name = "primary_domain", nullable = false, length = 255)
    public String primaryDomain;

    @Column(name = "plan_name", nullable = false, length = 100)
    public String planName;

    @Column(name = "contact_email", nullable = false, length = 255)
    public String contactEmail;

    @Column(nullable = false, length = 32)
    public String status = "PENDING";

    @JsonIgnore
    @Column(name = "encrypted_password", columnDefinition = "TEXT")
    public String encryptedPassword;

    @Column(name = "sql_server", length = 128)
    public String sqlServer;

    @Column(name = "main_domain_ip", length = 64)
    public String mainDomainIp;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "domains_cache", nullable = false, columnDefinition = "jsonb")
    public List<Map<String, Object>> domainsCache = new ArrayList<>();

    @Column(name = "domains_synced_at")
    public OffsetDateTime domainsSyncedAt;

    @Column(name = "status_reason", columnDefinition = "TEXT")
    public String statusReason;

    @Column(name = "last_api_message", columnDefinition = "TEXT")
    public String lastApiMessage;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    public OffsetDateTime createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    public OffsetDateTime updatedAt;
}
