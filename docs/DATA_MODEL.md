# AI Canvas Cloud 数据模型

本文档只定义当前 PostgreSQL 表、约束、事务和 schema 迁移语义。关系表保存事实状态，JSONB 只承载节点专属数据、版本化操作载荷、迁移载荷和完整检查点；图片与视频 blob 不进入数据库。阶段状态和完成记录只写入 `ROADMAP.md`。

## 通用约定

- 服务端实体使用 UUID/ULID 等跨设备唯一 ID。
- 时间使用带时区时间戳并由服务端生成。
- 租户资源包含 `workspace_id`，查询、外键和唯一约束不得跨租户混淆。
- 需要恢复或延迟清理的资源使用软删除；硬删除只由受控 GC 完成。
- JSONB 必须有运行时 schema、大小上限和版本；可查询、排序、授权或外键字段必须关系化。
- schema 只通过显式迁移升级，应用启动不自动改表。
- 浏览器 Provider、endpoint、模型 ID、API Key、自定义 Manifest、本地生成任务、remote task ID 和上游正文不进入 PostgreSQL；只允许 `generation_telemetry` 保存脱敏运营计数所需的有限元数据。

## 用户与租户

### Better Auth 核心表

普通认证位于 public schema：

- `"user"`：Better Auth 用户 ID、不可变 `user_no`、不可变 `username/display_username`、兼容 `name`、email、验证状态、账号状态和时间戳。
- `"session"`：用户、token、过期时间、IP/User-Agent 摘要和时间戳。
- `"account"`：credential provider 账号及 Better Auth 管理的密码哈希。
- `"verification"`：Better Auth 密码重置的一次性内部值。
- `registration_email_challenges`：注册前邮箱验证码的 `email_hash`、`code_hash`、过期/发送/消费时间与失败次数；不保存邮箱或验证码明文。
- `password_reset_email_challenges`：密码重置邮箱验证码的 `email_hash`、`code_hash`、AES-256-GCM 加密的 Better Auth token、过期/发送/消费时间与失败次数；不保存邮箱、验证码或 token 明文。

`user_no` 从 `10001` 开始，只用于本人展示、客服检索和运营管理，不参与认证或授权。`username` 为 3–30 位小写规范值，格式为 `^[a-z][a-z0-9_]{2,29}$`，具有唯一索引且排除保留词；`display_username` 保留注册时大小写，并以约束保证 `lower(display_username)=username`。两者均不可修改；`name` 只作为 Better Auth 兼容镜像，不是昵称或公共字段，`image` 兼容列不进入普通用户界面。普通用户状态为 `active|disabled|deleted`；`disabled` 不能登录、恢复 session 或通过 workspace 授权，`deleted` 可用于运营筛选和只读核对但不能再被状态操作。账号采用单活跃 session；同设备重登或异设备超过 10 分钟未活跃时静默接管，最近活跃或活跃状态未知的异设备要求明确确认，密码重置仍直接撤销旧 session。

日志、审计、错误和前端响应不得记录密码、session/reset token、注册或密码重置验证码、完整邮件链接或 Provider API Key。业务授权只信任 Better Auth session 解析的用户。

### `auth_devices`

保存 `id`、`user_id`、客户端非认证 `device_key`、User-Agent、首次/最近时间和可空 `last_session_id`。`device_key` 实际是浏览器级随机标识：每个浏览器在本 Origin 独立保存，不采集硬件指纹、不跨浏览器共享或合并。`last_seen_at` 在登录、注册和已认证 session 检查成功后刷新，既供设备管理展示，也作为登录时 10 分钟最近活跃窗口的事实来源；无法通过 `last_session_id` 关联的有效 session 视为活跃状态未知，不允许静默接管。`(user_id, device_key)` 唯一；删除 session 时只把 `last_session_id` 置空，不删除历史设备记录。当前设备记录不能从设备管理页删除。

### `workspaces`

保存 ID、类型、名称、owner、状态、plan、`storage_quota_bytes` 和时间戳。首发 `type=personal`，默认资产配额 10 GiB。

### `workspace_members`

`(workspace_id, user_id)` 唯一，角色为 owner/admin/editor/viewer。任何工作区资源查询都先带入可信 session 用户和成员关系。

### `workspace_user_state`

保存某用户在某工作区的最近项目、当前项目和非敏感 UI 游标。`ui_state_json.canvasPreferences` 是 `schemaVersion=1` 的版本化账号画布偏好，保存自动保存间隔、工具栏折叠、对齐线、入线动画、主题、性能模式、网格、连线样式和高清预览，并带独立 `updatedAt`；PATCH 在 JSONB 内按字段合并且保留其他 UI 状态。它不能放在 `workspaces` 上，避免未来成员互相覆盖，也不得包含 Provider、endpoint、真实模型 ID、绑定、Key 或本地任务。

### `auth_audit_events`

保存认证/账号安全事件、可信用户/工作区、request ID、脱敏网络摘要、结果和受限 metadata。事件不保存密码、Cookie、token、验证码、正文或 Provider Key。

## 项目图

### `projects`

主要字段：`id`、`workspace_id`、`name`、`version`、`last_sequence`、`saved_snapshot_id`、`node_count`、`edge_count`、归档/软删除时间和时间戳。

`version` 是项目级乐观并发版本，`last_sequence` 是连续 change 序号。活动/归档列表索引都限定 workspace 并排除软删除。

### `project_nodes`

主要字段：项目/节点 ID、类型、位置、尺寸、z-index、父节点、行版本、数据 schema 版本、`data_json`、`presentation_json`、软删除和时间戳。

- `(project_id, node_id)` 唯一。
- 父节点必须属于同项目；环在领域服务事务中校验。
- `data_json` 保存 prompt、匿名模型引用、生成参数和节点专属数据。
- `presentation_json` 只保存低频展示属性。
- Cloud 资产 ID 还必须同步进入 `asset_references`。
- 真实 Provider、endpoint、模型 ID、Key、任意 target URL 不得进入节点 JSON。

### `project_edges`

保存项目/连线 ID、source/target node、handles、类型、行版本、`data_json`、软删除和时间戳。端点使用同项目复合外键；删除节点时同事务清理关联边。

### `project_changes`

保存项目、sequence、base/result version、actor、client/batch/幂等键、source、版本化 operations 和时间。

- `(project_id, sequence)`、`(project_id, idempotency_key)` 和 `(project_id, batch_id)` 唯一。
- 领域事务锁定项目并保证 sequence 连续。
- user 来源记录可信 actor；HTTP 响应不返回 actor/workspace/幂等键。

### `project_snapshots`

保存 ID、项目、version/sequence、`manual|periodic|import|pre_restore` 类型、schema、`record_json`、字节数、`asset_manifest_json`、有效性和时间戳。检查点不是当前事实来源；恢复产生新版本。

服务端从当前关系化图组装检查点，不接受客户端整份 record 写入。当前 `ProjectRecord` 结构包含 `record_json.taskQueue.tasks`，但 Cloud 检查点固定写入空数组；浏览器本地任务缓存不进入 Cloud checkpoint。

创建 checkpoint 时从节点提取排序、去重的 Cloud asset UUID，按可信 workspace 验证 completed 状态后写入 manifest。restore 交叉校验 record/manifest，创建 pre-restore，再替换图、重建引用、追加 change 并递增 version/sequence。

历史 manifest 修复不改写 record、当前图、version/sequence 或当前引用；默认只读，`--apply` 时逐 checkpoint 短事务并保持幂等。

## 资产

### `assets`

保存 ID、workspace、来源项目、创建者、内部 object key、文件名、MIME、字节数、SHA-256、尺寸、asset kind、状态、软删除、`quota_released_at` 和时间戳。object key 唯一，只由服务端 ID 构成。`quota_released_at` 记录旧引用释放额度的时间；实际用量还须结合个人库及当前引用判断，不能仅由该字段决定。解除最后保护后，对象仍受 7 天 GC 宽限期保护。

状态为 pending/completed/failed/quarantined/deleted。只有同一可信 workspace、未删除的 completed 资产可读取或引用。数据库不保存媒体 blob、签名 URL 或对象存储凭据。

### `asset_uploads`

保存上传会话、workspace、asset、期望 MIME/大小/hash、幂等键、过期和完成状态。创建时在 workspace 行锁下预留容量；完成时重新读取对象并验证真实 metadata。浏览器上报不是事实。

### `asset_references`

当前保存 `asset_id`、`workspace_id`、`project_id`、非空 `node_id`、reference role 和时间戳。每条引用都属于同项目节点。

图 upsert 先删除节点旧引用，再写入去重的新引用；delete 节点同步删除引用。checkpoint 的历史引用集合在 manifest 中保护，不在本表复制。

删除整个项目时，项目软删除、该项目 `asset_references` 清理、该项目 `project_snapshots.is_valid=false` 与 workspace user state 清理必须在同一事务中完成。工作区额度统计活动项目当前引用的资产；尚未完成的 `pending` 上传在来源项目活动期间继续占用预留额度，workspace 级资产继续计费。删除项目或单个节点后，没有其他活动节点引用且不受个人库保留的项目资产立即退出额度统计，但对象记录与对象存储文件继续保留至 7 天宽限期后的 GC。有效检查点只保护文件可恢复，不继续占用用户额度；恢复检查点重新建立当前引用后，资产重新计入额度。来源项目被删除的共享资产只要仍被活动项目当前引用或正常/未到期回收站条目保护就继续计费和保留。项目删除返回的释放量不重复计算已经释放的额度。

### 个人资产库基础（`0048`）

`assets.library_purpose` 持久化用途，允许 `legacy|image|mask|thumbnail|preview|video`，默认 `legacy`。本迁移不推断旧用途、不自动收录、不重置历史额度释放时间。

`0058` 在 `asset_uploads` 增加 `defer_library_enrollment`，默认 `false`，历史上传行为保持不变。启用时，上传完成事务保留正常校验，但暂不创建库条目。项目图写入首次引用时仍在同一事务内收录，素材库回填会跳过这类上传。没有引用的原图及衍生图继续适用现有延迟回收规则。

`asset_library_folders` 保存 UUID、workspace、名称与时间；无父文件夹字段，只支持一层。名称去首尾空白后 1–80 字符。`0050` 增加 `creation_key`、原始请求名 `creation_name` 和 `deleted_at`；创建键按 workspace 唯一，未删除文件夹的名称按小写唯一。删除保留创建身份，清空库条目 folder 后软删除，支持名称复用，旧键不得复建。

`asset_library_items` 保存 UUID、workspace、asset、库内名称、folder、favorite、`state=active|trash|expired`、collected/trashed/trash_expires/updated 时间。`(workspace_id, asset_id)` 唯一；名称 1–255 字符。正常状态不带回收站时间；回收站和过期状态必须带时间，到期固定为移入时间后 720 小时。复合外键禁止跨 workspace 关联资产和文件夹。GC 只软删除资产，所以库 tombstone 仍保留；账号最终清理可级联删除。

`asset_derivatives` 保存 workspace、parent/child asset、`relation=thumbnail` 与时间。child 在 workspace 内唯一，一个 parent 最多一个 thumbnail，复合外键禁止跨 workspace 及自关联。`libraryEnrollment.ts` 在同事务内校验原图/缩略图用途、完成状态、无嵌套关系并按固定资产顺序锁定；第一条成功关联保持稳定，冲突和重试不替换关联。

`0049` 为 `asset_uploads` 增加可空 `thumbnail_parent_asset_id`，复合外键约束同 workspace；它保存待上传缩略图的归属意图，不代表已建立派生关系。创建和完成均校验父图可用，完成后才写 `asset_derivatives`。用途保存在 `assets.library_purpose`，幂等上传元数据比较包含用途和父资产；重用幂等键改变这些字段被拒绝。普通上传完成、官方成功结算、目录包 commit 的资产及库写入同事务提交，失败回滚不展示。`(workspace_id,asset_id)` 冲突不修改已有名称、文件夹、收藏或删除状态。

只有 personal workspace 的 completed、未删除、用途为 `image` 的资产可被收录。旧请求缺少用途时默认 `legacy`，明确的 mask/thumbnail/preview/video 会规范化为辅助用途。历史补入只接受仍正常计费的明确成品或官方成功任务结果，不恢复已释放额度。库写入、图恢复及删项目使用 workspace 配额锁；多资产库操作按 UUID 排序锁资产，锁后再判定完成状态和引用。GC 不获取 workspace 锁，避免反向等待。

正常库条目、未到期回收站同时保护原图和关联缩略图并按唯一资产计费。过期库条目即使尚未由维护任务改为 `expired` 也不再提供库保护；仍有活动图或未确认官方结果引用则继续计费，有效检查点和社区保护仍阻止 GC。缩略图继承父图的这些保护；宽限期取库到期、父图最近释放时间和自身原有 GC 时间的较晚值。未曾入库的资产沿用既有计费规则。

`0050` 同时为 `asset_uploads` 增加 `library_folder_id`，以复合外键防止跨 workspace 归属。只供无项目的成品上传使用，保留原目标参与幂等比较；完成事务只在首次收录时使用仍有效的目标，已软删除则未分类。账号清理先删除 upload，再清理库和文件夹，避免外键阻塞。

管理服务写操作先锁 workspace，再校验成员、按 UUID 锁原图及派生资产，再锁库条目；整批最多 100 条，全部授权/状态检查通过才更新。恢复使用取得锁后的服务端时钟，最终 UPDATE 再检查到期条件；GC 已删除则整体回滚。重复 trash/restore 不重置期限、不翻转收藏。库内改名不触及项目图。

库列表以数据库微秒时间和 UUID 做倒序 keyset 分页，游标绑定 workspace 与筛选。工作区用量的项目归属和未归属分类共用同一归属表达式，在只读 REPEATABLE READ 事务中读取；同一物理资产只落一个分类，不按跨画布引用次数累加。暂存导入预留独立计入总预留，不混入资产分类。

## 生成运营遥测

### `generation_telemetry`

每条浏览器生成 attempt 只保存可信 `workspace_id/user_id`、客户端随机 `client_attempt_id`、`category=text|image|video`、`status=started|succeeded|failed|canceled`、受限 `failure_category`、`result_count`、`duration_ms` 和时间戳。`(workspace_id, user_id, client_attempt_id)` 唯一。

状态约束固定为：started 不得有终态时间、耗时、结果或失败分类；succeeded 要求 1–32 个结果、0–24 小时耗时和终态时间；failed 要求受限失败分类、0 个结果、耗时和终态时间；canceled 要求 0 个结果、无失败分类、耗时和终态时间。领域服务只允许同类别 `started -> terminal`，已进入终态的行不可由重放改写。终态先到时可直接插入，迟到 start 幂等忽略。

失败分类只允许 `network|authentication|rate_limited|upstream|invalid_response|asset_upload|unknown`。表中禁止 Prompt、输出正文或媒体、Provider、模型 ID、endpoint、API Key、上游响应正文和 remote task ID。它不是任务、队列、用量账本或恢复事实，不能驱动执行、重试、轮询和计费。

Admin dashboard 按 `Asia/Shanghai` 自然日聚合请求、结果、成功/失败/取消、去重创作者、P95 耗时和近 7 日类别趋势。成功率为 `succeeded/(succeeded+failed)`；取消不进入分母。Admin 数据库角色只读取聚合所需列，不读取 `client_attempt_id`；普通 API 角色无删除权限。

### `generation_task_records`

跨设备任务历史摘要（`0043` 迁移）：每条任务终态保存可信 `workspace_id/user_id`、浏览器 `client_task_id`、脱敏 `title`、`category=text|image|video`、`status=succeeded|failed|canceled`、受限 `failure_category`、`result_count`、`duration_ms`、`model_entry_id`（Vault 条目引用，可为空）、已入云结果 `asset_ids` 和起止时间。`(user_id, client_task_id)` 唯一，同一客户端任务重复上报幂等覆盖。`succeeded` 要求 1–32 个结果，`failed` 必须有受限失败分类，非成功状态 `result_count=0`。

与遥测相同的边界：表内禁止 Prompt、输出正文或媒体、Provider、endpoint、真实模型 ID、API Key、remote task ID 和上游错误正文。它是用户可见的只读历史摘要，不驱动执行、重试或轮询；敏感任务详情只保留在浏览器加密存储。按 `(user_id, completed_at DESC, id DESC)` 索引分页。

## 资产对象诊断与 GC

通用维护命令默认只读。后台无引用资产清理固定使用 7 天宽限期，并拆分为只读 preview 与显式 apply。`pending` 已过期、`failed`、`quarantined`、软删除资产，以及已完成但不再被引用的 `completed` 资产，在宽限期后都可成为候选。未删除项目的当前 `asset_references`、有效 `project_snapshots.asset_manifest_json`、待审核或已发布社区投稿、保护期内未确认的官方生成结果，以及正常或未到期回收站库条目均可保护资产；关联缩略图继承原图的这些保护。已删除项目遗留的图引用和检查点不阻止回收。

原有宽限期起点优先使用 `quota_released_at`，再回退到 pending 上传到期时间或资产最近的 `deleted_at/updated_at/created_at`；库条目到期时间和关联原图释放时间比原有起点晚时，采用更晚时间，避免到期立即回收。重新建立计费引用须通过额度校验；过期库条目继续保留删除标记，不因资产重新被画布引用而自动恢复。

apply 逐资产加排他锁，并在持锁后的新语句快照中复查图、检查点、社区、官方结果和库及派生关系保护。completed 资产对象缺失时只在显式 apply 中把数据库状态收敛为 deleted；preview 只汇总可释放对象、容量和缺失对象记录。Admin 数据库角色不读取 asset ID、object key 或项目内容，聚合结果由普通 API 的最小权限角色计算。

对象存储与 PostgreSQL 不能形成一个事务，收敛顺序固定为“锁后复查 -> 幂等删除对象 -> 更新数据库状态”。提交失败由后续幂等运行收敛。

## 社区公开资料与内容

`0041_add_user_public_profiles.sql` 与 `0042_add_community_content.sql` 已落地用户公开资料、社区帖子、标签和举报表。P11-2 当前事实不包含公开列表、详情或搜索扩展。

### `user_public_profiles`

按 `user_id` 唯一保存 `public_nickname`、`profile_status=active|hidden`、`community_consent_version`、`community_consent_at` 和时间戳。公开昵称与认证用户名分离，允许用户修改，按小写值全局唯一；长度为 1–32 字符。授权版本与时间必须同时为空或同时存在，当前授权版本固定为 1；该字段仅保留用于兼容与记录，不再参与投稿资格判定。社区不展示邮箱、用户编号、设备或登录信息。

资料更新锁定普通用户行并要求状态为 `active`；昵称冲突不改写旧资料，撤回授权原子清空版本和时间。投稿资格只要求账号 active、资料 active 且存在公开昵称；清除昵称后失去投稿资格。删除普通用户行时资料通过外键级联删除；当前账号注销使用保留 tombstone 用户行的流程，因此注销事务会显式删除公开资料并立即释放昵称。社区帖子落地后须在同一注销领域流程中补充帖子撤回与清理。

### 社区帖子、标签与举报

### `community_posts`

保存 `id`、`author_user_id`、`source_workspace_id`、`asset_id`、标题、状态、审核原因、幂等键、发布时间、撤回时间和时间戳。状态为 `pending_review|published|rejected|withdrawn|removed`；作者与幂等键唯一。投稿只能引用当前可信用户当前 workspace、由该用户创建且为 `completed` 的图片资产，不能携带 Prompt、Provider、模型、项目图或私有 URL。

### `community_post_tags`

保存帖子标签和创建时间。标签需规范化、限制长度和数量，并以 `(post_id, tag)` 唯一约束去重。

### `community_reports`

保存帖子、举报用户、受控原因、可选详情、`pending|resolved|dismissed` 状态和处理时间；同一用户对同一帖子只能有一个 pending 举报。举报不向普通用户暴露举报人身份，处理结果写入脱敏 Admin 审计。

### 社区事务与资产生命周期

- 投稿事务锁定并验证 workspace、成员关系和 completed 图片资产；同一资产可以被多个合法帖子引用。
- 状态转换：作者编辑让 `rejected` 回到 `pending_review`（清空审核原因）；编辑 `published` 会置空 `published_at` 并回到 `pending_review`，重新审核通过后重新公开，编辑期间不公开；`withdrawn|removed` 是终态，不可编辑。审核通过只从 `pending_review` 发生。
- `pending_review` 和 `published` 帖子都会保护社区资产；撤回、拒绝和下架不立即删除对象，只释放社区保护引用。只有没有当前项目引用、有效 checkpoint manifest 或 active 社区引用的资产才可进入 GC。
- 用户注销时，个人 pending/published 帖子进入撤回流程并删除其举报；账号禁用后不得继续投稿。
- 所有状态变化必须幂等，并保留不含正文、object key 或凭据的管理员脱敏审计。

## 目录包迁移

### `migration_imports`

保存可信 workspace/创建者、package/source/project 摘要、幂等键和请求指纹、内容 hash、状态、冲突快照、计数、validated manifest/ProjectRecord/graph/asset manifest/可选 checkpoint、错误与终态时间。

prepare 只写 import 行，不创建正式项目、图、资产、引用、change 或 checkpoint。Cloud commit 不导入或执行 `ProjectRecord.taskQueue`，当前导出固定写空数组。

### `migration_import_asset_uploads`

保存每个 logical asset 的服务端 staging object key、multipart ID、分片计划/ETag、期望 metadata、状态、重试和过期。内部 key/ID 不进入 API。暂存完成不等于正式 asset；commit 才能在事务中物化或复用同 workspace completed 资产。

### Commit 幂等映射

commit 锁定 import、workspace 配额和可选 replace 目标。copy 重映射项目/节点/连线 ID；replace 仅在 expected version/sequence 仍匹配且 owner/admin 显式确认时提交。图、资产、引用、change 和可选 import checkpoint 一起提交，失败整体回滚。

### `migration_exports`

保存可信 workspace/项目、幂等指纹、冻结 version/sequence、规范化 payload、资产映射、状态/进度、私有归档 key/hash/大小、错误和终态时间。生成器只读取冻结 payload，download 只返回短期 URL。归档不包含 Provider 配置、Key、object key、签名 URL或浏览器本地任务缓存。

## Admin 数据

### 站内通知与时间线

`public.announcements` 保存面向全部已登录用户的平台通知，字段包括受控类别 `notice|product_update|maintenance`、状态 `draft|published|archived`、标题、纯文本正文、创建/更新管理员和生命周期时间。只有 `published` 且 `published_at <= now()` 的记录进入用户时间线；已发布内容不可编辑，下线只切换为 `archived` 并保留审计与历史事实，不物理删除。

`public.announcement_receipts` 以 `(announcement_id, user_id)` 为主键，只保存用户首次已读时间。发布不向全体用户扇出收件箱行，未读状态由已发布公告与当前用户回执的差集计算；标记已读使用 `INSERT ... SELECT` 并再次限制公告仍处于已发布状态。普通 API 角色只能读取公告并写当前可信用户的回执，Admin 角色可管理公告但不读取用户回执。公告正文不进入 Admin 审计，审计只记录公告 ID、类别和状态变化。

### `admin` schema 与认证

Admin Better Auth 表位于固定 `admin` schema，使用独立 Cookie 和 Secret。`admin.user.role` 为 `super_admin|operator|support|auditor`，status 为 active/banned。账号登录标识是唯一小写 username；内部兼容 email 不进入 Admin UI/响应。

`admin.login_security_settings` 保存验证码开关；`singleton_id = 1` 的记录必须始终存在，新库默认写入 `captcha_enabled = false`，补偿迁移使用幂等插入修复缺失记录。`admin.login_captcha_challenges` 保存短期 challenge hash、失败次数、过期/消费时间，不保存验证码明文。`admin.audit_events` 是追加式脱敏审计，运行角色只有 INSERT/SELECT，触发器拒绝 UPDATE/DELETE。

### 用户运营投影、聚合与事务

Admin 运行角色对 public 普通用户数据采用列级授权：

- `"user"` 只读 `id/user_no/username/display_username/email/email_verified/status/created_at/updated_at`，只可更新 `status/updated_at`。
- `"session"` 只读 `id/user_id/expires_at/created_at/updated_at`，并拥有 DELETE；`token`、IP 和 User-Agent 不可读。
- `"account"` 只读用于定位 credential 行的 `user_id/provider_id`，只可更新 `password/updated_at`；密码哈希不可读。
- `workspaces`、`workspace_members` 只开放用户归属、角色、状态、配额和时间所需的最小列。
- `assets` 只开放 workspace、字节数、状态和软删除时间；`migration_import_asset_uploads` 只开放 workspace、预留字节、状态和 committed asset ID。资产 `object_key`、项目/节点/Prompt 正文均不可读。

用户列表按 `created_at DESC, id DESC` 的稳定 keyset 分页，可按账号状态、验证状态和受控搜索过滤。列表只返回最小用户字段、最近 session 时间、workspace 数和已用存储；详情补充未删除 workspace 的角色、状态、配额、已用与预留存储，不返回项目或资产明细。

运营概览是无用户明细的即时聚合：注册统计排除 `deleted`，活跃用户按未过期 session 的最近更新时间计算 24 小时/7 天窗口；认证安全统计验证/未验证/disabled 数量；存储已用量统计未软删除且处于 `completed|failed|quarantined` 的资产，预留量统计 pending 资产和仍处于 `pending|uploading|validating|completed` 的迁移上传，总配额统计未删除 workspace。依赖健康只包含 PostgreSQL 与对象存储。

封禁、解封、session 撤销和管理员密码重置先以 `FOR UPDATE` 锁定目标用户，拒绝 `deleted` 用户，并在同一数据库事务追加脱敏 `admin.audit_events`。封禁将状态幂等设为 `disabled` 后删除该用户 session；并发登录若已创建临时 session，会在发现 `disabled` 状态时自行删除，因而不能留下竞态迟到 session。解封只设为 `active`，不恢复旧 session；独立 session 撤销不改变用户状态。密码重置只允许 `super_admin`，使用 Better Auth 同源哈希更新现有 credential 并删除全部 session；密码明文、哈希和 session ID 不进入审计。审计 before/after 只保存目标 ID、状态、受限原因、撤销数量、操作时间和哈希请求来源。

### 站点配置与品牌资产

`admin.site_config_revisions` 保存不可变结构配置，`admin.site_config_current` 保存当前 revision 指针。只接受 schema version 2，`features` 必须显式包含 `registrationEmailVerificationRequired`；配置只允许版本化纯数据，不接受 HTML、JavaScript 或任意 CSS。

`admin.site_assets` 保存 Logo/Favicon 私有对象元数据。完成确认复核对象 metadata、hash、魔数和真实尺寸。`public.site_config_publications` 是普通 API 唯一可读的最小投影；Admin 发布事务原子更新 current 和投影。

### 全站 SMTP 配置

`admin.smtp_config_revisions` 保存不可修改的全站 SMTP 版本：启停状态、主机、受控端口、安全模式、用户名、加密密码信封、key version、发件地址/名称、创建管理员和时间。UPDATE/DELETE 由触发器拒绝。`admin.smtp_config_current` 是 singleton 当前 revision 指针；保存或停用都创建新 revision，不原地修改旧版本。

SMTP 密码使用 AES-256-GCM 信封加密，每个 revision 使用随机 96 位 IV 和 128 位认证标签，AAD 固定绑定 `smtp-config:<revisionId>:password`。密文文档只包含算法、key version、IV、ciphertext 和 auth tag；主密钥版本映射 `SMTP_CREDENTIAL_KEYS` 与活动版本只存在 API/Admin API 服务器环境。轮换时先同时部署新旧 key、切换活动版本，再通过新 revision 重加密；旧 revision 仍需读取期间不能提前删除旧 key。

`public.smtp_config_publications` 保存普通 API 动态发送所需的当前加密投影。Admin 发布事务在验证 SMTP 连接成功后，用 revision 乐观锁同时插入 revision、切换 current、upsert publication 和追加脱敏审计；失败或冲突不改变旧 publication。停用同样创建携带重新加密密码的 disabled revision；普通 API 没有环境 SMTP 回退路径。

`admin.smtp_test_attempts` 只保存管理员、`connection|email`、`pending|success|failure`、受限失败类别与时间，用于每管理员 10 分钟 5 次的原子限频；不含收件邮箱、SMTP 主机、用户名或凭据。测试请求不创建配置 revision，也不改变 current/publication。

### 全站对象存储配置

`admin.object_storage_config_revisions` 保存不可修改的 Endpoint、签名 Endpoint/Origin、Region、Bucket、路径样式、加密凭据信封、key version、创建管理员和时间；`admin.object_storage_config_current` 保存 singleton 当前指针。AccessKey ID/Secret 合并为 AES-256-GCM 信封，AAD 固定为 `object-storage-config:<revisionId>:credentials`；独立主密钥版本映射 `OBJECT_STORAGE_CREDENTIAL_KEYS` 只存在 API/Admin API 环境。

## 官方生成与积分

迁移 `0056` 新增可空的 `official_generation_tasks.request_fingerprint`，使用带独立用途前缀的 HMAC-SHA256 摘要核对完整请求，沿用稳定的服务端 pepper。后台角色无权读取。旧排队任务可通过加密快照核对，早于迁移且已清除快照的历史任务仅校验原有标识与业务字段。生成提交先按 UUID 排序锁定服务商，再共享锁定模型并核对精确版本。任务日志新增运行中、失败、服务商及状态分页索引。先迁移再同步升级两端 API 和管理页。回退保留列与索引，前向修复可幂等重跑迁移，无需还原历史请求。

迁移 `0057` 增加 `official_tasks_health_idx` 与 `official_chat_health_idx`，仅索引成功和失败的记录，按完成时间检索并覆盖模型 ID 和状态。当前公开状态只统计 `official_generation_tasks`，不读取暂缓发布的对话数据或渠道尝试记录。回退旧版可保留两个索引，建索引超时可在低峰期幂等重试。

迁移 `0055` 保留 `official_models` 原绑定作为优先级 1，新增 `primary_enabled` 默认开启。`official_model_fallbacks` 以模型和优先级（2～12）为主键，存放独立服务商版本、上游 ID、协议、模板与开关。后台同一事务保存模型和有序渠道，在模型行锁内比对 `updated_at`，每次更新至少递增一毫秒。仅切换模型开关时保留渠道行。编辑服务商时一并迁移绑定并更新所有关联模型版本。提交时将可用渠道列表冻结在加密请求信封。旧任务沿用原绑定。仅任务预留、扣除或释放积分，逐次调用不单独结算。

`official_image_attempts` 以任务和优先级为主键。调用前写入 `running`，结束后记录 `succeeded`、`failed` 或 `skipped` 及受约束的原因，随任务删除。服务商名称按历史版本读取。熔断统计使用上游模型、接口与模板的指纹，调用记录不保存真实上游模型 ID。管理员数据库角色只读调用明细和任务日志所需列。上游成功与资产入库分别记账，上传失败使用同一对象键重试一次。调用结束日志写入失败时独立补写。执行器中断回收时结束未完成的调用。并发创建由账户行锁串行化，重放只读已有任务，结算和退款先锁任务再更新账户。停服退款只处理仍在排队的预留任务。结算事务提交结果不明时，清理操作须先将对应 `pending` 资产条件更新为失败，禁止删除已结算的成品。部署时先迁移并配置角色权限，再同步更新服务端与管理端。回退前暂停提交、清空在途任务并停用多渠道模型，保留新增列与表。前向修复可重跑迁移和权限配置，保留历史调用记录。

迁移 `0054` 为 `official_models` 和 `official_chat_models` 增加可空 `deleted_at`。删除按模型 ID 和确认时的服务商版本匹配，设置删除时间和停用状态，并在同一事务写入脱敏审计。已删除的行不可再启用、编辑或恢复，不参与服务商关联计数与版本迁移，保留原外键供历史任务和请求追溯。仅归档仍计入关联。先迁移再部署，新列默认为空。回退时保留列和约束并暂停模型及服务商管理，旧版会把已删除的行计入关联。前向修复可重跑迁移并升级 API 与后台，误删配置需新建模型。

迁移 `0053` 为 `official_provider_revisions` 增加 `status`，默认 `active`。停用设为 `disabled`，保留各模型的独立开关。编辑在事务内插入新版本、迁移图片和对话模型的引用并把旧版本标为 `retired`。删除仅允许没有模型引用的版本，采用同样的退役标记。退役记录不会再出现在管理列表里，保留原始加密凭据供已提交的任务使用。服务商变更先锁定版本行，再检查引用或迁移模型，并在同一事务内写入脱敏审计。模型绑定、新请求通过共享行锁检查版本可用性。

先执行迁移并为 Admin 数据库角色补充 `UPDATE (status)` 权限，再更新 API 和后台。回退时保留新增列，暂停新请求及服务商管理，旧版应用会忽略启停和退役状态。前向修复可重跑幂等迁移、重新配置角色权限并通过管理界面启用误停的服务商。已删除的配置需要重新创建。

迁移 `0052` 为 `official_models` 增加非空列 `image_api_protocol`，新旧行默认 `auto`，约束只接受 `auto`、`gemini-generate-content`、`openai-images`、`openai-chat-completions`。提交时持有模型共享行锁，解析实际接口并将 `imageApiProtocol` 写入加密任务快照。旧快照缺少该字段时始终按原 Images 协议执行。先迁移并更新执行器，再开放新配置。回退前暂停提交并让新执行器处理完排队任务，保留新增列。前向修复可重跑幂等迁移，或为仅支持旧协议的中转站模型手动指定 `openai-images`。

`user_feature_preferences` 保存用户级官方服务偏好，默认关闭。`official_provider_revisions` 保存不可变 Provider 协议、HTTPS endpoint 和 AES-256-GCM 凭据信封；`official_models` 保存公开名称、能力、1K/2K/4K 正整数价格和启停状态。迁移 `0046` 增加 `parameter_template`，默认 `auto`，约束为 `auto/generic/gpt-image/nano-banana`；只向普通用户公开解析后的模板，不公开上游模型 ID。提交任务时将服务端解析的模板、画质和背景一起冻结在现有加密请求信封中，不新增任务明文字段；模板配置修改不改变已提交任务。该迁移可重复执行，回退应用时保留新增列和任务快照，前向修复通过重跑迁移或后台修改模型模板完成。真实模型 ID、endpoint 与凭据只允许 Admin 和执行器读取，不进入普通用户响应。

迁移 `0051` 为官方图片模型增加可空 `archived_at`，约束归档行必须为 `disabled`。归档、恢复和普通编辑通过行锁串行化，归档状态变更及审计在同一事务提交；新任务读取可用模型时加共享行锁。归档保留模型 ID、任务外键、请求快照和积分流水，恢复清空归档时间并保持停用。先应用迁移再更新 Admin；回退旧应用时保留新增列和约束，旧后台会把归档项显示为停用，且不能启用。前向修复可重跑迁移或通过归档列表恢复误归档条目。

`credit_accounts` 以用户为唯一账户，`available_balance` 与 `reserved_balance` 均有非负约束。`credit_ledger_entries` 是不可变流水；任务提交事务同时锁定账户、可用余额减价、预留余额加价并写 `generation_reserve`，成功结算写 `generation_capture`，失败/排队取消写 `generation_release`。后台减分只检查可用余额，不触碰预留。`credit_settings.signup_bonus_enabled_at` 界定注册赠送生效时间，账户首次创建时按用户注册时间幂等判断。

`redemption_code_batches` 保存批次面值、数量、过期和作废状态；`redemption_codes` 只保存独立 pepper 的 HMAC 与尾号，明文不落库且单码只能成功兑换一次。`official_generation_tasks` 保存任务状态、模型/价格快照、积分结算状态、加密请求载荷和结果资产。成功结果在确认接入项目前由 `result_protected_until` 临时保护，确认后由正常项目图引用保护。

`public.object_storage_config_publications` 是普通 API 动态选择 S3 客户端所需的最小加密投影。发布先在事务外对候选 Bucket 完成 `HeadBucket` 和随机探针对象写、读、删，再以 `expectedRevisionId` 乐观锁原子插入 revision、切换 current、upsert publication 和追加脱敏审计。恢复环境配置删除 current/publication，保留不可变历史 revision，并回退部署 `S3_*`；失败或冲突不改变旧发布。

`admin.object_storage_test_attempts` 只保存管理员、`pending|success|failure`、受限失败类别与时间，用于每管理员 10 分钟 5 次限频；不保存 Endpoint、Bucket、探针 object key 或凭据。只要存在未删除正式资产，服务拒绝改变 Endpoint、Region、Bucket 或路径样式；RAM AccessKey 和签名访问地址仍可通过新 revision 轮换。

普通 API 角色没有 `admin` schema USAGE，只对站点、SMTP 和对象存储公开投影有 SELECT；三类 publication 均不可写。Admin 角色除用户运营列级投影、生成遥测安全聚合列和必要公开投影外，不拥有 public 业务表宽泛权限，尤其不能读取资产 object key；`PUBLIC` 对配置 Admin 表和 publication 均无权限。

## 当前 Schema 基线

`server/db/migrations/0001_current_schema.sql` 是新库的当前基线；基线发布后新增的前向修复继续使用未占用的历史序号。`0038_initialize_login_security_settings.sql` 补齐管理员登录安全单例，`0039_add_announcements.sql` 新增站内通知与用户已读回执。新库会依次执行基线和后续迁移；曾执行旧 `0001` 至 `0037` 链的数据库从 `0038` 继续升级，不复用旧迁移版本号。项目正式运营前如需主动清空开发数据，仍应重建空库，再依次运行 `db:migrate` 和 `db:roles:provision`。目录包导入/导出是当前跨仓库产品能力，继续使用当前版本化契约。

## 核心事务

### 图操作批次

1. 以 workspace membership 条件锁定项目。
2. 校验 `baseVersion`。
3. 校验操作后节点/连线拓扑和 completed 资产归属。
4. 应用节点/连线 upsert/delete。
5. 更新节点 `asset_references` 和项目计数。
6. 追加连续 change。
7. 递增 version/sequence 并提交。

### 上传配额预留

锁定 workspace，先读取同 workspace 幂等键，再计算已用和 pending 预留；只有 `used + reserved + requested <= quota` 才同时插入 pending asset/upload。并发请求依靠 workspace 行锁防止超卖。

### 手动检查点与恢复

manual checkpoint 从一致版本的关系图生成 record 和资产 manifest，并更新 saved pointer。restore 锁定项目、校验 expected version/sequence、验证目标 checkpoint/资产、创建 pre-restore、替换图、重建引用并追加 change。原历史行保持不变。

### 导入 commit

commit 在一个事务中完成项目策略、资产 UUID 映射、图/引用/change/checkpoint 和 import 状态。跨 workspace 相同 hash 不可复用；任一失败不留下半完成正式资源。

## 基线发布与修复

首次正式运营前，停止四个应用进程，重建目标空库，运行 `npm run db:migrate`、`npm run db:roles:provision` 与 `npm run db:roles:check`，再部署同一版本的 Web、API、Admin Web 和 Admin API。回滚边界是恢复本次发布前的空库备份或重新创建空库；不尝试把旧迁移链或旧运行时表合并进当前基线。前向修复以新的显式迁移追加到基线之后，已经运营并产生正式数据后不得再次压缩迁移历史。

当前基线直接包含账户注销和延迟清理结构：`"user".deleted_at`、`personal_data_purged_at` 与 `account_erasure_jobs`。用户注销立即撤销身份和当前引用，个人对象与历史元数据按 `purge_after` 延迟清理；团队 workspace 不进入个人清理任务。

## 浏览器本地状态

浏览器 Vault 不是 PostgreSQL 数据模型，也不通过 Cloud 同步。当前格式为 `schemaVersion=3`、`cipherVersion=1`：单个版本化文档保存 Provider 配置、按 `providerProfileId` 索引的 API Key 凭据、模型条目、匿名绑定和版本化自定义图片 Provider Manifest。Manifest 不包含 Key；内部 Profile/Manifest ID 在确认导入时生成。解密按密文记录自身的 schema version 构造 AAD，兼容读取 v2 并迁移后重新加密为 v3。`ModelEntry.id` 是唯一身份；`modelId` 仅在运行时请求上游，不能作为任何持久化引用身份。设备模式使用不可导出的 WebCrypto AES-256-GCM `CryptoKey`、96 位随机 IV 和 128 位认证标签加密，AAD 绑定 cipher/schema version、当前 Origin 和可信 session 用户 ID。IndexedDB 的密文记录与 Key 记录按可信用户 ID 分区；两个独立浏览器设备各自持有独立数据库与 Key，不存在隐式同步。账户注销无法远程删除任何设备的 Vault 密文或 CryptoKey，但已撤销可信会话使其不能再用于 Cloud 或受控 Provider 操作。

模型发现的导入以单个 Vault 文档写入为边界：Provider、其 `providerProfileId` 凭据槽和选中的新 `ModelEntry` 必须一起写入；取消不创建或更新任何 Vault 内容。再次发现按 `(providerProfileId, modelId)` 精确 reconcile：仅 `source=discovered` 条目可更新 `lastSeenAt/status`，上游缺失为 `missing`、重现为 `available`；`displayName/category/enabled` 和全部 `source=manual` 条目不被覆盖。自定义图片 Provider 不执行模型发现，Manifest 导入先校验和预览，确认后才与 Provider 配置写入 Vault；导入包可携带建议模型但不得携带 API Key。

设备持久化是唯一用户可见模式，不提供 persistence 或单独删除入口。Vault 保存与本地任务写入在浏览器内串行执行；登出/session 失效/换账号只清空内存明文并保留按账号隔离的设备密文。用户清除当前网站数据时，浏览器删除 IndexedDB 中的密文、CryptoKey、模型绑定和本地任务缓存。异步完成只有在可信用户、内部持久化状态与状态代次仍一致时才能更新运行态。

当前运行时只读取当前版本或明确兼容迁移版本的浏览器 Vault、任务缓存和项目快照。非敏感画布与外观偏好通过 `workspace_user_state` 跨设备同步；项目图、checkpoint、迁移包、偏好 API、日志、指标、诊断、PostgreSQL 和 Admin 均不保存真实 Provider、endpoint、模型 ID、Manifest、绑定或 Key。

浏览器本地生成与任务恢复不创建服务端任务表，也不把执行状态同步到 Cloud；`generation_telemetry` 只是不可执行的有限运营记录。项目图中的模型字段仅保存 `local:<uuid>`，其 Vault 绑定值是 `modelEntryId`；真实模型 ID 只存在对应 Vault 模型条目中。Cloud 图还会移除 profile/Provider/protocol/auth/endpoint/Key、Manifest ID、task ID、remote task、上游错误和运行态。生成媒体先作为私有 `assets` 上传，完成后项目图只引用 Cloud asset UUID，不保存 Provider 临时 URL。

节点先按类别过滤可执行 `ModelEntry`，再按上游 `modelId` 分组；同名模型在不同服务商下仍是不同的 `modelEntryId` 路由，界面必须让用户明确选择具体服务商，不能按名称合并为同一持久化身份。未绑定、已删除、上游缺失、模型/服务商停用或凭据无效的引用可作为节点当前状态显示，但不得执行。对已绑定匿名引用，运行时只使用绑定的 `modelEntryId` 解析其唯一 Provider 和凭据；本地任务记录同样保存解析后的 `modelEntryId`，不会以匿名引用或显示名称猜测路由。

本地任务缓存是独立加密文档：`schemaVersion=4`、`cipherVersion=1`，IndexedDB 数据库版本为 4，兼容读取 v3 并迁移后重新加密为 v4；复用同一不可导出 AES-256-GCM 设备 Key，AAD 在 Origin/可信用户之外额外绑定项目 ID。任务使用 UUID，保存冻结的 Prompt/参考图/比例/分辨率、`modelEntryId`、adapter、执行模式、Manifest ID/版本、Provider 绑定指纹、`queued|running|done|error` 主状态、`requesting|polling|persisting` 本地阶段和受控 `remoteTaskId`；不保存 Manifest 正文、真实模型 ID、endpoint 或 API Key。`custom-http-image-v1` 使用固定 adapter ID，绑定指纹覆盖协议、Manifest 规范化内容、Base URL、凭据槽和模型。

Provider 返回而 Cloud 资产尚未完成时，图片 Blob 存入独立 `taskResults` 对象仓库，使用同一设备 Key 加密，AAD 额外绑定 Origin、可信用户、项目和任务 ID。Cloud 保存失败只重试该 Blob，不重新发起 Provider POST；保存成功、任务删除、项目任务缓存删除或用户 Vault 清除时同步删除临时结果。任务文档和临时结果均按用户/项目分区，只属于当前浏览器，不进入 workspace/project record、checkpoint、迁移包、Cloud API、日志、诊断或 PostgreSQL。

## 画布对话与官方文本计费

`official_chat_models` 独立于图片模型，保存公开名称、后台 Provider 修订、上游模型 ID、识图能力、上下文字数上限、输出 token 上限、每回答固定积分和启停状态。`official_chat_requests` 保存 UUID 幂等 ID、可信 user/workspace/project、模型/Provider/价格能力快照、`ready|running|succeeded|failed|canceled` 状态、`reserved|captured|released` 计费状态、`has_output` 与过期/完成时间；不保存用户消息、回答正文、图片 URL 或凭据。

创建事务锁定用户积分账户，核对展示价格后预留积分并写 `credit_ledger_entries`（`reference_type=official_chat`）。同 ID 同归属重试返回原请求，跨归属拒绝。流请求只可从 ready 原子领取一次，结算锁定请求与积分账户；扣除或退回余额、流水、请求终态在同一事务写入。成功扣除，失败退回；主动取消依据已输出正文决定扣除或退回。终态重复取消/完成/到期不重复结算。过期索引仅包含 reserved 请求。迁移 0047 为 additive expand；应用回退保留模型、请求与账本，不删表或重置积分，修复采用前向迁移。

本机聊天历史使用独立 `ai-canvas-cloud-chat-history` IndexedDB，`keys` 保存 Origin/用户隔离的不可导出设备 Key，`histories` 保存含 workspace/项目 AAD 的 AES-GCM 密文文档。每项目多个会话，保留用户消息、引用快照、回答版本和计费公开状态。该文档不进入 PostgreSQL、普通 Zustand 持久化、项目记录、检查点、目录包或 Admin；清除网站数据会一并清除本机历史。
