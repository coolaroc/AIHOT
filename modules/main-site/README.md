# 主站模块：事件后续候选与独立来源快照（v1）

候选是给下游编辑评审的私有数据，不是新闻正文、市场、下注入口或结算依据。默认关闭，新闻采集和发布不等待它。

- 部署前按仓库流程应用模块迁移 `0265_main_event_outlooks.sql`、`0266_main_event_snapshots.sql`，确认 api 和 worker 都安装 `main-site`。二者同设 `EVENT_OUTLOOK_ENABLED=true` 与独立的高熵 `EVENT_OUTLOOK_TOKEN`（至少 32 字符，integrations 凭据或运行环境，禁止传给客户端）。worker 还需 `MODEL_CALLS_ENABLED=true`，可用 `OUTLOOK_MODEL` 指定已注册模型。注意全局模型开关会影响别的任务，不要为本功能擅自打开。
- `main-site.outlooks` 每 3 分钟选最多 3 个缺候选的事件，每事件一次生成 0–5 题；按预算、熔断和请求回执执行。单例队列每轮按过去 24 小时全库 `event_outlook` 回执数裁剪至剩余 60 条内，含失败和空结果；仅请求主选模型，不另发备用请求。不要在同一库并行启动其他出题进程。限额不是展示量，也不包含下游评审。取热点前 10（最新事实 24 小时内）和时间线前 40（6 小时内），同一故事合并。用事实、原始出处、匹配的核验源和跨站协议版本算 revision，排序和卡位不触发重写。空结果同样入库，保留 3 天。更换语义或字段需同步下游版本与校验。
- 仅向下游服务开放 `GET /api/internal/event-outlooks`，使用 HTTPS 与 `Authorization: Bearer <服务令牌>`，禁止代理缓存和记录凭据。未启用返回 404，鉴权失败 401；200 返回 `{version:1, asOf, events}`。读取只按当前公开事件版本关联已有非空候选，不调用模型。`refs` 是卡片来源，`origin` 是原报道出处，`source` 是建议核实的渠道名；均不等于结算证据。时间为 UTC ISO 字符串，`hours` 为含核验的总时限。
- 暂停出题时先协调下游停新单，再关闭出题开关。存量结算完成前不要关闭采样、令牌或证据接口；不要删除新闻或改动已有任务。检查 `main_event_outlooks` 中 `created_at`、`jsonb_array_length(candidates)` 和任务结果 `attempted/failed/suggestions`，区分尚未运行、无合格题和服务异常。
- 隔离测试：使用本机专用 `_test` 数据库，运行 `node --test-global-setup=tests/databases.ts --import ./tests/databases.ts --test modules/main-site/tests/outlooks.test.ts tests/architecture.test.ts`。测试只连本地模型替身。

## 本机联调

生成提示 `event-outlook-4` 仅用于新生成请求和付费回执。按兑现行动、进程节点、数据披露、正式申报、报告修订、争议回应区分结果；同一事件每个角度最多一题，不要求凑齐。先校验再去重，核准数字或公告标题优先。未绑定核验源的题要求报道和题面都能找到主体与锚点，先成题再取共同原文锚点。金额和数量仅在完整数字与单位相同、千位分隔及空白不同时还原新闻写法，不换算、不四舍五入。草稿 `angle` 不入库、不下发。跨站指纹保留 `event-outlook-2` 及历史字段名 `promptVersion`，不因编辑偏好变化重出旧题；变更跨站协议时才同步两端指纹。

3100 的本地预览通过独立线程向读取和出题函数注入同一公开快照，不在本库重新采集、导入或发布文章。只在该线程显式开启出题任务，仍走模型回执和预算。不要为此开启站点全局采集、模型或推送。预览不具备结算资格。

## 官方证据（另行批准，未配置则仅供编辑评审）

API 和 Worker 同设 `EVENT_EVIDENCE_SOURCES`，最多 16 条，由运营逐一确认。下面只是格式示例，不能用来开题：

```json
[
  {"kind":"number","label":"机构年度报告总损失（美元）","url":"https://example.org/report","selector":"#total","aliases":["机构名称"]},
  {"kind":"rss","label":"机构官方公告","url":"https://example.org/rss","aliases":["机构名称"]},
  {"kind":"announcements","label":"机构官方公告列表","url":"https://example.org/notices","selector":"#notices","aliases":["机构名称"]}
]
```

- 只允许固定 HTTPS 地址，无登录、查询参数、片段或跳转。`number` 的 CSS 选择器须唯一，名称要写具体报告、字段及单位。新闻除匹配别名外，还须原始链接与报告一致，或正文有精确数字（归一值至少 6 字符）。只写约数的转述不足以绑定报告。`rss` 仅接收有稳定 HTTPS 条目链接、明确时区、按时间倒序的完整 RSS 2 列表（1–100 条），不是搜索结果或截断的社交动态。必须确认标题使用的语言适合原文关键词。
- `announcements` 未指定 format 时只接完整的静态官方公告页。CSS 选择器匹配唯一列表容器，全部直接子元素（1–100 项）按发布时间倒序；每项内恰好一个同源、无参数和片段的稳定标题链接及一个独立的 `<time datetime="2026-12-16T08:30:00+08:00">`，时间精确到秒且带时区。重复链接、未来日期、残缺或歧义条目使整次采样失败；不访问详情页。
- OKX 公告支持两种区域隔离格式（均不能加 selector，按实际部署出口二选一）：
  - 美区英文：`{"kind":"announcements","format":"okx_en_us_v5","label":"OKX 美区英文公告","url":"https://www.okx.com/api/v5/support/announcements","aliases":["OKX"]}`（链接限定 `/en-us/help/`）。
  - 国际英文：`{"kind":"announcements","format":"okx_en_global_v5","label":"OKX 国际英文公告","url":"https://www.okx.com/api/v5/support/announcements","aliases":["OKX"]}`（链接限定 `/help/`，适用于非美区海外出口，如副机直连）。
  二者均仅核对首次出现的新标题与报道中的英文原词或代码，按 `pTime` 毫秒判发布时间（不看业务生效时间），要求首页完整 20 条、倒序、链接唯一且与格式区域严格一致；区域漂移、Date 缺失/过旧或 Age 超过 60 秒视作缺采。用实际部署出口和受保护请求验证；不关闭 DNS 安全检查，不自动批准。
- Binance 公告支持两种英文目录格式（均不能加 selector，url 必须与下面完全一致，是唯一允许带查询参数的地址）：
  - 新币上线：`{"kind":"announcements","format":"binance_listing_en_v1","label":"币安新币上线英文公告","url":"https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=48&pageNo=1&pageSize=20","aliases":["Binance","币安"]}`。
  - 下架：`{"kind":"announcements","format":"binance_delisting_en_v1","label":"币安下架英文公告","url":"https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=161&pageNo=1&pageSize=20","aliases":["Binance","币安"]}`。
  采样固定 `lang: en` 请求头（`zh-CN` 会返回中文标题），要求整页 20 条、目录编号一致、按 `releaseDate` 毫秒倒序、文章 code 唯一；与 OKX 一样检查 Date 和 Age，题目关键词只能是标题中的英文原词或代码。目录内还有合约、Alpha 等公告，新标题含指定代码不代表现货上线。
- 新标题只支持 `new_title`。运营须核准列表完整性、更新频率、发布时间和标题语言；不可使用搜索结果、仅靠脚本加载或经过关键词筛选的列表。新增标题满足指定原词不代表当事人回应，不据此认定 X 发帖或交易所表态。
- `COLLECT_ENABLED=true`、独立服务令牌及来源配置齐备后，`main-site.event-evidence` 每分钟采样；独立于模型和出题开关。检查任务 attempted/failed 及 `main_event_snapshots` 每源最新时间、连续性，保留 3 日。下游要求间隔不超过 100 秒，至少两次采样，不补点。模型仅看匹配项的 key、名称、类型与值，不能提供 URL；probe 只允许 unchanged 或 new_title，供评审的题面按字段、数字或关键词固定。没有 probe 的题不能直接结算。
- 用运行时已设置的来源配置，在仓库根目录运行以下命令，只打印来源名称与指纹。把核准 key 分别配置给下游评审服务与账本，不能自动全选。更换 label、URL、类型、format、选择器、别名（含顺序）均换 key；切换期间保留旧源采集直到所有旧单完成。

```sh
node --input-type=module -e "import {authorities} from './modules/main-site/backend/event-evidence.ts'; console.table(authorities().map(({label,key})=>({label,key})))"
```

- 私有 `GET /api/internal/event-evidence?key=<64位小写十六进制>&from=<毫秒>&to=<毫秒>`，鉴权及禁止缓存与候选接口相同。查询闭区间不超过 24 小时；返回 version、key、asOf（毫秒）、samples（at、hash、body）及按 hash 去重的 observations（value 或 entries）。body 是响应体摘要，不是原文。依据是采样记录，不是模型猜测。撤销出题后不要清库或中断在途证据。
