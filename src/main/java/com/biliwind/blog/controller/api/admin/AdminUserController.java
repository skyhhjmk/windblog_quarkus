package com.biliwind.blog.controller.api.admin;

import com.biliwind.blog.common.constant.RoleConstant;
import com.biliwind.blog.common.security.PasswordHasher;
import com.biliwind.blog.context.AdminRequestContext;
import com.biliwind.blog.controller.api.admin.dto.AdminUserDtos.AdminUserItem;
import com.biliwind.blog.controller.api.admin.dto.AdminUserDtos.PageResult;
import com.biliwind.blog.controller.api.admin.dto.AdminUserDtos.UserUpdateRequest;
import com.biliwind.blog.model.User;
import com.biliwind.blog.service.UploadRoleService;
import io.quarkus.panache.common.Page;
import jakarta.inject.Inject;
import jakarta.transaction.Transactional;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.MediaType;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.tags.Tag;

import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Path("/api/admin/users")
@Produces(MediaType.APPLICATION_JSON)
@Consumes(MediaType.APPLICATION_JSON)
@Tag(name = "AdminUser")
public class AdminUserController {

    @Inject
    UploadRoleService uploadRoleService;

    @Inject
    AdminRequestContext adminRequestContext;

    @Inject
    PasswordHasher passwordHasher;

    @Inject
    com.biliwind.blog.service.AuditService auditService;

    @Inject
    com.biliwind.blog.service.AvatarService avatarService;

    @Inject
    jakarta.enterprise.event.Event<com.biliwind.blog.service.edge.DataSyncEvent> dataSyncEvent;

    @GET
    @Operation(summary = "用户列表")
    public PageResult<AdminUserItem> list(
            @QueryParam("page") @DefaultValue("1") int page,
            @QueryParam("pageSize") @DefaultValue("10") int pageSize,
            @QueryParam("keyword") String keyword) {

        StringBuilder where = new StringBuilder("deletedAt is null");
        Map<String, Object> params = new HashMap<>();
        if (keyword != null && !keyword.isBlank()) {
            where.append(" and (username like :keyword or email like :keyword)");
            params.put("keyword", "%" + keyword.trim() + "%");
        }

        var query = User.find(where + " order by createdAt desc", params);
        List<User> list = query.page(Page.of(Math.max(page, 1) - 1, Math.max(pageSize, 1))).list();

        return new PageResult<>(
                list.stream().map(this::toItem).toList(),
                query.count(),
                Math.max(page, 1),
                Math.max(pageSize, 1));
    }

    @PUT
    @Path("/{id}")
    @Transactional
    @Operation(summary = "更新用户")
    public AdminUserItem update(@PathParam("id") Long id, UserUpdateRequest req) {
        User user = User.findById(id);
        if (user == null || user.deletedAt != null) {
            throw new NotFoundException();
        }

        if (req.username() != null) {
            String username = req.username().trim();
            if (username.length() < 3 || username.length() > 100) {
                throw new BadRequestException("用户名长度必须为 3-100 个字符");
            }
            if (User.count("username = ?1 and id <> ?2", username, user.id) > 0) {
                throw new jakarta.ws.rs.ClientErrorException("用户名已被使用",
                        jakarta.ws.rs.core.Response.Status.CONFLICT);
            }
            user.username = username;
        }

        if (req.password() != null && !req.password().isBlank()) {
            if (req.password().length() < 6 || req.password().length() > 32) {
                throw new BadRequestException("密码长度必须为 6-32 位");
            }
            user.password = passwordHasher.hash(req.password());
        }

        if (req.email() != null && !req.email().isBlank()) {
            user.email = req.email().trim();
        }
        if (req.status() != null) {
            user.status = req.status();
        }

        if (req.nickname() != null) {
            user.nickname = req.nickname().trim();
        }
        if (req.avatar() != null) {
            user.avatar = req.avatar().trim();
        }

        if (req.roleName() != null && !req.roleName().isBlank()) {
            if (!adminRequestContext.isSuperAdmin()) {
                throw new ForbiddenException("只有超级管理员可修改角色");
            }
            String targetRole = req.roleName().trim();
            boolean knownRole = RoleConstant.DEFAULT_ROLES.contains(targetRole)
                    || uploadRoleService.findByName(targetRole) != null;
            if (!knownRole) {
                throw new BadRequestException("角色不存在：" + targetRole);
            }
            user.roleName = targetRole;
        }

        user.updatedAt = OffsetDateTime.now();
        user.persist();
        dataSyncEvent.fire(new com.biliwind.blog.service.edge.DataSyncEvent("USER", user.id, "UPSERT"));
        auditService.log("user", user.id, "update", null, java.util.Map.of("username", user.username, "role", user.roleName, "status", user.status));
        return toItem(user);
    }

    private AdminUserItem toItem(User user) {
        String avatar;
        if (avatarService != null) {
            avatar = avatarService.resolveUserAvatar(user).primaryUrl();
        } else {
            avatar = user.avatar;
            if (avatar == null || avatar.isBlank()) {
                avatar = com.biliwind.blog.service.AvatarService.DEFAULT_AVATAR_URL;
            }
        }
        return new AdminUserItem(
                user.id,
                user.username,
                user.nickname,
                user.email,
                avatar,
                user.roleName,
                user.status,
                user.createdAt,
                user.updatedAt,
                user.lastLoginIp,
                user.lastLoginLocation,
                user.lastLoginAt);
    }
}
