# dsh-plugin-steam-price 可执行契约 v1.0

| 项 | 值 |
|---|---|
| 文档状态 | 定稿，可直接照写 TypeScript；本文之外的实现细节自由 |
| 契约版本 | 1.0.0（对应插件版本 0.1.0） |
| 上游唯一真相源 | `/root/.hermes/skills/steam-price/SKILL.md`（60 行） + `/root/.hermes/skills/steam-price/scripts/steam_price.py`（301 行，纯 stdlib） |
| 宿主 | `dsh 0.2.2-rc.5`，profile 名 `web` |
| 工程样板 | `/root/github/repos/dsh-plugin-tennis`（纯 TS、无 Python 无浏览器、tools + client 页签 + `cordis.patch.yml`）；`/root/github/repos/dsh-plugin-zhihu`（`file:` tgz + `dsh.profile.bundles` 装机写法） |
| 交付物 | `dsh-plugin-steam-price-0.1.0.tgz` + README + 验证/评审报告 |
| 目标仓库 | `git+https://github.com/sherlock-741X/dsh-plugin-steam-price.git` |

---

## 0. 溯源约定

本文每条口径都必须能指回上游，不允许凭空补充规则。标注含义：

| 标记 | 含义 |
|---|---|
| `〔S:24〕` | `steam_price.py` 第 24 行（行号以当前 301 行版本为准） |
| `〔S:24-27〕` | 脚本第 24–27 行区间 |
| `〔K:37〕` | `SKILL.md` 第 37 行 |
| `〔M:2026-11-28〕` | 本次契约撰写时在本机对上游 API 的实测（复现命令见 §9.4），属于**补充证据**，与脚本/SKILL 冲突时以脚本为准 |
| `〔P:tennis/…〕` | 样板插件同路径文件（house 工程形态来源，不是 Steam 口径来源） |

冲突裁决顺序：`steam_price.py` 常量与实现 > `SKILL.md` §2 注册表 > `SKILL.md` §3 AI 判断规则 > 本文的 UI/工程约定。发现冲突必须在评审报告里列出，不得静默二选一。

---

## 1. 边界：做什么、不做什么

### 1.1 做

1. 5 个只读工具，与脚本 5 个子命令一一对应，名字统一 `steam_` 前缀：
   `steam_search` / `steam_price` / `steam_specials` / `steam_deals` / `steam_lows`。
2. 一个 web 页签「Steam 特惠」，三块：特惠榜 / 查价 / 史低（§8）。
3. 纯 TypeScript，只用宿主提供的 `fetch`（Node ≥ 22 内置 undici），零第三方运行时依赖、零 Python、零浏览器、零外部可执行文件。
4. 只读：不写盘、不落缓存文件、无数据目录、无状态、无常驻定时器。

### 1.2 不做什么（硬边界，逐条有出处）

| # | 不做 | 出处 |
|---|---|---|
| N-01 | 不做降价监控、不做常驻轮询、不做定时任务（无 `setInterval`、无 scheduler）。监控需求转 `product-price-monitor` | 〔K:54〕〔S:1-14〕（脚本无定时器） |
| N-02 | 不做购买、加购物车、愿望单、登录、支付；不碰任何账号接口 | 〔K:58〕「只读零写入」 |
| N-03 | 不存任何密钥/凭据/cookie（上游 API 全部 keyless），配置面无 secret 字段 | 〔S:8〕〔K:58〕；`〔P:tennis/src/config.ts:1-3〕` 零密钥约定 |
| N-04 | 不做页面抓取、不开浏览器、不引 patchright/playwright | 团队目标「纯 TS、无浏览器」；脚本本身只打 JSON API〔S:45-56〕 |
| N-05 | 不内置中文别名表（RDR2→荒野大镖客2 属**对话层**规则，由模型承担，插件只给国区官方名） | 〔K:48〕〔K:49〕 |
| N-06 | 不做汇率换算、不算「值不值」结论；只并列两币种（CNY / USD） | 〔K:50〕 |
| N-07 | 不调 `/games/lookup`（已废弃）与 `/games?id=`（无效） | 〔S:231〕〔K:43〕〔M:2026-11-28〕 |
| N-08 | 不做 `filters=basic` 批量请求（上游不支持），一律逐 appid | 〔S:182〕〔S:186-194〕〔K:38〕〔M:2026-11-28〕 |
| N-09 | 不把 CheapShark 的 `cheapest` 说成「Steam 平台史低」；它是全店口径 | 〔K:43〕〔K:39〕 |
| N-10 | 不做多区域切换：`cc` 固定 `cn`、`l` 固定 `schinese`，不暴露成配置 | 〔S:24-25〕〔K:37〕〔K:60〕 |
| N-11 | 不对 `price_overview` 缺失做任何猜测（不推测原价、不推测折扣、不查第三方补价） | 〔K:51〕〔S:116-119〕 |

---

## 2. 统一结果信封（三态）

脚本用 exit code 表达三态〔S:13〕〔K:44〕；插件用同一语义的 JSON 信封，**字段名固定**，可直接翻译成 TS：

| 脚本 exit | 插件 `status` | `ok` | `data` | 含义 |
|---|---|---|---|---|
| 0 | `ok` | `true` | 结构体 | 有数据 |
| 3 | `no_data` | `true` | 空集合（`items: []` / `rows: []` / `search: []`） | 请求成功但上游无数据 |
| 1 | `error` | `false` | `null` | 参数非法 / 未找到 / 通道全失败 |

> 命名说明：本文按任务书使用 `no_data`；它等价于 house 既有插件的 `empty`（`〔P:tennis/src/tools.ts〕` 的 `status: 'ok' | 'empty' | 'error'`）。实现统一用 `no_data`，不要两套并存。

```ts
// src/types.ts —— 全插件共享
export type SteamStatus = 'ok' | 'no_data' | 'error'

/** 只在 status==='error' 时非空 */
export type SteamStage = '' | 'bad_input' | 'not_found' | 'upstream_error' | 'timeout'

export interface SteamEnvelope<T> {
  ok: boolean              // status !== 'error'（no_data 也是 true，见下表）
  status: SteamStatus
  stage: SteamStage        // no_data 时为 ''
  /** 人类可读摘要：一句话结论 + 关键数字；error 时是可操作的原因 */
  text: string
  /** 快照口径时间戳：ISO8601 UTC（new Date().toISOString()），UI 负责转本地〔K:53〕 */
  queried_at: string
  elapsed_ms: number
  /** 本次结果条数：search/specials/deals = items 数；price = 实际拿到价格的条数；lows = 0/1 */
  count: number
  /** 降级与回落说明（去重、上游单页上限、name 查询失败、预算截断），正常时为空数组 */
  warnings: string[]
  data: T | null           // status==='error' → null（唯一例外见 §5.2：steam_price 全部未命中时 status='error'、stage='not_found'，但 data 仍回传 rows 的 not_found 行）
}
```

`defineTool` 的 `output.schema` 用 `{ type:'object', additionalProperties:true }` + 显式 properties 声明上述 8 个字段（`data` 用 `{ type:'json' }`），`render` 返回 `[{ type:'text', text: JSON.stringify(value) }]`，与 `〔P:tennis/src/tools.ts:20-46〕` 一致。

### 2.1 `stage` 注册表（全集，不得扩展）

| stage | 触发条件 | text 口径（照抄） |
|---|---|---|
| `bad_input` | 入参校验失败（空串、超长、数组越界、类型不符） | `参数不合法：${reason}`（reason 含字段名与原因） |
| `not_found` | 名字→appid 解析失败（`steam_lows`）；`steam_price` 全部条目未命中 | `未找到：${query}（可换英文关键词重试）` |
| `upstream_error` | 该 URL 的两个通道都失败（非 2xx / 非 JSON / 网络错误） | `上游通道不可达（代理与直连均失败）：${lastError}` |
| `timeout` | 单请求超时，或整次调用预算耗尽且**一条数据都没拿到** | `读取超时，稍后再试` |

### 2.2 部分成功规则

- `steam_price`：只要 ≥1 条拿到结果 → `status='ok'`，未命中项列进 `data.not_found`（脚本同语义：`return 0 if out else …`〔S:151〕）。
- `steam_deals`：`title_cn` 查询失败不影响 `status`，只累加 `warnings` 与 `data.name_lookup_failed`（脚本逐条 try/except 吞掉〔S:191-192〕）。
- `steam_lows`：CheapShark 侧无数据但 Steam 现价拿到 → `status='ok'`，对应子对象为 `null`（脚本恒 return 0〔S:277〕，无数据在 pretty 分支打印「无数据」〔S:267-271〕）。

---

## 3. 数据口径注册表（唯一真相源）

### 3.1 Steam 区域 / 语言 / 命名

| ID | 口径 | 来源 |
|---|---|---|
| R-01 | Steam 区域固定 `cc=cn` → 价格币种 CNY | 〔S:24〕〔S:109-110〕〔K:37〕 |
| R-02 | 语言固定 `l=schinese`（`appdetails`+`basic`、`storesearch`、`featuredcategories` 都带） | 〔S:25〕〔S:61-62〕〔S:155-156〕〔S:186-188〕〔K:37〕 |
| R-03 | 币种一律透传上游 `currency` 字段，不硬编码；当前实测 `CNY` | 〔S:126〕〔M:2026-11-28〕 |
| R-04 | 游戏名用**国区官方名原样显示**；国区官方名本身就是英文的（部分 3A/小众作）如实显示，不硬译 | 〔K:37〕〔K:49〕 |
| R-05 | `steam_price`/`appdetails` 请求**不带** `l` 参数（脚本原文如此；`price_overview` 不含名字，名字来自 `storesearch`） | 〔S:109-110〕〔S:112-127〕〔M:2026-11-28：返回键只有 `price_overview`〕 |
| R-06 | 名字→appid：`storesearch?term=&cc=&l=`，取 `items[0]`；数字 token 直接当 appid、**不**搜索 | 〔S:59-76〕 |
| R-07 | `storesearch` 单次最多 10 条（实测 `total=10`），故搜索 `limit` 上限 10 | 〔S:87〕〔M:2026-11-28〕 |
| R-08 | 中文关键词命中不保证：`艾尔登法环` 命中、`最终幻想` 返回 0 条；空结果时提示换英文关键词 | 〔K:52〕〔M:2026-11-28〕 |
| R-09 | `storesearch` 的 `item.price` 只有 `currency`/`initial`/`final`，**没有** `final_formatted`；脚本 pretty 分支取该键恒空（`〔S:88〕`）——插件必须用 cents 自算，不复制这个空列 | 〔S:88〕〔M:2026-11-28〕 |

### 3.2 `appdetails` 批量与价格判定

| ID | 口径 | 来源 |
|---|---|---|
| R-10 | 批量 ≤ **20** appid/批（常量 `BATCH = 20`） | 〔S:26〕〔S:107-108〕〔K:40〕 |
| R-11 | 批间 sleep **0.3s**，且只在还有下一批时 sleep | 〔S:128-129〕〔K:40〕 |
| R-12 | 价格批量用 `filters=price_overview`（只回价格、不回名字） | 〔S:109-110〕〔M:2026-11-28〕 |
| R-13 | 名字查询用 `filters=basic` **单 appid**，逐条 + 条间 0.12s，异常吞掉留空串 | 〔S:181-195〕〔K:38〕 |
| R-14 | `filters=basic` 批量不可用：SKILL 记「实测 null」〔K:38〕，2026-11-28 实测为 HTTP 400。两种表现都意味着**禁止批量 basic**，必须逐 appid | 〔K:38〕〔M:2026-11-28〕 |
| R-15 | `success=false` → 该 appid 记错误，不重试、不猜 | 〔S:113-115〕 |
| R-16 | `price_overview` 缺失（含上游 `data` 为 `[]`：免费/DLC 未单独定价/已下架/区域不可售）→ 如实报「免费/无价格档」，不猜是哪一种 | 〔S:116-119〕〔K:51〕〔M:2026-11-28：`570`/`730` 返回 `data: []` 且 `basic` 里 `is_free=true`〕 |
| R-17 | 金额格式化 `fmtYuan(cents) = '¥' + (cents/100).toFixed(2)` | 〔S:79-80〕 |
| R-18 | 上游 `final_formatted` 原样保留（带空格，实测 `¥ 298.00`），与 `fmtYuan` 结果不同；两者都进结果，展示层用 `fmtYuan` | 〔S:120-127〕〔S:260-261〕〔M:2026-11-28〕 |
| R-19 | 折扣展示口径：`-${discount_percent}%`，`discount_percent=0` 不打折扣标记 | 〔S:143-146〕 |

### 3.3 `featuredcategories`（Steam 特惠榜）

| ID | 口径 | 来源 |
|---|---|---|
| R-20 | 端点 `api/featuredcategories?cc=&l=`，取 `specials.items` | 〔S:155-157〕 |
| R-21 | 排序：按 `discount_percent` **降序**；同折扣保持上游顺序（Python `sorted` 稳定） | 〔S:158〕 |
| R-22 | 截断：取前 `limit` 条（默认 15） | 〔S:158〕〔S:286〕 |
| R-23 | 上游一次只给约 10 条（2026-11-28 实测 10 条，折扣区间 30%–90%），`limit>10` 不会变多 | 〔M:2026-11-28〕 |
| R-24 | 不做免费/非折扣过滤（脚本无过滤，上游 `specials` 只含折扣项） | 〔S:157-163〕 |

### 3.4 CheapShark（全店口径）

| ID | 口径 | 来源 |
|---|---|---|
| R-25 | 基址 `https://www.cheapshark.com/api/1.0`，keyless | 〔S:27〕〔S:8〕 |
| R-26 | 币种 USD，**全店口径**（30+ 正版店，非仅 Steam）；2026-11-28 实测 `/stores` 共 35 家 | 〔K:39〕〔M:2026-11-28〕 |
| R-27 | **必须自定义 UA**：默认 `curl` UA 被拒（实测 HTTP 400）。插件 UA 固定 `dsh-steam-price/1.0 (+dsh-plugin)` | 〔S:22〕〔S:50-51〕〔K:42〕〔M:2026-11-28〕 |
| R-28 | 折扣流端点：`/deals?storeID=1&pageSize=max(limit*5,60)&onSale=1&sortBy=Savings` | 〔S:198-200〕 |
| R-29 | `metacritic=${minMc}` 只在 `minMc>0` 时附加为服务端参数 | 〔S:201-202〕 |
| R-30 | 客户端再过滤：`float(savings) >= minOff` **且** `int(metacriticScore or 0) >= minMc`，然后取前 `limit` 条；不重排 | 〔S:204-206〕 |
| R-31 | 上游单页上限 60（实测请求 `pageSize=75` 只回 60 条）→ 过滤后可能少于 `limit`，必须如实回报 `fetched`/`filtered_out` | 〔M:2026-11-28〕〔S:199-206〕 |
| R-32 | `/stores` → `storeID→storeName` 映射（Steam 店 `storeID='1'`，`storeName='Steam'`） | 〔S:176-178〕〔S:233〕〔S:240-241〕〔M:2026-11-28〕 |
| R-33 | 全店史低 = `/games?title=${title_en}` 的 `cheapest` 字段（+ `cheapestDealID`） | 〔S:244-253〕〔K:43〕 |
| R-34 | 匹配：优先 `steamAppID` 精确相等，否则**回落 `gs[0]`**（脚本原样保留）；因此 `text` 必须带命中的 `title_en` 供人工核对，禁止悄悄改逻辑 | 〔S:249-250〕 |
| R-35 | 当前全店最低 = `/deals?steamAppID=${appid}&sortBy=Price` 的 `deals[0]`；无 deal 时 `title_en=''` 且不查 `/games?title=` | 〔S:232-243〕 |
| R-36 | `/games/lookup` **500 废弃**、`/games?id=` **无效**（实测 404），禁止使用 | 〔S:231〕〔K:43〕〔M:2026-11-28〕 |
| R-37 | `savings` 是字符串小数（如 `"95.023756"`）：过滤比较用 float，输出 `savings_percent` 保留 1 位小数，展示取整（`95.0` → `-95%`） | 〔S:205〕〔S:216〕〔M:2026-11-28〕 |

### 3.5 网络通道与失败

| ID | 口径 | 来源 |
|---|---|---|
| R-38 | 通道顺序**固定**：先代理 `http://127.0.0.1:7892`，失败再直连；不手动干预 | 〔S:23〕〔S:30-39〕〔K:41〕〔K:59〕 |
| R-39 | 每次请求头：自定义 `User-Agent` + `Accept-Encoding: identity` | 〔S:50-51〕 |
| R-40 | 单请求超时 20s（脚本 `timeout=20` 为默认且无调用方覆盖） | 〔S:45〕 |
| R-41 | **无额外重试**：每个 URL 最多 2 次请求（代理 1 次 + 直连 1 次），同通道不重试、无退避 | 〔S:47-55〕 |
| R-42 | 全部通道失败 → 聚合错误 `全部通道失败 ${url} :: ${lastError}` → exit 1 | 〔S:56〕〔S:295-297〕 |
| R-43 | 非 2xx / 非 JSON / 连接错误一律算该通道失败，转下一通道 | 〔S:52-55〕 |

### 3.6 展示与对话层

| ID | 口径 | 来源 |
|---|---|---|
| R-44 | `specials`/`deals` 属**快照口径**，引用时必须带查询时间 → 每份结果都有 `queried_at`，`text` 里写本地时间 | 〔K:53〕 |
| R-45 | 列表名优先用插件输出的国区官方名（`name`/`title_cn`），不自行翻译替换 | 〔K:49〕 |
| R-46 | 两币种并列并标注口径（Steam=CNY / CheapShark=USD），换算仅作参考、不冒充精确 | 〔K:50〕 |
| R-47 | 改口径 = 改 `src/registry.ts` 常量 + 本文件 §3 同一会话完成（双处同步） | 〔K:60〕 |

---

## 4. HTTP 通道契约

### 4.1 端点清单（全集，不得新增）

| # | 用途 | URL | 参数 | 来源 |
|---|---|---|---|---|
| E1 | 关键词搜索 | `https://store.steampowered.com/api/storesearch/` | `term`(encode) `cc` `l` | 〔S:61-62〕 |
| E2 | 价格（批量） | `https://store.steampowered.com/api/appdetails` | `appids`(逗号, ≤20) `cc` `filters=price_overview` | 〔S:109-110〕 |
| E3 | 单作基础信息/国区名 | `https://store.steampowered.com/api/appdetails` | `appids`(单个) `cc` `l` `filters=basic` | 〔S:186-188〕 |
| E4 | Steam 特惠榜 | `https://store.steampowered.com/api/featuredcategories` | `cc` `l` | 〔S:155-156〕 |
| E5 | 折扣流 | `https://www.cheapshark.com/api/1.0/deals` | `storeID=1` `pageSize` `onSale=1` `sortBy=Savings` (+`metacritic`) | 〔S:199-202〕 |
| E6 | 单作全店 deal | `https://www.cheapshark.com/api/1.0/deals` | `steamAppID` `sortBy=Price` | 〔S:232〕 |
| E7 | 店铺名录 | `https://www.cheapshark.com/api/1.0/stores` | — | 〔S:177〕 |
| E8 | 全店史低 | `https://www.cheapshark.com/api/1.0/games` | `title`(encode，英文名) | 〔S:247-248〕 |

### 4.2 取数算法（逐通道，伪代码即规范）

```ts
// src/http.ts —— 唯一出网点；tools 与 routes 都只能经它发请求
const CHANNELS = [proxy, direct]           // proxy = cfg.proxyUrl（默认 http://127.0.0.1:7892）
                                          // direct = 不用代理；cfg.useDirectFallback===false 时只剩 proxy

async function getJson<T>(url: string, deadline: number, cfg: Config): Promise<T> {
  const errors: string[] = []
  for (const ch of CHANNELS) {                       // R-38：顺序固定，最多 2 次
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new SteamError('timeout', '读取超时，稍后再试')
    const budget = Math.min(cfg.timeoutMs, remaining) // R-40 + 预算
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { 'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity' }, // R-39（UA 写死在 registry.ts，不进配置面，见 §6.1）
        signal: AbortSignal.timeout(budget),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)   // R-43
      return (await res.json()) as T
    } catch (e) {
      const isTimeout = e instanceof DOMException && e.name === 'TimeoutError'
      errors.push(`${ch.name}: ${isTimeout ? 'timeout' : String(e)}`)
    }
  }
  throw new SteamError(errors.some((e) => e.includes('timeout')) ? 'timeout' : 'upstream_error',
    `上游通道不可达（代理与直连均失败）：${errors.at(-1) ?? ''}`, errors)  // R-42
}
```

强制约束：

1. **不重试**同一通道（R-41）；不允许写 `for (let i=0;i<3;i++)` 之类的重试环。
2. 超时上限：`cfg.timeoutMs` 默认 20000，允许范围 3000–60000；单次调用另有总预算 `cfg.budgetMs`（默认 30000），预算耗尽即停（见 §6）。
3. 代理不可用时**不要**打印错误日志到用户可见的 `text`，只在 `warnings` 记一条 `channel_fallback: proxy→direct`（可选），保持 `text` 面向用户。
4. 不允许绕过本模块直连：`src/tools.ts` / `src/routes.ts` 里出现 `fetch(` 即为违规。

### 4.3 请求节奏（配额与风控）

| 场景 | 间隔 | 来源 |
|---|---|---|
| `appdetails` 批量之间 | ≥ 300ms，且仅当还有下一批 | 〔S:128-129〕 |
| 逐 appid `filters=basic` 之间 | ≥ 120ms（`deals` 的国区名补全） | 〔S:193-194〕 |
| 其它请求 | 无强制间隔（单次调用内串行即可） | 〔S:45-56〕无 sleep |

---

## 5. 五个工具契约

所有工具的返回都是 `SteamEnvelope<T>`（§2）。所有金额单位除显式 `_usd`/`_text` 外一律 **cents（整数分）**，与上游一致〔S:120-127〕。

### 5.1 `steam_search` —— 关键词 → appid

**何时触发**：用户只想知道 appid、确认游戏名对不对、或查价/史低没命中需要换关键词时；「搜一下 Steam 上的艾尔登法环」「1245620 的 appid 是多少」。中文提问直接命中。

**description**（照抄）：

> 只读：按关键词搜 Steam 商店，返回 appid 与国区价格概览。中文关键词可用但不保证命中（实测「最终幻想」0 条），空结果时改用英文名重试。返回 status=ok 有数据 / no_data 无匹配 / error 看 stage。价格字段来自 storesearch（cents），不提供折扣历史。

| 参数 | 类型 | 必填 | 默认 | 范围/校验 |
|---|---|---|---|---|
| `term` | string | 是 | — | `trim()` 后长度 1–80；空/全空白 → `bad_input`（`参数不合法：term 不能为空`）；纯数字**不**短路成 appid（脚本 `cmd_search` 未做〔S:83-92〕） |
| `limit` | number | 否 | 10 | 整数，1–10（R-07）；越界 clamp 并写 `warnings: ['limit_clamped']` |

```ts
export interface SteamSearchArgs { term: string; limit?: number }

export interface SteamSearchItem {
  appid: number                    // 上游 item.id → int〔S:76〕
  name: string                     // 国区官方名〔S:75-76〕
  type: string                     // 上游 item.type 原样（'app' 等）
  currency: string | null          // item.price.currency
  initial_cents: number | null     // item.price.initial；免费/无价格档时 item.price 缺失 → null
  final_cents: number | null       // item.price.final
  initial_text: string | null      // fmtYuan(initial_cents)
  final_text: string | null        // fmtYuan(final_cents)
  discount_percent: number | null  // 无上游字段，派生：(initial>0 ? round((initial-final)/initial*100) : null)
  metascore: number | null         // item.metascore 转 number，''→null
  tiny_image: string               // item.tiny_image
  platforms: { windows: boolean; mac: boolean; linux: boolean } | null
}

export interface SteamSearchData { items: SteamSearchItem[]; requested_limit: number; term: string }
```

三态：

| status | 条件 | `data` | `text`（照抄模板） |
|---|---|---|---|
| `ok` | `items.length > 0` | `{ items, requested_limit, term }` | `搜到 ${count} 条：「${first.name}」appid ${first.appid} 等` |
| `no_data` | `items.length === 0` | `{ items: [], requested_limit, term }` | `没搜到「${term}」：换个关键词（中文没命中时试英文名）` |
| `error` | 通道失败 / 参数非法 | `null` | `参数不合法：…` 或 `上游通道不可达（代理与直连均失败）：…` |

字段来源：`id`〔S:89〕`name`〔S:89〕`price.final_formatted`〔S:88，注意 R-09 该键不存在〕`items`〔S:64〕。`count = items.length`。

示例（真实字段，2026-11-28 实测值）：

```json
{ "ok": true, "status": "ok", "stage": "", "text": "搜到 1 条：「艾尔登法环」appid 1245620",
  "queried_at": "2026-11-28T09:24:05.123Z", "elapsed_ms": 486, "count": 1, "warnings": [],
  "data": { "term": "艾尔登法环", "requested_limit": 10, "items": [
    { "appid": 1245620, "name": "艾尔登法环", "type": "app", "currency": "CNY",
      "initial_cents": 29800, "final_cents": 29800, "initial_text": "¥298.00", "final_text": "¥298.00",
      "discount_percent": 0, "metascore": 94, "tiny_image": "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1245620/capsule_231x87.jpg",
      "platforms": { "windows": true, "mac": false, "linux": false } } ] } }
```

### 5.2 `steam_price` —— 单个/多个游戏的 Steam 国区现价

**何时触发**：「XX 多少钱」「XX 有折扣吗」「这几个哪个便宜」；可混中文名与 appid。中文提问直接命中。

**description**（照抄）：

> 只读：查一个或多个 Steam 游戏的**国区现价**（CNY，cc=cn）。入参每项可以是中文名、英文名或纯数字 appid；名字会先经 storesearch 解析成 appid（取首条命中），解析不到的进 not_found。返回逐条 initial/final（分）+ discount_percent。price_overview 缺失时如实标 free（免费/DLC 未定价/已下架/区域不可售，不区分、不猜）。status=ok 至少一条有结果 / error 全部未命中或上游失败。

| 参数 | 类型 | 必填 | 默认 | 范围/校验 |
|---|---|---|---|---|
| `games` | string[] | 是 | — | 1–20 项；每项 `trim()` 后 1–80 字符；空项 → `bad_input`（`参数不合法：games 第 N 项为空`）；超 20 项 → `bad_input`（`参数不合法：games 最多 20 项，收到 N 项`，**不静默截断**） |

校验细节：

- 纯数字（`/^\d{1,7}$/`）直接当 appid，不搜索〔S:70-71〕。
- 非数字项：`storesearch` 取 `items[0]`〔S:72-76〕；解析失败进 `not_found`，继续处理其余项〔S:99-102〕。
- 按 appid 去重（保留首次出现顺序），去重条数写 `warnings: ['dedupe: N']`（脚本未去重，此处是输出归一化，不改变任何价格口径）。
- 批量：≤20/批 + 批间 300ms（R-10/R-11）。

```ts
export interface SteamPriceArgs { games: string[] }

export type SteamPriceRowState = 'priced' | 'free' | 'not_found' | 'error'

export interface SteamPriceRow {
  query: string                    // 原始入参词（原样回显，便于前端对号）
  appid: number | null             // not_found 时为 null
  name: string                     // 命中名；纯数字入参为空串（脚本不解析名〔S:70-71〕）
  state: SteamPriceRowState
  currency: string                 // 上游 currency；免费/未命中统一记 'CNY'（上游口径固定为 CNY）
  initial_cents: number | null
  final_cents: number | null
  initial_text: string | null      // fmtYuan
  final_text: string | null        // fmtYuan
  final_formatted: string | null   // 上游原样（'¥ 298.00'，含空格）
  discount_percent: number         // 无价格为 0
  note: string                     // '免费/无价格档' | 'appdetails success=false' | ''
}

export interface SteamPriceData {
  rows: SteamPriceRow[]            // 与去重后的 appid 顺序一致，后面追加 not_found 行
  not_found: string[]              // 解析失败的原始词
  appids_requested: number         // 去重后 appid 数
}
```

三态：`ok`（≥1 条 priced/free；`count` = 拿到价格信息的条数）、`error`+`not_found`（全部未命中，`data.rows` 里全是 `state='not_found'`）、`error`+`upstream_error`/`timeout`（通道失败，`data: null`）。`no_data` **不会出现**（空入参已被 `bad_input` 拦掉；脚本同构〔S:149-151〕）。

字段来源：`name`〔S:121〕`initial/final`〔S:122-123〕`final_formatted`〔S:124〕`discount_percent`〔S:125〕`currency`〔S:126〕`免费/无价格档`〔S:118〕`success=false`〔S:114〕。

`text` 模板：`Steam 国区价（cc=cn）：「${name1}」¥298.00；「${name2}」¥98.00 -50%` / 追加 `；未找到 2 个：X、Y`。

### 5.3 `steam_specials` —— Steam 当前特惠榜

**何时触发**：「现在有什么折扣」「Steam 全场特惠」「今天特惠榜」「最近打折的游戏」。中文提问直接命中。

**description**（照抄）：

> 只读：拉 Steam 国区当前特惠榜（featuredcategories.specials，cc=cn/l=schinese），按折扣百分比降序取前 N 条。上游一次通常只给约 10 条，limit 调大也不会变多。返回原价/现价（CNY 分）+ 折扣百分比；这是**快照口径**，引用请带查询时间。status=ok 有数据 / no_data 上游无特惠 / error 看 stage。

| 参数 | 类型 | 必填 | 默认 | 范围/校验 |
|---|---|---|---|---|
| `limit` | number | 否 | 15 | 整数 1–50；越界 clamp 并 `warnings: ['limit_clamped']` |

```ts
export interface SteamSpecialsArgs { limit?: number }

export interface SteamSpecialItem {
  appid: number                 // 上游 item.id
  name: string                  // 国区官方名
  discount_percent: number      // 上游 discount_percent
  original_cents: number        // original_price
  final_cents: number           // final_price
  original_text: string         // fmtYuan(original_cents)
  final_text: string            // fmtYuan(final_cents)
  currency: string              // 上游 currency（CNY）
  header_image: string          // 上游 header_image
  discount_expiration: number   // 上游折扣到期 epoch 秒；0/缺省 → 0
}

export interface SteamSpecialsData {
  items: SteamSpecialItem[]
  upstream_count: number        // 上游返回条数（截断前）
  requested_limit: number
}
```

三态：`ok`（items 非空）／`no_data`（上游 empty，`text='当前没有 Steam 特惠数据'`）／`error`。排序固定折扣降序（R-21），不重排、不二次过滤（R-24）。

字段来源：`specials.items`〔S:157〕排序截断〔S:158〕输出字段〔S:160-163〕。

`text` 模板：`Steam 特惠 top10（cc=cn，数据时间 2026-11-28 17:24）：Red Dead Redemption 2 -75% ¥279.00→¥69.75`（本地时间由 UI/工具格式化，`queried_at` 存 UTC）。

### 5.4 `steam_deals` —— CheapShark Steam 店折扣流（含好评率/Metacritic）

**何时触发**：「Steam 折扣流」「好评率高的折扣」「Metacritic 70 分以上的打折游戏」「值得买的折扣」。中文提问直接命中。

**description**（照抄）：

> 只读：拉 CheapShark 的 Steam 店折扣流（USD，全店比价平台的 Steam 店口径），可按最低折扣百分比与最低 Metacritic 分过滤，附带 Steam 好评率。默认按折扣降序，头部多是极高折扣的小体量作品；要看口碑请提高 minMc。返回含国区中文名 title_cn（逐 appid 查不到时留空并计入 name_lookup_failed）。status=ok / no_data（无可过滤结果）/ error。

| 参数 | 类型 | 必填 | 默认 | 范围/校验 |
|---|---|---|---|---|
| `limit` | number | 否 | 15 | 整数 1–50；clamp + `warnings` |
| `minOff` | number | 否 | 0 | 0–100，允许小数；越界 clamp；`NaN` → 0 |
| `minMc` | number | 否 | 0 | 0–100，取整；越界 clamp |

```ts
export interface SteamDealsArgs { limit?: number; minOff?: number; minMc?: number }

export interface SteamDealRow {
  appid: number | null           // steamAppID → number；''/缺失 → null
  title: string                  // CheapShark title（英文）
  title_cn: string               // 逐 appid filters=basic 的国区名；失败 ''
  store_id: string               // 上游 storeID（'1' = Steam）
  store_name: string             // /stores 映射；映射不到回落 store_id
  sale_price_usd: string         // 上游 salePrice（'1.99'，字符串原样）
  normal_price_usd: string       // 上游 normalPrice
  savings_percent: number        // Number(float(savings).toFixed(1))（95.023756 → 95.0；展示取整 -95%）
  savings_raw: string            // 上游 savings 原样
  metacritic_score: number | null
  steam_rating_percent: number | null
  steam_rating_text: string      // 'Very Positive' 等，原样
  deal_id: string                // 上游 dealID
  thumb: string                  // 上游 thumb
}

export interface SteamDealsData {
  rows: SteamDealRow[]
  fetched: number                // 上游本页条数（受 60 上限影响）
  filtered_out: number           // 被 minOff/minMc 过滤掉的条数
  requested_limit: number
  min_off: number
  min_mc: number
  name_lookup_failed: number
}
```

流程（照抄脚本顺序）：E5 取一页 → 客户端过滤（R-30）→ 截断 limit → 对每行 `appid` 逐条 E3 补 `title_cn`（≥120ms 间隔、预算不足则跳过并 `warnings: ['name_lookup_budget_exhausted']`）→ E7 店铺映射（可缓存一次/进程内 5 分钟，纯内存，不落盘）。

三态：`ok`（rows 非空）／`no_data`（过滤后为空，`text='没有满足条件的折扣（可放宽最低折扣或 Metacritic）'`，`data` 仍返回各项计数）／`error`。

字段来源：URL 与 pageSize〔S:199-200〕metacritic 参数〔S:201-202〕过滤〔S:204-206〕title_cn 合并〔S:207-208, 215〕好评率/MC〔S:219-220〕。

### 5.5 `steam_lows` —— 全店史低 vs Steam 现价

**何时触发**：「XX 史低多少」「历史最低价」「XX 值不值得买（要史低对比）」「全平台最低」。中文提问直接命中。

**description**（照抄）：

> 只读：查一个游戏的「Steam 国区现价（CNY）」与「CheapShark 全店史低/当前最低（USD）」，给出跨币种的两个口径用于判断值不值得买。史低取 /games?title= 的 cheapest（全店口径，不是 Steam 平台史低）；先按英文名匹配该 appid，匹配不到会回落首条并在 text 里标注命中的 title_en 供核对。price_overview 缺失如实报 free。status=ok 或 error（未找到/上游失败）；CheapShark 侧无数据时对应字段为 null。

| 参数 | 类型 | 必填 | 默认 | 范围/校验 |
|---|---|---|---|---|
| `game` | string | 是 | — | `trim()` 后 1–80；空 → `bad_input`；纯数字当 appid〔S:70-71〕 |

```ts
export interface SteamLowsArgs { game: string }

export interface SteamLowsData {
  query: string
  appid: number
  name: string                   // 命中名；纯数字入参为 ''，回落 query
  title_en: string               // CheapShark deals[0].title；无 deal 为 ''
  steam_now: {
    state: 'priced' | 'free'
    currency: string
    initial_cents: number | null
    final_cents: number | null
    final_formatted: string | null   // 上游原样 '¥ 298.00'
    discount_percent: number
    text: string                     // '¥ 298.00 (-0%)' | '免费/无价格档'
  }
  all_store_low_usd: { price: string; cheapest_deal_id: string } | null   // null = 无数据
  current_best_usd: {
    price: string                 // 上游 salePrice
    cut_percent: number           // round(float(savings))
    normal_price: string
    store_id: string
    store_name: string
  } | null
}
```

三态（**注意与其它工具不同**）：

| status | 条件 | 依据 |
|---|---|---|
| `ok` | appid 解析成功，无论 Steam 现价与 CheapShark 是否有值；缺的区块为 `null` | 脚本 `cmd_lows` 解析成功后恒 `return 0`〔S:277〕；无数据只打印「无数据」〔S:267-271〕 |
| `error` + `not_found` | 名字解析失败 | 脚本打印 `! 未找到` 并 `return 1`〔S:226-228〕 |
| `error` + `upstream_error`/`timeout` | 任一必需请求两通道皆失败 | 〔S:56〕〔S:295-297〕 |

`no_data` **不会出现**（§2.2）。缺数据用 `null`，绝不用 `0` 或猜值。

调用顺序（决定失败面）：E6 取 `deals?steamAppID=&sortBy=Price` → 有 deal 才 E7 映射 + E8 查史低（用 `title_en`）→ E2 取 Steam 现价。E6/E8 失败按 §2.2 处理：若已拿到 Steam 现价，则 `status='ok'` + `warnings: ['cheapshark_unavailable']`；若全无数据 → `error`。

字段来源：`steam_now` 字符串〔S:260-261〕`all_store_low_usd`〔S:252-253〕`current_best_usd`〔S:237-241〕`store` 映射〔S:240-241〕。

`text` 模板：
`「艾尔登法环」Steam 现价 ¥298.00 (-0%)；全店史低 $52.69；当前全店最低 $52.69 (-12% @ GameBillet)`。

---

## 6. 配置面

配置只放**运维面**（通道、超时、默认展示量）；**口径常量不进配置**（`cc`/`l`/批大小/批间间隔/UA/端点全部写死在 `src/registry.ts`），避免「双处口径」漂移〔K:60〕。

### 6.1 配置项清单（`src/config.ts`，schemastery，全部 `.volatile()`）

| 字段 | 类型 | 默认 | 范围 | 进 `cordis.patch.yml` | 说明 | 依据 |
|---|---|---|---|---|---|---|
| `proxyUrl` | string | `http://127.0.0.1:7892` | 空串或 `http(s)://host:port` | 是 | 第一通道 | 〔S:23〕〔K:41〕 |
| `useDirectFallback` | boolean | `true` | — | 是 | 关闭后只走代理（负向测试用） | 〔S:30-39〕〔K:59〕 |
| `timeoutMs` | number | `20000` | 3000–60000 | 是 | 单请求超时 | 〔S:45〕 |
| `budgetMs` | number | `30000` | 5000–120000 | 是 | 单次工具调用总预算；耗尽即停（已拿到的照常返回 + `timeout`/`warnings`） | 工程约定（防 50 次 name 查询叠加） |
| `defaultLimit` | number | `15` | 1–50 | 是 | `specials`/`deals` 的 `limit` 默认 | 〔S:286-287〕 |
| `defaultMinOff` | number | `0` | 0–100 | 是 | `deals` 的 `minOff` 默认 | 〔S:288〕 |
| `defaultMinMc` | number | `0` | 0–100 | 是 | `deals` 的 `minMc` 默认 | 〔S:289〕 |
| `userAgent` | string | `dsh-steam-price/1.0 (+dsh-plugin)` | 非空、不得以 `curl`/`python` 开头 | **否**（写死 `registry.ts`，口径常量不暴露） | CheapShark 必需 UA | 〔S:22〕〔K:42〕〔M:2026-11-28〕 |

不进配置的口径常量（`src/registry.ts`）：`CC='cn'`、`LANG='schinese'`、`BATCH=20`、`BATCH_DELAY_MS=300`、`NAME_DELAY_MS=120`、`PAGE_SIZE_FLOOR=60`、`STEAM_BASE`、`CS_BASE`、`ENDPOINTS`（E1–E8）。

### 6.2 `cordis.patch.yml`（模板，照抄；注释保留）

```yaml
# dsh bundle patch for dsh-plugin-steam-price 0.1.0（纯 TS 只读查价，无 Python、无浏览器、无数据目录）。
# 口径常量（cc=cn / l=schinese / 批量 20 / 批间 300ms / 端点）写死在 src/registry.ts，
# 不在配置面暴露，避免与 docs/steam-price-contract.md §3 出现双处口径。
- insert:
    - id: dsh-plugin-steam-price
      name: dsh-plugin-steam-price
      config:
        proxyUrl: http://127.0.0.1:7892   # 第一通道（mihomo）；失败自动直连兜底
        useDirectFallback: true           # false = 只走代理（仅负向测试用）
        timeoutMs: 20000                  # 单请求超时（毫秒），与脚本 timeout=20 对齐
        budgetMs: 30000                   # 单次工具调用总预算（毫秒）
        defaultLimit: 15                  # 特惠榜/折扣流默认条数
        defaultMinOff: 0                  # 折扣流默认最低折扣%
        defaultMinMc: 0                   # 折扣流默认最低 Metacritic 分
```

`package.json` 的 `dsh` 段（最小能力面，不申请 `fs:*`）：

```json
"dsh": {
  "capabilities": ["tools:register", "network:egress"],
  "bundle": { "patch": "./cordis.patch.yml" },
  "client": { "platform": "web", "inject": ["slots"] }
}
```

`engines`：`"dsh": ">=0.2.2-0 <0.3.0"`、`"node": ">=22.19.0"`（宿主实测 `0.2.2-rc.5`，`dsh --version`）。`exports` 需同时暴露 `"."`→`lib/index.js` 与 `"./client"`→`lib/client.js`（`〔P:tennis/package.json〕`）。

---

## 7. 服务层与同源路由

### 7.1 分层（禁止第二套逻辑）

| 文件 | 职责 | 硬约束 |
|---|---|---|
| `src/registry.ts` | 口径常量 + E1–E8 端点构造 | 无副作用；不 import 配置 |
| `src/http.ts` | 唯一出网点（§4.2） | 除本文件外任何文件不得出现 `fetch(` |
| `src/service.ts` | 5 个业务函数：`search()/price()/specials()/deals()/lows()`，返回 `SteamEnvelope` | 纯函数式：入参 + cfg → envelope；不读文件、不写状态 |
| `src/tools.ts` | `defineTool` 包装 service，只做参数校验与 `text` 渲染 | 不含 HTTP、不含业务过滤 |
| `src/routes.ts` | 同源 `/api/dsh-plugin-steam-price/*`，解析 query/body 后**调用 service** | 不重复实现过滤/格式化 |
| `src/index.ts` | `apply(ctx, config)`：注册 tools + routes | `export const name = 'dsh-plugin-steam-price'`、`export const inject = ['tools']` |
| `src/client.tsx` | 页签（§8） | 只 fetch 同源路由；零第三方依赖 |

验收依据：`〔P:tennis/src/routes.ts:1-2〕`「不重复实现第二套逻辑」；`tools.ts` 与 `routes.ts` 共用 `service.ts` 是本契约的强制项，评审必须检查。

### 7.2 路由表（每条**必须**声明 `requestBody: 'buffered'`）

| 方法 | 路径 | 入参 | 返回 |
|---|---|---|---|
| GET | `/api/dsh-plugin-steam-price/specials` | `limit?`（query） | `SteamEnvelope<SteamSpecialsData>` |
| GET | `/api/dsh-plugin-steam-price/deals` | `limit?` `minOff?` `minMc?`（query） | `SteamEnvelope<SteamDealsData>` |
| GET | `/api/dsh-plugin-steam-price/search` | `term` `limit?`（query） | `SteamEnvelope<SteamSearchData>` |
| POST | `/api/dsh-plugin-steam-price/price` | body `{ games: string[] }` | `SteamEnvelope<SteamPriceData>` |
| GET | `/api/dsh-plugin-steam-price/lows` | `game`（query） | `SteamEnvelope<SteamLowsData>` |

`requestBody: 'buffered'` 不是可选项：未声明会让宿主 `bridge()` 落到 streaming 分支、GET 组 Request 抛错、宿主回 400 空 body、前端 `res.json()` 报 `Unexpected end of JSON input`（`〔P:tennis/README.md〕`「页签报 Unexpected end of JSON input」整节）。`scripts/routes-shape.mjs` 必须守住这条。

---

## 8. 客户端页签信息架构

### 8.1 槽位注册（照 `〔P:tennis/src/client.tsx〕` 的 `apply`）

```ts
const PANEL_ID = 'dsh-plugin-steam-price'
const LABEL = 'Steam 特惠'
export const inject = ['slots']        // 缺了会在 slots 未挂载时抛错、入口不出现

ctx.slots.inject('sidebar.panellist', () =>
  ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 45, label: () => LABEL }, SteamIcon))
ctx.slots.inject('main', () =>
  ctx.slots.register({ name: 'main', key: PANEL_ID }, SteamPage))
```

- 图标：自绘 SVG（无第三方图标库），尺寸与网球入口同档；`order: 45` 与既有的 40（tennis / sequoia）错开，避免同序并列。
- 样式只用宿主主题 token（`--dsw-alias-*`），亮/暗自动适配；零第三方依赖（`〔P:tennis/src/client.tsx:230-302〕`）。

### 8.2 三块与字段

顶部：标题「Steam 特惠」+ 副标题「国区现价 · 全店史低」+ 右侧「数据时间 HH:mm」与「刷新」按钮（HH:mm 由 `queried_at` 转本地时区，满足 R-44）。

| 分区（tab） | 数据源 | 列表字段（列序固定） | 排序 |
|---|---|---|---|
| 特惠榜 / ①Steam 特惠 | `GET specials?limit=30` | 折扣 `-75%`、原价 `¥279.00`、现价 `¥69.75`、appid、名称（中文优先）、缩略图 `header_image` | 抓取即折扣降序（R-21）；点表头只做前端重排，不改抓取口径 |
| 特惠榜 / ②全店折扣流 | `GET deals?limit=20&minOff=50&minMc=0`（页签显式传参，与配置默认 15/0/0 不同） | 折扣 `-95%`、现价 `$1.99`、原价 `$39.99`、好评率 `86%`、MC `88`、名称（`title_cn` 优先，空则 `title`）、appid | 抓取即 savings 降序（R-30 不重排）；同页提供「最低折扣」「最低 MC」两个滑杆（起手 50/0，改动即重拉） |
| 查价 | `POST price {games}` | 查询词、名称、现价、原价、折扣、appid、状态徽标（折扣中 / 免费 / 未找到 / 错误） | 入参顺序（去重后）；未找到行置底并在表下汇总 |
| 史低 | `GET lows?game=` | 三个指标卡：Steam 现价（CNY）、全店史低（USD）、当前全店最低（USD + 店名 + 折扣）；下方「名字命中：${title_en}」一行 | 单条，无排序 |

查价交互：输入框支持逗号/中文逗号/换行分隔，前端按 20 项上限截断并提示；提交后按钮进入 loading，单次请求（不逐条并发打 20 次）。

### 8.3 空态 / 错误态文案（逐字照抄，不得自创）

| 场景 | 文案 |
|---|---|
| 特惠榜 Steam 空（`no_data`） | `当前没有 Steam 特惠数据` |
| 特惠榜折扣流空（`no_data`） | `没有满足条件的折扣（可放宽最低折扣或 Metacritic）` |
| 搜索空（`no_data`） | `没搜到，换个关键词（中文没命中时试英文名）` |
| 查价未输入 | `输入游戏名或 appid，多个用逗号分隔` |
| 查价全部未命中（`error`/`not_found`） | `未找到：${query}（可换英文关键词重试）` |
| 史低未输入 | `输入一个游戏名或 appid` |
| 史低无 CheapShark 数据（字段 null） | `全店史低：无数据（CheapShark 无该作记录）` |
| 史低未找到（`error`/`not_found`） | `未找到该游戏：${query}（可换英文名重试）` |
| 上游不可达（`upstream_error`） | `读取失败：上游通道不可达（代理与直连都失败）` + `重试` 按钮 |
| 超时（`timeout`） | `读取超时，稍后再试` + `重试` 按钮 |
| 参数非法（`bad_input`） | `参数不合法：${reason}`（与工具 text 一致） |
| 口径脚注（三块下方常驻） | `Steam 现价=国区 CNY；全店史低/最低=CheapShark USD（全店 30+ 正版店口径），两币种不可相减、不做汇率换算` |

其它 UI 约束：

1. 折扣为 0 不打 `-0%`（R-19）。
2. 名称缺失（`title_cn=''`）回落英文 `title`，**不**机翻（N-05）。
3. 空态与错误态必须是「可见文本块」，不是空表格；错误态保留上次成功数据并标「已过期」。
4. 页签进入时只取「特惠榜」一块；查价/史低按需触发（避免每次打开打 3 组上游）。

---

## 9. 安装与验证

### 9.1 仓库最小布局

```
dsh-plugin-steam-price/
├── package.json                 # name/version 0.1.0、type module、exports ./ 与 ./client、dsh 段（§6.2）
├── tsconfig.json                # 宿主侧 → lib/（NodeNext, declaration, strict）
├── tsconfig.client.json         # 客户端 → lib/client.js（CommonJS, jsx react-jsx, declaration:false）
├── wrap-client.cjs               # 把 lib/client.js 包成 window.__ModuleLoader__.load({id, factory})
├── cordis.patch.yml             # §6.2 模板
├── .gitignore                   # node_modules/ lib/ *.tgz preview/
├── src/{index,tools,service,http,registry,config,routes,client}.ts(x)
├── src/types.ts                 # §2 + §5 的类型
├── scripts/{smoke.mjs,client-ssr.mjs,routes-shape.mjs}
├── docs/steam-price-contract.md # 本文件
└── README.md                    # 能力表 + 装机 + 排障（照 dsh-plugin-tennis 的章节结构）
```

`build` 脚本：`tsc -p tsconfig.json && tsc -p tsconfig.client.json && node wrap-client.cjs`（`〔P:tennis/package.json〕`）。

### 9.2 构建与三条校验（routes/client 离线，smoke 只读联网）

```bash
cd /root/github/repos/dsh-plugin-steam-price
npm install
npm run build            # 产出 lib/*.js + lib/index.d.ts + 已包装的 lib/client.js

node scripts/routes-shape.mjs   # ① 5 条路由都在，且每条 requestBody==='buffered'（否则退出码 1）
node scripts/client-ssr.mjs     # ② loader id / inject=['slots'] / 两个 slot 注册声明 / mock SSR 渲染 → preview/index.html
node scripts/smoke.mjs          # ③ 5 个工具注册 + 真实只读探测（见下）
```

`smoke.mjs` 断言（只断言结构与状态，**不断言价格数字**，避免行情变动导致假失败）：

| # | 断言 | 期望 |
|---|---|---|
| S1 | 注册工具名集合 | 恰好 `steam_search, steam_price, steam_specials, steam_deals, steam_lows` |
| S2 | `steam_search({term:'艾尔登法环'})` | `status='ok'`，`items[0].appid===1245620`，`currency==='CNY'` |
| S3 | `steam_price({games:['570']})` | `status='ok'`，`rows[0].state==='free'`（Dota 2 恒免费，R-16） |
| S4 | `steam_price({games:['艾尔登法环','zzzz-no-such-game-9999x']})` | `status='ok'`，`not_found.length===1` |
| S5 | `steam_specials({limit:5})` | `status='ok'`，`items.length<=5`，折扣降序 |
| S6 | `steam_deals({limit:5,minOff:50,minMc:70})` | `status='ok'`，每行 `savings_percent>=50 && metacritic_score>=70` |
| S7 | `steam_lows({game:'1245620'})` | `status='ok'`，`appid===1245620`，`all_store_low_usd.price` 为非空字符串 |
| S8 | `steam_price({games:[]})` / `steam_search({term:'  '})` | `status='error'`，`stage==='bad_input'` |
| S9 | 失败路径：`useDirectFallback:false` + `proxyUrl:'http://127.0.0.1:9'` | `status='error'`，`stage∈{'upstream_error','timeout'}`，`data===null` |

S9 通过配置覆盖跑（`node scripts/smoke.mjs --negative`），不需要真的断网。

`client-ssr.mjs` 断言：`loader id === 'dsh-plugin-steam-price'`；导出含 `inject=['slots']` 与 `apply`；两次 `slots.register` 的声明分别是 `{name:'sidebar.panellist', id:'dsh-plugin-steam-price', order:45}` 与 `{name:'main', key:'dsh-plugin-steam-price'}`；`apply` 返回 dispose；`renderToStaticMarkup` 不抛错；输出 `preview/index.html` 含三块 tab 与至少两种空态文案。

### 9.3 打包与装机（web profile）

```bash
# 1) 打包（tgz 落在仓库根，.gitignore 已忽略）
cd /root/github/repos/dsh-plugin-steam-price && npm pack
#    → dsh-plugin-steam-price-0.1.0.tgz

# 2) 备份 profile 清单（回滚用）
cd /root/.dsh/profiles/web
cp package.json  package.json.bak-$(date +%Y%m%d_%H%M%S)
cp pnpm-lock.yaml pnpm-lock.yaml.bak-$(date +%Y%m%d_%H%M%S)

# 3) 按 house 约定把 tgz 放进本地插件仓
mkdir -p /root/.dsh/dsh-config-manager/local-plugins
cp /root/github/repos/dsh-plugin-steam-price/dsh-plugin-steam-price-0.1.0.tgz \
   /root/.dsh/dsh-config-manager/local-plugins/

# 4) 写入 profile 依赖（dsh plugin 把参数透传给 profile 目录里的 pnpm add）
dsh plugin --profile web add \
   /root/.dsh/dsh-config-manager/local-plugins/dsh-plugin-steam-price-0.1.0.tgz
#    等价于 package.json dependencies 增加：
#    "dsh-plugin-steam-price": "file:/root/.dsh/dsh-config-manager/local-plugins/dsh-plugin-steam-price-0.1.0.tgz"
#    （与 dsh-plugin-zhihu / xhs / bilibili 的 file: tgz 写法一致）

# 5) 关键手写步：把包名加进 bundle 层
#    /root/.dsh/profiles/web/package.json → dsh.profile.bundles 追加 "dsh-plugin-steam-price"
#    （pnpm add 只写 dependencies/lockfile，不动 dsh.profile.bundles；若插件管理器代为补写，以 V1 为准）
```

> bundle 列表是**插件被加载**的唯一开关：只有列进 `dsh.profile.bundles`，该包自带的 `cordis.patch.yml` 才会被并进 profile 树（`/root/.dsh/profiles/web/cordis.yml` 的注释原文：tree = bundles → cordis.patch.yml → overlays）。

### 9.4 装机后验收（离线可判 + 真机可判）

| # | 命令/动作 | 期望 |
|---|---|---|
| V1 | `dsh web --dump-config > /tmp/steam-dump.yml`，再 `grep -A8 "id: dsh-plugin-steam-price" /tmp/steam-dump.yml` | 出现 entry，`config` 七项为 §6.2 默认值（离线、无需重启，最硬的装机证据） |
| V2 | 重启 `dsh web` 后查看工具清单 | 5 个 `steam_*` 工具可见 |
| V3 | 会话里问「现在 Steam 有什么特惠」 | 命中 `steam_specials` 并返回 `status=ok` |
| V4 | 左侧栏出现「Steam 特惠」，点开三块可切 | 特惠榜两段有数据；查价/史低可查询 |
| V5 | 停掉代理（`proxyUrl` 不可达）重启 | 直连兜底仍 `status=ok`（R-38；实测直连 store.steampowered.com 200） |
| V6 | `useDirectFallback:false` + 坏代理 | 三块都渲染 `读取失败：上游通道不可达（代理与直连都失败）` + 重试 |
| V7 | 页签网络面板 | 只出现 `/api/dsh-plugin-steam-price/*` 同源请求，无跨域直连上游 |

复现本文件 `〔M:2026-11-28〕` 证据的探测命令（只读 GET，逐条可重跑）：

```bash
python3 - <<'PY'
import json, urllib.request, urllib.parse
UA="hermes-steam-price/1.0 (personal skill)"; P="http://127.0.0.1:7892"
o=urllib.request.build_opener(urllib.request.ProxyHandler({"http":P,"https":P}))
def g(u):
    r=urllib.request.Request(u, headers={"User-Agent":UA,"Accept-Encoding":"identity"})
    try:
        with o.open(r, timeout=25) as x: return x.status, json.loads(x.read().decode())
    except Exception as e: return "ERR", str(e)[:120]
print(g("https://store.steampowered.com/api/appdetails?appids=1245620,632360&cc=cn&l=schinese&filters=basic"))  # R-14 → 400
print(g("https://store.steampowered.com/api/appdetails?appids=570&cc=cn&filters=price_overview")[1])            # R-16 → data []
print(g("https://www.cheapshark.com/api/1.0/games/lookup?appID=1245620")[0])                                    # R-36 → 500
print(g("https://www.cheapshark.com/api/1.0/games?id=12345")[0])                                                # R-36 → 404
print(len(g("https://www.cheapshark.com/api/1.0/stores")[1]))                                                  # R-26 → 35
print(len(g("https://www.cheapshark.com/api/1.0/deals?storeID=1&pageSize=75&onSale=1&sortBy=Savings")[1]))     # R-31 → 60
PY
```

### 9.5 回滚

```bash
# 1) 先从 profile 摘掉依赖（会重写 package.json / lockfile）
dsh plugin --profile web remove dsh-plugin-steam-price

# 2) 再用备份覆盖回来（去掉残留的 bundles 条目与任何 pnpm 改写）
cd /root/.dsh/profiles/web
cp "$(ls -t package.json.bak-* | head -1)" package.json
cp "$(ls -t pnpm-lock.yaml.bak-* | head -1)" pnpm-lock.yaml

# 3) 清掉本地 tgz，重启后复核
rm -f /root/.dsh/dsh-config-manager/local-plugins/dsh-plugin-steam-price-0.1.0.tgz
# 重启 dsh web；dsh web --dump-config 不再出现 steam entry 即回滚成功
```

---

## 10. 验收对照（契约 → 验收项）

| 契约条款 | 验收动作 |
|---|---|
| §2 三态信封 | `routes-shape.mjs` + `smoke.mjs` 抽查三态；`no_data` 用 `steam_search({term:'zzzz-no-such-game-9999x'})` 验证 |
| §3 口径 R-01…R-47 | 评审逐条对照 `registry.ts` 常量与 service 实现；R-14/R-16/R-31/R-36 用 §9.4 探测命令复核 |
| §4 通道顺序、无重试、identity、超时 | 代码评审 + S9 负向烟测；grep 确认 `fetch(` 只出现在 `src/http.ts` |
| §5 五工具入参出参 | `smoke.mjs` S1–S8；TS 类型与本文 diff |
| §6 配置面 | V1 的 `dump-config` 输出；`cordis.patch.yml` 与本文件逐字比对 |
| §7 分层与路由 | `routes-shape.mjs`；评审检查 routes 是否复用 service |
| §8 页签 IA 与文案 | `client-ssr.mjs` 的 preview 页 + V4/V6 真机截图 |
| §9 构建/打包/装机 | `npm run build`、`npm pack` 产物存在、V1–V7 |
| §1.2 不做什么 | 评审 grep：无 `setInterval`/`cron`/`fs.write`/`localStorage`/`playwright`/`/games/lookup` |

---

## 11. 变更管理

1. 改任何 Steam/CheapShark 口径：同时改 `src/registry.ts`（或 service 内被标记行）与本文 §3 对应行，并在 README 的「口径」节记一行变更记录（日期 + 原因 + 实测证据）。〔K:60〕
2. 上游行为变化（例如 `filters=basic` 批量恢复、`/games?title=` 返回 `cheapest` 变成对象）：**先补实测证据**，再改契约，最后改实现；不允许「先改实现再补文档」。
3. 本文与脚本冲突：以脚本为准，并把冲突写进评审报告（§0 裁决顺序）。

---

## 12. 队长裁决记录（v1.1 · 2026-11-28）

T2 实装上报的偏差、以及契约内部冲突的裁决。**本附录对正文章节具优先效力**（冲突时以此表为准），但不得削弱 §2.1 `stage` 全集限制、§9.2 三条离线校验，以及除下列修订项外的 R-01…R-47 口径。

| # | 上报项 | 裁决 | 理由 / 附条件 |
|---|---|---|---|
| D-1 | 代理通道没用内置 fetch，走 `node:net/tls/https` 的 CONNECT 隧道 | **采纳** | 内置 fetch 无法按请求指定代理；加 ProxyAgent = 新增运行时依赖（违反零依赖）；`NODE_USE_ENV_PROXY` 是进程级开关会波及宿主。隧道仍在 `src/http.ts` 内，「唯一出网点」不变。**附条件**：`https://` 形式的代理未验证 → 验证报告记 `not-run`；该形式失败必须回落直连并记 `channel_fallback`，不得静默 |
| D-2 | devDependencies 钉死宿主版本（`dsh-tools@0.2.2-rc.5`），不照 tennis 的 `"*"` | **采纳** | `"*"` 实测从 registry 解析到 `0.0.1-rc.1`，类型直接错。只影响构建期，`peerDependencies` 仍 `"*"`。宿主升级后需 bump，写进 README 排障节 |
| D-3 | 参数校验与 `text` 渲染放在 `src/service.ts`，`src/tools.ts` 只声明 schema 并转发 | **采纳，作为 §7.1 的例外** | 目的是路由与工具文案逐字一致；「单一逻辑源」仍是硬要求。§7.1 表格里「tools.ts 做校验与渲染」按本项作废 |
| D-4 | 同源路由 HTTP 状态码恒 200，成败由信封表达 | **采纳，补充进 §7.2** | 页签必须按信封 `status`/`stage` 判成败，**不得**以 `res.ok` 判。好处：`res.json()` 永不因状态码抛错 |
| D-5 | deals 先做店铺映射再补中文名 | **采纳** | 防补名吃光 `budgetMs` 后连店名都丢；不改变出参字段 |
| D-6a | §2「error 时 data=null」vs §5.2「未命中也回传 rows」 | **无冲突** | §2.2 部分成功规则已覆盖：只有 `status==='error'` 时 `data=null`；部分命中是 `ok` |
| D-6b | `SteamLowsData.steam_now` 可为 null | **采纳**，§5.5 类型改为 `SteamLowsSteamNow \| null` | appdetails 失败或 `success=false` 时置 `null`，不得伪造价格 |
| D-6c | `data.text` 样例带 `(-0%)`，与 R-19 冲突 | **判 R-19 优先，已改实现（t7 完成）** | 用户可见文本（信封 `text` 与 `data.*.text`）一律不得出现 `-0%`。实装共 **6 处**折扣文本，全部改用 `discountTag()`（`percent > 0` 才返回 ` -N%`）；比裁决时多了 deals 的 `savings_percent` 与 lows 的 `cut_percent` 两处（同为 `-0%` 隐患，采纳）。`steam_lows` 的 `data.steam_now.text` 样式随之由样例的 `¥298.00 (-12%)` 改为 `¥298.00 -12%`——括号样式正是会输出 `-0%` 的写法，以 R-19 为准。`scripts/smoke.mjs` 已补 S10 断言 `discount=0` 不出 `-0%`。T5 必须复核 |

### 12.1 契约未覆盖处、由实现自定并采纳（不需改文档）

- `steam_price` 全部 `success=false` → `ok` + `count=0`（与脚本 `return 0 if out` 同构）。
- `steam_lows` 的 Steam `success=false` 且 CheapShark 无数据 → `error` / `not_found`。
- `limit`、`minMc` 等非整数 → `bad_input`。

### 12.2 Not-run 清单（验证与评审报告必须如实保留，不得写成通过）

| 项 | 状态 | 说明 |
|---|---|---|
| `https://` 形式代理 | not-run | 只实测 `http://127.0.0.1:7892` 与坏代理回落 |
| 真机装进 web profile | not-run（T6 负责） | 需要重启 dsh web 才加载新 bundle，本轮不重启宿主 |
| 宿主侧取消（`exec.signal` 贯通到请求） | not-measured | 传递链已实现，未构造取消场景实测 |
| 价格数字正确性 | 不做断言 | 行情逐日变动，只断言结构与状态（§9.2） |
| 多批分支（`service.ts:401-414`，批间 300ms） | not-measured（不可构造） | `GAMES_MAX == BATCH == 20`，运行期永不触发；由 T5 静态复核通过（仅 `k+BATCH<len` 才 sleep），按 §12.5 F-3 不放开上限 |
| `warnings` 补代理失败原因（F-4） | 后续项 | 回落成功目前只记 `channel_fallback`，代理侧失败原因未落地；不阻塞本轮 |
| 页签首屏是否命中 `deals` 路由 | not-run（T6 负责） | SSR 观测不到 `useEffect`，见 §12.4；装机后真机确认 |

### 12.3 页签（T3）上报事项裁决（2026-11-28）

| # | 事项 | 裁决 |
|---|---|---|
| U-1 | `client-ssr.mjs` 借用其它插件仓库的 `react-dom`（还带五个仓库的候选列表） | **不采纳，已开 t8 修**：本仓库 `devDependencies` 补 `react-dom ^19.2.0`，删掉跨仓库回退，缺失时直接报错。离线校验不得依赖别的仓库存在 |
| U-2 | 页签在 `stage==='not_found'` 时不用信封 `text`，改用 §8.3 定稿文案 | **采纳**：双层文案成立——信封 `text` 面向模型，页签文案面向人（且 §8.3 要求「未找到该游戏」的限定）。其余 stage 仍映射信封 `text`。评审按本条判，不算不一致 |
| U-3 | 契约未覆盖的自拟 UI 文案（指标卡标题/副注、「未定价」「未知」「仅显示前 N 条」「已按 20 项上限截断」「查询于…（快照，非实时）」、「读取失败：」前缀） | **采纳**，但 T5 必须在 `review.md` 里逐条列出并判是否与 §8.3 语气一致；若冲突，改页签侧文案，**不改** §8.3 |
| U-4 | 「搜索空」文案被放成常驻提示 | **修正（t8 核）**：常驻提示只保留中性句「不知道 appid？按名字搜一下：」；`没搜到，换个关键词（中文没命中时试英文名）` 只在搜索真的返回空时出现 |
| U-5 | 进入页签时同时拉 `specials` 与 `deals` | **改为懒加载（t8 实现）**：挂载只拉 ①Steam 特惠；切到 ②全店折扣流再拉 `deals`。理由：`deals` 要逐条补中文名，经代理 15–20s 串行，不该由「打开页面」承担 |
| U-6 | `header_image` 由 `<img>` 直连 Steam CDN | **采纳保留**：懒加载 + `no-referrer` + 失败留白即可；图片资源不是代码依赖，不算外联违规 |

> 注：U-1/U-4/U-5 归入 **t8**（engineer-ui）；t5 评审依赖 t8，评审以 t8 完成后的状态为准。

### 12.4 U-5 的观测手段裁决（t8 完成）

engineer-ui 如实上报：`renderToStaticMarkup` 不跑 `useEffect`，SSR 观测不到 `fetch`，因此「首屏只有 specials 请求」无法直接断言，已在该项标 failed（其余 103 项 ✓）。

**裁决：间接断言足够，不再为它引入 jsdom / react-dom/client。** 依据（已复核代码）：`src/client.tsx:743-749` 的挂载 `useEffect` 只遍历 `mountPlan()` 的返回值，`mountPlan()` 恒为 `['specials']`（`:699`），deals 的首次拉取被 `dealsOn` 闸住——即「是否请求 deals」由单一纯函数决定，可用结构断言覆盖请求触发路径。直接观测留给真机：**t6 装机后确认首屏未命中 deals 路由**（宿主日志或浏览器 Network 面板）；离线做不到就记 `not-run`，不得写成通过。

反之，为一条断言新增 jsdom 会把「零第三方运行时依赖」的离线校验链变成带 DOM 仿真的重链，收益不抵成本。

### 12.5 verifier 非阻塞问题（F-1…F-5）裁决（2026-11-28）

| # | 问题 | 裁决 | 落地 |
|---|---|---|---|
| F-1 | §2「error⇒data:null」与 §5.2「全未命中回 rows」未闭合 | **采纳，补文档例外句** | §2 的 `data` 行已加注「唯一例外见 §2.2 与 §5.2」。实现不改 |
| F-2 | 「非整数→`bad_input`」只在路由路径成立；工具路径被 `type:'integer'` 的宿主 schema 先拦（`service.ts:151-157` 不可达） | **判 schema 优先，不改实现** | 工具层参数非法由宿主 schema 拦截（报参数错误，不产信封）；路由/页签路径仍走 service → `bad_input` 信封。二者对调用方的语义都正确，放宽 schema 反而会绕远、报错更模糊 |
| F-3 | 多批分支（`service.ts:401-414`，批间 300ms）在 `GAMES_MAX == BATCH == 20` 下永不触发 | **保留 20 上限，分支保留为防御路径** | 理由：单次调用 20 个游戏已过剩；分支与上游 `BATCH` 口径等价，删掉会丢失「批量分片」这一层的实现依据。§9.2 的「>20 分批」改为不可构造项，由 T5 静态复核分支正确性；**不放开上限**（否则还要连带改 schema 上限、页签截断文案与断言，收益不抵成本） |
| F-4 | 回落成功只记 `channel_fallback`，不记代理失败原因（`http.ts:269` vs `:274`） | **采纳为后续项，本轮不改** | 记进 §12.2 后续清单：`warnings` 里补 `channel_failed: proxy: <原因>`，与 `channel_fallback` 并存。不影响可用性，排在 T6 之后 |
| F-5 | 契约 §4 代码片段仍写 `cfg.userAgent`，与 §6.1「UA 不进配置」矛盾 | **采纳，已改** | §4 片段改为 `USER_AGENT`（registry 常量） |

> 环境注记（verifier 留档，采纳）：18:02–18:11 本机直连 Steam 不可达、18:12 恢复，「直连兜底出数据」的证据取自恢复后；appids 逗号被编码为 `%2C`，Steam 接受且语义等价，登记不修。

### 12.6 T5 评审（round 1）findings 裁决（2026-11-28）

评审 verdict = `needs_fix`（blocker 0），7 条 findings 全部**采纳**。裁决如下：

| 评审项 | 裁决 | 去向 |
|---|---|---|
| F-1 medium｜`client.tsx:512` 滑杆 minOff=0 打出 `-0%`；`:134-136` `discountText` 先判 `>0` 再 `Math.round`，`0.4` 会变成 `-0%`；`:531` 传 1 位小数 | **缺陷成立**，属 §12 D-6c 的漏网（那条只扫了 service，没扫 client） | **t9** |
| F-2 medium｜`not_found` 定稿文案丢查询词：`useReq` 的 `run` 是 `useCallback([])`，捕获首帧 `notFound` 工厂，`priceDraft/lowsDraft` 恒为 `''` | **缺陷成立**，导致 §8.3 与 §12.3 U-2 双层文案双双失效 | **t9** |
| F-3 medium｜error 信封的 `data` 被丢弃（`client.tsx:225-227` 只留上次成功 env），§5.2 的 `not_found` rows 在页签永不展示 | **缺陷成立**，与 §5.2 直接冲突 | **t9** |
| F-4 low｜史低卡用 `final_formatted`（`¥ 298.00` 含空格）而非 R-18 的 `fmtYuan`；`LowsSteamNow` 声明了服务端不返回的 `final_text/initial_text` | **采纳** | **t9** |
| F-5 low｜①/② 列序与列集不符 §8.2「列序固定」（多出店铺列） | **豁免，不改实现** | 店铺名是「全店最低」这个口径的必要信息，砍掉会让 `$1.99 @ GameBillet` 退化成只有价格。§8.2 的「列序固定」按本项解释为「**既有列的前后相对顺序固定，允许在末列追加信息来源列**」 |
| F-6 low｜契约 3 处未闭合：§2 例外句被我误写成 `status 仍为 'ok'`；`:79` `ok` 注释；§12.5 声称把 F-3/F-4 记进 §12.2 而实际没落 | **契约侧缺陷，我的错**，已修 | §2 例外句改为 `status='error' + stage='not_found' + data 回传 rows`；`ok` 注释当场写错（写成 `ok === (status === 'ok')`，与 §2 表格 `:65-67` / `service.ts:110` / `smoke.mjs:55` 三方矛盾），**已按 R2-1 改为 `status !== 'error'`（no_data 也是 true）**；§12.2 已补「多批分支」「warnings 补 channel_failed」「页签首屏」三行 |
| F-7 low｜`client.tsx:492/548/605/684` 把 `warnings` 原样渲染（含英文底层串） | **不豁免，要求加前缀** | **t9**：`warnings` 渲染统一加「诊断：」前缀并保持可折叠/次要样式；底层串保留（排障需要），但不许裸奔成正文 |

> 关于我写错 §2 例外句：这条本该由我自己核对 `service.ts:431-435` 的实装行为再落笔，结果我按 §2.2 的「部分命中」读成了「全未命中」。评审发现并纠正，属正常流程，但记在这里：**契约修改必须先读实装，不能凭记忆改条款**。

### 12.7 R2-1 处置与 T6 授权（2026-11-28）

| 项 | 处置 |
|---|---|
| R2-1（`:79` `ok` 注释与 §2 表格 / `service.ts:110` / `smoke.mjs:55` 三方矛盾） | **按 (a) 修**：注释改为 `// status !== 'error'（no_data 也是 true，见下表）`。实现零改动（`service.ts:110` 本就是 `ok: status !== 'error'`，smoke `:55` 已断言该式）。§12.6 里我那句「保持 `ok === (status === 'ok')`」同批改掉，登记为我的第二处笔误 |
| 「诊断信息（N）」文案 | 按评审建议**登记进 §12.3 U-3 自拟文案清单**（记账，非缺陷）：语气与 §8.3 一致，可接受 |
| `warnings` 折叠 | 采纳折叠形态：`<details>` 默认收起更贴 §4.2 约束 3 的意图（降级信息不占正文），不算偏离裁决 |
| **T6 授权** | R2-1 属文档侧最后一项，已闭合；round 2 复核项除 R2-1 外全部通过（F-1/F-2/F-3/F-4/F-7 通过，F-6 现 3/3 闭合）。**据此授权 T6 集成交付**：t10 已重试并只核 R2-1，该轮出 `pass` + 「t6 可放行」后 T6 即派发（保留依赖关系，不靠口头授权绕过门禁）；若该轮翻出非文档类问题，T6 立即停并回报 captain |

> 记：本契约的三处笔误（§2 例外句 status、§12.6 的 `ok` 前提、§12.5 声称已落 F-3/F-4 而实未落）全部由评审发现，全部是「改文档时没先读实装」。这条已经写进 §12.6，此处再记一次。
