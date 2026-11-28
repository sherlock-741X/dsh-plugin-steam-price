# dsh-plugin-steam-price

> v0.1.0：5 个只读 `steam_*` 工具 + 「Steam 特惠」页签。纯 TypeScript，零运行时第三方依赖、无 Python、无浏览器、无数据目录、无定时器。

Steam 游戏价格助手 —— DSH 插件。把 Hermes 侧 `steam-price` skill 的 5 个子命令（`search` / `price` / `specials` / `deals` / `lows`）按同一套口径表重写成宿主原生工具与同源路由，外加一个可点选的页签。

口径的唯一真相源是 `docs/steam-price-contract.md`（R-01…R-47 + §12 裁决记录）。插件不读、不写 skill 目录，与 Hermes 侧实现并存、互不替代。

## 能力

| # | 能力 | 工具 | 入参 | 说明 |
|---|---|---|---|---|
| 1 | 按名字搜 appid | `steam_search` | `term`（1–80 字）、`limit`（1–10，默认 10） | Steam `storesearch`，返回 appid + 国区价格概览；中文可搜但不保证命中（实测「最终幻想」0 条），空结果换英文名 |
| 2 | 查国区现价 | `steam_price` | `games`（1–20 项，中文名/英文名/纯数字 appid 可混） | 名字先解析成 appid（取首条命中），逐条给 `initial/final`（CNY 分）+ 折扣；`price_overview` 缺失如实标 `free` |
| 3 | Steam 当前特惠榜 | `steam_specials` | `limit`（1–50，默认取配置 15） | `featuredcategories.specials`，抓取即折扣降序；上游一次通常只给约 10 条，`limit` 调大不会变多 |
| 4 | 全店折扣流 | `steam_deals` | `limit`、`minOff`（0–100，允许小数）、`minMc`（0–100） | CheapShark 的 Steam 店（storeID=1）折扣流，USD；带 Steam 好评率与 Metacritic；逐条补国区中文名 `title_cn` |
| 5 | 史低对比 | `steam_lows` | `game`（1–80 字） | 左边 Steam 国区现价（CNY），右边 CheapShark 全店史低/当前最低（USD + 店名）；先按英文名匹配 appid，匹配不到回落首条并在 `text` 里标 `名字命中：` |

### 统一结果信封（三态）

所有工具与同源路由返回同一形状的 JSON 文本（字段名固定）：

| 字段 | 说明 |
|---|---|
| `ok` | `status !== 'error'`（`no_data` 也是 `true`） |
| `status` | `ok` / `no_data` / `error` |
| `stage` | 仅 `error` 时非空：`bad_input` / `not_found` / `upstream_error` / `timeout` |
| `text` | 一句话结论（面向模型）；页签侧文案另有定稿，见契约 §8.3 |
| `queried_at` | 快照时间戳（ISO8601 UTC），页签显示为本地 `数据时间 HH:mm` |
| `elapsed_ms` / `count` / `warnings` | 耗时 / 条数 / 降级说明（正常时为空数组） |
| `data` | 结构体；`error` 时 `null`（唯一例外：`steam_price` 全部未命中时 `stage='not_found'` 但 `data.rows` 仍回传未找到行） |

HTTP 状态码恒 200（含失败），成败只看信封 `status`/`stage` —— 页签**不得**用 `res.ok` 判成败。

## 页签（客户端）

客户端包导出 `inject = ['slots']`，在左侧栏 `sidebar.panellist` 注册一行「Steam 特惠」（order 45），同一 id 在 `main` 键控槽注册主面板。React 函数组件，样式全部使用宿主主题 token，不引 UI primitives、零第三方依赖。

三个 tab：**特惠榜**（内含 ① Steam 特惠、② 全店折扣流两块）· **查价** · **史低**。

| 分区 | 数据源 | 内容 |
|---|---|---|
| ① Steam 特惠 | `GET specials?limit=30` | 折扣 / 缩略图 / 名称（中文优先）/ 原价 / 现价 / appid；抓取即折扣降序，点表头只做前端重排 |
| ② 全店折扣流 | `GET deals?limit=20&minOff=${滑杆}&minMc=${滑杆}`（起手 50 / 0） | 折扣 / 现价 / 原价 / 好评率 / MC / 名称（`title_cn` 优先）/ appid；「最低折扣」「最低 MC」两个滑杆，改动即重拉（0 显示「不限」） |
| 查价 | `POST price {games}` | 查询词 / 名称 / 现价 / 原价 / 折扣 / appid / 状态徽标；输入框支持逗号、中文逗号、换行分隔，前端按 20 项上限截断并提示 |
| 史低 | `GET lows?game=` | 三张指标卡（Steam 现价 CNY / 全店史低 USD / 当前全店最低 USD + 店名 + 折扣）+ `名字命中：${title_en}` |

两条交互约定：

- **懒加载**：打开页签只拉 ① Steam 特惠（`mountPlan()` 恒为 `['specials']`）。② 全店折扣流**不发请求**，只在原位给一句「全店折扣流按需加载，避免每次打开页签都打上游」+「加载全店折扣流」按钮，点了才拉（`deals` 要逐条补中文名，经代理 15–20s 串行，不该由「打开页面」承担）；查价 / 史低按提交触发。
- **错误态保留上次成功数据并标「已过期」**，同时给「重试」；`warnings` 收进折叠的「诊断信息（N）」，每条带「诊断：」前缀，底层英文串原样保留。

## 安装

### 方式 A：tgz（本机 web profile 当前装法）

```bash
cd /root/github/repos/dsh-plugin-steam-price
npm install --no-audit --no-fund && npm run build && npm pack
#   → dsh-plugin-steam-price-0.1.0.tgz（38.3 kB / 19 files）

mkdir -p /root/.dsh/dsh-config-manager/local-plugins
cp dsh-plugin-steam-price-0.1.0.tgz /root/.dsh/dsh-config-manager/local-plugins/

# 备份回滚点
cd /root/.dsh/profiles/web
cp -p package.json "package.json.bak-$(date +%Y%m%d_%H%M%S)"
cp -p pnpm-lock.yaml "pnpm-lock.yaml.bak-$(date +%Y%m%d_%H%M%S)"

# 装依赖（会同时把包名补进 dsh.profile.bundles）
dsh plugin --profile web add \
  /root/.dsh/dsh-config-manager/local-plugins/dsh-plugin-steam-price-0.1.0.tgz
```

装完 `/root/.dsh/profiles/web/package.json` 应有两处变化：

```jsonc
"dependencies": { "dsh-plugin-steam-price": "file:/root/.dsh/dsh-config-manager/local-plugins/dsh-plugin-steam-price-0.1.0.tgz" },
"dsh": { "profile": { "bundles": [ /* … */, "dsh-plugin-steam-price" ] } }
```

**`dsh.profile.bundles` 是插件被加载的唯一开关**：只有列进去，包自带的 `cordis.patch.yml` 才会并进 profile 树（`cordis.yml` 原文：tree = bundles → `cordis.patch.yml` → overlays）。`dsh plugin add` 的 reconcile 会自动追加；若手工装（自己写 `dependencies` + `pnpm install`），**必须手写这一行**，否则「装了但不生效」。

### 方式 B：link（开发期，改完源码只需重启宿主）

```bash
cd /root/.dsh/profiles/web
# 在 dependencies 里写 "dsh-plugin-steam-price": "link:/root/github/repos/dsh-plugin-steam-price"
# 在 dsh.profile.bundles 末尾追加 "dsh-plugin-steam-price"
pnpm install
cd /root/github/repos/dsh-plugin-steam-price && npm run build   # link 装的是本仓库，必须先 build 出 lib/
```

### 生效：必须重启 dsh web

bundle 列表与 `cordis.patch.yml` 只在宿主启动（profile 引导）时读取一次，运行中的宿主不会因为 `package.json` 变了就重新加载新 bundle。装完/升级后要重启宿主：

```bash
# 先停掉当前 dsh web（前台会话 Ctrl-C，或 kill <pid>），再起（= 本机当前进程的命令行）：
dsh --profile web --port 13080
# profile 只给一次：要么 --profile web，要么 DSH_PROFILE=web；两个都给会报
#   error: option '--profile <name>' argument 'web' is invalid. select a profile only once
```

> 重启会断开所有正在使用该 GUI 的页面（会话不丢，页面需刷新重连）。装完但没重启时的典型现象是：`node_modules` 里有包、`dsh --profile web --dump-config` 里已有 entry，但工具清单和左侧栏都没有它。

不经重启也能确认「装好了」，用离线 dump（最硬的装机证据，不占端口）：

```bash
dsh --profile web --dump-config | grep -A9 "id: dsh-plugin-steam-price"
# 应看到 entry + 七项 config 默认值
```

## 配置项

七项全部 `volatile()`（改配置即时生效，不用重载插件），写在 `/root/.dsh/profiles/web/cordis.patch.yml` 的 `dsh-plugin-steam-price` insert 块里；口径常量（`cc=cn` / `l=schinese` / 批量 20 / 批间 300ms / UA / 端点）写死在 `src/registry.ts`，**不进配置面**，避免双处口径。

| 配置 | 默认值 | 范围 | 说明 |
|---|---|---|---|
| `proxyUrl` | `http://127.0.0.1:7892` | 任意 URL，空串 = 直连 | 第一通道（mihomo）。走 `node:net/tls/https` 的 CONNECT 隧道实现（内置 fetch 无法按请求指定代理，加 ProxyAgent 会引入运行时依赖） |
| `useDirectFallback` | `true` | 布尔 | 代理失败后是否直连兜底。`false` = 只走代理，仅负向测试用 |
| `timeoutMs` | `20000` | 3000–60000 | 单请求超时 |
| `budgetMs` | `30000` | 5000–120000 | 单次工具调用总预算；耗尽即停，**已拿到的照常返回**，并在 `warnings` 里记 `budget_exhausted` |
| `defaultLimit` | `15` | 1–50 | 特惠榜/折扣流默认条数（页签 ② 显式传 20） |
| `defaultMinOff` | `0` | 0–100 | 折扣流默认最低折扣% |
| `defaultMinMc` | `0` | 0–100 | 折扣流默认最低 Metacritic 分；`>0` 时才作为上游参数 |

两个容量上限是**口径常量**，不可配：

- `GAMES_MAX = 20`：`steam_price` 单次最多 20 项，超过直接 `bad_input`（`参数不合法：games 最多 20 项，收到 N 项`），**不静默截断**；页签侧同样按 20 项截断并提示。
- 折扣流上游单页上限 60（`pageSize` 下限 60），Steam 特惠榜上游一次通常只给约 10 条。

### 预期耗时

`steam_deals` 是唯一「可能十几秒」的工具：先拉折扣流（1 次），再**逐条**补国区中文名（每个 appid 一次 `filters=basic`，间隔 120ms）——经 7892 代理实测 **15–20s 串行**，所以：

- 页签把它挪到切 tab 时才拉（懒加载），不吃「打开页面」的预算；
- 补名受 `budgetMs` 约束，预算耗尽就停并记 `name_lookup_budget_exhausted`，没补到名的行 `title_cn=''`（回落英文 `title`）并计入 `data.name_lookup_failed`，**不影响 `status`**；
- 先做店铺映射再补名，防止补名吃光预算后连店名都丢。

## 用法（5 个工具的中文用例）

| 说法 | 命中工具 | 期望 |
|---|---|---|
| 「黑神话悟空多少钱」 | `steam_price({games:['黑神话：悟空']})` | `status=ok`，`rows[0].final_cents` 为 CNY 分，`state` 为 `discount` / `free` / `no_price` |
| 「艾尔登法环和只狼哪个便宜」 | `steam_price({games:['艾尔登法环','只狼']})` | 两行按入参顺序，`text` 里一并给价 |
| 「现在 Steam 有什么特惠」 | `steam_specials({limit:10})` | `status=ok`，折扣降序；`no_data` 表示上游当前没有特惠数据 |
| 「Steam 折扣流，50% 以上、MC 70 分以上」 | `steam_deals({minOff:50,minMc:70,limit:10})` | 每行 `savings_percent>=50 && metacritic_score>=70`；`title_cn` 为中文名 |
| 「黑神话史低多少」 | `steam_lows({game:'黑神话：悟空'})` | 返回 Steam 现价（CNY）+ 全店史低（USD）；`data.steam_now` / `data.all_store_low_usd` 可为 `null` |
| 「帮我确认这个 appid 是哪个游戏」 | `steam_search({term:'1245620'})` | 走 `storesearch`；纯数字在 `steam_price` / `steam_lows` 里会直接当 appid，不搜索 |

失败路径也照信封读：`status=error` + `stage` 决定下一步（`bad_input` 改参数、`not_found` 换英文名、`upstream_error` 查代理、`timeout` 稍后重试）。

## 口径与免责

- **价格是快照。** 所有金额取自 `queried_at` 那一刻的上游响应，行情随时变；引用价格请带上查询时间。
- **两个币种不可相减。** Steam 现价固定国区 CNY（`cc=cn`，上游给的是「分」，展示用 `¥xx.xx`）；CheapShark 一律 USD。插件不做汇率换算、不给出「省了多少人民币」这类跨币种结论。
- **「全店史低」是 CheapShark 的全店口径**（30+ 正版店里的历史最低，取自 `/games?title=` 的 `cheapest`），**不是 Steam 平台史低**；「当前全店最低」带店名，方便判断该不该在 Steam 买。
- **`free` 是如实标注，不做归类猜测。** `price_overview` 缺失（免费游戏 / DLC 未定价 / 已下架 / 区域不可售）一律标 `free`，不区分、不编造价格。
- **名称不机翻。** `title_cn` 查不到就回落上游英文 `title`。
- **折扣为 0 不打 `-0%`**（R-19），信封 `text` 与页签一致。
- **非购买建议。** 只做只读查询与口径展示，不构成购买建议、不做比价推荐；也不写任何文件、不订阅、不定时轮询（零 `setInterval` / 零 `fs.write` / 零 localStorage）。

## 构建与验证

```bash
npm install --no-audit --no-fund
npm run build                 # 宿主 tsc → lib/；客户端 tsc → lib/client.js，再由 wrap-client.cjs 包成宿主 loader 格式
npm run smoke:routes          # ① 5 条 /api 路由都在，且每条 requestBody==='buffered'
npm run smoke:client          # ② loader id / inject=['slots'] / 两个 slot 注册声明 / mock SSR 渲染 → preview/index.html
npm run smoke                 # ③ 5 工具注册 + 真实只读探测（联网，见下）
```

`routes-shape` 守的关键一条：**每条路由（GET 也一样）必须显式声明 `requestBody: 'buffered'`**（理由见排障第二节）。

`client-ssr` 会把 5 种界面状态用 mock 数据渲染成 `preview/index.html`（已 gitignore），无需宿主与登录态即可看观感；加 `--no-preview` 只跑断言。

`smoke.mjs` 断言 S1–S10：工具名集合、`steam_search('艾尔登法环')`→1245620、`steam_price(['570'])`→`free`、部分命中回 `not_found`、`specials` 折扣降序、`deals` 过滤生效、`lows` 有史低字符串、`bad_input`、坏代理→`upstream_error` + `data=null`（`--negative` 跑负向）、`discount=0` 不出 `-0%`。**只断言结构与状态，不断言价格数字**（行情逐日变动）。

## 装机后验收（契约 §9.4）

| # | 动作 | 期望 | v0.1.0 状态 |
|---|---|---|---|
| V1 | `dsh --profile web --dump-config` → `grep -A9 "id: dsh-plugin-steam-price"` | 出现 entry，七项 config 为默认值 | ✅ 2026-11-28 实测通过（离线、无需重启） |
| V2 | 重启 `dsh web` 后看工具清单 | 5 个 `steam_*` 可见 | not-run（本次未重启宿主，见交付说明） |
| V3 | 问「现在 Steam 有什么特惠」 | 命中 `steam_specials` 且 `status=ok` | not-run（同上） |
| V4 | 左侧栏「Steam 特惠」，三块可切 | ①②有数据，查价/史低可查询 | not-run（同上） |
| V5 | 停代理重启 | 直连兜底仍 `status=ok` | not-run（同上） |
| V6 | `useDirectFallback:false` + 坏代理 | 三块都渲染 `读取失败：上游通道不可达（代理与直连都失败）` + 重试 | not-run（离线侧由 `smoke --negative` 与 `client-ssr` 的 `upstream` 用例覆盖） |
| V7 | 页签网络面板 | 只有 `/api/dsh-plugin-steam-price/*` 同源请求，无跨域直连上游 | not-run（首屏懒加载同样待真机确认） |

真机抓手（重启后 2 分钟可判）：

1. 页签 F12 → Network → 过滤 `dsh-plugin-steam-price`：**打开页签只应出现一条 `specials`，不应出现 `deals`**；点 ② 的「加载全店折扣流」后才出现 `deals`（经代理 15–20s 属正常）。
2. 三条同源请求都应 200；若 400 + 空 body → 回到排障第二节。
3. 断掉 7892 后刷新页签：数据仍出（直连兜底，`warnings` 里出现 `channel_fallback: proxy→direct`）。

## 故障排查

### 代理 7892 不通，三块全报「读取失败：上游通道不可达」

默认第一通道是 `http://127.0.0.1:7892`（mihomo）。失败会**自动回落直连**（`useDirectFallback: true`），回落成功时信封 `warnings` 带 `channel_fallback`，功能不受影响。

排查顺序：

1. `curl -x http://127.0.0.1:7892 -sS -o /dev/null -w '%{http_code}\n' 'https://store.steampowered.com/api/featuredcategories?cc=cn&l=schinese'`；不通先修代理。
2. 若代理与直连都不通 → `error` / `upstream_error`，`text` 里带最后一次错误（例：`channel_failed: proxy: connect ECONNREFUSED 127.0.0.1:9`）；`data=null`。
3. 若只想验证「代理真的被用上了」，把 `useDirectFallback` 设 `false` 再查一次：应稳定 `upstream_error`（`smoke --negative` 就是这条）。
4. 本机直连 Steam 曾出现短时不可达（`2026-11-28 18:02–18:11`），属网络侧波动，不是插件问题；换时间重试即可。

> 已知未覆盖：`https://` 形式的代理只做了实现、未实测（契约 §12.2 记 `not-run`）；该形式失败必须回落直连并记 `channel_fallback`，不会静默。

### 页签报「读取失败：Unexpected end of JSON input」

这是**宿主侧的空 body**，不是 JSON 解析器的错。链路：

1. 页签 `fetch('/api/dsh-plugin-steam-price/specials')`；
2. 宿主 `dsh-client-connection` 的 `bridge()` 依据路由的 `requestBody` 选分支：
   - `requestBody: 'buffered'` → 不带 body 组 Request，正常拿到响应；
   - 未声明（`undefined`）→ 落到 streaming 分支，用 `GET` + 流式 body 组 Request，直接抛 `TypeError: Request with GET/HEAD method cannot have body`；
3. 宿主回 `400` + **空 body**；
4. 客户端 `res.json()` 对空字符串抛 `Unexpected end of JSON input`。

所以**每条路由（GET 也一样）都必须显式声明 `requestBody: 'buffered'`**，`npm run smoke:routes` 就是这条守卫。排查顺序：先带宿主 cookie `curl` 打 `/api/dsh-plugin-steam-price/specials`——`400 + 空 body` 即本坑（改回 `buffered` 重新 build + 重启）；`404` 才是路由没注册（包没进 `dsh.profile.bundles` 或宿主没重启）。

### 宿主升级后 `npm install` 或 `npm run build` 失败

`devDependencies` 钉死宿主版本（`@deepseek-ai/dsh-tools` / `dsh-util-values` 为 `0.2.2-rc.5`、`cordis` 为 `4.1.0`），不照 tennis 的 `"*"` —— `"*"` 会从 registry 解析到 `0.0.1-rc.1`，类型直接错。**宿主升级后需要 bump 这三个 devDeps，再 `npm install && npm run build`**；`peerDependencies` 仍是 `"*"`，所以运行期不挑宿主小版本。`engines.dsh` 声明 `>=0.2.2-0 <0.3.0`，超出范围宿主会拒绝安装/激活。

### warnings 里的「诊断：」是什么

`warnings` 是**降级说明**，正常时为空数组。页签把它们收进折叠的「诊断信息（N）」，每条带「诊断：」前缀，底层英文串原样保留 —— 这些串是排障线索，不要当正文读：

| 串 | 含义 |
|---|---|
| `channel_fallback: proxy→direct` | 代理失败，已回落直连（功能正常） |
| `channel_failed: …` | 某条通道的失败原因（一般与上一条并存） |
| `budget_exhausted` | 单次调用总预算耗尽，后续批次/请求被截断 |
| `name_lookup_budget_exhausted` | 折扣流补中文名时预算耗尽，部分行 `title_cn` 为空 |
| `cheapshark_unavailable` | CheapShark 侧不可用（史低/折扣流缺列，Steam 现价照常） |
| `stores_unavailable` | 店铺名录拿不到，折扣流缺店名 |
| `resolve_failed: N` / `dedupe: N` / `truncated: a→b` / `limit_clamped` | 未解析条数 / 去重条数 / 上游或上限截断 / 参数越界被收回 |
| `cheapshark_title_fallback: <title_en>` | 史低按英文名没精确命中，回落到了别的条目（核对用） |

`steam_deals` 的 `data.name_lookup_failed` 是「没补到中文名的条数」（数据字段，不在 `warnings` 里）。

## 关键约束

- **只读**：5 个工具 + 5 条路由全是 GET/POST 查询，不写文件、不建数据目录、不订阅、不定时轮询。
- **单一出网点**：`fetch`/`net`/`tls` 只出现在 `src/http.ts`；口径常量只在 `src/registry.ts`；参数校验与 `text` 渲染只在 `src/service.ts`（工具与路由共用，保证文案逐字一致）。
- **零第三方运行时依赖**：宿主只提供 `@deepseek-ai/dsh-tools`（peer）。
- **上游端点全集固定**（E1–E8）：CheapShark 的 `/games/lookup` 与按 id 查询已废弃，禁用。
- **改口径 = 改两处同一会话完成**：`src/registry.ts`（或 service 内被标记行）+ `docs/steam-price-contract.md` §3，并在本文件「变更记录」记一行。

## 回滚

```bash
# 1) 从 profile 摘掉依赖
dsh plugin --profile web remove dsh-plugin-steam-price

# 2) 用备份覆盖回来（去掉残留 bundles 条目与 pnpm 改写）
cd /root/.dsh/profiles/web
cp "$(ls -t package.json.bak-* | head -1)" package.json
cp "$(ls -t pnpm-lock.yaml.bak-* | head -1)" pnpm-lock.yaml

# 3) 清掉本地 tgz，重启宿主后复核（不再出现 steam entry 即回滚成功）
rm -f /root/.dsh/dsh-config-manager/local-plugins/dsh-plugin-steam-price-0.1.0.tgz
dsh --profile web --dump-config | grep dsh-plugin-steam-price
```

## 变更记录

| 日期 | 变更 | 原因 / 证据 |
|---|---|---|
| 2026-11-28 | v0.1.0 首版：5 工具 + 页签 + 5 条同源路由 | 由 Hermes `steam-price` skill（301 行纯 stdlib Python）按契约 `docs/steam-price-contract.md` 重写；离线校验 4 条全绿，装进 web profile（V1 通过） |
