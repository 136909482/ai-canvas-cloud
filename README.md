# AI Canvas Cloud

AI Canvas Cloud 是 AI Canvas 的独立账号网站端。它提供账号、个人空间、云端项目图、私有媒体资产、目录包迁移、官方图片生成与独立 Admin。用户自定义 Provider、endpoint、模型 ID 和 API Key 仍只保存在当前浏览器的加密设备存储中；平台官方 Provider 使用独立的服务端加密配置和 PostgreSQL 持久任务，不接收用户密钥。

仓库使用 npm workspaces，常驻应用只有 Web、API、Admin Web 和 Admin API。当前阶段与剩余工作以 [`docs/ROADMAP.md`](docs/ROADMAP.md) 为准，用户可见版本变化记录在 [`CHANGELOG.md`](CHANGELOG.md)。

个人资产库一期的实施决策、阶段门禁与上线顺序见 [`docs/ASSET_LIBRARY.md`](docs/ASSET_LIBRARY.md)。

画布编辑停下约 1 秒后会自动保存到云端。持续编辑时默认最长每 60 秒提交一次，可在画布偏好中调整。切换项目或返回首页前会等待保存完成。

画布素材库可切换「当前画布 / 个人资产」，通过「管理资产」进入 `/assets`，支持图片整理、上传、预览和跨画布复用。进入管理页前会保存画布；保存失败时保留当前画布。

## 快速开始

使用 Node.js 24、npm 11.16.0 和 Docker Compose。首次运行 `npm install`、`npm run setup`。日常运行 `npm run dev`。用 `npm run doctor` 诊断，编辑时用 `npm run check:fast` 检查受影响范围。

手工初始化时复制 .env.example 为 .env，并将迁移地址改为本机 Compose 数据库的所有者连接，再执行以下命令。

```bash
npm install
docker compose -f infra/local/docker-compose.yml up -d
npm run db:migrate
npm run db:roles:provision
npm run db:roles:check
```

启动或管理四个开发服务：

```bash
npm run dev:start
npm run dev:status
npm run dev:restart
npm run dev:stop
```

也可以单独前台启动：

```bash
npm run dev:web
npm run dev:api
npm run dev:admin-web
npm run dev:admin-api
```

默认地址为 Web `http://127.0.0.1:5173`、API `http://127.0.0.1:8787`、Admin Web `http://127.0.0.1:5174`、Admin API `http://127.0.0.1:8788`。后台进程记录和脱敏日志位于已忽略的 `.codex-run/`。

普通 API 与 Admin API 仅使用 Fastify，不提供旧 HTTP 入口或运行时切换开关；开发 OpenAPI UI 分别位于 `http://127.0.0.1:8787/docs` 和 `http://127.0.0.1:8788/docs`。

本地需要自动创建普通开发账号时，在未跟踪的 `.env` 中设置 `DEV_SEED_ADMIN=true`、`DEV_SEED_ADMIN_USERNAME`、`DEV_SEED_ADMIN_EMAIL` 和 `DEV_SEED_ADMIN_PASSWORD`；默认用户名为 `admin_user`。该账号属于普通用户体系，与独立 Admin 账号完全隔离。

后台管理 SMTP 时，把 `AUTH_EMAIL_TRANSPORT` 设为 `managed`，并在 API 与 Admin API 的服务器环境中提供同一份 `SMTP_CREDENTIAL_KEYS`（版本到 32 字节 Base64 密钥的 JSON）和 `SMTP_CREDENTIAL_ACTIVE_KEY_VERSION`。主密钥不能在后台填写；正式启用注册和密码重置邮件前，必须先在后台发布并验证 Managed SMTP 配置。

后台管理 OSS 时，API 与 Admin API 必须使用同一份 `OBJECT_STORAGE_CREDENTIAL_KEYS` 和 `OBJECT_STORAGE_CREDENTIAL_ACTIVE_KEY_VERSION`。通用生产部署可保留环境 `S3_*` 作为首次启动和故障回退；单机安装使用 `OBJECT_STORAGE_ENVIRONMENT_FALLBACK=false`，允许服务先启动，再由超级管理员在“对象存储”中通过真实读写删除测试后发布加密配置，AccessKey 不会回显。已有资产时 Bucket、Region、Endpoint 和路径样式会锁定，只允许轮换 RAM AccessKey 与调整签名访问地址。

超级管理员可在“对象存储”中先扫描、再确认清理超过 7 天的无引用资产。当前画布或有效 checkpoint 仍引用的资产不会删除，后台只显示文件数量和容量，不显示用户、项目或 object key。API 与 Admin API 还必须共享至少 32 字符的 `ASSET_MAINTENANCE_TOKEN`；单机安装与旧版本升级会自动生成该密钥。

## Docker 生产部署

单机部署使用 GitHub Actions 检查 main 并自动发布至 Docker Hub，管理员在「系统更新」确认上线。首次在 GitHub `dockerhub` 环境设置 `DOCKERHUB_USERNAME` 和 `DOCKERHUB_TOKEN`，限制仅 main 可访问。

`infra/deploy/production` 提供面向宝塔和 2 核 2G ECS 的轻量 Compose。ECS 只常驻 Web、API、Admin Web 和 Admin API；PostgreSQL、Redis、私有对象存储分别使用 RDS、阿里云 Redis 和 OSS。镜像必须在本地或 CI 构建并推送到 Docker Hub，生产服务器只拉取镜像，不在 2G 内存机器上执行前端构建。

生产配置从 `infra/deploy/production/production.env.example` 复制为同目录未跟踪的 `production.env`。首次发布、宝塔反向代理、迁移、升级和回滚顺序见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#docker-生产部署)。安全组只需开放 `22`、`80` 和 `443`，`8787`、`8788`、PostgreSQL 与 Redis 端口不得暴露公网。

[`infra/deploy/single-host`](infra/deploy/single-host) 提供面向宝塔单机的简化部署：长期只运行普通应用、后台应用、PostgreSQL 和 Redis 四个容器。默认从 Docker Hub 公共仓库 `hao136909482/ai-canvas-cloud:stable` 拉取程序镜像，服务器不构建源码；国内服务器可配置 Docker 镜像加速。无法访问公共仓库时仍可由本地 Docker Desktop 构建并上传离线 tar。`setup.sh` 只用于首次安装；日常在后台「系统更新」确认上线，首次升级或变更部署脚本时按开发指南更新文件并运行 `deploy.sh`，不得覆盖服务器的 `secrets/`、`backups/`、`releases/` 或 Docker volumes。正式运营前需要把旧开发迁移链替换为当前空库基线时，使用 `sudo bash reset-prelaunch.sh --confirm-empty-database` 一次完成最终备份、精确删除 PostgreSQL volume、重新部署和 Admin 引导；该命令不得在正式运营后使用。单机首次安装、镜像发布、离线兜底、更新、备份和故障处理见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#单机-docker-生产部署)。

普通站点的 `/` 和 `/home` 共用首页，普通登录成功后停留在首页。游客可以浏览精选灵感、预览大图和提示词。登录后可以在首页查看最近项目或展开完整项目列表。点开项目才进入指定画布，点快捷工具会新建独立项目并放好对应节点，生成由用户手动触发。首页主题与画布偏好独立。

首页、登录、注册、密码重置、帮助和法律页面只加载基础界面及所需的公开内容。进入 `/canvas` 或 `/assets` 且会话有效时才动态下载画布、工具栏、项目管理、编辑器、任务运行器、React Flow 和全景预览。`/community` 与首页共用导航，登录后按需加载社区内容。Chunk 加载失败会显示刷新恢复界面。`npm run build` 会检查 `apps/web/dist/index.html` 没有 preload 登录后、工具栏、React Flow、编辑器、Three.js 或全景 Chunk，并要求匿名入口实际引用的 JS/CSS Gzip 总量不超过 200 KiB。

静态站点对 `index.html` 和 SPA 回退 HTML 返回 `Cache-Control: no-store`，对带 Hash 的 `/assets/*` 返回 `public, max-age=31536000, immutable`。EdgeOne 应遵循源站缓存头，不得用短缓存规则覆盖 `/assets/*`。单机更新使用只读版本目录和宿主机 Python 3.8+。系统校验变更站点后在后台预热 HTML 和新增 Hash 资源，预热日志由 systemd 保存。

## 日常验证

编辑过程中只运行受影响范围：

```bash
npm run test:unit -- apps/web/src/features/settings
npm run lint:files -- apps/web/src/features/settings/LocalVaultSettingsPanel.tsx
npm run format:files -- README.md docs/DEVELOPMENT.md
npm run typecheck
```

常规代码改动收尾运行：

```bash
npm run check
```

`check` 运行全部非集成测试，只对当前 Git 改动文件执行 Lint/Prettier，再执行增量 TypeScript 检查；它不运行数据库迁移、真实依赖集成、浏览器 E2E 或生产打包。共享行为、跨模块契约或高风险改动再运行：

```bash
npm test
npm run build
```

`npm test` 会构建测试运行时实际依赖的 6 个共享/后端工作区，不再重复构建两个前端生产包。`npm run build` 除生产打包外还执行匿名入口体积和 preload 门禁。数据库、认证、权限、资产、Vault 和发布验证按风险触发，完整矩阵见 [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)。

准备新版本时使用统一命令更新根包、全部 workspace、内部依赖和 lockfile，再补充更新日志并运行发布门禁：

```bash
npm run version:set -- 0.3.0
```

版本号遵循语义化版本；正式发布后再创建对应的 `v0.3.0` Git 标签，不允许只修改单个应用的版本号。

## 文档入口

| 文档                                                     | 只维护什么                           |
| -------------------------------------------------------- | ------------------------------------ |
| [`README.md`](README.md)                                 | 启动入口、常用命令、文档导航         |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)             | 当前架构不变量、开发流程、验证矩阵   |
| [`docs/PROJECT_STRUCTURE.md`](docs/PROJECT_STRUCTURE.md) | 目录职责、模块所有权、依赖方向       |
| [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md)               | 表、约束、事务与迁移语义             |
| [`docs/API.md`](docs/API.md)                             | HTTP 请求、响应、错误码与安全边界    |
| [`docs/ROADMAP.md`](docs/ROADMAP.md)                     | 唯一阶段状态、当前剩余验收、后续路线 |

[`CHANGELOG.md`](CHANGELOG.md) 独立保存按语义化版本整理的用户可见变化，不承载路线状态或架构说明。

完成态不再写成逐次复盘。稳定结论写入对应参考文档，阶段只在路线图保留一行摘要，测试次数和某次命令输出不进入长期文档。

## 核心边界

- Cloud 与本地 Web/Electron 仓库 `136909482/ai-canvas` 不共享数据库或源码路径，只通过版本化 `ProjectRecord` 和目录包显式迁移。
- PostgreSQL 保存认证、工作区、关系化项目图、变更、检查点、资产元数据、迁移会话和 Admin 数据；不保存媒体 blob 或浏览器生成任务。
- OSS/S3 兼容私有对象存储保存图片和视频；Redis 只用于普通 API 分布式安全限流和 readiness。
- Web 只能通过 Cloud API 和客户端平台适配层持久化；API 路由必须经可信 session、workspace 成员关系和领域服务授权。
- 平台不代理用户自定义 Provider，也不接收用户 API Key、endpoint、真实模型 ID 或任意 target URL。官方图片模型由后台预设受控 HTTPS Provider，使用双开关和积分预留/结算机制执行。

## 其他命令

数据库与管理：

```bash
npm run db:migrate
npm run db:roles:provision
npm run db:roles:check
npm run admin:bootstrap
npm run db:migrate:test
npm run db:migrate:compat
npm run db:repair:checkpoint-assets
npm run db:maintain:assets
npm run db:maintain:asset-library -- --workspace-id <uuid> [--cursor <uuid>] [--limit 60] [--apply]
npm run db:maintain:accounts
```

`db:maintain:accounts` 默认只预检到期账户清理任务；使用 `npm run db:maintain:accounts -- --apply` 才会清理已过 7 天保留期的个人空间对象和关系数据。对象删除失败会保留任务并在下一次执行时重试。

格式、构建与 staging：

```bash
npm run format:check
npm run format:files -- <files>
npm run deploy:staging:check
npm run deploy:staging:gate
npm run deploy:staging:backup
npm run deploy:staging:restore:drill
npm run deploy:local:restore:drill
```

`deploy:local:restore:drill` 使用随机凭据、独立 Compose 项目和独立卷，在本机完成 PostgreSQL 与对象存储的备份、隔离恢复、数据审计和源端未变更校验，并在结束后自动清理。它用于提前发现恢复链路问题，不能替代真实 staging 环境验收。

生产应用启动不自动迁移。当前数据库从 `0001_current_schema.sql` 创建；首次正式运营前必须重建空库并完成角色配置，不支持从已删除的开发期迁移链原地升级。正式运营后只允许追加新的显式迁移，不再压缩基线。执行、回滚和前向修复要求见 [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md)。

## 画布 AI 创作助手

画布顶部对话图标打开右侧悬浮助手，支持多轮文本/识图对话、项目内多会话、画布素材引用、回答创建文本节点和预览后填入图片/视频提示词。侧栏覆盖画布，收起不停止回答；切换项目或会话会停止。历史只保存在当前 Origin 和账号隔离的加密 IndexedDB，不进入项目图、检查点、目录包或云聊天历史。

自定义模型在设置的文本模型中配置，调用仍由浏览器直连；图片理解需明确启用模型识图能力。官方文本模型在 Admin「官方生成 → AI 对话模型」中单独配置，复用官方服务商修订和全站/个人开关，按每次回答固定积分计费。成功扣除，失败退回；主动停止且已有正文时扣除，无正文退回。重新生成按新请求计费。首次部署此能力须执行新增迁移并重新配置数据库角色，再启动两个 API。
