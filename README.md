# neodb-to-bangumi

把 NeoDB 书架的**标记状态、评分、短评与进度**迁移到 Bangumi 收藏。TypeScript 命令行工具，默认目标优先、幂等可重跑，dry-run 先行。

## 它做什么

- 读取 NeoDB 书架（`wishlist / progress / complete / dropped`）；
- 为每条标记找到对应的 Bangumi 条目：**外链直连 → 标题搜索 + 精确匹配 → 年份软过滤**；严格模式下，唯一候选若证据不足（年份无法核对且形态不可判定）转待核对而不写入；
- 与现有 Bangumi 收藏逐字段 diff，有变化才写（状态、评分 0–10、短评，可选私密映射）；
- `SYNC_PROGRESS=1` 时把 complete 条目的进度**拉满至上限**（书籍章节/卷数、电影首集、TV/动画/真人分集）；
- 同一 Bangumi 目标被多条 NeoDB 标记命中时，只让最强认领者写入（外链 > 标题；`complete` > 在看/想看 > 抛弃）；
- 未匹配、歧义与重复目标进入待核对名单，不猜测、不跨类型；认证失败中止链路，单条失败继续。

[映射与匹配规则的完整说明](docs/mapping.md)。

## 快速开始

```bash
npm ci
cp .env.example .env   # 填入 NEODB_API_TOKEN 与 BANGUMI_ACCESS_TOKEN
npm run probe:neodb    # 只读探测：确认凭据与书架字段
```

首次迁移的推荐顺序：

```bash
SYNC_DRY_RUN=1 FULL_SYNC=1 npm run sync   # 全量预演，核对计划与未匹配清单
npm run sync                              # 常规增量写入（受 SYNC_MAX_ITEMS 保护）
FULL_SYNC=1 npm run sync                  # 全量正式迁移
```

## 配置

配置来源优先级（仅 Actions 手动运行涉及）：**手动输入 > 仓库 Variables > 代码默认值**；本地运行只读 `.env` 与进程环境变量。

按敏感性分为两类，注入位置不同：

| 归属         | 含义                                  | 本地                    | GitHub Actions                                   | 是否可公开     |
| ------------ | ------------------------------------- | ----------------------- | ------------------------------------------------ | -------------- |
| **Secret**   | 密钥/令牌，泄露即可被他人读写你的账号 | `.env`（已被 git 忽略） | Settings → Secrets and variables → **Secrets**   | 否，绝不外泄   |
| **Variable** | 普通配置，泄露不造成账号风险          | `.env`                  | Settings → Secrets and variables → **Variables** | 是，可写进文档 |

> 条目清单以 [.env.example](.env.example) 为唯一模板；`npm run verify:docs` 会校验代码读取项与该模板双向一致，新增配置项时两处必须同步。

### 一、Secret（密钥/敏感信息，共 2 项）

| 名称                   | 数据类型 | 必填 | 用途                                | 注意事项                                                                                         |
| ---------------------- | -------- | ---- | ----------------------------------- | ------------------------------------------------------------------------------------------------ |
| `NEODB_API_TOKEN`      | string   | 是   | 读取 NeoDB 书架（只读，不写 NeoDB） | 实例 `/developer/` 授权获取；泄露后立即在实例内吊销并重新授权。未设置时链路直接中止              |
| `BANGUMI_ACCESS_TOKEN` | string   | 是   | 读取/写入 Bangumi 收藏              | `https://next.bgm.tv/demo/access-token` 生成；该令牌具备写权限，泄露影响最大，务必只放入 Secrets |

**保密要求**：不要把 Secret 写进 README、提交历史、issue、截图或日志；项目运行日志不会打印令牌原值。`SYNC_UNMATCHED_LOG` 与报告只记录条目标题与链接，不含凭据。

### 二、Variable（普通变量/非敏感配置，共 31 项）

#### 1. 连接与节流（5 项）

| 名称                       | 数据类型 | 默认值                             | 用途                                        |
| -------------------------- | -------- | ---------------------------------- | ------------------------------------------- |
| `NEODB_BASE_URL`           | string   | `https://neodb.social`             | NeoDB 实例地址；自建实例时指向你的域名      |
| `NEODB_REQUEST_DELAY_MS`   | number   | `300`                              | 书架请求间隔（毫秒），规避限流              |
| `NEODB_MAX_PAGES`          | number   | `10`                               | 每个书架最大遍历页数；`FULL_SYNC=1` 时忽略  |
| `BANGUMI_USER_AGENT`       | string   | `neodb-to-bangumi/1.0 (+仓库链接)` | Bangumi 要求可识别 UA，建议保留真实仓库地址 |
| `BANGUMI_REQUEST_DELAY_MS` | number   | `400`                              | Bangumi 请求间隔（毫秒）                    |

#### 2. 迁移范围（5 项）

| 名称                       | 数据类型 | 默认值                               | 用途                                                                                                                                             |
| -------------------------- | -------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SYNC_SHELF_TYPES`         | CSV      | `wishlist,progress,complete,dropped` | 要遍历的 NeoDB 书架；可只填 `complete` 等                                                                                                        |
| `SYNC_CATEGORIES`          | CSV      | `book,movie,tv,music,game`           | 分类白名单，可选 `podcast,performance`（Bangumi 无对应类型，写入侧跳过）。**写错分类名会让白名单整体作废（失败在关闭一侧），本次不同步任何分类** |
| `SYNC_YEAR_TOLERANCE`      | number   | `1`                                  | 标题匹配允许的年份差；动画（2）/真人（6）/书籍（1）/音乐（3）/游戏（4）参与过滤                                                                  |
| `SYNC_YEAR_TOLERANCE_BOOK` | number   | `1`                                  | 书籍类（type 1）单独的年份容差；初版/再版年份口径差异大，可单独放宽                                                                              |
| `SYNC_MATCH_STRICT`        | boolean  | `1`                                  | 匹配严格模式：影视条目年份不可判定、或唯一候选证据不足时转待核对，不自动写入（宁可漏配，不可错配）；`0` = 证据缺失照写（旧行为）                 |

#### 3. 字段合并与保护（9 项）

| 名称                         | 数据类型 | 默认值           | 用途                                                                                                                                          |
| ---------------------------- | -------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `SYNC_NEODB_BANGUMI_RATING`  | enum     | `bangumi_prefer` | 评分合并：`bangumi_prefer` 保留目标非 0 分；`overwrite` 用 NeoDB 分覆盖                                                                       |
| `SYNC_NEODB_BANGUMI_COMMENT` | enum     | `bangumi_prefer` | 短评合并：`bangumi_prefer` 保留目标非空短评；`overwrite` 用 NeoDB 短评覆盖（空值清空）                                                        |
| `SYNC_STATUS_GUARD`          | enum     | `off`            | `no-downgrade` 只固定「看过」状态；评分/短评/隐私照常合并（不整条跳过）                                                                       |
| `SYNC_BANGUMI_PRIVATE_MODE`  | enum     | `target`         | `target` 统一写配置值；`source` 逐条跟随 NeoDB（2→私密，0/1→公开），源缺失保留现值                                                            |
| `SYNC_BANGUMI_PRIVATE`       | boolean  | `false`          | `target` 模式的 private 值；`source` 模式在源缺失且无目标值时的兜底                                                                           |
| `SYNC_PROGRESS`              | boolean  | `0`              | 进度拉满总开关；`1` 时 complete 条目书籍章节/卷数、电影首集、TV/动画/真人分集拉到上限（收藏字段无变化时仍检查分集；失败记 failed 且下轮重试） |
| `SYNC_INCLUDE_SP`            | boolean  | `0`              | 分集拉满是否纳入 SP；电影永不处理 SP                                                                                                          |
| `SYNC_INCLUDE_OP_ED`         | boolean  | `0`              | 是否把 OP/ED（type 2/3）纳入拉满；默认关闭，电影永不处理                                                                                      |
| `SYNC_MAX_EPISODES_PER_ITEM` | number   | `0`              | 单条每轮最多写入的分集数；`0` = 不限。设小可让长番分多轮补齐，未写完的条目保持 pending 而不占满整轮预算                                       |

#### 4. 运行模式（5 项）

| 名称                       | 数据类型 | 默认值 | 用途                                                                                                                         |
| -------------------------- | -------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `SYNC_DRY_RUN`             | boolean  | `0`    | `1` = 只输出计划，不写入任何数据                                                                                             |
| `SYNC_MAX_ITEMS`           | number   | `50`   | **每个书架**处理的条目上限；4 个书架合计最多 `书架数 × 50`。增量跳过的条目不消耗预算。**`0` 不是「无限」**，低于 1 回落为 50 |
| `FULL_SYNC`                | boolean  | `0`    | `1` = 忽略条目/页数上限并关闭增量跳过；首次迁移使用                                                                          |
| `SYNC_TIME_BUDGET_MS`      | number   | `0`    | 单轮时间预算（毫秒）；`0` = 关闭。到点主动收尾并正常落盘，避免被 CI 超时杀掉；仅常规运行生效，全量仍用 180 分钟窗口          |
| `SYNC_FAIL_ON_ITEM_ERRORS` | boolean  | `0`    | `1` = 有条目失败即令退出码为 1（严格模式）；`0` = 只输出 `::warning` 注解与摘要表，不判红                                    |

#### 5. 增量与产物（7 项）

| 名称                    | 数据类型 | 默认值                         | 用途                                                                                  |
| ----------------------- | -------- | ------------------------------ | ------------------------------------------------------------------------------------- |
| `SYNC_INCREMENTAL`      | boolean  | `1`                            | 按条目指纹跳过已同步项；`FULL_SYNC=1` 时自动失效                                      |
| `SYNC_STATE_FILE`       | path     | `.cache/sync-state.json`       | 增量指纹文件；删除即重新全量比对。CI 通过 cache 跨运行保留                            |
| `SYNC_UNMATCHED_LOG`    | path     | `.cache/unmatched.json`        | 未匹配/歧义/重复目标名单（upsert 去重），供人工补外链                                 |
| `SYNC_MATCH_AUDIT_FILE` | path     | `.cache/match-audit.json`      | 匹配审计：每条目的匹配方式/候选/证据/结局（dry-run 也产出），错配复核与清理清单的依据 |
| `SYNC_REPORT_FILE`      | path     | `.cache/sync-report.json`      | 机器可读运行报告                                                                      |
| `SYNC_SUMMARY_FILE`     | path     | `.cache/sync-summary.md`       | Markdown 运行摘要（含待核对清单：按 链路/结局/分类/书架 分组逐条列出）                |
| `FULL_SYNC_CURSOR_FILE` | path     | `.cache/full-sync-cursor.json` | 仅 `FULL_SYNC=1` 使用的分页游标；常规运行不读不写，空页自动清除该书架                 |

### 配置注意事项

1. **布尔值写法**：`1/true/yes/on` 为真，其余为假；空值取默认值。
2. **非法值处理**：枚举写错会告警并回落到默认值；分类白名单写错则整体作废（不同步任何分类）——刻意失败在关闭一侧，避免误同步。
3. **相对路径**：产物、增量状态与全量游标路径均按进程工作目录解析，目录不存在会自动创建。
4. **CI 与本地差异**：CI runner 是临时的，增量状态、全量游标与待核对名单依赖 Actions cache 跨运行保留；未匹配清单同时发布为 90 天的 `review-state-*-stock` artifact，两种 artifact 的分工见下节。
5. **改配置不改代码**：所有可调项均通过环境变量读取；新增配置项时同步更新 `.env.example` 与本节，否则 `verify:docs` 会失败。

## 定时运行与手动触发

`.github/workflows/sync.yml` 是定时任务入口，提供两种触发方式：

| 方式 | 操作                                                      | 说明                                                              |
| ---- | --------------------------------------------------------- | ----------------------------------------------------------------- |
| 定时 | 每天上海时间 03:15（前一日 19:15 UTC）                    | 增量推进：缓存 `.cache/sync-state.json`，已同步条目不消耗条目预算 |
| 手动 | 仓库 → Actions → 左侧 `sync` → 右侧 **Run workflow** 按钮 | 可选 `full_sync` / `dry_run` / `progress` 三个输入                |

全量运行额外缓存 `.cache/full-sync-cursor.json`：被超时杀掉后从停下的那一页继续；空页或走完自动删除该书架游标。常规运行不读不写该文件。待核对名单同样跨轮缓存，详见下方「待核对状态载体」。

手动输入优先于仓库 Variables，且只对本次运行生效，不会残留到定时任务。运行前会先跑 `verify:all` 离线断言门禁；无论成败都会发布 Job Summary，并产出两类 artifact：

| artifact                            | 保留  | 内容                                                                 | 用途                                                 |
| ----------------------------------- | ----- | -------------------------------------------------------------------- | ---------------------------------------------------- |
| `sync-report-<run_id>-<UTC>`        | 7 天  | 本轮报告、摘要、全量游标（仅全量时存在）                             | 看本轮发生了什么                                     |
| `review-state-<run_id>-<UTC>-stock` | 90 天 | 待核对名单（`unmatched.json`）+ 匹配审计（`match-audit.json`）+ 摘要 | 人工跟进长期缺口；错配复核与清理清单以匹配审计为依据 |

### 待核对状态载体

`review-state-*-stock` 是 **artifact，不是仓库文件**。CI 会在 `npm run sync` 前恢复上一轮的 `.cache/unmatched.json`，运行后按轮次合并写回，因此 `firstSeenAt`、`seenRounds`、`missedRounds` 能跨轮保留。

名单按轮次维护，不按时间老化：每轮记录「哪些条目真的被检查过」，再按下面三条规则合并。

- **观察窗**：`failed` 需连续两轮被上报才进入正文（多数 failed 是网络抖动，一条超时就让名单多一条，这份名单就没人读了）；`unresolved` / `skipped` 一轮即入。
- **缺席淘汰**：被检查到却未再上报，连续累计两轮后移出，并在摘要「本轮移除」中留下去向。
- **覆盖对账**：只有本轮**完整走完**的书架才参与缺席判定——从第一页走到底、且没被配额 / 时间预算 / 认证中止打断。配额截断、页数上限、游标续跑的书架整体冻结，`missedRounds` 清零，「我没看」不会被记成「它没了」。

导入成功是更强的信号：条目当轮即移出名单（记为 `已导入`），不等两轮。

文件是带版本的固定结构（`{ "version": 2, "updatedAt": ..., "entries": [...] }`），载入时会校验版本与字段形状，不符合就按空名单重建。

dry-run 不写正式名单：本轮视角的待核对名单会落到派生路径 `.cache/unmatched-dryrun.json`（由 `SYNC_UNMATCHED_LOG` 派生），并随 7 天报表 artifact 上传——预演不会改变下一次正式运行的起点。

私有仓库请保持 Settings → Actions →「Artifact and log retention」不低于 90 天；该值只能被单次上传缩短，不能被延长。

注入位置见上方[配置](#配置)章节：Secret 两项放入 **Secrets**，其余全部配置项放入 **Variables**（可选，未设置时用代码默认值）。

## 错配清理

匹配审计（`match-audit.json`）复核出错配后，用清理脚本按 subject 清单撤销：

```bash
npm run cleanup -- audit/cleanup-list.txt                  # dry：只打印计划
npm run cleanup -- audit/cleanup-list.txt --apply          # 重置已点亮的分集（type=0）
npm run cleanup -- audit/cleanup-list.txt --apply --set-type 1   # 同时把收藏改回「想看」
```

- 分集重置与收藏状态改写（`--set-type`，可选）走已文档化的 v0 端点，默认 dry、`--apply` 才写，幂等可重跑，结果写回 `<清单>.cleanup-report.json`；
- **收藏本体删除没有 v0 API 端点**：请按脚本输出的链接在 bangumi.tv 条目页「收藏管理 → 取消收藏」手动完成；
- 清单格式：每行一个 subject id，`#` 为注释。端点核对依据 bangumi/api 官方 v0 规范。

## 运行结果

每轮输出统一 `PathReport`（满足 `scanned = written + unchanged + skipped + unresolved + failed`）、Markdown 摘要与机器可读 JSON。退出码按严重程度分级：认证中止为 2、报告恒等式破坏为 1；`failed` 条目默认**不再**判红（改为 `::warning` 注解 + 摘要里的 `failed` 分组），需要「有失败即红」时置 `SYNC_FAIL_ON_ITEM_ERRORS=1`。

控制台汇总行把两个口径分开写：`扫描 N（各书架配额消耗合计 M，触顶书架 X，增量跳过 K）：…`。`扫描` 是本轮遍历到的标记总数，含增量指纹跳过与整条跳过；`配额消耗` 才是真正进入处理流程、受 `SYNC_MAX_ITEMS` 限制的条数，且**按书架独立计算**。因此 `SYNC_MAX_ITEMS=50` 时看到 `扫描 162（各书架配额消耗合计 50，触顶书架 complete，增量跳过 112）` 是正常的——配额并未失效，多出的 112 条是增量跳过（它们不消耗配额，也不产生条目日志）。全量运行（`FULL_SYNC=1`）不受配额限制，该位置改写为「全量运行，无配额限制」。

停止原因分三档，严重度递增：`max-items`（至少一个书架触顶，**其余书架仍会执行**；没有顺延机制，不会「下一轮接着跑」）、`time-budget`（整轮时间预算用尽）、`partial-read`（某书架未遍历完整：分页失败/响应畸形/页数上限）。`partial-read` 的书架**不参与缺席判定**，避免把没走到的条目误判为已消失；它也排在另外两档之前——配置上限知道自己漏了什么，截断则不知道，把网络问题说成「调大 `SYNC_MAX_ITEMS`」会误导排查方向。

摘要开头是计数表（扫描/写入/无变化/跳过/未匹配/失败）；表格下方的「写入条目」按链路折叠，每个链路内逐条列出本轮成功写入的条目，格式为 `名称 — NeoDB 链接 —— Bangumi 链接`，链接分别指向 NeoDB 条目页与 `https://bgm.tv/subject/{id}`，dry-run 不产出该区块（它没有真正写入）。

摘要的主体是**待核对清单**：先给名单合计、本轮运行时刻（UTC 与上海时间）与 `新增 · 移除 · 观察中` 三个数字，再按「链路 → 结局 → 分类 → 书架」四级分组逐条列出正文条目，每条统一为 `序号. 标题 — 链接 · 原因 · 已存在 N 天`，组标题后带条目数。名称为 NeoDB 首个本地化名称（优先首条中文 `zh*` 本地化项，否则首条本地化项，再回退 `display_title`/`title`/`uuid`，如 `14 Blades` 显示为 `锦衣卫`），链接为 `NEODB_BASE_URL` 拼全的绝对地址（站内相对路径由渲染层兜底补全，自建实例自动适配）。

三个差量块说明「这一轮变了什么」：`本轮新增` 是本轮首次越过观察窗的条目；`本轮移除` 逐条列出移出项并标注 `已导入` 或 `连续两轮未再出现`，条目名加删除线、链接仍可点；`观察中` 是尚未越过观察窗的条目（`failed` 首轮即在此）。正文只含已进入名单的条目，成功写入或确认无变化的当轮即移出（dry-run 除外，它只写派生名单）。清单末尾另附两段覆盖度说明——本轮没进扫描集合、因此被冻结的条数，以及书架未遍历完整导致无法归属到具体条目的情况（无此情况则省略）。除「未分类」外，各分类正文默认折叠为 `<details>`（标题行保留数量，点开查看）；分类下若含多个书架（如书籍的想看/在看/看过），每个状态再各自折叠一层，标题同样保留状态名与条数，并以 `&nbsp;` 缩进 + `└` 前缀标明它从属于当前分类；单书架分类（电影、电视剧等）不加折叠层，但状态行保留同样的缩进前缀。「未分类」保持展开——它意味着条目缺少 category，属异常信号。差量块与合计始终可见，折叠只影响阅读顺序，不影响数据或体积（summary 上限按原始字节计）。

`failed` 与 `unresolved` 刻意分开：搜索请求失败、年份读取失败、目标写入失败（5xx/超时）都是 `failed`，下一轮会重试；只有「搜索过但没有可信候选」才是 `unresolved`（数据缺口，需要人工补外链或补条目）。写入被服务端以 404 拒绝（条目合并/锁定/不可收藏）同样记 `unresolved` 的 `collection-not-found`——重试无法自愈，转待核对让人处理。

## 已知限制

- **收藏时间无法迁移**：Bangumi API 不接受自定义收藏时间，服务端写 `updated_at`；
- **真人影视匹配率**：Bangumi 对动画/书籍/游戏/音乐覆盖好，真人电影/电视剧覆盖弱，无外链的条目可能大量 unresolved——在 NeoDB 条目上补 Bangumi 外链后重跑即可命中；
- **同名歧义**：多个精确同名候选且年份/媒体形态无法区分时，本轮不会写入，记 `ambiguous-bangumi-match`；这是刻意不猜，补外链即可解决；
- **影视年份缺失**：来源为电影/电视剧时，只要源或候选任一侧年份不可判定就不裁决，记 `ambiguous-year-missing`。未定档、Bangumi 未填日期的条目会长期停在这里，需人工补日期或在 NeoDB 补外链；书籍/音乐/游戏不受此限制；
- **跨媒介同名**：`日剧`、`华语剧` 等平台已归一为 tv，电影条目不会再错配到同名剧集；但 `OVA`/`动画` 等平台不可判定，仍可能与同名电影/剧集混淆；动画与真人剧（同为 tv）无法靠形态区分；
- `podcast` / `performance` 分类在 Bangumi 无对应类型，写入侧跳过；
- **建收藏被 404 拒绝**：Bangumi 偶有对「存在但不可收藏」的条目（被合并、锁定、服务端限制）拒绝 `POST /v0/users/-/collections/{id}`。这类条目记 `collection-not-found` 并进待核对名单，不会每轮重复判红；确认后可人工处理或加忽略；
- **首次开启进度拉满会回填一次**：历史条目此前被记成「已同步」，开启后会重新检查分集（但不再需要 `FULL_SYNC`）。用 `SYNC_MAX_EPISODES_PER_ITEM` 与 `SYNC_TIME_BUDGET_MS` 分多轮推进即可。

## 开发校验

```bash
npm run typecheck
npm run lint
npm run verify:all   # 单元测试 + 映射断言 + 匹配断言 + 文档一致性
```

改动映射表或匹配规则时，同步更新 `scripts/verify-mapping.ts` / `verify-matching.ts` 与 [docs/mapping.md](docs/mapping.md)——三者必须一致。

排查「跑得慢 / 追不平」时先看[增量同步性能诊断](docs/sync-performance.md)：其中给出各环节耗时模型、瓶颈排序、零并发优化清单与不破坏正确性的验证协议。

## License

MIT
