<div align="center">

# WindBlog (Quarkus Edition)

**高性能、云原生、支持 GraalVM Native 编译的全栈个人博客系统**

*A high-performance, cloud-native full-stack blog platform built with Quarkus 3 (Java 21 & GraalVM Native), Qute + PJAX/FLIP UI, Flutter Material 3 Admin, AI Workflows, Elasticsearch, and OpenTelemetry.*

[![Java](https://img.shields.io/badge/Java-21-ED8B00?logo=openjdk&logoColor=white)](https://openjdk.org/projects/jdk/21/)
[![Quarkus](https://img.shields.io/badge/Quarkus-3.39-4695EB?logo=quarkus&logoColor=white)](https://quarkus.io/)
[![Flutter](https://img.shields.io/badge/Admin-Flutter%20Material%203-02569B?logo=flutter&logoColor=white)](./admin-flutter)
[![Native Image](https://img.shields.io/badge/GraalVM-Native%20Image-F29111?logo=docker&logoColor=white)](#-building--native-image)
[![License](https://img.shields.io/badge/License-BSD%203--Clause-blue.svg)](./LICENSE)

[核心亮点](#-核心亮点-highlights) · [技术栈](#-技术栈-tech-stack) · [快速开发](#-本地开发-local-development) · [生产部署](#-生产部署-docker-compose--kubernetes) · [功能矩阵](#-功能矩阵-features) · [文档索引](#-相关文档-documentation)

</div>

---

## ✨ 核心亮点 (Highlights)

- **⚡ 云原生与 GraalVM Native**：基于 Quarkus 3 + Java 21 构建，支持编译为极低内存占用的原生可执行文件与容器镜像（提供 `prod` 主节点与 `edge` 边缘节点双 Profile）。
- **🎨 丝滑的前台阅读体验**：Qute 服务端首屏直出 + **PJAX 无刷新切换** + 列表到文章详情的 **FLIP 共享元素过渡动画** + 主题包与动态 CSS 变量切换 + AMP / OpenSearch / 结构化 SEO 支持。
- **📱 现代化跨端管理后台 (`admin-flutter/`)**：基于 Flutter Material 3 构建，支持富文本（Quill）与 Markdown 双模式编辑、文章密码保护、SEO 元数据配置、媒体与上传角色权限、友链巡检及内嵌 Grafana SLO 看板。
- **🤖 AI 增强与异步任务队列**：集成 RabbitMQ 异步处理与多供应商 Failover（OpenAI、Gemini、Claude 等），覆盖 **AI 自动摘要**、**评论/友链内容审核**、**多语言翻译** 与主题自动化。
- **🔍 全文检索与企业级可观测性**：内置 PostgreSQL (`pgvector`) + Redis 缓存限流 + **Elasticsearch 9.x 中文全文检索** + **OpenTelemetry Collector / Prometheus / Grafana / Kibana** 全链路监控与日志生命周期管理（ILM）。
- **🛡️ 纵深安全防护**：全局 CSRF / CSP / HSTS 安全头、PoW 动态难度人机验证、gRPC mTLS、上传文件类型/配额校验与 ClamAV 病毒扫描。

---

## 🧱 技术栈 (Tech Stack)

| 维度 | 核心组件 |
| :--- | :--- |
| **后端核心** | Java 21, Quarkus 3.39, Hibernate ORM with Panache, Liquibase, SmallRye JWT, gRPC |
| **前台页面** | Qute Templates, PJAX, FLIP Transitions, Vanilla JS/CSS, OpenSearch, Google AMP |
| **管理后台** | Flutter (`admin-flutter/`), Material 3, NavigationRail, Quill + Markdown Editor |
| **存储与消息** | PostgreSQL (`pgvector`), Redis (Cache & Rate Limit), RabbitMQ |
| **搜索与可观测性** | Elasticsearch 9.x (IK / SmartChinese), Kibana, Filebeat, OTel Collector, Prometheus, Grafana |
| **安全与部署** | ClamAV, Docker Compose, Kubernetes (`k8s/`), Nginx Edge Template, GitHub Actions Native CI |

---

## 🚀 本地开发 (Local Development)

### 1. 启动后端开发模式（Live Coding）

项目根目录提供了环境加载脚本，会自动读取 `.env` 并将 Compose 变量映射为 Quarkus 所需的 `DB_*`、`REDIS_URL` 等环境变量：

```bash
# 1. 复制配置模板并按需修改
cp .env.example .env

# 2. 启动 Quarkus Dev Mode（内置 Dev UI: http://localhost:8080/q/dev/）
./scripts/run-local-dev.sh
```

> 也可以启动隔离的本地容器测试栈：
> ```bash
> bash scripts/local-test.sh up
> ```
> 详见 [docs/local-test-environment.md](docs/local-test-environment.md)。

### 2. 运行后端测试

```bash
# 运行全部单元测试
bash mvnw test

# 运行单个测试类
bash mvnw -Dtest=AdminAuthorizationPolicyTest test

# 含集成测试与覆盖率门禁
bash mvnw verify -DskipITs=false
bash mvnw test -Pcoverage
```

### 3. 运行 Flutter 管理后台 (`admin-flutter/`)

```bash
cd admin-flutter
flutter pub get
flutter analyze
flutter test
```

---

## 📦 构建与镜像 (Building & Native Image)

```bash
# JVM 打包（生成 target/quarkus-app/quarkus-run.jar）
./mvnw package

# Über-JAR 打包
./mvnw package -Dquarkus.package.jar.type=uber-jar

# 本地 GraalVM 编译 Native 可执行文件
./mvnw package -Dnative

# 无本地 GraalVM 时使用容器编译 Native
./mvnw package -Dnative -Dquarkus.native.container-build=true
```

<details>
<summary><b>CI/CD 自动发布与 Primary / Edge 原生镜像说明</b></summary>

GitHub Actions 工作流（`.github/workflows/native-container-image.yml`）在推送 `main`、`master` 或 `v*` 标签时自动构建并推送 Native 镜像至 GHCR (`ghcr.io/skyhhjmk/windblog_quarkus`) 与 Docker Hub：

- `Dockerfile.native`：主站镜像（`prod` profile），发布为 `<version>-native`、`sha-<commit>-native`、`latest-native`。
- `Dockerfile.native-micro`：边缘节点镜像（`edge` profile），发布为 `<version>`、`sha-<commit>`、`latest`。
- **注意**：Quarkus 在 Native 编译期固化消息通道拓扑，因此 `prod` 与 `edge` 必须使用各自对应 profile 编译的镜像，不能仅靠运行时修改 `QUARKUS_PROFILE` 混用。
- 边缘节点部署包默认使用 `docker.io/hhjmk/windblog_quarkus:latest`，可通过 `EDGE_IMAGE_REPOSITORY` 或 `GET /api/admin/edge-nodes/{nodeId}/deployment-zip` 的 `image` / `variant` 参数指定。

</details>

---

## 🐳 生产部署 (Docker Compose & Kubernetes)

完整的生产栈通过 `docker-compose.yml` 编排，包含应用主节点、PostgreSQL (`pgvector`)、Redis、RabbitMQ、Elasticsearch (IK)、Kibana、Filebeat、OTel Collector、Prometheus、Grafana、cAdvisor 与 ClamAV。

### 1. 服务器要求

- Linux + Docker Engine + Docker Compose Plugin（或兼容的 Podman Compose）、`openssl`、Java `keytool`。
- 公网仅开放反向代理的 `80/443`；Compose 默认将 WindBlog HTTP 绑定到 `127.0.0.1:8080`，数据库、Redis、RabbitMQ、ES、Kibana、Prometheus 与 Grafana 均不直接暴露公网。Grafana 仅通过同源反代路径 `/observability/grafana/` 提供给已登录后台的管理员。

### 2. 准备部署目录与配置

建议在服务器 `/opt/windblog/` 维护部署文件，并通过 `./admin.sh` 完成密钥生成与证书准备：

```bash
cd /opt/windblog
cp .env.example .env
chmod 600 .env
./admin.sh env-generate
./admin.sh prepare
```

编辑 `.env`，至少更新以下关键项：

```dotenv
WINDBLOG_SITE_PUBLIC_URL=https://blog.example.com
CORS_ORIGINS=https://blog.example.com
WINDBLOG_WESP_AUTH_TOKEN=<与其他节点一致的强随机 token>
```

> 生产环境请保持 `QUARKUS_PROFILE=prod`、`COOKIE_SECURE=true`、`SECURITY_FAIL_ON_DEFAULT_SECRETS_IN_PROD=true`。如需启用 AI 文章生成，按需配置 `CODEX_APP_SERVER_ENABLED=true` 及 `OPENAI_API_KEY` / `CODEX_ACCESS_TOKEN`（切勿提交到 Git）。

<details>
<summary><b>展开查看：服务器文件清单、打包上传命令与首次启动完整步骤</b></summary>

#### 建议上传的文件结构（`/opt/windblog/`）

```text
/opt/windblog/
├── .env                              # 生产配置和密钥，权限 600
├── .env.example                       # 配置模板
├── admin.sh                          # Compose 管理脚本
├── docker-compose.yml                # 主服务编排
├── filebeat.docker.yml               # Filebeat 配置
├── observability/                    # Collector、Prometheus、Grafana 配置和预置 Dashboard
├── docker/elasticsearch/Dockerfile   # 构建 ES IK 镜像
├── src/main/resources/elasticsearch/ # ES/Kibana 初始化脚本与模板
├── deploy/nginx/windblog-edge.conf.template # 可选反向代理模板
├── certs/                            # 由 admin.sh prepare 生成（已有环境需保留）
└── 持久化目录/                        # postgres-data, redis-data, rabbitmq_data, elasticsearch-data, uploads 等
```

#### 从本地制作精简上传包

```bash
tar --exclude='.git' --exclude='.env' --exclude='target' \
    --exclude='admin-flutter/build' --exclude='admin-flutter/.dart_tool' \
    --exclude='postgres-data' --exclude='redis-data' --exclude='rabbitmq_data' \
    --exclude='elasticsearch-data' --exclude='kibana-data' \
    --exclude='prometheus-data' --exclude='grafana-data' --exclude='clamav-data' \
    --exclude='windblog-logs' --exclude='uploads' \
    --exclude='wesp-blocks' --exclude='wesp-config' \
    -czf windblog-compose.tar.gz \
    README.md AGENTS.md .env.example admin.sh docker-compose.yml filebeat.docker.yml \
    docker/elasticsearch observability src/main/resources/elasticsearch deploy/nginx
```

#### 首次启动与初始化 Kibana / Elasticsearch

```bash
# 1. 使用临时占位值启动基础依赖（不会写入 .env）
KIBANA_SERVICE_ACCOUNT_TOKEN=bootstrap-placeholder \
  docker compose --env-file .env --profile security \
  up -d db redis rabbitmq elasticsearch clamav

# 2. Elasticsearch healthy 后生成真实令牌并自动回写 .env
set -a && . ./.env && set +a
ES_HOST=127.0.0.1 ES_PORT="${ELASTICSEARCH_HOST_PORT:-9200}" \
ES_USERNAME=elastic ES_PASSWORD="$ELASTIC_PASSWORD" \
  ./src/main/resources/elasticsearch/create-kibana-token.sh

# 3. 校验配置并启动主服务与可观测性组件
./admin.sh env-check
./admin.sh start
docker compose --env-file .env --profile security up -d --no-build \
  kibana filebeat otel-collector prometheus grafana
./admin.sh health

# 4. 初始化 Elasticsearch 日志/OTel 模板与 Kibana 对象
set -a && . ./.env && set +a
ES_HOST=127.0.0.1 ES_PORT="${ELASTICSEARCH_HOST_PORT:-9200}" \
ES_USERNAME=elastic ES_PASSWORD="$ELASTIC_PASSWORD" \
  ./src/main/resources/elasticsearch/setup.sh
```

#### 日常运维命令

```bash
cd /opt/windblog
./admin.sh status   # 查看容器状态
./admin.sh logs     # 跟踪 WindBlog 日志
./admin.sh health   # 检查 readiness
./admin.sh config   # 校验 Compose 配置
./admin.sh restart  # 拉取最新 WindBlog 镜像并重启
```

#### Kubernetes 部署

`k8s/` 目录提供了同一套 Collector、Prometheus 与 Grafana Ingress 配置：填写 `k8s/secrets/observability-secrets.env.example` 中的真实密钥后，通过 `kubectl create secret generic observability-secrets --from-env-file=.env.observability` 与 `kubectl apply -k k8s` 部署。反向代理与 Grafana 同源 JWT 鉴权细节可参考 `deploy/nginx/windblog-edge.conf.template` 与 [docs/observability-gateway.md](docs/observability-gateway.md)。

</details>

---

## 📋 功能矩阵 (Features)

<details>
<summary><b>展开查看全部 8 大功能模块与核心设计思路</b></summary>

1. **博客基础功能**
   - **文章管理**：Markdown / HTML 双格式、草稿/已发布/归档状态、公开/私密/密码保护、特色推荐、独立评论开关、自定义 SEO 元数据、AI 摘要与阅读统计。
   - **分类与标签**：无限层级分类、多维度标签体系。
   - **用户系统**：注册/登录、邮箱验证、OAuth 第三方登录（GitHub / Google / 微信等）、积分等级与评论权限控制。
2. **内容展示与体验**
   - **页面渲染**：PJAX 无刷新导航、FLIP 共享元素过渡动画、Google AMP、首屏优化、骨架屏与多主题包支持。
   - **搜索与导航**：Elasticsearch 全文检索（含数据库回退）、多维排序过滤、智能面包屑与动态侧边栏。
3. **AI 增强能力**
   - **AI 摘要生成**：多供应商 Failover（OpenAI / Claude / Gemini / 智谱等）+ RabbitMQ 优先级异步队列。
   - **AI 内容审核与翻译**：评论/友链自动安全审核、敏感词检测、多语言翻译集成。
4. **安全防护体系**
   - 全局 CSRF、IP 黑白名单、细粒度 RBAC、CSP / HSTS / X-Frame-Options 等安全头、PoW 动态难度防护、上传校验与 ClamAV 扫描。
5. **性能优化**
   - Redis 热点缓存、全站静态化与边缘节点（Edge）同步、资源压缩合并、数据库连接池与索引优化。
6. **友情链接系统**
   - 自助提交与 AI 辅助审核、多语言标签与链接分类、定时健康巡检与反链存活监控。
7. **媒体与广告管理**
   - 多角色上传配额与权限控制、图片自动缩放转换、本地/云存储、多广告位投放与 Google AdSense 原生支持。
8. **系统管理与可观测性**
   - CLI 管理工具、后台定时/队列任务、OTel Traces/Metrics + Prometheus + Grafana SLO 面板 + Elasticsearch 热/温/冷日志生命周期（ILM）。

</details>

<details>
<summary><b>展开查看：Elasticsearch 日志生命周期（ILM）与文章全文检索说明</b></summary>

### Elasticsearch 日志管理

- **ILM 策略**：Hot（0–30 天）→ Warm（30–90 天，Force Merge + Read-Only）→ Delete（365 天自动清理）。
- **日志管道**：应用 traces/metrics 经 OTLP 发送至 `otel-collector`（脱敏、采样后双写 Prometheus 与 ES）；结构化 JSON 日志由 Filebeat 采集入库，避免重复写入。
- **常用 Kibana 查询**：`service.name: "windblog"`、`log.level: "ERROR"`、`@timestamp >= now-1h`。

### Elasticsearch 文章全文检索

- **索引范围**：自动同步已发布公开文章的标题、内容、摘要、SEO 信息、分类与标签，支持中文分词（SmartChinese Analyzer / IK）。
- **高可用回退**：当 Elasticsearch 不可用或发生异常时，前台搜索自动无缝降级为 PostgreSQL 数据库模糊查询。
- **管理接口**：
  - `GET /api/admin/elasticsearch/health` — 检查 ES 健康状态
  - `GET /api/admin/elasticsearch/ilm-policy` — 获取 ILM 策略
  - `GET /api/admin/elasticsearch/index-template` — 获取索引模板
  - `GET /api/admin/elasticsearch/search?q=...` — 后台检索文章
  - `POST /api/admin/elasticsearch/index-post/{postId}` — 手动触发单篇文章索引
  - `DELETE /api/admin/elasticsearch/index-post/{postId}` — 删除文章索引

</details>

---

## 📚 相关文档 (Documentation)

- [本地隔离容器测试环境指南](docs/local-test-environment.md)
- [可观测性网关与 Grafana 同源鉴权](docs/observability-gateway.md)
- [Elasticsearch 文章索引设计](docs/elasticsearch-post-index.md)
- [Admin API 文档](docs/admin-api.md)
- [术语表 (GLOSSARY)](GLOSSARY.md)
- [开发协作规范 (AGENTS.md)](AGENTS.md)

## 📄 License

本项目基于 [BSD 3-Clause License](./LICENSE) 开源。
