package com.biliwind.blog.model;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;

import java.io.Serializable;
import java.util.Objects;

/**
 * 文章与文本模板关联表联合主键
 */
@Embeddable
public class PostTextTemplateId implements Serializable {

    @Column(name = "post_id")
    public Long postId;

    @Column(name = "template_id")
    public Long templateId;

    public PostTextTemplateId() {
    }

    public PostTextTemplateId(Long postId, Long templateId) {
        this.postId = postId;
        this.templateId = templateId;
    }

    @Override
    public boolean equals(Object o) {
        if (this == o) {
            return true;
        }
        if (!(o instanceof PostTextTemplateId that)) {
            return false;
        }
        return Objects.equals(postId, that.postId) && Objects.equals(templateId, that.templateId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(postId, templateId);
    }
}
