package com.biliwind.blog.repository;

import com.biliwind.blog.model.MofhAccount;
import io.quarkus.hibernate.orm.panache.PanacheRepository;
import io.quarkus.panache.common.Page;
import io.quarkus.panache.common.Sort;
import jakarta.enterprise.context.ApplicationScoped;

import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@ApplicationScoped
public class MofhAccountRepository implements PanacheRepository<MofhAccount> {

    public List<MofhAccount> findByUserId(Long userId) {
        return find("userId = ?1 and status <> 'DELETED'", Sort.descending("createdAt", "id"), userId).list();
    }

    public MofhAccount findByIdAndUserId(Long id, Long userId) {
        if (id == null || userId == null) {
            return null;
        }
        return find("id = ?1 and userId = ?2 and status <> 'DELETED'", id, userId).firstResult();
    }

    public MofhAccount findByMofhUsername(String mofhUsername) {
        if (mofhUsername == null || mofhUsername.isBlank()) {
            return null;
        }
        return find("lower(mofhUsername) = ?1", mofhUsername.trim().toLowerCase(Locale.ROOT)).firstResult();
    }

    public MofhAccount findByVpUsername(String vpUsername) {
        if (vpUsername == null || vpUsername.isBlank()) {
            return null;
        }
        return find("lower(vpUsername) = ?1", vpUsername.trim().toLowerCase(Locale.ROOT)).firstResult();
    }

    public long countActiveByUserId(Long userId) {
        if (userId == null) {
            return 0L;
        }
        return count("userId = ?1 and status not in ('DELETED', 'FAILED')", userId);
    }

    public List<MofhAccount> searchAdmin(String keyword, String status, int page, int size) {
        QuerySpec spec = buildSearchSpec(keyword, status);
        return find(spec.query(), Sort.descending("createdAt", "id"), spec.params())
                .page(Page.of(Math.max(0, page), Math.max(1, Math.min(100, size))))
                .list();
    }

    public long countAdmin(String keyword, String status) {
        QuerySpec spec = buildSearchSpec(keyword, status);
        return count(spec.query(), spec.params());
    }

    private QuerySpec buildSearchSpec(String keyword, String status) {
        StringBuilder hql = new StringBuilder("1 = 1");
        Map<String, Object> params = new HashMap<>();
        if (status != null && !status.isBlank()) {
            hql.append(" and status = :status");
            params.put("status", status.trim().toUpperCase(Locale.ROOT));
        }
        if (keyword != null && !keyword.isBlank()) {
            hql.append(" and (lower(mofhUsername) like :kw or lower(coalesce(vpUsername, '')) like :kw"
                    + " or lower(primaryDomain) like :kw or lower(contactEmail) like :kw)");
            params.put("kw", "%" + keyword.trim().toLowerCase(Locale.ROOT) + "%");
        }
        return new QuerySpec(hql.toString(), params);
    }

    private record QuerySpec(String query, Map<String, Object> params) {
    }
}
