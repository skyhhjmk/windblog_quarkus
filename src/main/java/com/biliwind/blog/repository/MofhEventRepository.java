package com.biliwind.blog.repository;

import com.biliwind.blog.model.MofhEvent;
import io.quarkus.hibernate.orm.panache.PanacheRepository;
import io.quarkus.panache.common.Page;
import io.quarkus.panache.common.Sort;
import jakarta.enterprise.context.ApplicationScoped;

import java.util.List;

@ApplicationScoped
public class MofhEventRepository implements PanacheRepository<MofhEvent> {

    public List<MofhEvent> findRecentByAccountId(Long accountId, int limit) {
        if (accountId == null) {
            return List.of();
        }
        return find("accountId = ?1", Sort.descending("createdAt", "id"), accountId)
                .page(Page.of(0, Math.max(1, Math.min(100, limit))))
                .list();
    }

    public List<MofhEvent> findRecentAll(int page, int size) {
        return findAll(Sort.descending("createdAt", "id"))
                .page(Page.of(Math.max(0, page), Math.max(1, Math.min(100, size))))
                .list();
    }
}
