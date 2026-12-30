# AI Canvas Cloud 开发指南

本文档只维护当前架构不变量、开发流程和验证规则。目录职责见 [`PROJECT_STRUCTURE.md`](PROJECT_STRUCTURE.md)，数据库事实见 [`DATA_MODEL.md`](DATA_MODEL.md)，HTTP 契约见 [`API.md`](API.md)，阶段状态见 [`ROADMAP.md`](ROADMAP.md)。不要在本文记录单次完成清单、测试数量或阶段复盘。

## 产品与仓库边界

AI Canvas Cloud 是账号制 AI 画布 SaaS，提供账号、个人空间、云端项目图、私有媒体资产、目录包迁移、官方图片模型和独立 Admin。它不承载 Electron、本地 SQLite 或 File System Access API，也不代理用户自定义 Provider；官方 Provider 是平台预设、服务端加密保存并通过持久任务执行的独立能力。

本仓库与本地版 `136909482/ai-canvas` 独立：

- 本地版维护桌面交互、本地目录和 Electron SQLite。
- Cloud 使用 PostgreSQL、Redis 和 OSS/S3 兼容私有对象存储。
- 两端只通过版本化 `ProjectRecord` 和目录包显式导入导出。
- 登录、退出和网络恢复不得隐式上传本地工作区。
- Cloud 运行时不得依赖另一个仓库的源码路径。

## 运行拓扑

```text
Browser -> Web -> API -> PostgreSQL
                       -> Redis (rate limiting/readiness only)
                       -> Private object storage
                       -> Managed SMTP (verification/reset only)

Admin Browser -> Admin Web -> Admin API -> PostgreSQL admin schema
                                      -> Private site assets
                                      -> Managed SMTP tests
```

常驻进程只有 Web、API、Admin Web 和 Admin API。迁移、备份、恢复和资产维护按需运行。不存在 Worker、BullMQ Consumer、服务端任务 dispatcher、服务器 Provider 调用或 Worker readiness。

## 前端加载与静态缓存

画布内普通滚轮只上下平移；Ctrl + 滚轮和触控板双指捏合缩放。

画布粘贴优先处理系统剪贴板中的图片文件（兼容 `files` 与 `items`），选中的空图片卡片先消费事件，其余图片在指针所在画布位置或可见画布中心导入为新节点；沿用普通图片上传与撤销流程。文本输入框、模态窗口和非画布页面不触发图片导入，异步导入完成时若项目已切换则不写入当前图。画布节点复制通过原生 `copy` 事件写入系统剪贴板标记，避免被旧的外部图片剪贴板内容抢占。粘贴节点时以当前画布保存的副本和系统剪贴板标记为准，取消选择后仍可在指针位置粘贴。生成节点副本复用现有图片资产和生成参数，清空任务和连线关联。生图节点只复制本节点可编辑的提示词，移除富文本中的图片提及并同步更新纯文本，避免无连线的副本继续引用原图。单独复制已完成的生成预览会创建独立的普通图片节点。

文本分割的原文由上游连线派生，分隔符和上游文本变化只更新预估。内联分割节点在用户执行分割或保存编辑时更新片段，断开上游后保留片段与下游连线。每个输出端口的 `part-N` 对应从零开始的片段序号。重新分割会保留仍有效的端口，若有连线超出新段数，用户确认后才移除，并与片段更新一起撤销。旧版分割节点继续输出独立文本卡片。

图像裁切节点从单条上游图片连线派生输入。预览和实际裁切共用相对原图的切线坐标，修改行数或列数只重置对应方向的切线。调整切线不更新已有结果，显式执行裁切时按从左到右、从上到下的顺序复用结果节点。若需要移除多余的结果节点及其连线，须先确认，整次裁切可一起撤销。

图片生成成功后，浏览器从本次提示词中提取短标题，保存在生成节点的 `generatedImageTitle` 中。画布和下载优先使用手动设置的 `customImageName`。旧结果缺少自动标题时按已有提示词推导。云端上传文件名和对象键不包含提示词。删除生成节点时，使用删除前的节点和连线判断哪些预览隐藏在源节点内，将它们一并纳入同一撤销操作，独立显示、编组和有下游连线的预览保留。

平台生图模型的状态来自全站实际任务的最终结果。每条用户任务只计一次，不额外发起模型探测。服务端只缓存匿名汇总 30 秒，每次请求重新检查工作区、功能开关与公开目录。画布选模型时展示近一小时状态。设置中心「模型与服务」分组下的「官方模型状态」紧跟「平台模型与积分」，独立展示滚动 24 小时分布。前端仅在状态组件挂载且页面可见时刷新，共用请求与分钟定时器。无样本显示灰色，统计不可用不影响模型选择、渠道冷却、计费或任务执行。

常用下拉菜单通过 `MenuSurface` 统一展开与关闭过渡，使用短时透明度变化保持文字基线和弹层几何稳定。关闭时立即退出键盘与指针交互，过渡结束后卸载内容；未展开的节点菜单不常驻选项 DOM。控件反馈只过渡颜色、边框、阴影和透明度，避免 `transition-all` 意外动画布局；自动聚焦不得滚动画布。性能模式与系统减少动态效果偏好优先于装饰动效。

图片生成、局部编辑、配景及换软装节点处于 `generating` 时，其直接入线每 5 秒沿源节点到目标节点扫过一次流光，首轮立即开始，每轮约 1.5 秒；排队、结束或失败时停止。流光沿底线叠加渐隐细尾、柔光与高亮光头，到达目标时短暂扩散；使用多层 SVG 描边与 CSS 动画，不使用整条连线模糊滤镜。流光只由渲染层派生，不写入图数据、不通过计时器逐帧更新 React；性能模式、隐藏连线和系统减少动态效果偏好下关闭。

普通 Web 的 `/` 和 `/home` 对游客及已登录用户展示同一首页。首页主题按本机选择、站点配置、系统偏好的顺序解析，不写画布设置。站点名称、Logo、主页文案、注册开关、公共链接和页脚读取公开站点配置。背景与精选示例随前端发布。游客触发受限动作后，认证门只在内存保留本次动作，登录成功后继续，关闭弹窗或找回密码时清除。实际社区仍须登录，使用独立的 `/community` 入口。

首页只在展示项目时分页读取活跃项目摘要，最近项目取 4 个，完整列表每页 24 个。选中项目后进入 `/canvas?projectId=…`，指定项目不可用时显示重试和返回入口，禁止改开其他项目。`/canvas` 保留默认项目加载行为。`/assets` 与画布在已登录应用内切换，返回画布时保留当前项目标识。

首页新建操作使用客户端 UUID，响应丢失时重试复用原 ID。快捷工具和示例只在当前标签页按用户、工作区、项目隔离暂存工具名或示例标识。画布恢复偏好和 Vault 后，仅对版本与序号均为零且无节点和连线的项目，按手动添加节点的规则构建初始节点。初始图变更复用脱敏与增量保存流程，同一项目使用固定幂等键，冲突时不自动合并。示例只预填提示词，选中状态仅在本机生效，不上传示例图片，也不启动生成任务。

普通 Web 的 `App.tsx` 只静态依赖公开页面、认证门和轻量加载恢复界面。登录后工作区由独立 `AuthenticatedApp` 动态入口承载画布、工具栏、项目管理器、图片编辑器、浏览器任务运行器、设置 Store 和 `ReactFlowProvider`。`AuthGate` 仅在进入 `/canvas` 或 `/assets`、会话状态为 `authenticated`、存在可信 session 且未处于密码重置流程时渲染该入口。会话检查中、匿名、登录失败、注册和重置密码不得触发动态导入。登录后运行时负责注册登出、会话失效和换账号时的项目 Store 与 Vault 内存清理，不允许认证 Store 静态反向依赖工作区 Store。

动态入口使用轻量 `Suspense` 等待态和错误边界。浏览器因发布切换、旧 HTML 或网络问题无法取得 Chunk 时显示“版本已更新，请刷新”和刷新按钮，不得白屏。公开首页、认证、帮助与法律模块不得导入画布、工具栏、项目 Store、React Flow、编辑器或全景模块。

Web 生产构建保留 React、React Flow、编辑器、Three.js、全景、图标、状态库和工具栏分组，分组不得递归吞并公开入口依赖。`npm run build -w @ai-canvas-cloud/web` 在 Vite 输出后自动检查 `dist/index.html`：禁止 modulepreload `AuthenticatedApp`、`app-toolbar`、`vendor-flow`、`vendor-editor`、`vendor-three` 和 `vendor-panorama`，并按 `index.html` 实际引用的模块脚本、modulepreload 和样式计算 Gzip 总量，匿名入口上限固定为 200 KiB。普通 Web 使用系统无衬线与等宽字体栈，不下载首屏 Web 字体；构建产物中的全部 Web 字体原始总量上限固定为 256 KiB，超过即阻止发布。需要恢复品牌字体时必须使用子集化 WOFF2 并继续满足该门禁，不得把完整 CJK TTF/OTF 放入 `public`。站点配置与 HTTP 常量使用 contracts 轻量子路径，禁止为单个公开常量重新引入 contracts 根 Barrel。

管理后台登录页使用 Ant Design 基础表单。Refine、后台布局、图表和 ProTable 随通过会话检查后的管理入口及各路由按需加载。管理站点与普通站点共享 `apps/web/public/brand` 中的运行时品牌资源。Logo 设计原图保存在 `design/brand`，两个站点均不发布该目录。

Node 静态站点对 `index.html`、`/` 和所有 SPA 回退 HTML 返回 `Cache-Control: no-store`；`/assets/*` 返回 `Cache-Control: public, max-age=31536000, immutable`，其他静态文件使用 `no-cache`。Hash 文件名变化即创建新 URL，新旧资源可同时缓存一年。EdgeOne 必须使用源站缓存头，不得配置覆盖 `/assets/*` 的短 TTL；HTML 不得在 EdgeOne 缓存。

## 版本与更新日志

应用版本遵循语义化版本，根 `package.json`、全部 workspace、内部依赖和 `package-lock.json` 必须保持同一版本。公共 API 与 Admin API 的 OpenAPI `info.version` 在运行时读取各自 package 版本，不维护独立常量。

准备新版本时运行 `npm run version:set -- <semver>`，随后在根目录 `CHANGELOG.md` 的 `Unreleased` 下整理用户可见变化并创建带发布日期的版本段。完成 `npm run check`、`npm test`、`npm run lint` 和 `npm run build` 后才能构建发布镜像；发布成功再创建同版本 `v<semver>` Git 标签。版本命令不创建提交或标签，也不代替更新日志和发布门禁。

`CHANGELOG.md` 只记录用户可见的新增、变化、修复和安全边界，不复制路线图、架构文档、测试数量或单次开发复盘。阶段状态仍只在 `docs/ROADMAP.md` 维护。

## Docker 生产部署

### 2 核 2G 拓扑

轻量生产 Compose 位于 `infra/deploy/production`。2 核 2G ECS 只运行四个无状态应用容器，数据库、限流状态和媒体必须使用托管服务：

```text
Internet -> Baota Nginx (HTTPS)
             |-> 127.0.0.1:8080 -> Web -> API
             \-> 127.0.0.1:8081 -> Admin Web -> Admin API

API/Admin API -> RDS PostgreSQL (private network)
API           -> Aliyun Redis (private network)
API/Admin API -> Private OSS bucket
```

Compose 不发布 `8787` 或 `8788`，Web 入口也只绑定宿主机回环地址。常驻容器内存上限合计约 864 MB，给 Linux、宝塔、宿主 Nginx 和 Docker 留出余量。该规格适合初期低流量；出现持续 swap、OOM、readiness 超时或 API 延迟后，应升级到至少 2 核 4G，不得通过取消内存限制掩盖资源不足。

ECS 安全组只开放 `22`、`80`、`443`。RDS 与 Redis 使用 VPC 私网地址，并只允许 ECS 安全组访问。OSS Bucket 保持私有读写，RAM 用户只授予目标 Bucket 所需的读取、写入、列举、分片上传和删除权限。

### 构建和配置

不要在 2G ECS 构建镜像。在本地 Docker Desktop 或 CI 中，以同一个不可变 Git SHA 分别构建并推送五个 Docker Hub target：

```bash
docker buildx build --platform linux/amd64 --target api -t <docker-hub-namespace>/ai-canvas-cloud-api:<git-sha> --push .
docker buildx build --platform linux/amd64 --target web -t <docker-hub-namespace>/ai-canvas-cloud-web:<git-sha> --push .
docker buildx build --platform linux/amd64 --target admin-api -t <docker-hub-namespace>/ai-canvas-cloud-admin-api:<git-sha> --push .
docker buildx build --platform linux/amd64 --target admin-web -t <docker-hub-namespace>/ai-canvas-cloud-admin-web:<git-sha> --push .
docker buildx build --platform linux/amd64 --target release -t <docker-hub-namespace>/ai-canvas-cloud-release:<git-sha> --push .
```

把 `infra/deploy/production` 上传到服务器固定目录，将 `production.env.example` 复制为 `production.env`，权限设置为 `600`，再填写域名、五个 Docker Hub 镜像、RDS、Redis、OSS、邮件和密钥配置。`BETTER_AUTH_SECRET` 至少 32 字符；`SMTP_CREDENTIAL_KEYS` 与 `OBJECT_STORAGE_CREDENTIAL_KEYS` 中每个值都是独立的 32 字节 Base64 密钥。数据库和 Redis 密码中的保留字符必须进行 URL 编码。

阿里云 OSS 使用区域 endpoint 和虚拟主机样式：`S3_FORCE_PATH_STYLE=false`，`S3_PUBLIC_ENDPOINT` 填 `https://oss-<region>.aliyuncs.com`，`S3_PUBLIC_ORIGIN` 填 `https://<bucket>.oss-<region>.aliyuncs.com`。Bucket CORS 至少允许普通站点和管理站点两个 HTTPS Origin、`GET/PUT/HEAD` 方法、`Content-Type` 与 `x-amz-*` 请求头，并暴露 `ETag`；不要把 Bucket 改成公共读。

对象存储环境变量可作为启动和故障回退配置。设置 `OBJECT_STORAGE_ENVIRONMENT_FALLBACK=false` 时允许不提供 `S3_*`，此时服务可以启动和登录，但 readiness 保持 degraded，资产上传、读取和站点媒体操作在后台发布首个托管配置前不可用。API/Admin API 每次对象操作通过 `public.object_storage_config_publications` 的短缓存选择当前 revision，后台发布后无需重启；发布前必须完成随机探针对象的写入、读回比对和删除。AccessKey ID/Secret 作为同一 AES-256-GCM 信封保存，主密钥只能来自服务端环境。已有正式资产后存储身份不可在后台切换，避免历史 object key 指向另一 Bucket。通用生产部署的 `S3_PUBLIC_ORIGIN` 同时进入 Web/Admin Web 的 CSP，因此调整签名域名时必须先更新 Bucket CORS、生产环境变量并重建两个 Web 容器，再发布后台配置；无环境回退的单机 Admin CSP 允许托管配置使用 HTTPS 对象存储来源。

无引用资产清理由普通 API 拥有，Admin API 只提供受 `asset_maintenance.write` 保护的控制入口。两个服务使用同一份至少 32 字符的 `ASSET_MAINTENANCE_TOKEN`，Admin API 通过仅部署网络可达的 `ASSET_MAINTENANCE_API_URL` 调用普通 API；该密钥不得进入浏览器、日志或审计。后台必须先 preview，再由超级管理员二次确认 apply。候选资产须超过固定 7 天宽限期，且没有未删除项目的当前 `asset_references` 或有效 checkpoint manifest 引用；已删除项目的残留引用和检查点不构成保护。apply 对每个候选加锁并重新检查后才删除 OSS 对象、收敛数据库状态。Admin 响应和审计只保留聚合数量与容量，不返回用户、项目、asset ID 或 object key。

### 首次发布

先创建 RDS 数据库、Redis 实例、私有 OSS Bucket 和两个已签发 HTTPS 证书的域名。进入服务器上的 `infra/deploy/production` 目录；公开 Docker Hub 仓库无需登录，然后依次执行：

```bash
docker compose --env-file production.env --profile release pull
docker compose --env-file production.env --profile release run --rm release-check
docker compose --env-file production.env --profile release run --rm migrate
docker compose --env-file production.env --profile release run --rm database-roles
docker compose --env-file production.env --profile release run --rm database-role-check
docker compose --env-file production.env --profile release run --rm admin-bootstrap
docker compose --env-file production.env up -d
docker compose --env-file production.env ps
```

`database-roles` 会原地更新 `production.env` 中的普通 API/Admin API 最小权限数据库 URL，并在留空时生成独立的 `ADMIN_BETTER_AUTH_SECRET`；因此该文件必须可写，且角色配置后必须新建应用容器。`admin-bootstrap` 要求交互终端，只用于创建首个 `super_admin`。

宝塔为普通站点和管理站点分别创建网站、申请 HTTPS 并启用强制 HTTPS。普通站点反向代理到 `http://127.0.0.1:8080`，管理站点反向代理到 `http://127.0.0.1:8081`；可使用同目录的 `baota-web.location.conf.example` 和 `baota-admin.location.conf.example`。两个公网站点都必须在兜底反向代理前用精确 `location = /metrics` 返回 `404`，不得暴露应用指标；受控监控系统应从部署内网直接抓取 API 容器。宝塔不直接代理 API 端口，容器内 Web Nginx 分别代理 `/api/` 和 `/admin/`。

### 升级和回滚

升级前创建 RDS 快照并确认 OSS 版本控制或备份策略有效。把 `production.env` 中五个镜像更新为同一新 Git SHA，先 `pull`、运行 `release-check`，再依次运行 `migrate`、`database-roles` 和 `database-role-check`，最后执行 `docker compose --env-file production.env up -d`。发布后检查四个容器 health、普通登录、Admin 登录、资产上传和签名读取。

应用回滚只把四个常驻镜像改回与当前数据库 schema 兼容的旧 SHA，再执行 `pull` 和 `up -d`；不要自动反向执行 SQL。若新迁移与旧应用不兼容，按 [`DATA_MODEL.md`](DATA_MODEL.md) 的回滚或前向修复要求处理，必要时从发布前 RDS 快照恢复到隔离实例验证后再切换。

## 单机 Docker 生产部署

`infra/deploy/single-host` 面向宝塔和 2 核 2 GB 的单台低流量服务器。它只常驻普通应用、后台应用、PostgreSQL 和 Redis：普通应用在 `127.0.0.1:8080` 同时提供 Web 与 `/api/`，后台应用在 `127.0.0.1:8081` 同时提供 Admin Web 与 `/admin/`。两个应用使用同一个不可变镜像，但保留独立 Cookie、认证密钥、数据库角色、运行时环境文件和域名；数据库与 Redis 不发布宿主机端口，媒体继续存储在私有 OSS。

2 GB 机器必须启用至少 2 GB swap。四个常驻容器的内存上限合计为 896 MB，给 Linux、宝塔和 Docker 留出余量；出现持续 swap、OOM、readiness 失败或明显延迟后必须升级到至少 2 核 4 GB。宝塔已安装的 PostgreSQL/Redis 服务应停止，避免端口、内存和数据来源混淆。

### 当前推荐拓扑

单机方案固定为四个 Docker 容器，程序镜像只构建和上传一次，普通站点与管理站点分别复用它：

| 位置         | 组件            | 是否为 Docker 容器 | 作用                                          |
| ------------ | --------------- | ------------------ | --------------------------------------------- |
| 服务器       | `public`        | 是                 | 普通 Web 与普通 API，监听 `127.0.0.1:8080`    |
| 服务器       | `admin`         | 是                 | Admin Web 与 Admin API，监听 `127.0.0.1:8081` |
| 服务器       | `postgres`      | 是                 | 账号、项目图、资产元数据和后台数据            |
| 服务器       | `redis`         | 是                 | 普通 API 安全限流与 readiness                 |
| 阿里云       | 私有 OSS Bucket | 否                 | 图片和视频文件，不占服务器 Docker 容器        |
| 服务器宿主机 | 宝塔 Nginx      | 否                 | HTTPS 站点和反向代理                          |
| 公网         | Cloudflare      | 否                 | DNS、代理与边缘 HTTPS                         |

访问链路固定为 `Cloudflare -> 宝塔 HTTPS 站点 -> 127.0.0.1:8080/8081 -> 应用容器`。公网只开放 `22`、`80`、`443`；`8080`、`8081`、PostgreSQL 和 Redis 都不得直接暴露公网。Cloudflare DNS 分别把普通域名和 Admin 域名指向服务器；宝塔已经安装有效证书时，Cloudflare SSL/TLS 模式使用 `Full (strict)`。

开发电脑与生产服务器使用两套独立配置。本地未跟踪的 `.env` 可以连接 NAS 上的 PostgreSQL、Redis 和 MinIO，用于开发与测试；生产服务器只读取 `secrets/release.env` 和两个生成的 runtime env，并使用服务器 Docker PostgreSQL/Redis 与后台发布的阿里云 OSS。禁止把本地 `.env`、NAS 地址或 NAS 密钥上传到生产服务器。

### 镜像构建

默认由 GitHub Actions 构建 `linux/amd64` 并发布到 Docker Hub 公共仓库 `hao136909482/ai-canvas-cloud`。服务器的 `deploy.sh` 把 `stable` 解析为不可变 digest 后校验。

无法访问公共仓库时，在开发电脑上执行离线构建：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-single-host-offline-image.ps1
```

脚本会自动寻找并启动 Docker Desktop，构建 `linux/amd64` 的 `single-host-app`，实际运行一次服务端依赖导入冒烟检查，再把程序镜像写入 `.tmp/ai-canvas-cloud-single-host-image.tar`，并输出文件大小和 SHA256。这个归档不包含 PostgreSQL、Redis、服务器密钥或本地 `.env`。服务器不构建源码；arm64 电脑同样必须保留脚本中的 `linux/amd64` 目标，供 x86_64 ECS 使用。

PostgreSQL 与 Redis 继续使用 Compose 中固定版本的 Docker 官方镜像。服务器已经存在 `postgres:17.6-alpine3.22` 和 `redis:8.2.1-alpine3.22` 时不需要本地重复导出；缺少时首次启动会从 Docker Hub 拉取，因此国内服务器需要可用的 Docker 镜像加速。

单机新安装默认使用 `APP_IMAGE_SOURCE=registry`、`APP_REPOSITORY=hao136909482/ai-canvas-cloud` 和 `SYSTEM_UPDATE_REPOSITORY=hao136909482/ai-canvas-cloud`，公共 Docker Hub 仓库不要求服务器登录。`APP_REPOSITORY` 是实际拉取地址，国内服务器可使用 Docker daemon registry mirror，也可将它改为 `docker.1ms.run/hao136909482/ai-canvas-cloud`；`SYSTEM_UPDATE_REPOSITORY` 必须保留不带 registry 主机名的 Docker Hub 仓库，用于后台比较 `stable` digest。离线安装时把 `release.env.example` 改为 `APP_IMAGE_SOURCE=archive`，并把镜像 tar 上传到部署目录。GitHub Actions 在普通分支和 PR 运行质量检查，main 验证通过后自动发布到 Docker Hub。

### 单机预发布验收

向 `rehearsal/single-host` 分支推送时，`Single-host rehearsal` 在独立的 GitHub 托管 Ubuntu 主机中演练。它使用公开的 `stable` 镜像、临时账号和测试域名，执行交互安装、二次完整部署、独立 PostgreSQL 恢复、两个前端分别切换、Admin API 更新与回退。测试变体只推送至该主机的回环镜像仓库。演练检查四个容器 ID、备份列表、旧资源与历史记录。正式切换前仍需下列真实预发布验收，尤其是独立对象存储、外部 HTTPS、预热和恢复审计。

同一工作流的 `recovery` 任务在另一台临时主机上从 `staging.env.example` 生成独立凭据，分别运行配置检查、发布门禁、加密备份和恢复演练。工作流按固定的上游提交构建 MinIO 和 mc，镜像仅供该主机使用。源端、备份端与恢复端使用独立的 MinIO 实例。内置 MinIO 以 `MINIO_API_STALE_UPLOADS_EXPIRY=24h` 清理未完成的分片，外部 S3 端点继续使用 Bucket 生命周期规则。两个测试工作区和测试资产由脚本创建，恢复完成后核对原库指纹。测试域名仅用于配置校验。

1. 为 staging 准备独立主机、两个测试域名、PostgreSQL、Redis、私有对象存储和独立凭据。单机 Compose 使用固定名称与卷，必须与正式机隔离。核对资源标识和凭据隔离后，用同一候选镜像完成全新安装和旧版升级，记录实际 digest。
2. 在隔离测试环境依次运行 `npm run deploy:staging:check`、`npm run deploy:staging:gate`，再运行 `node scripts/staging-release-gate.mjs --env-file infra/deploy/staging/staging.env --web-url <普通站地址> --api-url <API地址>` 检查真实站点和健康接口。测试进程中的本地连接变量会优先于配置文件，须在启动门禁前核对作用域。
3. 创建两个账号、多个工作区和测试资产。用不同设备验证登录、工作区隔离、画布增量保存、上传、生成与后台权限。保留一个打开的旧画布和它的 Hash 资源路径。
4. 在部署目录用 `sudo bash status.sh verify` 记录四个实例 ID、备份路径、实际后端镜像、迁移版本和模块摘要。通过后台分别连续更新两个前端、刷新后台、回退，再次核验。纯前端更新期间实例 ID、备份和迁移记录应相同，旧资源仍返回原内容，画布与生成继续运行。按点击到完成的时间计时，构建耗时取 Actions 日志。
5. 测试后端与迁移升级，检查新备份、迁移结果、角色隔离和重启后会话。运行 `npm run deploy:staging:backup` 和 `npm run deploy:staging:restore:drill`，核对恢复审计、源库和测试资产。只有真实演练通过且候选 digest 一致才安排正式切换。

### 已上线单机首次切换

1. 预发布验收通过后安排维护窗口，暂停写入和维护任务。用旧版 `status.sh` 记录服务状态、容器 ID、不可变镜像、数据库迁移版本和反向代理配置。备份部署文件、`secrets/` 和数据库，校验独立位置的副本及恢复能力。
2. 保持旧应用运行，上传与已验证镜像匹配的全套单机脚本和 Compose 文件，保留原目录及卷。运行 `sudo bash deploy.sh`。首次升级会从现有两个容器导入旧站点及 Hash 资源，再执行完整部署。宿主机状态记录与新镜像清单提供后续兼容性判断，旧镜像仅用于按兼容性判断的人工恢复。
3. 运行 `sudo bash status.sh verify`，核对候选 digest、四个实例和两站依赖。检查登录、画布保存、上传、生成与管理后台。通过后台实际更新一次前端并回退，检查旧页面资源及真实域名 EdgeOne 响应头，再恢复入口。
4. 仅在确认数据库与业务数据兼容时恢复旧部署配置和旧镜像。涉及不兼容迁移时保留备份、失败阶段和日志，执行前向修复。后续修改运行配置或修复停机服务时，用 `sudo bash deploy.sh full` 强制完整部署。

### 单机首次发布

先创建两个 DNS 记录和宝塔 HTTPS 站点；OSS Bucket 可以在安装前或安装后创建。把 `infra/deploy/single-host` 中的部署文件上传到服务器固定目录，例如 `/www/wwwroot/ai-canvas-cloud-single-host`。目录中必须直接看到 `setup.sh`、`deploy.sh`、`docker-compose.yml` 和 `release.env.example`，不能再多套一层文件夹；只有离线安装才需要同时上传镜像归档。进入目录后执行：

```bash
sudo bash setup.sh
```

脚本只询问普通站点和 Admin 站点两个域名；镜像仓库、端口、数据库名称和资源标识来自仓库默认配置，数据库、Redis、认证、加密密钥与内部资产维护密钥在服务器自动生成。master 配置保存在 `secrets/release.env`，普通/后台使用两个独立运行时环境文件。旧安装升级时 `deploy.sh` 会在缺少 `ASSET_MAINTENANCE_TOKEN` 时自动补齐，不要求人工填写。脚本拉取公共镜像并固定 digest；离线模式则加载归档并确认镜像为 `linux/amd64`。脚本创建数据库角色并等待两个应用启动，然后在运行中的 Admin 容器里使用完整的后台配置和后台数据库角色，交互创建首个 `super_admin`。一个程序镜像会被普通应用和后台应用两个容器复用，加上 PostgreSQL、Redis，最终仍是四个常驻容器。`secrets/` 与 `backups/` 均为本机私有目录，权限必须保持为 `700`/`600`。

首次登录 Admin 后进入“对象存储”，填写 Endpoint、签名 Endpoint、Bucket Origin、Region、Bucket 和 RAM AccessKey，先执行读写删除测试，再保存启用。发布前普通站点和 Admin 均可登录，但依赖 readiness 显示 degraded，图片和视频上传不可用；发布后无需重启容器。单机模式没有环境 OSS 回退，因此后台不会提供“恢复环境配置”操作。

宝塔普通站点反向代理到 `http://127.0.0.1:8080`，管理站点反向代理到 `http://127.0.0.1:8081`；使用目录中的 `baota-public.location.conf.example` 和 `baota-admin.location.conf.example`。两个模板都在兜底反向代理前用精确 `location = /metrics` 返回 `404`，单机应用运行时也不注册该路由，公网不得访问应用指标。分离部署需要监控时，只能从部署内网直接抓取不承载静态站点的 API 容器。安全组只开放 `22`、`80` 和 `443`。

首次安装按以下顺序验收：

1. `sudo bash status.sh` 显示四个容器运行，`public service` 与 `admin service` 均为 `running`。
2. 宝塔建立两个独立站点，普通域名代理到 `127.0.0.1:8080`，Admin 域名代理到 `127.0.0.1:8081`。
3. 两个站点分别申请并启用 HTTPS，Cloudflare SSL/TLS 使用 `Full (strict)`。
4. 登录 Admin，在“对象存储”填写 OSS Endpoint、Region、Bucket、访问 Origin 和 RAM AccessKey，先测试连接，再保存启用。
5. 阿里云 OSS CORS 至少允许普通站点 Origin，方法包含 `GET`、`PUT`、`HEAD`，允许请求头可设为 `*`，暴露响应头包含 `ETag`。不要把 Origin 写成带路径的 URL。
6. `sudo bash status.sh` 显示两个应用的 dependencies 均为 `ready`。
7. 用普通账号上传一张测试图片，刷新画布后仍可显示；再确认登录、项目保存和 Admin 登录正常。

`setup.sh` 只用于第一次安装。服务器已经存在 `secrets/release.env` 后禁止再次运行 `setup.sh`，否则脚本会拒绝覆盖；日常在 Admin「系统更新」确认上线，手工更新使用 `deploy.sh`。

服务器已经部署过旧开发迁移链、但尚未正式运营且确认可以丢弃全部数据库数据时，先发布当前镜像并上传全部单机部署文件，再执行 `sudo bash reset-prelaunch.sh --confirm-empty-database`。脚本停止两个应用，启动 PostgreSQL 完成最终自包含备份，校验备份非空并通过 `pg_restore --list` 解析，再核对固定 volume 名、Compose 项目标记和 volume key；只有全部检查通过才停止整套 Compose、删除 `ai-canvas-cloud-single-host-postgres`，随后调用当前 `deploy.sh` 创建单一基线、配置和校验角色、重建应用，并交互创建首个 `super_admin`。任一步骤在删卷前失败会尝试恢复原服务；删卷后失败必须从脚本打印的备份恢复或修复后继续，不自动回滚。该脚本不删除 Redis volume、OSS 对象、`secrets/` 或旧备份；重建后需要在 Admin 重新配置对象存储、Managed SMTP 和网站设置。正式运营后严禁运行该脚本，只能通过追加迁移和常规 `deploy.sh` 更新。

### 日常发布与故障处理

单机安装会生成独立的 `OFFICIAL_GENERATION_CREDENTIAL_KEYS` 和 `REDEMPTION_CODE_PEPPER`，由 Compose 从 `secrets/release.env` 注入普通站点和后台。旧安装升级到 v0.3.0 前，需要在服务器的该文件中补齐这两项，缺少时 Compose 会在迁移前停止。仅当旧安装从未存储官方供应商凭据或签发兑换码时，才生成新的随机值：`OFFICIAL_GENERATION_CREDENTIAL_KEYS` 使用 `{"1":"<32 字节随机密钥的 Base64>"}`，`REDEMPTION_CODE_PEPPER` 使用独立的 32 字节随机值（十六进制）。已有值必须随部署配置备份和恢复，不能重跑 `setup.sh` 或用新值覆盖，否则无法解密现有凭据或校验未兑换的码。

日常发布在 GitHub 的 `dockerhub` Environment 中预置 `DOCKERHUB_USERNAME` 和专用写入令牌 `DOCKERHUB_TOKEN`，将该环境限制到 main。main 通过质量检查后执行 BuildKit 分层构建，验证镜像再推送完整 SHA，只有仍对应 main 应用内容的版本才提升为 stable。纯文档和测试提交跳过发布。手工触发可填写已合并的完整 SHA 重新验证，旧程序仅发布 SHA。正式版本继续维护语义化版本和更新日志。

需要在本机手工发布时使用以下备用流程。

```powershell
npm run check
$gitSha = git rev-parse --short=12 HEAD
docker build --platform linux/amd64 --target single-host-app `
  --build-arg CONTAINER_REGISTRY=docker.1ms.run `
  --tag "hao136909482/ai-canvas-cloud:$gitSha" `
  --tag "hao136909482/ai-canvas-cloud:stable" .
docker run --rm --platform linux/amd64 --entrypoint node `
  "hao136909482/ai-canvas-cloud:$gitSha" `
  -e "import('./server/dist/modules/admin/postgresAdminService.js')"
docker push "hao136909482/ai-canvas-cloud:$gitSha"
docker push "hao136909482/ai-canvas-cloud:stable"
```

镜像推送完成后记录 Docker Hub 返回的 digest。部署脚本有变化时，用仓库当前版本覆盖服务器同目录的以下文件：

- `deploy.sh`
- `release_manager.py`（宿主机 Python 3.8+）
- `install-update-service.sh`
- `update-worker.sh`
- `reset-prelaunch.sh`
- `docker-compose.yml`
- `status.sh`
- `setup.sh`
- `release.env.example`
- `baota-public.location.conf.example`
- `baota-admin.location.conf.example`

只覆盖上述部署文件，绝不能删除或覆盖服务器的 `secrets/`、`backups/` 和 Docker volumes。`secrets/` 保存数据库密码、认证密钥、配置加密密钥和当前部署状态；丢失后不能靠重新运行安装脚本恢复原站点。

旧安装首次切换到公共仓库时，只修改服务器已有的 `secrets/release.env`：

```bash
APP_IMAGE_SOURCE=registry
APP_REPOSITORY=hao136909482/ai-canvas-cloud
```

随后执行更新：

```bash
cd /www/wwwroot/ai-canvas-cloud-single-host
sudo bash deploy.sh
sudo bash status.sh
```

`deploy.sh` 与 systemd worker 共用部署锁。宿主机 Python 3.8+ 校验候选镜像内的 `release.json` 和两站文件摘要。每 15 分钟的预取任务仅准备候选信息。后端和迁移摘要一致、运行镜像匹配且健康时，静态目录通过 `releases/{web,admin-web}/current` 原子切换，容器只读挂载各自父目录。保留最近三版和退役后至少七天的旧 Hash 资源。首次安装、离线包及后端变更走完整备份、迁移、角色、运行时配置及容器重建。协议不兼容时先更新宿主机脚本。服务与首页检查通过后，通过独立 systemd 任务预热变化站点 HTML 和新增资源，使用 `journalctl -u 'ai-canvas-prewarm-*'` 查询结果。

registry 模式下，`deploy.sh` 同时安装并启用 `ai-canvas-cloud-update.path`。Admin“系统更新”比较固定 `SYSTEM_UPDATE_REPOSITORY:stable` 与宿主机记录的已激活版本；该检查仓库与实际拉取使用的 `APP_REPOSITORY` 分离，以支持 registry mirror。更新请求写入 `secrets/update/`；Admin 容器对请求目录有写权限，不挂载 Docker Socket。宿主机 root `systemd.path` 触发固定 `update-worker.sh`，worker 校验 UUID、固定动作和摘要后调用同目录 `deploy.sh`，更新时重新核对 stable，回退时仅使用本机保留的兼容版本。`secrets/update-state` 以只读方式提供当前版本、候选摘要、阶段和 30 条历史。更新中 Admin 会短暂断开并在恢复后轮询结果。archive 模式不注入更新配置，界面只显示未启用在线更新。部署目录不得包含空白，服务器必须使用 systemd 并提供 `flock`；不得把 worker 改为接受客户端命令、镜像名或任意脚本路径。

发布脚本不会在服务器构建源码，也不会自动回滚 SQL；迁移后的失败保留备份和失败状态，必须按 `DATA_MODEL.md` 的前向修复或隔离恢复流程处理。备份必须复制到另一台设备或独立 OSS Bucket，同机备份不能覆盖整机故障。`status.sh` 分别显示应用是否运行和 PostgreSQL、Redis、OSS 是否全部 ready。正式发布后还应连续请求同一 Hash 资源两次，确认一年 `immutable` 响应头且第二次由 EdgeOne 命中；该项必须在真实域名和真实 EdgeOne 响应头上验收，本地模拟不能代替。

更新完成后依次打开普通域名和 Admin 域名，检查登录、已有项目、图片显示和新图片上传。Admin“对象存储”应保持原配置，无需重复填写；`deploy.sh` 不删除 PostgreSQL volume、Redis volume、OSS 文件或服务器密钥。

如果 `deploy.sh` 失败，不要重新运行 `setup.sh`，不要删除容器、volume、`secrets/` 或 `backups/`。保留终端错误信息和本次自动生成的 `.dump` 备份；数据库迁移已经执行时优先做前向修复，不能直接换回旧程序镜像。确认迁移未执行或旧镜像与新 schema 兼容后，才能按 `secrets/release-state.env` 记录的镜像与备份制定回退操作。

## 分层职责

- `apps/web` 负责画布 UI、Cloud 平台适配、浏览器 Vault、受控 Provider 协议和本地任务恢复。
- `apps/api` 负责普通用户 HTTP、Cookie/CORS/CSRF、Redis 限流、健康检查和错误映射。
- `apps/admin-web` 与 `apps/admin-api` 使用独立 Origin、Cookie、认证、RBAC、数据库角色和审计。
- `packages/contracts` 是 HTTP 运行时 schema 和共享类型来源。
- `packages/project-graph` 只保存图操作、检查点和 `ProjectRecord` 纯转换。
- `server/modules` 拥有认证、邮件传输、工作区、账号画布偏好、项目图、检查点、资产、站内通知、生成运营遥测、迁移和 Admin 领域事务。

Web 不得 import `server/`、数据库驱动、Redis 或对象存储管理 SDK。API 路由只解析 HTTP、可信会话与 schema，再调用领域服务；不得直接写项目图、资产引用、迁移或 Admin 表。

## 认证与租户

- 普通认证由 Better Auth username 插件管理不可变用户名，并管理邮箱密码、HttpOnly Cookie、session 和密码重置 token；注册与密码重置均通过认证领域服务的邮箱验证码完成，后者只在短期挑战表中保存 AES-256-GCM 加密的内部 token。用户名用小写规范值唯一与登录、用保留原始大小写的展示值进入用户响应；兼容 `name` 和 `image` 不作为昵称或头像能力。
- 注册必须同时提供用户名、邮箱、密码和严格为 `true` 的 `acceptedTermsAndPrivacy`；Web 用单个必选勾选框同时确认用户协议与隐私政策，认证领域在调用 Better Auth 创建账号前再次校验。登录标识包含 `@` 时走邮箱，否则走不区分大小写的用户名。失败统一为账号或密码错误，不新增可枚举的用户名查询接口。
- 公开帮助中心、问题反馈、用户协议和隐私政策分别由 Web 固定路由 `/help`、`/feedback`、`/yonghuxieyi`、`/yinsizhengce` 承载；站点配置对应 URL 为空时使用当前 Origin 的固定路由，发布完整安全 HTTP(S) 地址后统一覆盖首页、公共页导航和注册链接。
- 注册、登录和 session 恢复后幂等确保 personal workspace、owner membership 和 user state。
- 所有资源访问从可信 session 解析用户，再按 `workspace_id` 和成员关系授权；客户端 `user_id` 不可信。
- 同账号只允许一个有效 session；同浏览器或超过 10 分钟未活跃的异设备可静默接管，最近活跃或活跃状态未知的异设备必须确认；封禁用户不能登录、恢复 session 或通过 workspace 授权。
- `deviceId` 是每个浏览器独立保存的随机非认证标识，用于设备管理记录；不采集硬件指纹、不跨浏览器共享或合并 ID，也不作为凭据。它不改变浏览器 Vault 按 Origin、可信用户和项目隔离的边界。
- 跨 workspace 与不存在资源使用相同的非披露错误语义。
- 密码、Cookie、token、完整邮件链接、正文和 Provider Key 不得进入日志。

Admin 认证和普通认证完全隔离。Admin 只读取普通用户的用户名、邮箱、UID、状态、session 时间、workspace 与存储聚合，不读取兼容 `name`、密码哈希、session token、项目正文、资产 object key 或浏览器 Provider 配置。仅 `super_admin` 可通过账号恢复入口写入新的 Better Auth 密码哈希；输入密码只在请求内存中短期存在，更新与 session 撤销、脱敏审计同事务提交，响应和审计不返回密码或哈希。

站内通知使用共享 `announcements` 领域模块：`super_admin` 与 `operator` 可保存草稿、发布和下线，普通用户只读取当前发布集合并为自己写幂等已读回执。发布不创建每用户收件箱副本，用户端通知中心把 Cloud 公告与浏览器内存中的任务/错误消息分源合并；时间线只展示 Cloud 公告，正文不写入 Admin 审计。

画布管理和外观设置的非敏感偏好通过 `/api/v1/settings` 保存到当前用户的 `workspace_user_state.ui_state_json`，跨设备在登录或刷新时同步。连接线显示开关只影响画布渲染，关闭时保留节点连接关系和编辑能力；历史偏好缺少该字段时按默认开启处理。浏览器缓存必须按可信用户和工作区隔离；云端未初始化时才允许以旧本地配置首次写入，云端已有值时不得由旧全局缓存覆盖。保存失败使用字段级待同步补丁重试。Provider、模型身份、endpoint、Key、匿名绑定和本地任务不属于该配置，仍只进入浏览器 Vault 或任务缓存。

画布左侧浮动栏依次提供所有节点、选择、抓手、文本、图片、AI 视频、项目管理和素材库。默认使用选择工具，支持点选、框选和移动节点。使用抓手时，从空白处、节点或连线上按住左键拖动均平移画布，节点坐标保持不变。通过左侧节点库或快捷按钮添加节点时自动切回选择工具。工具状态只在当前页面内存中保存，不写入项目图或撤销历史。

认证画布顶部采用左右独立浮动组。左侧显示当前项目与保存状态，右侧的积分、队列、通知、保存和用户菜单共用一个浮动边框，左右两组之间保留可操作的画布背景。左侧浮动栏的项目管理按钮直接打开管理弹窗。画布顶部暂时隐藏工作流导入和导出入口。节点选中后按 Delete 删除，右上角不提供删除按钮。编辑文字时 Delete 仍用于文本编辑。当前一个项目对应一张画布。图片入口统一展示为图片节点：空卡沿用 `generateNode`，恰好单选时，生成面板与节点水平居中对齐，固定在节点下方 12px。认证画布使用可用宽度与动态视口高度并裁剪外溢，浮动面板不得撑大页面产生浏览器滚动条；低矮窗口的参考内容在面板内滚动。面板根据 React Flow 的实时变换直接更新位置；其模型、参数和参考图菜单按触发器位置选择展开方向并限制在窗口内，菜单内部滚动不重新定位。单击选中时在节点附近显示面板，取消选中或改选时关闭或重新定位。画布平移时生成面板始终贴着节点移动，不在边缘贴边或换位，也不因节点出视口而卸载；超出画布的部分由画布裁剪。直接拖动节点时面板收起，拖动结束后在节点新位置恢复。缩放比例变化时暂时隐藏，最后一次变化后 140ms 在节点下方恢复。缩放期间继续更新面板位置并保留编辑器挂载及当前输入，不逐帧触发面板 React 渲染；拖拽状态读取 React Flow 的实时节点状态，避免依赖持久化节点数组的延迟同步。空图片卡顶部显示上传入口，生成图片卡顶部复用图片下载、预览和社区投稿操作。图片生成面板分为顶部参考素材行、无边框提示词区与底栏，放大编辑入口位于参考素材行右侧，底栏集中显示模型、参数、独立张数下拉、积分和圆形生成按钮。画幅、适用的分辨率/画质与背景合并到一个参数菜单；弹层宽 360px，16 个比例按 6 列排成 3 行，常规窗口一次展示全部参数，窄屏限制宽度、低矮窗口保留必要的内部滚动。张数下拉仅提供 1、2、4 张，收起时显示当前张数；参数摘要不再显示张数。模型入口仅在悬停时显示底色，参数入口保持无边框；生成张数保存在节点可选配置 `outputCount` 中，旧项目或无效值默认 1 张；一次提交按所选张数创建独立的现有图片任务，每张保留自己的结果、排队与重试状态，不增加批量任务协议或 Provider 批量参数。积分模型在发送按钮旁展示当前分辨率目录单价乘以张数的预计总消耗，模型菜单继续展示单张价格，与发送入口复用同一价格解析。背景设置向使用 OpenAI 兼容协议的本机配置 GPT Image 模型及目录声明 GPT Image 模板的积分模型开放，复用现有分段按钮提供自动、不透明和透明；其他模型不显示。节点可选配置 `background` 和浏览器任务快照记录原始选择，旧节点默认自动，缺少该字段的旧任务继续按上游默认背景执行；排队和重试使用提交时的背景，不读取后来改动的节点参数。自动背景不额外发送字段，显式不透明或透明背景在文生图 JSON 与图生图/蒙版编辑表单中分别传递 `opaque` 或 `transparent`，同步与轮询提交共用适配逻辑；输出沿用 PNG，原图上传、WebP 缩略图与原始文件下载保留透明通道，不增加后端接口或图版本。上传图片后原位转为素材 `imageNode`，不显示生成面板；素材或生成结果可以连到另一个空图片节点作为参考。生成结果复用队列已有的源节点图片回写；单张生成只在当前卡片原位更新图片，画布展示层收起该提交的结果副本与历史图，不随移动、选中或后来修改张数重新展开；每个结果的可选展示配置 `resultDisplay` 记录提交时的 `inline`（单张）或 `canvas`（多张）。多张生成保留不同图片，仅收起与源卡片重复的当前结果及空的自动任务占位；已有编组或已连接下游的结果继续保持可见。旧项目缺少该配置时按源节点已保存张数兼容处理。队列仍保留独立结果与资产，不改变任务执行和入云协议。面板复用 `useGenerateNodeController`，提示词、图片引用和参数仍以 `GenerateNodeData` 与 `RichPromptDocument` 为唯一事实来源；连接文本节点后，上游文本以参考卡片展示，可悬停或聚焦查看、通过卡片按钮断开；不再显示重复的同步提示。参考行使用 48px 添加方块和带左上角编号的素材卡片，窄屏或参考图较多时可以在素材列表内滚动，桌面默认收起操作按钮，悬停或键盘聚焦时显示断开按钮；图片卡片悬停时隐藏编号，并在上方展示大预览，并提供「@」入口复用富文本编辑器在光标处插入图片引用，触屏保留可见操作入口。编辑区只编辑独立补充提示词，连接前已有的手写内容也保留为补充；补充内容保存在节点的可选 `promptSupplement` 配置中，`prompt`/`richPrompt` 随连接派生为“上游文本 + 换行 + 补充内容”，队列仍使用现有任务结构和提交入口。旧项目已同步的上游文本不会误作补充，断开或删除来源后仅保留补充内容；上游与补充中的图片提及均沿用原引用解析。面板右上角提供放大编辑入口，放大态居中展示同一生成面板，顶部参考素材、中间提示词与底部模型/参数/张数/积分/发送操作完整保留；不增加独立标题栏或完成按钮，右上角切换为收起图标。两种尺寸复用同一编辑器与控制器，修改即时同步节点，连接文本时仍只编辑补充内容；收起、点击遮罩或 Esc 返回节点下方的小面板并恢复入口焦点。编辑通过原历史事务写回节点，提交复用原图片队列、资产入库与增量自动保存流程，不引入独立面板持久化或新协议。

文本、图片与图片对比节点共用圆角外壳、选中描边、圆形连接点和外浮标题，节点操作集中在单选时显示的浮动工具条。图片类节点的内容区域保留完整画面，图片对比节点复用该布局，保留左侧两个输入位，仅一侧有图时预览该图并提示缺少的输入。图片对比外框按图片比例自动调整，滑块模式以图 1 为基准，切换模式跟随当前图片，手动缩放保持比例。

上传的图片、原位显示的生成图片和独立的生成结果均从选中工具条打开全屏图片编辑器。编辑器直接显示原图，标注和蒙版预览画布的长边最多 1600 像素，绘制和撤销记录使用原图坐标。保存或下载时以原图分辨率重绘标注与蒙版，另存的编辑图和蒙版在画布中独立显示。

认证邮件只支持 `development|managed` 两种传输模式。`managed` 每次发送前读取 `public.smtp_config_publications`，按 revision 缓存解密后的运行配置和 Nodemailer transporter，并在每次发送前重新校验 DNS；后台新 revision 或公网目标变化后下一封邮件立即替换缓存，不要求重启。没有已启用的后台 revision 时邮件服务不可用，不读取环境 SMTP 配置。注册邮箱验证码仅在站点设置开启后发送，发送与已有账号均保持不披露账号状态的响应语义；注册与密码重置验证码均由 PostgreSQL 挑战记录一次性消费，10 分钟有效、60 秒冷却、连续 5 次错误失效。密码重置表不保存 Better Auth token 明文，只保存 AES-256-GCM 密文；SMTP `sendMail` 不自动重试。

只有 `super_admin` 拥有 `smtp_config.write`。后台测试和发布只接受用户名/密码 SMTP、`SSL/TLS` 或强制 `STARTTLS`，证书校验和 TLS 1.2 不可关闭；每次连接先解析全部 DNS 结果并拒绝本机、私网、链路本地和保留地址。密码只以 AES-256-GCM 信封密文进入数据库，`SMTP_CREDENTIAL_KEYS` 与活动 key version 只能由 API/Admin API 服务器环境提供，不能从后台填写或返回前端。

只有 `super_admin` 拥有 `object_storage_config.write`。后台 GET 不返回 AccessKey；测试每管理员 10 分钟最多 5 次且不保存探针 object key。保存会重新测试并以 revision 乐观锁原子发布；恢复环境配置撤销 current/publication 并立即回到 `S3_*`。普通 API 仅可 SELECT 发布投影，Admin 仍不能读取资产 object key 或项目内容。

画布连接圆点默认隐藏，悬停节点时显示，离开节点与圆点活动范围后延迟 300ms 隐藏；进入另一个节点时立即切换归属。圆点可在节点外侧圆形范围跟随鼠标，实际连接 Handle 与 ID 保持固定。已有连线的端点统一投影到节点边框，保留对应 Handle 的行列位置；缩放、拖动与调整尺寸时使用 React Flow 当前绝对位置和实测尺寸，不随圆点位移或可见性变化，也不改写项目图。

拖线起点连接源节点边框，线头始终跟随鼠标；拖线期间仅隐藏起点节点的圆点视觉控件，其他节点保留可连接端口的圆点提示和实际命中区域，结束后恢复原有悬停显示。拖线或点击连接期间，圆点装饰层不接收指针事件，命中统一交给实际 Handle，避免偏离圆心时无法连接；平时仍支持点击磁吸位移后的圆点发起连接。关闭邻近端口自动吸附，进入兼容节点主体时显示边框高亮与外圈淡入动效，松开后才通过既有连接入口连接到目标边框。主体连接按节点协议过滤输入类型，优先主输入口；反向从输入口拖到上游主体时使用可用输出口。精确拖到圆点仍使用对应端口。只接受当前可连接的实际端口，不兼容节点不触发空白处的快速新建；连接限额、去重、撤销和增量保存沿用原有链路。

选中单个节点时，连线动效同时突出直接连接的上游与下游边，沿原有连线方向流动；未选中、多选、关闭开关或高性能模式下不启用该动效。沿用画布偏好字段 `incomingEdgeAnimationEnabled`，已有用户设置无需迁移。

未开启对齐参考线且画布不含可视编组时，节点拖动的每次位置变化立即应用到 React Flow 运行时节点 store，使画面在按住鼠标期间连续跟随；外层展示节点数组在此期间保持引用稳定，避免旧位置覆盖实时位置。受控 `nodes` 不会自行应用位置变化，因此不能直接丢弃拖动中的变更。松手后沿用项目位置同步、历史事务与增量自动保存。该路径在普通与高性能模式均默认启用，无需本地调试开关。拖动期间暂停缩略图后台工作，生成面板根据实时拖动状态收起；对齐吸附或可视编组继续使用受控拖动路径，保留吸附与组内节点联动语义。

## 项目图、检查点与资产

画布素材库提供「当前画布 / 个人资产」，个人资产管理页为 `/assets`。两页在同一认证应用内通过 History API 切换，保留画布实例、自动保存与任务执行器；隐藏的画布设为 inert。进入管理页先串行 flush 图增量，导航保存明确禁用额外检查点，保存失败保留画布和 URL。自动保存与手动保存共用串行队列，快照在轮到该保存时读取；账号重置后丢弃旧会话的排队保存及保存结果。

无活动画布时，库图片的待插入意图由认证应用顶层的 `LibraryInsertionHost` 持有，选择或新建画布后再插入，浮动选图面板关闭不会丢失该意图；取消选择或切换账号会清除待插入项。空画布提示层位于浮动工具栏下方，窄屏时也不能遮挡选图入口。

个人资产列表不做跨会话持久缓存，浏览器按 user/workspace 挂载，关闭选图面板即取消列表请求；进入和窗口聚焦重新查询。列表每页 60 条，按可见缩略图签发地址，签名缓存换账号/workspace 时清空，加载失败仅重签对应资产。搜索/筛选清空选择，多选只作用于已加载图片且最多 100 张；画布位置变化不订阅或查询全库。复用图片只写入原 assetId 和库内名称快照，经现有历史事务及图增量保存，撤销不改变库条目。独立上传为每张图片保留本次重试的幂等键和目标文件夹；完成响应丢失后直接复用已完成资产，避免重复创建原图。

个人资产库一期按 [实施指导](ASSET_LIBRARY.md) 分阶段交付。`0048` 建立库基础，`0049` 保存缩略图上传的父资产意图；两个迁移均不收录历史图片、不恢复已释放额度。上传请求显式传递 `purpose`；缺少用途且无明确辅助角色的旧请求仍为 `legacy`，避免旧客户端把蒙版当成成品。保护判断先于任何库写入发布，已有库记录后不得回滚到不识别个人库的额度或 GC 代码。

`assets/libraryRetention.ts` 统一生成库保留、派生图保护、计费与宽限期查询片段；正常条目和未到期回收站保护原图及关联缩略图。库删除标记不能直接改写底层资产状态；到期解除库保护但保留 tombstone。GC 的 preview、cleanup 筛选和 apply 复查共用相同的到期与宽限期规则。重新引用已过期库图片时，容量校验包括关联缩略图，不能依赖 `quota_released_at` 已由定时任务更新。

普通上传确认、官方 Worker 成功结算及目录包 commit 在原有事务内调用 `assets/libraryEnrollment.ts`，只收录 personal workspace 的已完成 `image`。唯一键冲突保持原记录，不覆盖整理信息或回收站标记。缩略图完成后才关联，第一张关联成功的缩略图保持稳定，后续重复或补预览不会改写已有关系。目录包用途从经过校验的图与检查点引用解析，`manual-mask` 和 mask 路径优先排除；导入保留原有同 workspace 内容复用，已知用途冲突时不复用同一个物理资产。

图变更、检查点保存/恢复、删项目、上传确认和官方结果完成先锁 workspace，再获取项目/任务锁及资产锁；涉及多资产的库写入按 UUID 排序，并在锁后重读状态。GC 只锁资产，不反向获取 workspace 锁。图重新引用已知成品时在额度校验与引用写入后补收录，已存在删除标记时保持原状态。

历史补入使用 `npm run db:maintain:asset-library -- --workspace-id <uuid> [--cursor <uuid>] [--limit 60] [--apply]`。默认只预检，每批 1–500 条，返回候选数与下一游标；用同一参数加 `--apply` 执行一批，再使用返回游标继续，可中断并重复运行。仅处理仍正常计费且显式为 `image`，或由官方成功任务确认用途的旧图片；用途不明、已释放额度、未完成、已删除或已有库记录一律跳过。历史缺少缩略图关系时使用原图，不根据文件名猜测关联。此命令不会随登录、迁移、重启或打开画布自动运行。

管理接口统一调用 `assets/libraryService.ts`，会话授权和 personal workspace 边界由领域服务复查。查询按游标有界读取，不签发全库地址。批量操作持 workspace 和有序资产锁，恢复在锁后及最终更新时检查真实期限，不依赖后台将 trash 标为 expired。过期时间本身持久化库释放时刻，已有 GC 查询据此计算宽限期。用量分类使用只读一致性快照，避免一次响应内重复或漏算。

`0050` 扩展文件夹创建身份、软删除和独立上传目标。先迁移再启用管理 API；迁移幂等且不回填历史图片。回退时可关闭管理入口，必须保留文件夹创建键/删除记录及库保护逻辑；已有删除名称复用后，不能恢复旧的全表名称唯一索引。前向修复通过重跑迁移和领域操作完成，不删库 tombstone。上传期间文件夹被删，在完成事务内回落未分类。

全景节点上传期间切换项目、删除节点或接入有效的上游图片会取消本次上传。已到达服务器的完成请求仍可能成功。`0058` 允许全景上传在图引用写入后再收录，使已完成但未被使用的图片仍可进入延迟回收。先迁移，再部署 API 和 Web。回滚时先回退 Web，排空在途上传后再回退 API，保留新增字段和既有引用。需要前向修复时重跑迁移，再按顺序部署。

升级先备份，运行 `npm run db:migrate` 和 `npm run db:roles:provision`，验证角色隔离后再重启应用，先部署已识别库保护的版本再开启完成路径收录。当前没有独立的自动收录开关，新版服务启动即启用收录；首次升级须安排维护窗口，暂停旧版资产维护/GC 并排空、停止旧 API 与 Worker 的在途写入，确认所有可能操作同库资产的进程均已升级后再恢复入口与维护任务。不得让新版收录与旧版额度释放/GC 混跑；单机部署的逐个重建步骤本身不代表完成此隔离。无库数据时可以回退应用并保留空表；已有库记录时保留识别库保护的版本，优先前向修复，禁止删除用途、父资产意图或 tombstone。schema 的旧应用兼容声明只表示空表扩展兼容，不表示收录后可以回退旧业务语义。账号注销在删除资产前清理库条目、缩略图关系和文件夹；Admin 仅能按 workspace 执行清理，不得读取库名称或资产关系。

当前项目图以 `projects`、`project_nodes`、`project_edges`、`project_changes`、`assets` 和引用表为事实来源。自动保存提交 ID 级节点/连线操作，每批携带 `baseVersion`、batch/client ID 和幂等键。

图变更必须在单个事务内完成授权、项目锁、版本校验、拓扑与资产校验、节点/连线更新、引用同步、change 追加和 version/sequence 递增。版本不一致返回稳定 `409 PROJECT_VERSION_CONFLICT`；客户端只自动追平不触碰相同实体的远端变更，否则保留本地副本并让用户选择。

手动或定期 checkpoint 由服务端从关系化图组装。恢复先校验 version/sequence、record 和资产 manifest，再创建 pre-restore、替换当前图、重建引用和追加 restore change。只有可恢复检查点才能保护资产或允许裁剪更早 change。

媒体只存私有对象存储。上传流程为创建会话、无 Cookie 预签名直传、服务端重新读取 metadata 并完成确认。删除整个项目必须在同一数据库事务中软删除项目、清理该项目当前资产引用、使该项目检查点失效并清理 workspace user state。删除项目或单个节点后，没有其他计费引用且不受个人库保留的项目资产立即退出额度统计，对象仍保留至固定 7 天宽限期后的 GC；有效 checkpoint 继续保护文件但不占用户额度，恢复后重新建立当前引用并重新计费。仍被活动项目当前节点引用的共享资产继续计费且不得 GC；个人库正常条目和未到期回收站同样保护原图及关联缩略图并继续计费。

### 社区公开资料与内容边界

`community` 领域当前已实现独立公开昵称（在「个人资料」顶部编辑）。登录用户通过 `/api/v1/community/profile` 读取或更新自己的社区资料；登录用户名继续不可修改，公开昵称不进入认证身份。资料服务再次锁定并验证账号为 `active`，`disabled|deleted` 用户不能读取、修改或取得投稿资格。投稿资格只要求资料状态为 `active` 且已设置公开昵称：主动投稿动作本身就是展示授权，设置页不再要求勾选授权协议；`community_consent_*` 字段保留用于兼容与记录，不再参与 `canPost` 判定，清除昵称才会回收投稿资格。账号注销事务立即删除公开资料并释放昵称。

社区是 Cloud 的公开展示域，但不改变个人 workspace 的私有属性。用户必须主动选择图片投稿，现有私有资产不会自动公开。第一版规划只展示图片、标题、标签、发布时间和独立公开昵称；Prompt、Provider、endpoint、真实模型 ID、API Key、项目节点、工作流结构、object key 和签名 URL 不进入社区响应。

投稿只能引用当前可信用户在当前 workspace 中拥有的 `completed` 图片资产。作者可编辑待审核、已拒绝和已发布投稿的标题与标签：待审核保持待审核，已拒绝和已发布编辑后回到 `pending_review` 重新排队（已发布内容编辑期间不公开，重新审核通过后重新公开），已撤回/已下架不可编辑。社区发布、撤回、编辑、审核、举报和下架必须由独立领域服务负责，HTTP 路由不得直接写社区、资产或项目表。已发布社区内容对资产形成保护引用，必须参与资产 GC 判断；撤回、拒绝或下架后才释放该保护。Admin 只读取审核所需的最小内容，不读取 Provider 配置或项目正文。

P11-2 至 P11-4 已通过 `community` 内容服务实现投稿、撤回、举报、人工审核状态机、公开浏览和用户级隐藏；普通 API 与 Admin API 路由不直接写表。待审核和已发布帖子对资产 GC 形成保护引用，拒绝、撤回、下架或隐藏用户释放公开访问。后续社区投稿仍采用人工审核，不引入服务端生成任务、Provider 代理、点赞评论、推荐算法或实时协作。

浏览器图片预览以 `cloud-assets/<asset-id>` 为稳定身份，不把 OSS 签名 URL 当作长期来源。高清原图和持久缩略图按稳定资产 ID 合并下载到有容量上限的会话内 Blob LRU；同一登录会话和项目往返优先复用 Blob，签名读取失败只失效并刷新当前资产后重试一次。退出、换账号或 workspace 变化清空私有 Blob，不写入未加密的浏览器持久缓存。

目录包导入必须先预检、暂存上传，再事务化 commit。导出从冻结版本组装包。包和 API 均不得包含 object key、签名 URL、租户内部字段、Provider 配置、Key 或浏览器任务缓存。

## 浏览器 Vault 与本地生成

- `textNode` 新建空节点选中时展示底部文本模型浮窗，双击正文进入手写并收起浮窗；手写、清空或生成完成后仅通过 AI 图标重新打开，旧节点和派生/复制节点不自动展示浮窗。`generationMode`、`generationPrompt` 与匿名 `model` 引用属于可选节点配置；正文保存在 `text` 和一致的 `richPrompt`。文本模型通过浏览器受控 Chat 适配调用，流式预览、错误、面板开关及 AbortController 只保留在会话内存；成功后在同一文本节点提交一次可撤销正文替换，不创建额外结果节点。停止、双击手写、删除节点、切换项目或账号均废弃迟到结果，失败保留原正文与需求。生成范围暂为纯文本需求，不新增附件、输出格式或平台 Provider 代理。
- `interiorRefurnishNode` 是浏览器端专用多模型工作流：场景图只在用户点击后交给本机绑定的视觉 Chat 模型识别，失败时允许手工维护部件；场景图固定为多参考图第 1 张，最多 4 张画布商品图按部件绑定为第 2 至 5 张。节点通过统一图片 FIFO、受控 Provider adapter、加密任务恢复和 Cloud 资产入库生成标准预览，不新增平台 Provider 代理、服务端任务、商品库或积分。识别只返回部件标签，未取得坐标或分割结果时不得显示自动定位框。
- `interiorDesignNode` 是独立于通用 `generateNode` 的确定性 JSON 提示词编译器。它不接受图片输入，不保存模型或任务运行态，只保存版本化 `InteriorDesignConfigV2`、编译结果和可选关联文本节点 ID；V2 使用 `lightEntryMode` 表达原图门窗、左侧、右侧、后方、关闭和自定义进光，兼容把 V1 的 `lightEntryEnabled` 迁移到 V2。18 套原创光影预设、参数联动、冲突提示、搜索和实时 JSON 预览均只在浏览器内工作；提示词中的画幅与 4K/8K 只描述期望画面，不代表 Provider 接口参数。
- 首次输出室内提示词时创建普通可编辑 `textNode` 和可见文本边；关联存在期间，任意有效参数变化在同一次画布状态更新中重编译并覆盖文本内容。删除边即停止联动，删除任一节点不得级联删除另一侧内容。图片、模型、真实画幅/分辨率、Provider 调用、任务恢复和结果入云均由用户连接的通用 `generateNode` 负责。
- Provider、endpoint、真实模型 ID、API Key、自定义图片 Provider Manifest、匿名引用绑定和可恢复本地任务只进入按 Origin、可信用户和项目隔离的加密 IndexedDB。任务缓存当前为 v4，兼容读取并迁移 v3；Provider 已返回但尚未入云的图片 Blob 也按用户、项目和任务加密暂存，保存成功后立即删除。
- Vault 当前使用 `schemaVersion=3`、`cipherVersion=1`、不可导出的 AES-256-GCM `CryptoKey`，兼容按密文记录自身版本读取 v2 并重新加密迁移；Key 凭据与 Provider 配置分槽保存，版本化自定义图片 Manifest 只保存于 Vault 且不包含 Key。
- 登出或换账号清除内存明文，但保留按账号隔离的设备密文；清除网站数据会删除密文、CryptoKey、绑定和任务缓存。
- 浏览器继续实现受控 OpenAI Compatible/DashScope chat、image、video 协议；图片额外支持版本化 `custom-http-image-v1` Manifest。Manifest 只允许受控相对路径、固定鉴权模式和声明式 JSON/multipart 映射，不接受 JavaScript、表达式求值、任意 Header、凭据变量或任意 target URL。
- OpenAI Compatible 图片配置固定使用 Bearer，可选择同步返回或提交 `task_id` 后轮询 `/v1/tasks/{task_id}`；DashScope 继续使用同步图片契约。模型管理默认提供不可删除、不可修改官方地址的 DeepSeek 服务商，用户只需填写本机 Vault 中的 API Key，“添加服务商”只用于第三方或自建接口。`custom-http-image-v1` 可通过已验证 Manifest 声明同步结果或轮询任务，只用于图片生成与编辑，自定义服务商不调用 `/v1/models`。
- 云端图只保存 `local:<uuid>` 匿名模型引用。新设备必须由用户明确绑定本机同类型模型，不按名称或 ID 猜测。
- 图片与视频分别使用独立 FIFO 执行通道；本地并发策略固定为图片 8、视频 1。调度器通过原子 claim 领取任务，Provider 请求、异步轮询、结果下载和 Cloud 入库完成后才释放槽位；第 9 个图片任务继续留在当前项目的浏览器队列。
- 图片节点和生成预览复用简洁的灰色云雾与柔光生成动画，图标、状态文字和预计进度上下排列并整体居中；进度百分比仅由当前任务的开始时间、分辨率和阶段在组件内估算，并明确标记“预计进度”，不写入项目图或任务缓存。排队保持 0%，生成阶段最高 92%，保存阶段显示 96%，成功后展示结果；旧节点缺少任务信息时只显示动画，不虚构百分比。
- 生成图片卡片取得结果后按图片实际宽高适配节点边框；优先使用资产尺寸，旧节点缺少元数据时读取图片尺寸。保持当前宽度并按比例调整高度，超出最大高度时整体缩小；有图卡片的手动缩放保持比例，避免固定空态尺寸导致留边。
- 图片 Provider 通过按协议能力选择的受控 adapter 注册表统一返回同步完成结果或受控 remote task ID，不按 URL、服务商名称或运行时探测猜测协议。Provider POST 不自动重试；异步查询只对网络错误、429 和 5xx 执行有限退避，Cloud 保存失败只从加密临时 Blob 继续保存，不重新调用 Provider。
- OpenAI Compatible 图片模型的真实模型 ID 原样透传；可识别的 GPT Image、Gemini 和 Nano Banana 家族使用各自扩展参数，服务商自定义且无法识别的图片模型 ID 使用最小通用 Images 请求，不以官方模型 ID 白名单阻断执行。模型目录发现会将 `nano-banana`、`nano_banana` 和 `nanobanana` 变体归类为图片；已导入条目的类别仍保留用户选择。
- OpenAI 兼容服务商下的个人图片模型默认按真实模型 ID 选接口：Gemini 图片与 Nano Banana 使用 `/v1beta/models/{模型ID}:generateContent`，其他模型沿用 Images。可以单独覆盖为 Gemini 原生、OpenAI Images 或支持图片输出的 `/v1/chat/completions`。原生/对话生图按顺序发送内联参考图，自动比例不发送固定画幅。设置只存本机 Vault，切换接口后旧任务不会改用新接口。

### 官方图片生成与积分

- 后台服务商校验、探测、模型列表、官方生成和结果下载共用 HTTPS 地址检查。域名解析出的地址必须全部是公网地址，建立连接时仅使用本次校验通过的地址，保留原始主机名校验 TLS 证书，禁止自动重定向。
- 同一任务切换渠道时，按各渠道的接口和模板重新组装反向提示词。通用 Images 的生成与编辑请求使用 `negative_prompt`，GPT Image、Nano Banana、Gemini 原生和 Chat Completions 将非空反向提示词追加为单独的文本指令。
- 中转站返回 HTTP 202 或任务标识时先检查明确的失败信息。根据错误类别决定是否切换渠道，仅有受理凭据且没有可用结果时停止提交，避免产生多笔上游费用。
- GPT Image 模板选择自动比例时，图生图按第一张参考图、编辑按原图的实际比例，取最接近的支持比例并保留所选清晰度。蒙版不参与比例判断；没有参考图或读取不到尺寸时沿用原有默认尺寸。
- 后台按模型的各个渠道独立设置生图接口和参数模板。自动识别仅使用可信上游 ID，Gemini 图片和 Nano Banana 默认走 Gemini 原生 `generateContent`，其他模型默认走 OpenAI Images。中转站可按模型手动指定这两种接口或支持图片输出的 Chat Completions。执行器只调用后台保存的 HTTPS 服务商，保留中转站路径前缀，使用 Bearer 鉴权。仅直连 Google 原生域名时使用 `x-goog-api-key`。每个渠道使用已配置的接口，不探测其他接口。
- 官方图片任务按提交时冻结的兼容渠道顺序串行执行，每个渠道最多提交一次。同一执行器最多并发两项，运行环境报告的内存上限小于 640 MiB 时只执行一项。输入按发送顺序累计最多 12 MiB，输出最多 12 MiB 和 16777216 像素。单渠道请求最多 10 分钟，调度预算 25 分钟。已知未能建立连接、鉴权失败、额度不足、限流、接口不兼容、明确的上游失败和无效图片允许切换。内容审核、请求参数错误、请求发出后超时或连接中断、仅收到异步受理凭据时停止。结果地址下载失败或下载内容无法解码时只重试原地址，最多下载两次。上游计费状态可能未知，本站按任务只结算一次。
- 图片响应按流限制大小。错误正文上限 64 KiB，成功 JSON 限制为 12 MiB 图片对应的 Base64 长度加 1 MiB，图片本身上限 12 MiB。仅接受可完整解码的单帧 PNG、JPEG、WebP，像素数上限 16,777,216。入库保留原始字节。存储失败只重试一次同键上传。提交确认丢失时只清理仍为 pending 且已在数据库成功标记失败的对象。
- 按模型、服务商版本和配置指纹计算连续渠道故障，连续 3 次后跳过 5 分钟。目录、预留和执行均检查冷却状态。每 5 分钟续期正在运行的任务，28 分钟后停止续期并取消未完成的外部请求，回收前加锁复查 30 分钟超时。停服时停止领取，等待运行中任务，宽限期到期后中断上游请求，完成结算后再关闭连接。后台任务日志只开放给超级管理员。前台按任务 ID 复用蒙版上传幂等键，恢复已有远程任务时直接查询进度。日志页有运行中任务时每 5 秒轮询，每 6 次轮询重算总数，失败时延长间隔至最多 60 秒。调用结果更新失败时在结算后单独补写，持续失败记录脱敏告警，定期修复已结束超过一分钟却仍标为调用中的记录。任务数据库连接池最多两条连接，连接获取和单条语句限时 5 秒。
- Gemini 原生与 Chat Completions 按编辑原图、参考图的顺序内联输入，自动比例省略画幅，Gemini 2.5 Flash Image 在这两种协议下不传分辨率档位，仅接受 1K。验收时按长边与短边检查最低尺寸，1K 为 1024×720、2K 为 1920×1024、4K 为 2880×2048，兼容 GPT Image 的 2880×2880 正方形档位。仅对 4K 的 21:9 横图放宽短边限制，要求长边至少 3840 像素，且指定比例为 21:9 或自动。自动模板支持 `gptimage2` 和 `gpt-image2` 等上游别名。Images 保留原有参数模板和输入顺序。用户界面按公开目录中所选分辨率的可用渠道显示参数。支持 Images 的 GPT Image 模板时可选画质和背景，连接蒙版时只展示支持蒙版的分辨率。任务提交时冻结实际接口和模板到加密信封，旧信封缺少接口时走 Images，缺少模板时按冻结的上游 ID 解析。

- 前台的「平台模型」由平台提供中转服务，使用积分结算，内部引用仍为 `official:<modelUuid>`。「我的模型」使用浏览器 Vault 中的服务商和模型条目，两种来源不自动回退。
- 「模型管理」的测试连接仅由用户手动触发，复用兼容服务商的浏览器模型列表请求，不发起生成或导入模型。自定义 HTTP 图片协议通过 Manifest 校验。积分明细使用游标翻页，任务记录只对已加载的摘要进行类型和状态筛选。
- 新官方任务要求站点发布配置 `officialGenerationEnabled=true` 且用户偏好开启；关闭个人开关只阻止新任务。全站关闭会拒绝新任务并由执行器退回排队任务积分，运行中任务继续结算。后台轮询遇到临时数据库错误时保留 API 进程，下一轮继续尝试；同一段连续失败只记一次告警。
- API 进程内执行器通过 PostgreSQL `FOR UPDATE SKIP LOCKED` 领取任务。请求参数和 Provider 凭据用不同用途的 AES-256-GCM 信封暂存，终态清除请求载荷；Prompt、上游正文、endpoint、密钥和真实模型 ID不得进入日志或普通任务记录。
- 积分提交时从可用转为预留，资产成功落库后扣除预留，失败或排队取消时退回。平台不提供充值、支付、订单、提现、积分转赠或现金价值功能。
- GPT Image 家族的 Auto 分为两种语义：无明确提示词比例且无参考图时使用 Provider 原生自动尺寸，发送 `size: "auto"`；提示词包含明确比例时优先按提示词比例，带参考图但未写比例时读取第一张参考图并吸附到最近的支持比例，再按节点选择的 1K/2K/4K 发送固定像素。界面显式比例始终优先。参考图无法读取时回退 Provider Auto。Gemini、通义和未知兼容模型继续使用各自的比例与尺寸适配逻辑。
- 每次生成都创建 UUID 任务和独立结果节点。来源节点状态聚合全部关联任务，并只选择创建时间最新且成功的图片作为当前输出，旧任务即使后返回也不能覆盖较新的成功结果；排队任务可取消，运行中任务首期不提供统一取消。
- 无 remote task ID 的同步任务在页面关闭后中断；已有受控 remote task ID 的异步任务在重新取得并发槽位后，只可于同一设备恢复轮询。切换项目会保存并停止当前运行时，返回项目后恢复其排队、轮询或待保存任务；同步图片运行时离开页面或切换项目必须提示可能中断且仍可能计费。
- 新任务冻结生成参数、`modelEntryId`、受控 adapter、执行模式、Manifest 身份/版本和 Provider 绑定指纹，但不复制 Manifest 正文、真实模型 ID、endpoint 或 Key 到任务。绑定指纹覆盖协议、Manifest 规范化内容、Base URL、凭据槽和模型；任一配置变化后，旧远程任务不得使用新配置继续轮询。
- Provider 请求真正开始时发送随机 attempt 的脱敏遥测，终态只回传类别、耗时、结果数或受限失败分类。遥测失败不得阻断生成，也不得携带 Prompt、输出、Provider、模型、endpoint、Key、上游正文或 remote task ID。

平台 API 不新增 Provider 测试、发现、代理或生成任务路由，也不接收 Key、endpoint、真实模型 ID、Manifest、remote task ID 或任意 target URL。`/telemetry/generations` 是不可执行的有限运营入口，不改变浏览器生成和本地任务的事实边界。`/task-records` 是遥测之上的用户可见脱敏历史：POST 由浏览器任务终态幂等上报摘要（标题、状态、耗时、结果数、失败分类、`modelEntryId`、已入云结果资产），GET 按游标分页返回自己的记录。敏感详情（Prompt、负向 Prompt、模型名、服务商、比例/分辨率、操作类型、参考图数、错误正文）由任务终态同时写入本地加密 IndexedDB（复用本地 Vault 用户密钥、AES-GCM + Origin/用户/任务 AAD，未启用本地 Vault 时静默跳过），设置页「任务记录」分页只能在本机查看这些详情，其他设备只显示云端脱敏摘要。

## 安全与运行

普通 API 统一处理精确 Origin、Cookie CSRF、安全响应头、严格 JSON、固定路由组和 Redis Lua 原子限流。Redis 故障时普通读可 fail-open，高风险认证和写请求必须 fail-closed。

HTTP 接入层仅使用 Fastify，普通 API 与 Admin API 均不提供旧 Node HTTP handler、双适配配置或运行时切换开关。请求 ID、安全头、CORS/CSRF、严格 JSON、限流、指标和稳定错误映射属于接入层共用约束；Cookie、User-Agent、客户端 IP 和请求 ID 通过共用请求上下文适配器传给认证服务，同一请求的会话只解析一次。领域服务依赖仍由服务启动入口一次组装并注入，路由不得直接访问 PostgreSQL、Redis 或对象存储。

Fastify JSON parser 必须使用 fatal UTF-8 解码，拒绝重复键、无效 Unicode、超过 64 层或 100,000 entries 的结构，并由路由声明独立 body limit。AJV 不得删除字段、强转类型或注入默认值；TypeBox 描述传输结构，现有领域验证器继续接收原始解析结果并作为复杂语义的权威。TypeBox Schema 只从 `@ai-canvas-cloud/contracts/http-schema` 和 `@ai-canvas-cloud/contracts/admin-http-schema` 服务端子路径导入，Contracts 根入口和浏览器入口不得重新导出。开发 Fastify 模式注册 `/docs` 与 `/docs/json`；production/staging 不注册 OpenAPI 路由。普通 API 与 Admin API build 分别生成并检查 OpenAPI 产物，Schema 或 `operationId` 缺失及重复都会失败。

公共 API 与 Admin API 契约测试必须覆盖各自路由清单中的全部方法和路径，并验证状态码、响应头、响应体、可信 actor、错误结构和请求体边界。真实 PostgreSQL/对象存储 E2E 使用独立 Schema、账号和资源验证 Fastify 路径，不共享可变测试数据。

普通 API readiness 检查 PostgreSQL、Redis 和对象存储；Admin API 只检查 PostgreSQL 和对象存储。指标只使用低基数标签，不包含用户、workspace、project、动态 URL、主机、邮箱、正文或凭据；邮件指标只按 `verification|password_reset|test`、结果、失败类别和配置来源区分。

生产应用启动不自动迁移。当前数据库只从 `0001_current_schema.sql` 创建，首次正式运营前必须重建空库、应用基线并重新配置数据库角色。基线不提供开发期数据库的原地升级；正式运营后所有 schema 变更必须追加显式迁移。回滚与前向修复详细语义只在 [`DATA_MODEL.md`](DATA_MODEL.md) 维护。

## 开发命令

工具链为 Node.js 24 和 npm 11.16.0。首次执行 `npm install` 和 `npm run setup`，使用本机 Docker Compose 默认端口和数据库。初始化仅为缺失的 `.env` 生成密钥与本地 MinIO 随机密码，复用已配置角色。重复执行会应用待执行迁移并校验角色。已有独立开发服务可直接用 `npm run dev` 启动应用，远端资源由环境所有者维护。用 `npm run doctor` 检查环境、端口与依赖。

`npm run check:fast` 根据 Git 差异选择前端工作区测试，并检查改动文件及类型。共享、配置、未知范围回退到全部单元测试。交付时按验证矩阵执行完整检查。

`npm run build` 并行调度后端和两套 Vite 构建。OpenAPI 输入及输出摘要匹配时复用生成结果。前端按源码、共享包、锁文件、工具链、构建配置、环境和产物摘要匹配 `.tmp/build` 中的缓存。两站都依赖 `apps/web/public`。需要重新执行所有前端构建时移除该缓存目录。

在同一台 Windows 开发机、已有依赖与 TypeScript 缓存下，首次写入两站构建缓存用时 3.23 秒，源码无变化时 0.84 秒，单改普通网站 CSS 时 2.86 秒，管理后台命中缓存。恢复样式后所有 Web 文件摘要与初次构建一致。复测时单独记录 `npm install`、`npm run setup`、`npm run check` 与 `npm run build` 的墙钟时间，区分首次安装、增量构建、Actions 构建及服务器更新。

开发服务：

```bash
npm run dev:web
npm run dev:api
npm run dev:admin-web
npm run dev:admin-api
npm run dev:start
npm run dev:stop
npm run dev:restart
npm run dev:status
```

代码验证：

```bash
npm run test:unit -- <test-file-or-directory>
npm run lint:files -- <changed-ts-or-tsx-files>
npm run format:files -- <changed-files>
npm run typecheck
npm run check
npm test
npm run lint
npm run build
npm run format:check
```

`test:unit` 排除 `*.integration.test.*`，并允许用仓库内测试文件或目录限制范围。`npm test` 包含全部测试；两者只构建测试运行时需要的共享、server、API 和 Admin API 工作区，不做 Web/Admin Web 的 Vite 生产打包。`typecheck` 使用 TypeScript project references；`check` 组合全部非集成测试、当前 Git 改动文件的 Lint/Prettier 和增量类型检查。`npm run build` 还会对 Web 生产产物执行匿名入口 200 KiB Gzip 预算和禁止 preload 登录后 Chunk 的检查。

设置中心回归使用 `npm test -- scripts/settings-browser.integration.test.mjs`。将 `CANVAS_BROWSER_URL` 设为本地 Web 开发地址，浏览器环境变量同下。测试在独立浏览器中使用模拟接口，覆盖十个栏目的桌面与手机布局、二级弹窗焦点、服务商连接测试、批量导入与手工模型编辑、存储排行、任务筛选、积分翻页和官方模型状态，不使用真实密钥。

首页浏览器回归使用 `npm test -- scripts/home-browser.integration.test.mjs`。将 `CANVAS_BROWSER_URL` 设为本地 Vite 地址，浏览器模块和可执行文件的环境变量与下方资产库回归相同。测试用独立浏览器上下文和模拟 API 验证登录续接、项目分页、指定项目、重复点击、断网重试和刷新。运行前应使用新启动的开发服务，避免热更新生成的不同模块地址导致测试加载多个 Store 实例。

个人资产库浏览器契约回归使用 `npm test -- scripts/asset-library-browser.integration.test.mjs`。显式设置 `ASSET_LIBRARY_BROWSER_URL` 为本地 Vite 开发地址、`BROWSER_TEST_PLAYWRIGHT_MODULE` 为已安装 `playwright-core/index.mjs` 的绝对路径，以及 `BROWSER_TEST_EXECUTABLE` 为 Chrome/Chromium 可执行文件；未提供时明确跳过。可用 `BROWSER_TEST_ARTIFACT_DIR` 保存桌面/窄屏截图。该测试使用独立上下文和 API fixture，不登录或修改真实用户数据，不代替 `apps/api/src/cloudE2E.integration.test.ts` 的真实 PostgreSQL/S3 两账号与双设备验收。

`npm test -- apps/api/src/cloudE2E.integration.test.ts` 使用配置的 PostgreSQL 与 S3 兼容对象存储，创建独立 schema、两个测试账号及设备会话；验证原图/缩略图直传、签名下载内容、跨画布引用与撤销、删原画布保留、库回收站/恢复和存储去重，结束时清理本次测试对象与 schema。它使用 HTTP 会话客户端模拟设备，不覆盖浏览器 CORS 或实际设备刷新。账号注销验收可显式设置 `ACCOUNT_ERASURE_INTEGRATION=1` 后运行 `npm test -- server/modules/admin/accountDeletionService.integration.test.ts`，另需 `MIGRATION_DATABASE_URL`、`BETTER_AUTH_SECRET` 与 S3 配置；测试创建隔离数据库并只清理自己的测试资源。

数据库与运维：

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
npm run deploy:staging:check
npm run deploy:staging:gate
npm run deploy:staging:backup
npm run deploy:staging:restore:drill
npm run deploy:local:restore:drill
```

`npm run deploy:local:restore:drill` 会生成仅本次有效的随机凭据，以 `ai-canvas-cloud-local-recovery-drill-*` 为前缀创建独立 PostgreSQL、MinIO、备份和 restore-only 资源，写入两个工作区与一个已完成资产，执行加密备份、恢复审计及源端未变更校验，最后精确删除本次容器、网络、卷和临时 env。该命令不读取 `infra/deploy/staging/staging.env`，不得连接生产资源，也不能替代真实 staging 恢复演练。

账户注销采用两阶段清理：管理员请求会立即撤销普通会话、清空身份数据、撤回社区投稿并软删除个人空间；7 天后由应用数据库角色运行 `npm run db:maintain:accounts -- --apply` 删除个人项目历史、个人空间关联的已撤回社区投稿、关系元数据和私有对象。命令默认仅预检，删除对象失败时任务保持可重试状态，且不会写入完成时间。Admin API 必须配置独立于 `ADMIN_BETTER_AUTH_SECRET` 的普通 `BETTER_AUTH_SECRET`，只用于删除按 HMAC 索引的注册和重置邮箱挑战，绝不写入日志、审计或浏览器。

每增加或修改真实命令，必须同步更新 `README.md`、`AGENTS.md` 和本文。

## 验证矩阵

验证按改动风险逐级增加，不再让每次编辑都运行发布级门禁。

| 改动范围                                  | 编辑中                         | 交付前最低要求                                                                  |
| ----------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| 仅 Markdown、注释、静态文案               | 格式或链接检查                 | `npm run format:files -- <files>`；不要求代码测试、构建或迁移                   |
| 单模块纯逻辑或 UI                         | 相关 `test:unit`、`lint:files` | `npm run check`                                                                 |
| 共享包、跨模块契约、API 行为              | 相关测试                       | `npm test`、`npm run lint`、`npm run build`                                     |
| 认证、权限、项目图、资产、Vault、本地任务 | 相关单元/集成                  | 上一行，加对应两账号隔离、双设备或浏览器 E2E                                    |
| SQL schema、迁移器、数据库角色            | 相关数据库测试                 | `db:migrate:test`、`db:migrate:compat`、`db:roles:check`，并写回滚/前向修复说明 |
| staging 或发布配置                        | 本地配置检查                   | `deploy:staging:check`、`deploy:staging:gate` 和真实环境恢复演练                |

补充规则：

- `npm run check` 是常规改动的统一收尾；它只检查本次 Git 改动文件的格式和 Lint，不替代全仓门禁、风险项集成或 E2E。
- 没有数据库 schema、迁移器或角色变更时，不重复运行迁移门禁。
- 没有认证、租户、Vault、任务恢复或跨设备行为变更时，不重复两账号/双设备 E2E。
- 生产 `build` 用于跨模块、打包边界和发布前验证，不要求在每次局部编辑后执行。
- 无法运行的门禁必须说明缺少的环境和剩余风险，不能用本地 fake 代替真实 staging 验收。

## 画布 AI 对话边界

当前发布装配不导入画布助手或后台对话模型面板，不注册普通/Admin 官方对话路由，也不创建官方对话运行时及到期定时器。以下为保留实现的设计约束；恢复发布必须同时恢复服务装配、路由清单、入口与接口回归，不能只显示按钮。已有加法迁移保留，不通过删除表或历史记录实现功能停用。

AI 助手以右侧悬浮面板覆盖画布（默认 400px，可调 360～640px，窄屏全屏），不修改画布视口。仅手动引用选中的文本快照和已完成 Cloud 图片资产；不扫描整张画布，不上传附件，不自动连线或执行生成。回答建节点和提示词替换通过既有图操作/历史事务写入，替换前预览并复核项目、节点与原提示词，连接上游派生文本的节点不接受覆盖。

会话文档独立保存在本机加密 IndexedDB，AES-GCM Key 不可导出，AAD 绑定 Origin、可信用户、workspace 和项目。存储失败显式提示。刷新恢复历史并中止旧回答；收起侧栏继续生成，切换项目/会话/账号停止，迟到流不能更新其他会话或账号余额。历史按整轮裁剪最近上下文，当前消息过限或模型不识图时显式阻止；历史引用可排除出后续上下文。自定义模型能力保存在浏览器 Vault 模型条目，不同步 Cloud。

官方文本模型是既有平台官方生成的受控扩展，允许服务器使用后台配置的固定服务商修订执行 chat/completions；不构成用户自定义 Provider 代理。请求仅接受官方模型 UUID、已显示价格和当前 workspace 资产 UUID，不接受用户 Key、endpoint、真实模型 ID 或任意 URL。正文和内联图片只在请求执行内存中存在，不写日志、审计、数据库或持久队列；服务器只保存计费/授权元数据。请求预留后一次领取，成功扣除，失败/断流/超时退回；主动停止且服务端已输出正文时扣除。终态结算与积分流水同事务且幂等，重新生成新建 UUID 请求。价格不匹配拒绝预留；已预留使用冻结快照。执行最长 180 秒，未结算请求 5 分钟过期并由各 API 实例定期回收，重启不重放正文。
