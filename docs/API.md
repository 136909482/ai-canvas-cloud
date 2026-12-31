# AI Canvas Cloud API 契约

本文档只定义当前 HTTP API 的资源边界、请求响应、稳定错误和安全约束。运行时 schema 与 TypeScript 类型以 `packages/contracts` 为机器可验证来源；阶段状态和完成记录只写入 `ROADMAP.md`。

## 通用约定

- 普通 API 前缀为 `/api/v1`，Admin API 前缀为 `/admin/v1`。
- 浏览器认证使用服务端不透明 HttpOnly Cookie；普通用户与 Admin Cookie/Secret/Origin 完全隔离。
- JSON 在路由前执行字节、严格 UTF-8、重复键、Unicode、有限数值、深度和 entries 上限校验。
- 所有响应携带 request ID；列表默认使用不透明 keyset cursor，后台图片任务日志使用有上限的页码分页。
- 创建、图批次、上传、迁移等写操作使用幂等键。
- 时间使用 ISO 8601 UTC，ID 对客户端是不透明字符串。
- 所有资源作用域由可信 session 推导，客户端 `userId/workspaceId` 不参与授权。
- 其他 workspace 与不存在资源使用相同 `404 RESOURCE_NOT_FOUND` 语义。
- 平台 API 不接收用户自定义 Provider Key、endpoint、真实模型 ID、Manifest、remote task ID 或任意 target URL。官方任务只能引用后台公开的官方模型 UUID 和当前 workspace 已完成图片资产 UUID。

普通 API 使用 `WEB_ALLOWED_ORIGINS` 精确匹配 CORS/Origin。Cookie 写请求和认证写入口要求允许 Origin，所有非安全方法拒绝 `Sec-Fetch-Site: cross-site`。预检只开放固定 method/header，不使用 `*`。Admin 使用独立 allowlist 和 SameSite=Strict Cookie。

API 响应发送 nosniff、frame deny、Referrer/Permissions/COOP/CORP 及 `default-src 'none'` 的 API CSP；protected 环境发送 HSTS。Web HTML 的页面 CSP 由 Nginx 单独负责。

普通 API 与 Admin API 均使用 Fastify；各自在开发环境的 `GET /docs` 和 `GET /docs/json` 提供已注册 Schema 的 OpenAPI 文档。production/staging 完全不注册这些 OpenAPI 路由并返回 404。本文件中的路径、状态码、响应头、Cookie、错误结构和领域副作用是稳定业务契约。

## 浏览器 Vault 与 API 边界

浏览器 Vault、任务缓存和临时生成结果没有 Cloud HTTP 资源。配置 Vault 当前为 `schemaVersion=3`，兼容读取 v2；任务缓存当前为 `schemaVersion=4`，兼容读取 v3；二者的 `cipherVersion=1`，IndexedDB 数据库版本为 4。兼容记录按密文自身版本构造 AAD，读取成功后迁移并以当前版本重新加密。设备存储使用不可导出的 WebCrypto AES-256-GCM `CryptoKey`，AAD 绑定版本、Origin 和可信 session 用户 ID，任务缓存额外绑定项目 ID，临时结果额外绑定任务 ID。Provider 配置不含 Key，Key 按 `providerProfileId` 存在独立凭据槽，版本化自定义图片 Provider Manifest 与 Profile 分离保存，模型条目以 `modelEntryId` 为唯一身份。Provider 与模型配置保存后固定把密文与 Key 写入当前 Origin 的 IndexedDB，不提供 persistence 或单独删除入口；登出/session 失效/换账号清空内存但不删除设备记录；清除当前网站数据会由浏览器删除密文、Key、Manifest、模型绑定、任务缓存和临时结果。

`GET /v1/models` 是浏览器到 OpenAI Compatible 或 DashScope Provider 的直接受控请求，不是 Cloud HTTP 契约：平台 API 不接收其 URL、Key、请求或响应。请求使用受控鉴权、无 Cookie、无 Referrer、禁止重定向、CORS、15 秒超时和 2 MiB 响应限制；弹窗取消不写入 Vault，确认把 Provider、凭据槽和模型条目作为同一次本地 Vault 更新保存。自定义图片 Provider 不调用 `/v1/models`，模型仅由用户手动添加，导入包中的建议模型只作为待选项。

设备保存与本地任务写入串行执行；异步结果只能更新同一可信用户、同一内部 persistence 和同一状态代次。两个浏览器设备的 IndexedDB/Key 相互独立，认证、工作区或项目 API 不上传、下载或同步 Vault、任务缓存或临时结果。

workspace 文件与 workspace/localStorage 缓存、项目图/checkpoint、迁移包、日志、指标和诊断均不得携带用户 Provider、protocol、auth mode、endpoint、真实模型 ID、Manifest/Manifest ID、绑定或 Key。自定义模型仍由浏览器对受控 OpenAI Compatible、DashScope 和 `custom-http-image-v1` 相对路径发起请求；官方模型只在项目图保存 `official:<uuid>` 公开引用，真实路由由服务端模型快照解析。

同一设备重新打开项目时，浏览器从按可信用户/项目隔离的加密任务缓存恢复任务：排队任务重新进入本地调度；无 remote task ID 的运行中同步任务转为已中断；已有受控 remote task ID 且协议、Manifest、Base URL、凭据槽和模型组成的 Provider 绑定指纹未变化时继续轮询；已暂存结果的 `persisting` 任务只重试 Cloud 保存。任务只保存 Manifest ID/版本和绑定指纹，不保存 Manifest 正文、endpoint、Key 或真实模型 ID。新设备只收到图中的 `local:<uuid>`，必须由用户在节点上明确选择本机同类型模型完成绑定；认证和项目 API 不参与绑定、匹配或同步。

自定义服务商和模型选择在浏览器内完成；官方模型目录由 Cloud API 返回公开名称、能力和积分价格。节点将两类模型固定分组展示；停用、已删除、缺失或当前关闭的已保存引用仍可见但不可提交，系统不得在来源之间自动回退。

生成结果入云只调用既有 `POST /api/v1/assets/uploads`、签名直传、`POST /api/v1/assets/uploads/:uploadId/complete` 和 `PATCH /api/v1/projects/:projectId/graph`。资产创建元数据使用 `generated-<taskId>.<ext>`，不包含真实模型 ID；图变更中只出现 `local:<uuid>` 与 Cloud asset UUID。图片结果先写入按用户、项目和任务隔离的加密临时 Blob，再上传 Cloud；上传或图变更失败时不重新发起 Provider POST，任务停留在可继续保存的本地阶段，成功后立即删除临时 Blob。Provider 结果无法下载时任务失败且不提交成功图变更。

生成运营遥测是上述边界的唯一最小化例外：它只记录请求类别、生命周期、耗时、结果数量和受限失败分类，不是生成任务 API，也不能恢复、轮询、重试或查看 Provider 请求。

```text
POST /api/v1/telemetry/generations
```

请求由可信 session 推导用户和 workspace，正文拒绝未知字段。`attemptId` 必须是浏览器随机 UUID；`category` 只允许 `text|image|video`。开始事件为 `{ attemptId, category, status: "started" }`；终态只允许 `succeeded|failed|canceled`，携带 0–86400000 的整数 `durationMs`。成功还要求 `resultCount=1..32`，失败还要求 `failureCategory=network|authentication|rate_limited|upstream|invalid_response|asset_upload|unknown`。同一用户、workspace、attempt 只允许 `started -> terminal`，重复或乱序请求幂等收敛；响应为 `202 { accepted: true, attemptId, status }`。

正文绝不接受 Prompt、输出、Provider、模型 ID、endpoint、API Key、上游响应正文或 remote task ID。遥测发送失败不能阻断浏览器生成；服务端写接口仍执行普通 Cookie Origin/CSRF 边界和 Redis `write` 限流。

### 生成任务记录（脱敏摘要）

跨设备任务历史是遥测之上的用户可见摘要，同样不可执行、不可恢复任务：它只保存标题、状态、耗时、结果数、失败分类、`modelEntryId`（Vault 条目引用，与项目图 `local:<uuid>` 边界一致）和已入云结果资产 ID，正文绝不接受 Prompt、endpoint、真实模型 ID、API Key、remote task ID 或上游错误正文。

```text
POST /api/v1/task-records
GET  /api/v1/task-records?cursor=
```

`POST` 由可信 session 推导用户和 workspace，正文拒绝未知字段；`clientTaskId` 必须是浏览器任务 UUID，`category=text|image|video`，`status=succeeded|failed|canceled`。成功要求 `resultCount=1..32`，失败要求 `failureCategory`；`durationMs` 为 0–86400000 整数，`startedAt`/`completedAt` 为 ISO 时间且完成不早于开始。同一用户 + `clientTaskId` 幂等更新（后报覆盖），返回 `202 { accepted: true }`。`GET` 按 `completed_at DESC, id DESC` 游标分页返回自己的记录，不暴露其他用户数据；上报失败不阻断浏览器生成。

普通 API 使用 Redis 原子窗口限制认证、密码/邮件、资产/迁移 prepare、普通读和普通写。超限返回 `429 RATE_LIMITED` 与整数秒 `Retry-After`。Redis 不可用时普通读 fail-open，高风险认证和写请求 fail-closed，返回可重试 `503 SERVICE_UNAVAILABLE`，且不得进入领域副作用。已经删除的 Provider 测试和服务器任务创建没有限流分类或路由。

错误响应固定为：

```json
{
  "error": {
    "code": "PROJECT_VERSION_CONFLICT",
    "message": "项目已在其他位置更新",
    "retryable": false,
    "requestId": "req_...",
    "details": { "currentVersion": 19 }
  }
}
```

`details` 只包含恢复所需的非敏感信息，不返回堆栈、SQL、Cookie、Token、Provider 配置、object key、签名 URL 或底层响应正文。

## 健康与指标

普通 API：

```text
GET /health/live
GET /health/ready
GET /api/v1/health/live
GET /api/v1/health/ready
GET /metrics
```

Admin API：

```text
GET /health/live
GET /health/ready
```

`live` 只表示进程可响应。普通 API `ready` 并行执行 PostgreSQL query、Redis `PING` 和 S3 `HeadBucket`；Admin API `ready` 只执行 PostgreSQL query 与 S3 `HeadBucket`。失败返回 `503`、`status=degraded`，错误分类只允许 `connection_refused|timeout|authentication_failed|permission_denied|bucket_unavailable|unknown`。响应不含连接串、主机凭据、Bucket/object key 或底层错误正文。

`/metrics` 仅用于受控内网抓取。分离部署的普通 API 与 Admin API 保留该路由，由部署内网直接访问；单机镜像中同时提供静态站点的普通和 Admin 运行时不注册该路由，对外返回 `404`。普通 API 包含请求/延迟、错误、认证失败、限流、项目冲突、配额、迁移阶段、依赖和数据库连接池；Admin API 额外暴露同进程的 SMTP 测试投递计数。邮件指标仅使用 operation/outcome/reason/source 低基数标签，不含主机或邮箱。不存在 Worker metrics、任务 backlog/running/retry/lease、Provider/模型维度或结果转存指标；生成运营聚合只通过独立 Admin dashboard 读取。标签禁止 workspace/user/project/request ID、URL、邮箱、正文和凭据。

## 公开站点配置

```text
GET /api/v1/site-config
```

无需登录，返回当前站点配置公开投影、品牌资产短期读取 URL 和 ETag。`If-None-Match` 命中返回 304。正文只包含 schemaVersion 2 的品牌/首页/Footer 纯文本、主体/备案纯文本、HTTP(S) 帮助与法律链接、主题、导航枚举、布尔功能开关和 Logo/Favicon asset ID/URL。无发布修订时返回内置安全默认值。

帮助中心、问题反馈、用户协议和隐私政策的配置值为 `null` 时，Web 分别使用当前站点 Origin 下的 `/help`、`/feedback`、`/yonghuxieyi` 和 `/yinsizhengce`；管理员发布无凭据、无 fragment 的完整 HTTP(S) 地址后，所有公开入口和注册协议链接优先使用该地址。

响应不包含 Admin revision 备注、对象 key、管理员 ID、Provider 配置或可执行 HTML/CSS/JavaScript。

## 认证

```text
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/logout
GET    /api/v1/auth/session
GET    /api/v1/auth/sessions
DELETE /api/v1/auth/sessions/:sessionId
GET    /api/v1/auth/devices
DELETE /api/v1/auth/devices/:deviceId
POST   /api/v1/auth/registration/email-code
POST   /api/v1/auth/password/forgot
POST   /api/v1/auth/password/reset
POST   /api/v1/auth/password/change
```

底层委托 Better Auth 管理用户名、邮箱密码、签名 Cookie、session 和内部密码重置 token。注册请求为 `{ username, email, password, acceptedTermsAndPrivacy, emailVerificationCode?, deviceId? }`；`acceptedTermsAndPrivacy` 必须严格为 `true`，缺失或为 `false` 时在创建账号前返回 `400 VALIDATION_FAILED`。`username` 必须匹配 `^[A-Za-z][A-Za-z0-9_]{2,29}$`，保留输入大小写用于展示，以小写规范值实现全局唯一。`admin|administrator|api|root|support|system` 不可注册，格式或保留词返回 `400 VALIDATION_FAILED`，冲突返回稳定 `409 USERNAME_UNAVAILABLE`。不提供用户名可用性查询或修改接口。

登录请求为 `{ identifier, password, deviceId?, force? }`；`identifier` 包含 `@` 时按邮箱登录，否则按不区分大小写的用户名登录。账号不存在、邮箱不存在、用户名不存在或密码错误统一返回 `401 AUTH_REQUIRED` 和“账号或密码错误”语义，不允许据此枚举账号。忘记密码仍只接受邮箱。注册、登录与 session 恢复后幂等确保 personal workspace 和 owner membership。

用户摘要包含 Better Auth 内部 ID、不可变 `userNumber`、保留原始大小写的不可变 `username`、email、status、emailVerified；不返回兼容 `name` 或图片头像。workspace 摘要包含 ID、personal 类型、名称、role、status、planKey。`userNumber` 只用于展示/检索，不参与认证或资源授权。

同账号只允许一个有效 session。登录时，同一浏览器 `deviceId` 关联的旧 session 或超过 10 分钟未活跃的异设备 session 会被静默撤销；不同设备在最近 10 分钟内仍活跃，或有效 session 无法关联设备活跃记录时，服务端删除本次临时 session 并返回 `409 ACTIVE_SESSION_EXISTS`。错误 `details` 固定包含 `activeDeviceLabel: string | null` 和 ISO 时间 `activeDeviceLastSeenAt: string | null`；只有 `force=true` 的明确确认才无条件撤销旧 session 并签发新 Cookie。10 分钟边界使用数据库时间判断，恰好 10 分钟仍视为最近活跃。

`deviceId` 是浏览器级、非认证的随机标识。每个浏览器在同一 Origin 独立保存它，因此同一台电脑使用 Chrome、Edge 或 Firefox 会产生独立的设备管理记录；平台不采集硬件指纹，不跨浏览器共享或合并 ID，也不将其作为认证凭据。`/auth/devices` 和 `DeviceSummary` 契约保持兼容，列表只返回当前账号的 label、首次/最近时间和 current；只能删除自己的非当前设备历史记录。已登录页面每 5 分钟及重新获得焦点时检查 session，有效检查会刷新当前设备的最近活跃时间。忘记密码接口不泄漏邮箱是否存在，密码重置成功后撤销旧 session。已登录用户可调用受 Cookie 保护的 `POST /api/v1/auth/password/change`，请求为 `{ currentPassword, newPassword }`；服务端通过 Better Auth 校验当前密码、更新密码并撤销其他有效 session，客户端随后退出当前会话并跳转登录。

网站设置开启 `registrationEmailVerificationRequired` 后，浏览器先以 `{ email }` 调用 `POST /api/v1/auth/registration/email-code`，再将邮件中的 6 位 `emailVerificationCode` 传给注册接口。验证码有效 10 分钟，60 秒内不重复投递，连续 5 次错误即消费失效；发送接口保持非枚举响应，不返回账号或挑战状态。注册接口只接受一次性未过期验证码，成功后将邮箱标为已验证。关闭开关时不发送注册验证邮件，注册直接将邮箱标为已验证。密码重置同样先以 `{ email }` 调用 `POST /api/v1/auth/password/forgot`，再以 `{ email, code, password }` 调用 `POST /api/v1/auth/password/reset`；两个接口都不泄漏邮箱是否存在。重置验证码遵循相同的 10 分钟、60 秒和 5 次失败限制，短期表仅保存 HMAC 与 AES-256-GCM token 密文；SMTP `sendMail` 不自动重试。

## 站内通知

```text
GET  /api/v1/announcements
POST /api/v1/announcements/read
```

两个接口都要求可信普通用户 session。GET 返回最近 100 条当前已发布公告及当前用户的 `readAt`，按 `publishedAt DESC, id DESC` 排列，并返回全部当前公告的 `unreadCount`；响应类别只允许 `notice|product_update|maintenance`，不返回创建管理员或用户信息。

标记已读请求严格为 `{ "announcementIds": [uuid] }`，每批 1–100 个且去重。服务端从 session 取得 `userId`，只为仍处于已发布状态的公告插入幂等回执，不接受客户端用户标识。响应为 `{ readAt, updatedCount }`。

## 工作区

```text
GET /api/v1/workspaces/current
GET /api/v1/workspaces/current/usage
```

`/current` 返回可信 session 的 personal workspace 摘要。首发不提供切换或邀请。`/usage` 返回存储 used/reserved/total/quota/available 及同工作区项目的 file/node/storage 摘要；不返回 object key、用户 ID 或其他 workspace 统计。

## 账号画布偏好

```text
GET   /api/v1/settings
PATCH /api/v1/settings
```

两个接口都从可信 session 取得 `userId` 与当前 `workspaceId`，不接受客户端身份字段。GET 在尚未初始化时返回 `{ settings: null, updatedAt: null }`；初始化后返回完整画布偏好和更新时间。PATCH 至少包含一个字段并按字段合并，只接受 `autosaveIntervalMs`、`canvasTopBarCollapsed`、`alignmentGuidesEnabled`、`incomingEdgeAnimationEnabled`、`themeMode`、`canvasPerformanceMode`、`canvasGridEnabled`、`canvasEdgesEnabled`、`edgeStyle` 和 `lowQualityPreviewEnabled`。连续编辑时的最长自动保存间隔（毫秒）只允许 `15000|30000|60000|120000|300000`，未知字段、Provider 配置、Key 和身份字段统一拒绝。

`canvasEdgesEnabled` 默认为 `true`，只控制节点连接线的显示，不修改连接关系；历史偏好缺少此字段时读取为 `true`，并保留其他偏好值。

偏好修改采用字段级最后写入生效，不使用项目版本冲突协议。新设备在登录或刷新后读取当前云端值；首个升级后的设备仅在云端尚无偏好时把旧本地配置作为初始值。网络失败时浏览器可以保留按用户和工作区隔离的非敏感待同步补丁，但不得把 Provider Vault 或任务状态混入该缓存。

## 项目元数据

```text
GET    /api/v1/projects
POST   /api/v1/projects
GET    /api/v1/projects/:projectId
PATCH  /api/v1/projects/:projectId
POST   /api/v1/projects/:projectId/archive
POST   /api/v1/projects/:projectId/restore
DELETE /api/v1/projects/:projectId
```

读取要求 workspace 成员，写操作要求 owner/admin/editor。列表支持 `status=active|archived`、`limit=1..100` 和不透明 cursor。创建只接受可选客户端 UUID 与 name；同工作区同 ID/name 幂等返回，不允许提交租户或所有者。

项目列表传入 `includePreview=1` 时，每个项目额外返回 `previewNodes` 数组，最多 8 个活动节点，空画布为 `[]`。每项仅含 `{ id, nodeType, x, y, width, height, assetId }`，不含节点正文、提示词、对象 key 或签名地址。`assetId` 为同工作区可用的图片资产 ID，优先缩略图，无可用图片时为 `null`。客户端按需通过 `GET /api/v1/assets/:assetId/url` 读取。默认列表不返回预览。

项目摘要包含 ID、name、version、lastSequence、nodeCount、edgeCount、archive/创建/更新时间。删除为软删除，并在同一事务中清理该项目的当前资产引用、使该项目检查点失效及清理 workspace user state 引用。成功响应为 `{ ok: true, releasedBytes? }`；新服务端返回 `releasedBytes`，旧响应仅含 `ok` 仍保持兼容。该字段表示没有被其他活动项目当前状态或有效检查点保护、因而立即退出工作区额度统计的字节数。对象存储文件不会在请求内同步删除，仍由资产 GC 在固定 7 天宽限期后清理。

## 项目图

```text
GET   /api/v1/projects/:projectId/graph
PATCH /api/v1/projects/:projectId/graph
GET   /api/v1/projects/:projectId/changes?after=<sequence>
```

图读取返回 projectId、version、sequence、活动 nodes/edges。changes 按 sequence 升序最多返回 500 条，不暴露 workspace、actor 或幂等键。

PATCH 请求包含 `baseVersion`、clientId、batchId、idempotencyKey 和 1–500 个 node/edge upsert/delete。所有操作在一个事务接受或拒绝；同键同内容重放返回原结果，同键不同内容返回冲突。baseVersion 不一致返回 `409 PROJECT_VERSION_CONFLICT`。

服务端校验操作后节点父级/环、连线端点、字段大小和 Cloud 资产引用。只有规范 UUID/`cloud-assets/<asset-id>` 构成资产身份；签名 URL、object key、第三方 URL 和 data/blob URL 不构成身份。节点 upsert/delete 与 `asset_references`、change、version/sequence 同事务。

## 检查点与历史

```text
POST /api/v1/projects/:projectId/checkpoints
GET  /api/v1/projects/:projectId/revisions
GET  /api/v1/projects/:projectId/revisions/:version
POST /api/v1/projects/:projectId/revisions/:version/restore
```

创建请求只接受 expectedVersion、expectedSequence 和 `manual|periodic` 类型。服务端从当前关系化图生成 record 和资产 manifest；客户端不能提交 record/manifest。manual 更新 saved pointer，periodic 只进入历史。

revisions 列表返回摘要，详情返回指定 version 最新 checkpoint 的完整 `record`。`record.taskQueue.tasks` 是历史 `ProjectRecord` 兼容结构，Cloud 检查点正常为空，不代表服务器任务恢复。

restore 校验 expected version/sequence、record/manifest 和 completed 资产，创建 pre-restore，再替换当前图、重建引用、追加 change 并递增版本。任一失败整体回滚。

## 资产

```text
POST /api/v1/assets/uploads
POST /api/v1/assets/uploads/:uploadId/complete
GET  /api/v1/assets/:assetId
GET  /api/v1/assets/:assetId/url
```

创建上传会话接受 projectId、文件名、MIME、字节数、可选 SHA-256/尺寸、asset kind、reference role 和幂等键。服务端从 session 推导 workspace/user，在 workspace 行锁下预留容量并返回短期 presigned PUT；响应不包含 object key 或永久凭据。

浏览器直传使用 `credentials: omit`。complete 请求体为空，服务端重新读取对象 metadata 并验证大小、MIME 和可选 hash。对象缺失返回 `ASSET_NOT_READY`，会话过期返回 `ASSET_UPLOAD_EXPIRED`，metadata 不符返回 `ASSET_VALIDATION_FAILED`。

项目内的图片可在创建上传时设置 `deferLibraryEnrollment: true`。此时完成上传只确认资产可读，个人素材库在项目图首次成功写入该图片引用时收录。该字段属于幂等元数据，省略等同于 `false`。独立素材上传和非图片用途不允许启用。

创建上传时，同 workspace 内相同幂等键及元数据复用原会话。pending 会话返回 `directUpload` 对象；upload 和 asset 均 completed 且原资产未删除时，即使原上传期限已过，也返回原会话与原资产，`directUpload: null`，禁止再次直传或签发覆盖地址。完成态重试不重新收录或改写个人库整理、回收站状态。元数据不一致返回 `409 VALIDATION_FAILED`；已删除资产返回 `404 RESOURCE_NOT_FOUND`；未完成会话过期返回 `409 ASSET_UPLOAD_EXPIRED`。客户端只在明确会话过期后为下一次手动重试更换幂等键，网络失败和完成结果不明时保持原键。

上传描述支持可选 `purpose=image|mask|thumbnail|preview|video` 和 `thumbnailParentAssetId`（UUID 或 null）。新浏览器显式传递用途，编辑器蒙版另存及官方蒙版输入传递 mask；旧请求缺少用途时，明确的辅助 kind/role 可确定用途，其余保持 legacy，不自动收录。用途与 MIME、辅助 kind/role 冲突，或非缩略图携带父资产时返回 `400 VALIDATION_FAILED`；幂等键已绑定其他用途或父资产时返回 `409 VALIDATION_FAILED`。缩略图父图须为同 workspace 已完成的可用原图，跨 workspace、已删除或辅助父图统一 `404 RESOURCE_NOT_FOUND`。

完成确认在原事务内自动收录 personal workspace 的成品图，缩略图仅关联父图，不作为库条目；重复完成不修改库内整理信息或回收站标记。若来源项目删除后恢复该上传需要重新占用额度，额度不足返回 `409 QUOTA_EXCEEDED`，完成状态及库写入一起回滚，用户可释放空间后重试。官方结果成功结算和目录包成功 commit 使用同一收录规则；失败或取消的任务/导入不收录暂存内容。

GET 只读取当前 workspace 的 completed 资产；`/url` 返回短期私有 URL。跨 workspace、已删除或不存在统一 404，非 completed 不签名。签名 URL 不能长期写入节点、检查点或本地持久化。

独立上传可带 `libraryFolderId`（UUID/null），只允许无 projectId 且 `purpose=image` 的上传；目标必须属于当前 personal workspace 且未删除，否则返回 `404 RESOURCE_NOT_FOUND`。目标意图持久化并参与上传幂等比较。上传过程中删除文件夹不取消上传，完成时回落未分类；重复完成不覆盖后来整理的文件夹。

## 个人资产库

```text
GET    /api/v1/asset-library/items
PATCH  /api/v1/asset-library/items/:id
POST   /api/v1/asset-library/items/batch
GET    /api/v1/asset-library/folders
POST   /api/v1/asset-library/folders
PATCH  /api/v1/asset-library/folders/:id
DELETE /api/v1/asset-library/folders/:id
```

所有接口从可信 session 解析 workspace/user，仅支持 personal workspace；读取允许成员，写入要求 owner/admin/editor。跨账号与不存在统一 `404 RESOURCE_NOT_FOUND`，不接受请求中的身份字段。团队 workspace 返回 `403 ACCESS_DENIED`。响应使用 `Cache-Control: no-store`，浏览器列表缓存需按账号与工作区隔离。

`GET items` 查询参数：`limit=1..100`（默认 60）、`cursor`、`search`（最多 255 个 Unicode 字符，按名称大小写不敏感的字面子串搜索）、`folderId=<uuid>|unclassified`（不传代表全部）、`favorite=true|false`、`state=active|trash`（默认 active）。返回 `{items,nextCursor}`，按 `(collected_at,id)` 倒序；游标绑定 workspace 和筛选条件并保留数据库微秒精度，切换筛选需丢弃旧游标。到期回收站不进入列表。非法游标、布尔值、名称、数量或未知字段返回 `400 VALIDATION_FAILED`。

条目字段：`id,assetId,thumbnailAssetId,name,folderId,favorite,state,collectedAt,updatedAt,trashedAt,trashExpiresAt,mimeType,byteSize,width,height,source`；`source` 为 asset kind。缺少可用缩略图时 `thumbnailAssetId=null`，客户端用原图兜底。列表不带签名地址或对象 key，沿用 `/assets/:assetId/url` 按需签发。

`PATCH items/:id` 至少接受 `name`、`folderId`（UUID/null）、`favorite`（明确布尔值）之一，返回 `{item}`；仅可整理 active 条目。名称去首尾空白后 1–255 个 Unicode 字符，不接受控制字符。改名只改库条目，已有节点标题保持原值。

`POST items/batch` 接受 `ids`（1–100 个条目 UUID，去重后整批授权）和以下一种操作，返回 `{items}`：

- `{action:"move",folderId:<uuid>|null}`。
- `{action:"favorite",favorite:true|false}`。
- `{action:"trash"}` 或 `{action:"restore"}`。

整批单事务，任一条无权、不存在或状态不允许则整体失败。移动/收藏仅允许 active；重复 trash 不重算 720 小时期限，重复 restore 对 active 不做改变。恢复在取得资产锁后重新检查资产完成状态、删除状态和服务端期限；到期或底层已删除返回 `409 ASSET_LIBRARY_STATE_INVALID`，不等待维护任务。库操作不改写画布引用。

`GET folders` 返回 `{folders:[{id,name,createdAt,updatedAt}]}`，按大小写不敏感名称及 ID 排序。`POST folders` 接受 `{name,idempotencyKey:<uuid>}`，返回 `201 {folder}`。名称去首尾空白后 1–80 个 Unicode 字符，同 workspace 活动文件夹名称不区分大小写唯一，冲突为 `409 ASSET_LIBRARY_FOLDER_NAME_UNAVAILABLE`。同键同原始名称返回现有文件夹（包括后续重命名），同键换名称返回 `409 ASSET_LIBRARY_IDEMPOTENCY_CONFLICT`；同键的文件夹已删除则返回 `409 ASSET_LIBRARY_STATE_INVALID`，不重建。

`PATCH folders/:id` 接受 `{name}`，返回 `{folder}`；`DELETE` 返回 `{ok:true}`，清空所有库条目的该文件夹归属（包括回收站），再软删除文件夹，重复删除成功。图片、收藏和回收站期限保持；已删名称可以用新幂等键再次创建。

`GET /api/v1/workspaces/current/usage` 额外返回可兼容旧客户端的 `unassigned:{fileCount,usedBytes,reservedBytes}`，表示无未删除项目归属的计费物理资产（含库原图/缩略图及 pending 资产）。同一资产最多归属一个项目或未归属分类，总额与分类在同一数据库快照读取。目录包暂存上传预留继续包含在 `storage.reservedBytes`，不算物理资产分类。

## 社区公开资料

```text
GET   /api/v1/community/profile
PATCH /api/v1/community/profile
```

两个接口都要求可信 active session，不接受 `userId` 或 `workspaceId`。GET 返回 `{ profile }`，字段为 `publicNickname`、`profileStatus`、`communityConsentVersion`、`communityConsentAt`、`canPost` 和 `updatedAt`；不返回邮箱、用户编号、设备或认证用户名。

PATCH 至少接受 `publicNickname` 或 `communityConsent` 之一，拒绝未知字段。公开昵称可为 `null` 或规范化后 1–32 字符，只允许 Unicode 字母/数字、空格、下划线、点和连字符，按大小写不敏感全局唯一；冲突返回 `409 PUBLIC_NICKNAME_UNAVAILABLE`。`communityConsent` 仅用于兼容旧客户端与历史记录：`true` 记录当前版本 1 和接受时间，`false` 原子清空二者，不参与 `canPost` 判定。账号 active、资料状态为 active 且已设置公开昵称时 `canPost=true`（主动投稿动作本身即展示授权）。

## 社区内容 API

P11-2 已实现用户投稿、撤回、编辑、举报和 Admin 审核状态机。P11-3 增加登录用户可见的已发布图片列表、详情、标签筛选和标题搜索。

普通用户接口：

```text
GET   /api/v1/community/posts?q=&tag=&cursor=
GET   /api/v1/community/posts/:postId
POST  /api/v1/community/posts
PATCH /api/v1/community/posts/:postId
POST  /api/v1/community/posts/:postId/withdraw
POST  /api/v1/community/posts/:postId/report
GET   /api/v1/community/me/posts
```

公开浏览接口只返回已发布帖子的图片短期受控地址、标题、标签、发布时间和公开昵称；`q` 为标题搜索，`tag` 为规范化标签精确筛选，列表使用稳定游标分页。接口要求登录，不返回 Prompt、Provider、endpoint、真实模型 ID、API Key、项目节点、工作流结构或 object key。

Admin 接口：

```text
GET  /admin/v1/community/posts?status=pending_review
POST /admin/v1/community/posts/:postId/approve
POST /admin/v1/community/posts/:postId/reject
POST /admin/v1/community/posts/:postId/remove
GET  /admin/v1/community/reports
POST /admin/v1/community/reports/:reportId/resolve
```

约束：

- `/me/posts` 使用 cursor 分页，按 `created_at DESC, id DESC` 稳定排序，返回当前用户自己的所有状态。
- 投稿必须携带幂等键；服务端从可信 session 推导 `userId` 和 `workspaceId`，拒绝客户端身份字段参与授权。
- `PATCH /posts/:postId` 只允许作者编辑标题和标签：待审核编辑后保持待审核；已拒绝编辑后清空拒绝原因并重新进入待审核；已发布编辑后置空发布时间并重新进入待审核（重新审核期间不公开）；已撤回/已下架不可编辑。
- 投稿必须引用当前 workspace 中当前用户创建的 `completed` 图片资产；P11-2 Admin 响应只返回帖子元数据和 asset ID，不返回对象存储 key。
- 图片访问使用短期受控地址，不返回 object key、Prompt、Provider、endpoint、真实模型 ID、API Key、项目节点或工作流结构；Admin 审核工作台同样只读取受控图片地址。
- 所有社区写操作需要 session、workspace 授权、CSRF/Origin 校验和限流；举报也需要限流。
- 稳定错误码为 `COMMUNITY_POST_NOT_FOUND`、`COMMUNITY_ASSET_NOT_ALLOWED`、`COMMUNITY_POST_STATE_INVALID`、`COMMUNITY_POST_DUPLICATE` 和 `COMMUNITY_REPORT_RATE_LIMITED`。

## 导入与导出

导入：

```text
POST /api/v1/migrations/imports/prepare
GET  /api/v1/migrations/imports/:importId
POST /api/v1/migrations/imports/:importId/cancel
POST /api/v1/migrations/imports/:importId/commit
POST /api/v1/migrations/imports/:importId/assets/:logicalAssetId/upload
GET  /api/v1/migrations/imports/:importId/assets/:logicalAssetId/upload
POST /api/v1/migrations/imports/:importId/assets/:logicalAssetId/parts/:partNumber/complete
POST /api/v1/migrations/imports/:importId/assets/:logicalAssetId/complete
POST /api/v1/migrations/imports/:importId/assets/:logicalAssetId/cancel
```

prepare 接受 P6 目录包结构和幂等键，先执行 schema、canonical JSON、路径、大小、hash、引用、凭据泄漏和配额预检，只写 `migration_imports`。返回冲突摘要与逻辑资产上传清单，不返回 object key、签名 URL、workspace/user 或包正文。

资产暂存支持单 PUT 与 8 MiB multipart、最多 256 parts；每片提交真实 ETag，最终重新验证 MIME/大小/hash。commit 使用 `copy|replace`：copy 重映射 project/node/edge ID；replace 仅 owner/admin 且必须携带 prepare 的 expectedVersion/expectedSequence 和显式确认。正式图/资产/引用/change/checkpoint 在同一事务提交。

导出：

```text
POST /api/v1/projects/:projectId/exports/prepare
GET  /api/v1/projects/:projectId/exports/:exportId
GET  /api/v1/projects/:projectId/exports/:exportId/download
POST /api/v1/projects/:projectId/exports/:exportId/cancel
POST /api/v1/projects/:projectId/exports/:exportId/retry
```

prepare 冻结项目 version/sequence 与 payload，异步生成固定目录包 ZIP。状态为 prepared/generating/completed/failed/canceled/expired；download 仅为 completed 签发短期私有 URL。retry 最多 3 次且不重读新项目版本。

导入导出不携带 Provider 配置、Key、endpoint、真实模型 ID、浏览器本地任务缓存、object key 或签名 URL。

## Admin API

Admin 只提供以下当前资源：

```text
GET  /admin/v1/auth/csrf
GET  /admin/v1/auth/captcha
POST /admin/v1/auth/login
GET  /admin/v1/auth/session
POST /admin/v1/auth/username
POST /admin/v1/auth/password
GET  /admin/v1/auth/login-security
POST /admin/v1/auth/login-security
POST /admin/v1/auth/logout
GET  /admin/v1/dashboard
GET  /admin/v1/announcements
POST /admin/v1/announcements
POST /admin/v1/announcements/:announcementId
POST /admin/v1/announcements/:announcementId/publish
POST /admin/v1/announcements/:announcementId/archive
GET  /admin/v1/audit-events
GET  /admin/v1/users
GET  /admin/v1/users/:userId
GET  /admin/v1/users/:userId/deletion-preview
POST /admin/v1/users/:userId/delete
POST /admin/v1/users/:userId/ban
POST /admin/v1/users/:userId/unban
POST /admin/v1/users/:userId/revoke-sessions
POST /admin/v1/users/:userId/reset-password
GET  /admin/v1/smtp-settings
POST /admin/v1/smtp-settings/test-connection
POST /admin/v1/smtp-settings/test-email
POST /admin/v1/smtp-settings
POST /admin/v1/smtp-settings/disable
GET  /admin/v1/object-storage-settings
POST /admin/v1/object-storage-settings/test-connection
POST /admin/v1/object-storage-settings
POST /admin/v1/object-storage-settings/restore-environment
POST /admin/v1/asset-cleanup/preview
POST /admin/v1/asset-cleanup/apply
GET  /admin/v1/site-config
POST /admin/v1/site-config
GET  /admin/v1/site-assets
POST /admin/v1/site-assets
POST /admin/v1/site-assets/:assetId/complete
GET  /admin/v1/system-update
POST /admin/v1/system-update
GET  /admin/v1/system-update/history
POST /admin/v1/system-update/rollback
```

`GET /auth/csrf` 返回 token 并设置签名 HttpOnly CSRF Cookie。所有 Admin POST 要求精确 Origin、非 cross-site Fetch Metadata 和匹配的 `X-CSRF-Token`。普通用户 Cookie 无效。

站内通知管理要求 `super_admin|operator` 持有 `announcement.write`。创建和更新草稿只接受 `{ category, title, content }`，标题 1–120 字符、纯文本正文 1–4000 字符；只有 `draft` 可编辑和发布，只有 `published` 可下线。发布立即写入 `publishedAt` 并面向全部登录用户可见；下线保留记录但从用户时间线移除。创建、编辑、发布和下线均写脱敏审计，正文不进入审计载荷。

验证码默认关闭；开启时 captcha 返回 5 位数字的短期 SVG challenge，数据库只保存 hash、失败次数和过期/消费时间。login 接受 username/password 和可选 captcha 字段；响应不返回内部 email 或 session token。

username 修改要求 3–30 位小写字母、数字、下划线或点。password 修改校验当前密码，新密码 12–256 位，成功后保留当前 session、撤销其他 Admin session并写脱敏审计。

`GET /admin/v1/dashboard` 要求 `dashboard.read`，四种 Admin 角色均可访问。响应包含 `generatedAt` 以及 `registrations`、`activity`、`storage`、`authentication`、`generation` 和 `infrastructure.postgres/objectStorage` 聚合；依赖项只返回 `ok/latencyMs` 和可选稳定错误分类，不返回用户列表或基础设施地址。

`generation.timeZone` 固定为 `Asia/Shanghai`。`today` 和 `yesterdaySamePeriod` 返回 requests/succeeded/failed/canceled/results/activeCreators/successRate/p95DurationMs；昨日同期使用相同已过自然日时长。成功率为 `succeeded / (succeeded + failed)`，主动取消不进入分母。`daily` 返回近 7 个上海自然日的文本/图片/视频请求和终态数量，`failures` 只返回当日受限失败分类排行。`registrations.today/yesterdaySamePeriod` 使用同一自然日边界。

用户运营读取要求 `super_admin` 或 `support` 的 `user.read`；封禁、解封和强退要求 `user.write`。直接重置普通用户登录凭据要求仅 `super_admin` 拥有的 `user.credentials.write`。`GET /admin/v1/users` 接受 `cursor`、`limit=1..100`（默认 50）、`status=active|disabled|deleted`、`verification=verified|unverified` 和最长 128 字符的 `search`；搜索仅匹配精确用户编号以及受控的用户名/邮箱子串。响应为 `{ items, nextCursor }`，按 `createdAt DESC, id DESC` 使用不透明 keyset 游标。

列表 `items` 只包含 `id/userNumber/username/email/emailVerified/status/workspaceCount/storageUsedBytes/activeSessionCount/lastActiveAt/createdAt/updatedAt`。`GET /admin/v1/users/:userId` 返回 `{ user, workspaces }`，workspace 只包含 ID、名称、类型、成员角色、状态、套餐键、存储配额/已用/预留和时间。响应不包含兼容 `name`、密码、session token、IP/User-Agent、项目正文、Prompt、资产内容/object key 或 Provider 配置。

三个用户 POST 都接受且只接受 `{ "reason": string }`，去除首尾空白后长度必须为 3–500，并执行统一 Admin Origin/Fetch Metadata/CSRF 校验。`ban`/`unban` 返回 `{ user, revokedSessionCount }`；封禁幂等设为 disabled 并撤销 session，解封设为 active 但不恢复旧 session。`revoke-sessions` 返回 `{ userId, revokedSessionCount, revokedAt }` 且不改变用户状态。目标不存在返回 `404 RESOURCE_NOT_FOUND`，目标为 deleted 或请求非法返回稳定校验错误；成功操作与脱敏审计同事务提交。

`reset-password` 只接受 `{ "newPassword": string, "reason": string }`；密码保持原值且长度为 10–256，原因按上述规则校验。服务端使用 Better Auth 的密码哈希实现更新现有 credential 账号，并在同一事务撤销全部普通用户 session、写入不含密码或哈希的 `user.password.reset` 审计，返回 `{ userId, revokedSessionCount, resetAt }`。目标为 deleted 或没有 password credential 时返回稳定校验错误；密码、哈希和 session ID 均不进入响应、日志或审计。

SMTP 设置只允许 `super_admin` 通过 `smtp_config.write` 访问。GET 返回 `state=unconfigured|active|disabled`、`source=none|environment|managed`、非敏感连接/发件字段、`passwordConfigured`、`revisionId` 和更新时间，永不返回旧密码。设置输入只接受 `host/port/securityMode/username/password?/fromEmail/fromName/expectedRevisionId`；端口限于 `25|465|587|2525`，安全模式限于 `implicit_tls|starttls`。首次 managed 配置必须提供密码，已有 managed revision 时留空表示保留。

连接测试和测试邮件使用当前请求表单，不发布配置，合计按管理员限制为 10 分钟 5 次；测试邮件额外接受 `recipient`，测试记录不保存收件地址、主机或凭据。保存会在写事务前重新验证连接，再以 `expectedRevisionId` 乐观锁原子插入不可变 revision、切换 current 并更新普通 API 可读发布投影；验证失败保留旧配置，冲突返回 `409 SMTP_CONFIG_CONFLICT`。disable 创建新的 disabled revision；普通 API 看到明确停用后不回退环境变量。

SMTP 上游错误只映射为 `SMTP_HOST_NOT_ALLOWED|SMTP_DNS_FAILED|SMTP_CONNECTION_FAILED|SMTP_TLS_FAILED|SMTP_AUTH_FAILED|SMTP_SENDER_REJECTED|SMTP_RECIPIENT_REJECTED`；测试限流为 `SMTP_RATE_LIMITED`。响应、日志、审计与指标不包含上游原始响应、密码、token、注册或密码重置验证码、完整密码重置链接或收件邮箱。

对象存储设置只允许 `super_admin` 通过 `object_storage_config.write` 访问。GET 返回 `source=unconfigured|environment|managed`、非敏感连接字段、`credentialsConfigured/environmentFallbackConfigured/identityLocked/revisionId/updatedAt`，永不返回 AccessKey。`unconfigured` 表示服务已启动但尚无可用对象存储，连接字段为空。写入只接受 `endpoint/publicEndpoint/publicOrigin/region/bucket/forcePathStyle/accessKeyId?/secretAccessKey?/expectedRevisionId`；两项凭据必须同时出现，首个 managed revision 必填，后续留空表示保留。

测试连接和保存都执行候选 Bucket 的 `HeadBucket`、随机对象写入、读回比对和删除；测试不发布，保存验证成功后才原子切换。已有资产时改变存储身份返回 `409 OBJECT_STORAGE_IDENTITY_LOCKED`，revision 冲突返回 `409 OBJECT_STORAGE_CONFIG_CONFLICT`，读写删除失败为 `OBJECT_STORAGE_CONNECTION_FAILED`，限流为 `OBJECT_STORAGE_RATE_LIMITED`。恢复环境要求当前 revision 且 `environmentFallbackConfigured=true`，否则返回 `409 OBJECT_STORAGE_ENVIRONMENT_FALLBACK_UNAVAILABLE`；探针 key、AccessKey 和 SDK 原始错误不进入响应、日志或审计。

资产清理只允许 `super_admin` 通过 `asset_maintenance.write` 使用。preview 和 apply 都是无请求体的 Admin POST，受 Admin session、Origin 与 CSRF 保护；preview 只扫描，apply 必须由界面在 preview 后二次确认。响应只包含 `mode/graceHours/cutoff/scannedAssetCount/reclaimableObjectCount/reclaimableBytes/deletedObjectCount/deletedBytes/missingObjectCount/finalizedMissingAssetCount/retainedAssetCount/truncated/completedAt`，不包含用户、workspace、项目、asset ID 或 object key。执行不可用统一返回 `503 ASSET_CLEANUP_FAILED`。

系统更新只允许 `super_admin` 通过 `system_update.write` 使用，且只在使用 Docker Hub 仓库的单机 registry 部署中启用。`GET /admin/v1/system-update` 优先读取宿主机已激活版本的 digest，兼容旧镜像 digest，并读取固定仓库 `stable` 标签的最新 digest 和宿主机任务状态，返回 `enabled/state/updateAvailable/currentDigest/latestDigest/requestId/startedAt/finishedAt/message/checkedAt`。额外返回 `current`、`candidate`（版本、commit、publishedAt、note、migration、protocol、digest 和 modules 中的 web、admin-web、backend、database 摘要）、`rollbackAvailable`、`phase`、`durationSeconds`。预取清单和最新 digest 匹配时显示候选详情，任务中读取本机进度。接口不接受客户端仓库、标签、镜像或目标 URL。标准拉取地址使用 Docker Hub Tags API；带 registry 主机的受控拉取地址使用同源 Registry V2 Bearer 认证和 manifest digest，认证 `realm` 不得跳转到其他 Origin。仓库查询失败返回 `503 SYSTEM_UPDATE_CHECK_FAILED`。

`POST /admin/v1/system-update` 无请求体，受 Admin Origin、CSRF 和权限校验保护；仅在存在新 digest 且无任务运行时创建包含 UUID、固定动作和已核对 digest 的请求并返回 `202 { accepted, requestId, state: "queued" }`。重复请求返回 `409 SYSTEM_UPDATE_IN_PROGRESS`，无可用更新或当前部署不支持在线更新返回 `409|503 SYSTEM_UPDATE_UNAVAILABLE`。`GET /admin/v1/system-update/history` 返回 `{ items }`，最新在前，最多 30 条，含请求 ID、动作、时间、结果、阶段、摘要和秒数。`POST /admin/v1/system-update/rollback` 无请求体，排队恢复上一个兼容的前端版本，复用更新权限、CSRF、202 与 409/503 契约，目标由宿主机确定。成功请求写入脱敏审计；Admin API 不执行 Docker 命令，也不接收 Docker Socket。

`POST /internal/v1/asset-cleanup` 是普通 API 的部署内部端点，不属于公网平台 API。它只接受 Bearer `ASSET_MAINTENANCE_TOKEN` 和严格 `{ "apply": boolean }` JSON，由 Admin API 在部署私网内调用；无密钥或错误密钥返回 `403 ACCESS_DENIED`。该端点执行引用保护、OSS 操作和数据库状态收敛，但仍只返回上述聚合结构。

site assets 只接受 PNG/JPEG/WebP/ICO、最大 4 MiB、单边最大 4096；完成时复核 metadata、完整 hash、魔数和真实尺寸。site config 保存版本化结构、不可变 revision、current 指针、公开投影和同事务审计，不接受 HTML、JavaScript、任意 CSS 或 URL 凭据/fragment。

### 管理员注销用户

`GET /admin/v1/users/:userId/deletion-preview` 与 `POST /admin/v1/users/:userId/delete` 仅要求 `super_admin` 持有的 `user.delete`。预检只返回用户编号、个人空间与团队成员关系数量，以及目标作为 owner 的团队和其中可接任的活跃成员；不返回项目、资产或 object key。

注销请求严格为 `{ "reason": string, "confirmUserNumber": number, "ownershipTransfers": [{ "workspaceId": string, "successorUserId": string }] }`。原因长度为 3-500，编号必须与目标用户编号精确一致；每个仍有效的团队 owner 必须指定一名现有活跃成员接任。成功响应为 `{ deletedAt, purgeAfter, personalWorkspaceCount, removedTeamMembershipCount }`。

该操作立即撤销普通用户 session、清除身份认证数据并匿名化用户行，团队内容和接任后的成员关系保留。个人空间进入固定 7 天清理期；云端无法删除浏览器本地 Vault，但被注销账号不再能通过可信会话使用它。稳定冲突码为 `USER_DELETION_ALREADY_REQUESTED`、`USER_DELETION_CONFIRMATION_MISMATCH`、`TEAM_OWNERSHIP_TRANSFER_REQUIRED` 和 `TEAM_OWNERSHIP_TRANSFER_INVALID`。

## 主要错误码

```text
AUTH_REQUIRED
SESSION_EXPIRED
ACTIVE_SESSION_EXISTS
EMAIL_NOT_VERIFIED
USERNAME_UNAVAILABLE
ACCESS_DENIED
RESOURCE_NOT_FOUND
VALIDATION_FAILED
RATE_LIMITED
PROJECT_VERSION_CONFLICT
PROJECT_TOO_LARGE
ASSET_UPLOAD_EXPIRED
ASSET_NOT_READY
ASSET_VALIDATION_FAILED
QUOTA_EXCEEDED
IMPORT_CONFLICT
IMPORT_INVALID
EXPORT_CONFLICT
EXPORT_NOT_READY
EXPORT_EXPIRED
EXPORT_CANCELED
EXPORT_GENERATION_FAILED
EXPORT_RETRY_EXHAUSTED
PACKAGE_LIMIT_EXCEEDED
SERVICE_UNAVAILABLE
ADMIN_ACCESS_DENIED
ASSET_CLEANUP_FAILED
SMTP_CONFIG_CONFLICT
SMTP_HOST_NOT_ALLOWED
SMTP_DNS_FAILED
SMTP_CONNECTION_FAILED
SMTP_TLS_FAILED
SMTP_AUTH_FAILED
SMTP_SENDER_REJECTED
SMTP_RECIPIENT_REJECTED
SMTP_RATE_LIMITED
```

Vault 解密、设备模型绑定以及浏览器自定义 Provider/CORS 错误仍属于客户端语义。官方模型则使用稳定的服务端错误码表达双开关关闭、模型不可用、余额不足、任务状态冲突、兑换码无效/过期/已兑换及输入资产不可用，不在响应中泄露上游细节。

## 官方生成与积分 API

- `GET/PATCH /api/v1/official-generation/preferences`：读取平台/个人/有效开关并更新个人偏好。
- `GET /api/v1/official-models`：仅在有效开关开启时返回可用官方模型的公开能力、已解析的 `parameterTemplate`（`generic`、`gpt-image`、`nano-banana`）、1K/2K/4K 价格和 `optionsByResolution`。仅列出已定价且有可用渠道的分辨率，按档位合并画质和背景（`qualityAndBackground`）及蒙版（`mask`）能力。不公开上游模型 ID。
- `GET /api/v1/official-models/health` 返回 `{asOf,models:[{id,name,successRate,hours}]}`。登录且工作区授权通过后，按平台和个人开关返回当前公开的生图模型，临时冷却的渠道保留历史。开关未启用时模型列表为空。按全站任务完成时间统计截至 `asOf` 的连续 24 小时，`hours` 从旧到新共 24 个百分比值，最后一格为最近 1 小时。无已完成样本为 `null`。仅计 `succeeded` 和 `failed`，按最终任务结果计一次，全天成功率按任务加权。只公开模型名称、公开 ID 和比例，不返回任何账号、任务、提示词或渠道明细。
- `GET /api/v1/credits`、`GET /api/v1/credits/entries?cursor=`、`POST /api/v1/credits/redeem`：余额、分页不可变流水与单次兑换。
- `POST /api/v1/official-image-tasks` 以项目、客户端任务幂等键、官方模型、分辨率和当前 workspace 图片资产 ID 提交。编辑或带蒙版的请求必须包含至少一张区别于蒙版的原图或参考图，否则返回 `400 VALIDATION_FAILED`。可选 `quality`（`auto/low/medium/high`）和 `background`（`auto/opaque/transparent`）仅在 Images 的 GPT Image 模板生效。服务端在同一事务重新授权、将已解析接口、模板及请求冻结到加密快照并预留积分。普通客户端不能指定接口或模板。Gemini 原生、Chat Completions 和 Images 的 Nano Banana 模板不支持蒙版重绘，提交蒙版或非自动画质、背景时跳过不支持的渠道。没有兼容渠道或全部冷却时，在预留前返回 `409 OFFICIAL_MODEL_UNAVAILABLE`。参考图、编辑原图和蒙版合计最多 8 个不同资产，按实际发送次数累计最多 12 MiB，超出返回 `400 VALIDATION_FAILED`。客户端任务 ID 和幂等键必须对应同一条任务。新任务重放会核对项目、模型、分辨率、操作、提示词、反向提示词、比例、画质、背景、参考图顺序、原图和蒙版，冲突返回 `409 VALIDATION_FAILED`。
- 同一用户在同一工作区重放已受理的相同请求时，即使用户或平台随后关闭了官方生成，服务端仍返回原任务，不再次预留积分。客户端未收到提交回执时沿用原幂等键，已知远程任务 ID 时继续查询。仅在确认任务失败或取消后，用户手动重试才使用新的任务 ID 和幂等键。
- `GET /api/v1/official-image-tasks`、`GET /api/v1/official-image-tasks/:taskId`：跨设备恢复任务；`cancel` 只允许排队任务并退款，`acknowledge` 确认成功资产已接入画布。
- Admin `/admin/v1/official-providers`、`official-models`、`credit-settings`、`redemption-code-batches` 和 `users/:id/credits` 写操作仅超级管理员可用并受 Origin、CSRF、权限与脱敏审计保护；客服仅可读取用户积分摘要和流水。
- `GET /admin/v1/official-providers` 只列出当前版本，返回 `status`（`active` 或 `disabled`）、`imageModelCount`（含归档）和 `chatModelCount`。计数排除已删除的模型。`linkedChatModels` 仅含存量对话模型的 ID 和名称，用于清理关联。列表和写入响应均不返回密钥。新建时向同一路径提交 `POST`，填写 `displayName`、`protocol`、`baseUrl` 和 `apiKey`。编辑使用 `POST /admin/v1/official-providers/:id`，服务地址未变时可省略 `apiKey` 沿用原密钥。更换地址却未提供新密钥时返回 `400 VALIDATION_FAILED`。编辑返回新的版本 ID，自动更新关联模型，保留启停状态。
- `POST /admin/v1/official-providers/:id/disable` 和 `POST /admin/v1/official-providers/:id/enable` 接收空对象并返回服务商摘要。停用后模型开关保持原状，新任务跳过该服务商。仅当没有可用渠道时，用户目录才隐藏相关模型，新任务返回 `409 OFFICIAL_MODEL_UNAVAILABLE`，绑定停用服务商返回 `409 OFFICIAL_PROVIDER_DISABLED`。管理员仍能手动测试连接。已提交的任务和幂等重试沿用提交时的版本。
- `POST /admin/v1/official-providers/:id/delete` 接收空对象。有图片或对话模型引用时返回 `409 OFFICIAL_PROVIDER_IN_USE`，包括停用和归档的模型。成功后返回 `{"ok":true}`，管理列表移除该版本，保留历史任务引用。不存在、已替换或已删除的版本返回 `404 RESOURCE_NOT_FOUND`。
- `POST /admin/v1/official-models/:id/delete` 接收服务商版本 `providerRevisionId` 和模型类型 `kind`（`image` 或 `chat`），需要超级管理员权限。删除图片模型还须传 `expectedUpdatedAt`，版本冲突返回 `409 OFFICIAL_MODEL_CONFLICT`。允许直接移除已归档或已停用的模型，返回 `{"ok":true}`。删除将停用模型并解除当前关联，保留已提交的任务及积分记录。模型已删除、不存在或服务商绑定不匹配时返回 `404 RESOURCE_NOT_FOUND`。删除最后一个模型后仍需单独确认删除服务商。存量对话模型仅在关联清理时提供删除操作，不开放对话模型配置或生成接口。
- `GET /admin/v1/official-models` 返回包含归档模型、排除已删除模型的管理列表，`archivedAt` 是归档时间或 `null`；后台默认展示未归档的模型。`POST /admin/v1/official-models/:id/archive` 和 `POST /admin/v1/official-models/:id/restore` 接收 `expectedUpdatedAt`，状态变化前版本冲突返回 `409 OFFICIAL_MODEL_CONFLICT`。成功返回更新后的模型。归档和恢复可重复请求；首次归档会停用模型，恢复后保持停用。普通更新接口对归档模型返回 `409 OFFICIAL_MODEL_ARCHIVED`；不存在的模型返回 `404 RESOURCE_NOT_FOUND`。归档后新任务会收到 `409 OFFICIAL_MODEL_UNAVAILABLE`，已提交的任务和幂等重试保留原结果。
- `POST /admin/v1/official-models` 和 `POST /admin/v1/official-models/:id` 支持可选的 `imageApiProtocol`，取值为 `auto`、`gemini-generate-content`、`openai-images` 或 `openai-chat-completions`。创建时省略默认为 `auto`，更新时省略保留原值。自动识别按上游 ID 将 Gemini 图片和 Nano Banana 路由到原生接口，其他模型走 Images。管理响应的 `imageApiProtocolSetting` 保留原始选择，`imageApiProtocol` 返回实际接口。普通目录及任务响应不返回这些字段。
- 官方图片模型的首个渠道沿用顶层字段，`primaryEnabled` 默认开启。`fallbackChannels` 按优先级排列最多 11 个备用渠道，每项包含 `providerRevisionId`、`upstreamModelId`、`imageApiProtocol`、`parameterTemplate` 和 `enabled`。更新时传空数组移除所有备用渠道，省略则保留。服务商关联计数按模型去重，包含停用渠道。同一模型内，同一服务商和上游模型 ID 组合不得重复。用户目录每个模型只有一项，模板取首个已启用、服务商可用且未冷却的渠道。
- `POST /admin/v1/official-models/:id` 更新需携带最近一次读取的 `updatedAt` 作为 `expectedUpdatedAt`，冲突返回 `409 OFFICIAL_MODEL_CONFLICT`。仅切换开关时只传 `status` 和 `expectedUpdatedAt`。创建或完整更新模型时，某档价格为 `null` 表示不开放该分辨率，至少设置一档价格。
- `GET /admin/v1/official-image-tasks` 仅允许具有 `official_generation.write` 权限的超级管理员查看。按提交时间倒序，每页 20 项。`page` 取 1 至 10000，越界返回 `400`。`keyword` 支持完整任务 ID、用户编号、公开模型名或服务商名称，`status` 匹配任务状态，`withFailures=true` 查有失败调用的任务，包含最终成功的任务。默认返回 `{items,total}`，轮询可传 `skipTotal=true` 跳过统计，此时 `total` 为 `null`。每项含任务状态、计费状态、时间、用户编号及按优先级排序的 `attempts`，记录渠道、协议、起止时间、HTTP 状态、调用状态及脱敏原因。旧任务无调用明细。不返回提示词、密钥、上游响应、图片地址或请求信封。轮询可传 `detailId`（任务 UUID），响应的 `detail` 独立返回该任务，任务移出当前页后仍可查看，列表和计数不变。完整 UUID 优先按任务 ID 精确查询。
- Admin 官方模型写入支持 `parameterTemplate: auto|generic|gpt-image|nano-banana`。管理响应的 `parameterTemplateSetting` 保留原始选择，`parameterTemplate` 返回当前接口可用的模板。GPT Image 画质和背景仅适用于 Images。手动选择生图接口独立于模板，修改配置只影响新任务。

## 画布官方 AI 对话

以下为暂缓发布功能的保留契约。当前普通 API 和 Admin API 均未注册这些路由，请求返回 404；开发 OpenAPI 与运行时路由清单不包含这些接口。恢复发布前需重新接入并验收，不影响既有官方图片生成接口。

全部路由要求普通用户会话；请求身份来自可信 session。创建和执行还要求可编辑项目与当前 workspace 成员关系。正文只用于当次请求，不保存云聊天历史。自定义对话由浏览器直连受控 Provider，不经过这些接口。

| 路由                                             | 行为                                                                                          |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `GET /api/v1/official-chat-models`               | 返回有效开关及公开文本模型 `{id,name,supportsVision,contextCharacters,maxOutputTokens,price}` |
| `POST /api/v1/official-chat-requests`            | `{id,projectId,modelId,expectedPrice}`，UUID id 同时为幂等标识；核对价格、冻结快照并预留      |
| `GET /api/v1/official-chat-requests/:id`         | 当前用户请求元数据和最新积分，不返回正文或上游配置                                            |
| `POST /api/v1/official-chat-requests/:id/cancel` | 幂等主动停止；已输出正文扣除，否则退款                                                        |
| `POST /api/v1/official-chat-requests/:id/stream` | `{messages:[{role:"user"或"assistant",text,imageAssetIds?}]}`；从 ready 领取并返回 SSE        |

消息须按 user/assistant 交替且以 user 结束，最多 64 条（客户端最多 63 条），总字数受模型快照限制，最多 8 次图片引用；仅 user 可带图片，模型必须支持识图。图片必须是当前 workspace 已完成且未删除的 JPEG/PNG/WebP 私有资产，每图不超过 10MB、去重后合计不超过 20MB。执行请求体上限 1MB。

普通 JSON 响应为 `{request:{id,projectId,modelName,price,status,billingStatus,hasOutput},balance}`；SSE 使用 `data: <JSON>`，事件为 `{type:"delta",text}`、`{type:"done",result}` 或 `{type:"error",message,result?}`，期间可发送注释心跳。响应 `Cache-Control: no-store`。无结束事件的断流视为失败，通过 GET 元数据确认结算，不自动重放或主动付费取消。成功扣除，失败退款；主动停止已有正文仍扣除。重新生成须使用新 UUID。请求最多执行 180 秒，预留 5 分钟过期后退款。

价格变化/模型停用/开关关闭返回 `409 OFFICIAL_MODEL_UNAVAILABLE`，不足返回 `409 CREDIT_INSUFFICIENT`，请求重放或状态无效返回 `409 OFFICIAL_TASK_STATE_INVALID`；跨账号/项目不可见返回 404 或相应授权错误。重试创建相同 UUID 不会重复预留。公开响应和流错误不得包含 Provider 凭据、endpoint 或上游正文错误。

Admin `GET/POST /admin/v1/official-chat-models` 与 `POST /admin/v1/official-chat-models/:id` 复用 `official_generation.write` 权限，写入受 CSRF 保护。配置字段为 `providerRevisionId,publicName,upstreamModelId,supportsVision,contextCharacters,maxOutputTokens,price,status`。上下文字数 1000～128000、输出 256～16384 tokens、单次积分 1～1000000，状态 active/disabled；修改不影响已预留请求。审计只记录公开名称、定价和能力变更，不记录聊天内容或密钥。
