# dsh-plugin-steam-price 评审报告（T5）

| 项 | 值 |
|---|---|
| 任务 | t5 [T5] 评审：契约一致性、工程形态与可维护性裁决 |
| 评审者 | `reviewer`（未参与任何实现；本轮只在 `/tmp` 写临时脚本，仓库内只新增本文件） |
| 评审日期 | 2026-11-28 18:22–18:52（`Asia/Shanghai`） |
| 评审对象 | `/root/github/repos/dsh-plugin-steam-price`（仓库 HEAD `c912176` + 未提交的 `src/ scripts/ package.json cordis.patch.yml tsconfig* wrap-client.cjs`、`docs/steam-price-contract.md`（878 行，含 §12.1–§12.5）、`docs/verify-report.md`） |
| 判据 | `docs/steam-price-contract.md` v1.1 正文 + **§12 / §12.1 / §12.2 / §12.3 / §12.4 / §12.5**（与正文冲突以 §12 为准）；house 样板 `dsh-plugin-tennis`、`dsh-plugin-zhihu`；队长 18:2x 的补充裁决（F-1…F-5 按 §12.5 判，不当 needs_fix） |
| 总体结论 | **needs_fix**（不 reject：无口径走样、无越界出网、无密钥/无 Python/无绝对路径；7 条必修全部落在页签展示层与文档措辞，阻塞性为 0） |
| Blocker | **0** |
| 必修 | 7 条：3 medium（均在页签取数/文案层）+ 4 low（展示细节、文档） |

> 纪律声明：**拿不到的一律记 `not-run`**（§7）；**价格数字不做断言**；对我复算过的项写命令与退出码；**不确定的不放行**，宁可判 needs_fix 也不写「看起来没问题」。

---

## 0. 结论摘要

1. **宿主侧（工具 + 路由 + 通道）可以放行 T6**：`npm run build` / `routes-shape` / `client-ssr` / `smoke`（102 ✓ / 0 ✗）/ `smoke --negative` 全 rc=0；我用**自建 13 条真实 `Request`** 独立复算了「路由恒 200 + 信封」这条硬约束（§12 D-4），13/13 通过，其中包括 5 条失败场景。
2. **口径无走样**：`cc=cn`／`l=schinese`／批量 20／`filters=basic` 仅单 appid／CheapShark 自定义 UA／史低走 `/games?title=` 的 `cheapest`／免费与下架不猜——逐条对得上 §3（细节见 §2.2、§6）。
3. **页签层有 3 条 must-fix**，都在「信封 → 人」的最后一跳：
   - **R-19 没修彻底**：`src/client.tsx:512` 滑杆标签与 `:134` 的 `discountText()` 仍能打出字面量 `-0%`（我已渲染复现出 2 处）；§12 D-6c 要求的「用户可见文本一律不得出现 `-0%`」在页签侧未闭合；
   - **`not_found` 文案丢查询词**：`useReq` 的 `run` 以 `useCallback(..., [])` 捕获**首帧**的 `notFound` 工厂，而工厂闭包引用首帧的 `priceDraft`/`lowsDraft`（都是 `''`），于是 §8.3 定稿的 `未找到：${query}…` 实际渲染成 `未找到：（…）`；
   - **error 信封的 `data` 被丢弃**：`client.tsx:225-227` 只保留上一份成功 `env`，§5.2 明确要回传的 `not_found` 行在页签里永远看不到，表下汇总也因此拿不到查询词。
4. **两条 low 属展示口径**：史低卡用上游 `final_formatted`（`¥ 298.00`，含空格）而非 R-18 要求的 `fmtYuan`（`¥298.00`），同一页出现两种金额写法；①/② 两个表格的列序与列集和 §8.2「列序固定」不一致。
5. **文档 3 处未闭合**（含 captain 刚追加的 F-1 例外句本身写错 `status`），不影响代码，但会让下一个读者按错的口径改实现。
6. verifier 的 5 条非阻塞问题**已按 §12.5 合理吸收**（F-2 判 schema 优先、F-3 保留防御分支）：唯一的缺口是 §12.5 声称「记进 §12.2」「§9.2 改为不可构造」这两处落点**实际没落**（见 F-6）。

---

## 1. 评审方法与独立证据

### 1.1 我实际跑过的命令（可逐条重跑）

| # | 命令 | 退出码 / 观测 | 用途 |
|---|---|---|---|
| 1 | `npm run build` | **rc=0**，`Successfully wrapped lib/client.js` | 确认被评审的 `src` 能产出可加载的 `lib`（评审前 `lib` 与 `src` 一致） |
| 2 | `node scripts/routes-shape.mjs` | **rc=0**；5/5 路由 `requestBody=buffered`，`injected=[["connection"]]`，effect dispose ✓ | 检查点 4（缺一条即 blocker，实测不缺） |
| 3 | `node scripts/client-ssr.mjs` | **rc=0**（全部通过，预览写入 `preview/index.html`） | 检查点 6 的离线渲染链 + U-1/U-4/U-5 |
| 4 | `node scripts/smoke.mjs` | **rc=0**；**102 ✓ / 0 ✗**（S1–S10） | 检查点 1/5 的真实只读探测 |
| 5 | `node scripts/smoke.mjs --negative` | **rc=0**；5 ✓（`stage=upstream_error`，`warnings` 只有 `channel_failed: proxy: …`） | 检查点 5 的失败面 |
| 6 | `/tmp/rv-routes.mjs`（我自建） | 5 条路由声明 + **13 条真实 `Request` 全部 HTTP 200 + 9 字段信封** | 独立复算 §12 D-4（不复用 verifier 的临时脚本） |
| 7 | `/tmp/rv-lows.mjs`（我自建，实网） | `steam_now = {"final_formatted":"¥ 298.00","text":"¥298.00",…}`；`deals` top20 `savings_percent` 全 > 90 | 复算 R-18 展示口径 / R-19 风险面 |
| 8 | `/tmp/rv-client.mjs`（我自建） | `discountText(0.4) === "-0%"`；`discountText(0.5)==="-1%"` | R-19 专项（页签侧） |
| 9 | `/tmp/rv-zero.mjs`（我自建，`renderToStaticMarkup`） | `minOff=0` + `savings_percent=0.4` 时渲染结果出现 **2 处字面量 `-0%`**（滑杆标签、② 的折扣列） | R-19 专项的可执行反证 |
| 10 | `git status --porcelain` / `git log` | 仅 `docs/steam-price-contract.md` 为 `M`，其余未提交；无 `README.md` | 交付面盘点（README/tgz 归 T6） |
| 11 | 脚本比对 `cordis.patch.yml` × 契约 §6.2 代码块 | **逐字节相同**（14 行） | 检查点 7 |
| 12 | grep 四面：`fetch(` / `python|.hermes|/root/|/tmp/` / `setInterval|cron|writeFile|fs\.|localStorage|playwright|games/lookup|games?id=` / `process.env|api_key|secret|token|cookie|password` | `fetch(` 只出现在 `src/http.ts:246`（宿主侧）与 `src/client.tsx:183,188`（**相对路径同源**，符合 V7）；其余三面 **零命中**；`console.warn` 仅 `src/routes.ts:92`，与 `tennis/src/routes.ts:144` 逐字同构 | 检查点 3/5 |
| 13 | `grep -rn ": any\|as any\|<any>\|ts-ignore\|ts-expect-error" src/` | 无命中（只有 1 条 `eslint-disable-next-line react-hooks/exhaustive-deps`，`client.tsx:749`） | 可维护性 |

### 1.2 我没有做（不得读成通过）

- **真机装进 web profile（V1–V7）**：归 T6；本轮不重启 `dsh web`。
- **`https://` 形式代理**：按 §12.2 不硬测。
- **宿主侧取消（`exec.signal` 真取消）**：仅静态确认传递链（`tools.ts:40` → `service` → `http.ts:238,273`）。
- **多批分支（>20 appid）**：按 §12.5 F-3 只做**静态复核**（结论见 §6.3），不构造用例。
- **价格/折扣数字的正确性**：只断言结构与状态。

---

## 2. 十个检查点逐条结论

### 2.1 检查点 1｜5 工具名/入参/出参/三态、stage 全集、中文路由 —— **pass**

| 项 | 证据 |
|---|---|
| 工具名恰 5 个 | `tools.ts:50,65,84,98,114`；`smoke` S1「恰好 5 个 steam_* 工具」✓ |
| 入参与 §5 表一致 | `search{term,limit}` / `price{games}` / `specials{limit}` / `deals{limit,minOff,minMc}` / `lows{game}`；`smoke` S1 逐工具比对参数面 ✓ |
| 出参 8 字段 + `data:json` | `tools.ts:17-34`；`smoke` S1 断言 `data` 无子属性、其余 8 字段 required ✓ |
| `stage` 未越出 §2.1 | `types.ts:9` 与 §2.1 完全一致；`smoke:54` 与 verifier 的 `envOk` 双向断言 |
| 三态语义 | `ok` / `no_data` / `error`；`ok === (status !== 'error')`（与 §2 表格一致，见 F-6 的注释笔误） |
| description 路由中文 | 5 条 description 均为**契约正文逐字前缀**（我逐字符比对：common prefix 155/249/197/221/257 字符 = 契约全句），尾部追加契约自己的「何时触发」原句（`触发：…`）。这是**有意识的增强**，使中文提问（「现在 Steam 有什么特惠」「XX 史低多少」）能命中；不算偏离，建议保留 |

唯一需要知会的偏差点在 `steam_price` 的 `rows[].state`：`error` 行（`success=false`、解析阶段通道失败）由实现自定 note 文案（`service.ts:409,422`），§5.2 只定义了 `note` 三态；属 §12.1 覆盖范围，判 pass。

### 2.2 检查点 2｜口径无走样 —— **pass**

逐条抽查（全部有运行或源码证据，详见 §6）：

| 口径 | 落点 | 我的复核 |
|---|---|---|
| R-01 `cc=cn` → CNY | `registry.ts:6`；`service.ts:193,202,298` | 实网 `smoke` S2 `currency==='CNY'` ✓ |
| R-02 `l=schinese` | `registry.ts:8,41,45,47` | E1/E3/E4 均带；E2 **不带**（R-05）✓ |
| R-05 价格请求无 `l` | `registry.ts:43` | 静态 ✓ |
| R-10/R-11 批量 20 + 批间 300ms | `registry.ts:10,12`；`service.ts:401-414` | 静态复核通过（§6.3）；构造不可达按 §12.5 记 not-run |
| R-13/R-14 `filters=basic` 仅单 appid | `registry.ts:45`（`appids: String(appid)`） | 代码无批量分支 ✓ |
| R-16/R-15 免费与 `success=false` 不猜 | `service.ts:196-218` | `smoke` S3（570 → free、金额全 null）✓ |
| R-19 折扣 0 不打标（宿主侧） | `registry.ts:80-82`；6 处调用 `service.ts:445,480,562,664,690,696` | 无裸拼 ``-${…}%``；`smoke` S10 ✓；**页签侧不闭合 → F-1** |
| R-21 折扣降序稳定 | `service.ts:472-476` | `smoke` S5 降序 ✓ |
| R-27 CheapShark UA | `registry.ts:18`；`http.ts:233` | 实网通过（smoke 全绿说明 UA 未被拒）✓ |
| R-28/R-29 pageSize、metacritic | `registry.ts:49-55` | `pageSize=max(limit*5,60)`；`minMc>0` 才附加 ✓ |
| R-30/R-31 客户端过滤、如实回报 | `service.ts:508-512,547-555` | `fetched`/`filtered_out` 齐全 ✓ |
| R-33/R-34/R-35 史低与当前最低 | `registry.ts:57,61`；`service.ts:603-647` | 实网 `smoke` S7 + 我 `/tmp/rv-lows.mjs` ✓ |
| R-36 禁用 `/games/lookup`、`/games?id=` | 端点全集 `registry.ts:39-62` 无二者 | grep 零命中 ✓ |
| N-05/N-06 无别名表、不换算汇率 | `service.ts` 无映射表；`client.tsx:110` 脚注明示「不做汇率换算」 | grep ✓ |

### 2.3 检查点 3｜分层 —— **pass**

- `fetch(` 仅 `src/http.ts:246`（宿主侧唯一出网点）；`src/client.tsx:183,188` 是**相对路径**同源请求（`API='/api/dsh-plugin-steam-price'`，`client.tsx:91`），不是上游直连，符合 §7.2/V7。
- `tools.ts` 只声明 schema + 转发（`tools.ts:47-126`，无 `bad_input`/`fmtYuan`/文案拼装）；`routes.ts` 只解析 query/body 后调 `service`（`routes.ts:44-79`）——§12 D-3 的例外被正确执行，**没有第二套逻辑**。
- `smoke:190-199` 用「同一入参分别经 service 与工具」比 `status+stage+text`，4/4 逐字相同 ✓。

### 2.4 检查点 4｜`requestBody:'buffered'` + 恒 200 —— **pass**

- 5/5 齐全：`routes.ts:43,49,59,68,77`；`routes-shape.mjs` rc=0。
- 恒 200 由我独立复算（`/tmp/rv-routes.mjs`）：13/13 条 `HTTP 200` + `application/json; charset=utf-8` + 9 字段信封，含
  `/search`（缺 `term`）、`/search?limit=abc`、`/deals?limit=2.5`、`/lows`（缺 `game`）、`POST /price`（body `{}` / 非 JSON / `games:'x'`）、`/lows?game=<81 字符>` → 全部 `status=error` + `stage=bad_input`；`/specials?limit=0|99` 走到上游后 `upstream_error`，仍 200 + 信封。
- 页签侧按页面口径判成败（`client.tsx:225`）而非 `res.ok` ✓（D-4 双向满足）。

### 2.5 检查点 5｜硬边界与有界重试 —— **pass**

- 无 `python` / `.hermes` / 本机绝对路径 / 密钥字面量（grep 零命中）；配置面 7 项无 secret（`config.ts:6-21`）。
- 无 `setInterval`/`cron`/`fs.*`/`localStorage`/`playwright`；`setTimeout` 仅 `http.ts:192`（隧道超时）、`:293`（sleep）——不是常驻定时器（N-01）。
- 重试有界：`http.ts:236-276` 单循环、每 URL ≤2 次、同通道不重试、无退避（R-41）；取消信号贯穿（`:238,273`）。

### 2.6 检查点 6｜页签 —— **部分通过，3 条 must-fix + 2 条 low**

| 子项 | 结论 | 证据 |
|---|---|---|
| 只 `inject=['slots']` | ✅ | `client.tsx:11`；`client-ssr` 断言 `eq(mod.inject,['slots'])` |
| 两个 slot（`sidebar.panellist` id/order:45 + `main` key） | ✅ | `client.tsx:835-842`；`client-ssr` 断言 id/order/label 为函数、`main.key` 一致、注册次数恰 2、`apply` 返回 dispose |
| 零第三方运行时依赖 | ✅ | `package.json` 无 `dependencies`；`client.tsx` 只 `import … from 'react'` |
| 只用 `--dsw-alias-*` token | ✅（与样板同构） | `client.tsx:241-249,274-278,305,317`，写法与 `tennis/src/client.tsx:224-231` 逐条对应（`var(token, 兜底值)`） |
| 空态/错误态齐全、错误态保留旧数据标「已过期」 | ✅ | `client.tsx:364-384`（StatusLine）+ T 常量表 `:99-111`；`client-ssr` 的 `specialsStale` 断言「已过期」+「重试」+旧数据仍在 |
| U-1 client-ssr 不再借别仓库 | ✅ | `client-ssr.mjs:12-19` 只解析本仓库 `node_modules`，缺失 `exit 2`；`package.json` devDeps 有 `react-dom ^19.2.0`；我 rc=0 复跑 |
| U-5 挂载只拉 specials | ✅（间接，按 §12.4 判） | `client.tsx:699-701` `mountPlan()` 恒 `['specials']`；`:743-750` 挂载 effect 只遍历它；`deals` 首次拉取被 `dealsOn`/`onDealsOpen`（`:792`）闸住；`client-ssr:154` 断言 `eq(mountPlan(),['specials'])` + 未触发态不渲染折扣流内容 |
| U-4 搜索空文案不常驻 | ✅ | 常驻只留 `不知道 appid？按名字搜一下：`（`:608`）；`T.searchEmpty` 仅在 `search.env.status==='no_data'`（`:627-629`）出现；`client-ssr:158-159` 断言 |
| **R-19 彻底性** | ❌ | 见 F-1（2 处字面 `-0%`，已渲染复现） |
| **`not_found` 定稿文案** | ❌ | 见 F-2（查询词丢失） |
| **error 路径的 `data.rows`** | ❌ | 见 F-3（§5.2 的 `not_found` 行不展示） |
| **R-18 展示层 `fmtYuan`** | ❌ | 见 F-4 |
| **§8.2 列序/列集** | ❌ | 见 F-5 |

### 2.7 检查点 7｜包元数据与 D-2 —— **pass**

- `package.json:22-40`：`engines.dsh=">=0.2.2-0 <0.3.0"`、`node>=22.19.0`；`dsh.capabilities=["tools:register","network:egress"]`（不申请 `fs:*`）；`dsh.bundle.patch="./cordis.patch.yml"`；`dsh.client={platform:'web',inject:['slots']}`；`exports` 同时给 `"."`→`lib/index.js` 与 `"./client"`→`lib/client.js`；`files=["lib","cordis.patch.yml"]`——照 §6.2 与样板。
- `cordis.patch.yml` 与 §6.2 模板**逐字节相同**（我脚本比对，14 行）。
- D-2：devDeps 钉 `@deepseek-ai/dsh-tools 0.2.2-rc.5` / `dsh-util-values 0.2.2-rc.5` / `cordis 4.1.0` / `schemastery 3.19.0`，`peerDependencies` 仍 `"*"`；`npm run build` rc=0 证明钉的版本可用；这几个包不进 `files`，不影响 tgz 运行时。
- 「能被 profile bundles 收录」：包名 = patch 里的 `id: dsh-plugin-steam-price`，`bundle.patch` 指向存在文件，tar 会带 `lib/`。**真收录属 V1，归 T6（not-run）**。
- 仓库缺 `README.md`（§9.1 布局项）：**不判 needs_fix**——属 T6「tgz + 装进 web profile + README」交付范围。

### 2.8 检查点 8｜R-19 专项 —— **needs_fix**

- 宿主侧（t7 的 6 处）：全部改走 `discountTag()`，无裸拼；`grep -n '\-${.*discount'` 零命中；`discountTag(0)===''`、`discountTag(12)===' -12%'` ✓。
- **页签侧 2 处漏网**（F-1），我已用真实渲染复现：
  ```
  …an class="sp-num">-0%</span></l        ← client.tsx:512 滑杆标签（minOff 拖到 0）
  …s="sp-cut sp-num">-0%</td><td c       ← client.tsx:531 + :134（savings_percent=0.4）
  ```
- 断言缺口：`smoke` S10 只覆盖工具信封；`client-ssr` 只对 `priceOk` 断言 `lacks(…,'-0%')`（`:166`），**没有**覆盖滑杆标签与 deals 列，所以 CI 绿也发现不了。

### 2.9 检查点 9｜自拟 UI 文案清单 —— 见 §4（13 条，10 条一致、3 条需处理/知会）

### 2.10 检查点 10｜verifier 问题吸收 —— **pass（含 1 条文档落点缺失，见 F-6）**

| 项 | §12.5 裁决 | 我的复核 |
|---|---|---|
| F-1 §2 例外句 | 补文档，实现不改 | 已补（`:91`），但**句子写错**：说「status 仍为 'ok'」，而实现 `service.ts:431-435` 是 `error`+`not_found`（与 §5.2 一致）→ **F-6** |
| F-2 非整数 | 判 schema 优先 | `tools.ts:55,88,102,104` 确为 `type:'integer'`；路由路径 `service.ts:151-157` 正常回 `bad_input`（我 `/tmp/rv-routes.mjs` 复算 `limit=2.5` → `参数不合法：limit 必须是整数`）。**不判缺陷** |
| F-3 多批分支 | 保留、T5 静态复核 | 静态复核**通过**（§6.3）；不可构造 → §7 not-run |
| F-4 回落不记原因 | 后续项 | 与 `smoke --negative` 观测一致（`warnings` 只 1 条 `channel_failed: proxy: …`）；§12.2 **没落这一行** → F-6 |
| F-5 §4 片段 UA | 已改 | `:226` 已是 `USER_AGENT` ✓ |

`verify-report.md` §8 的 not-run 表（https 代理 / 真机 / 取消 / 价格数字 / 页签真机 / 多批）**没有被写成通过**，符合 §12.2 纪律。

---

## 3. 必修清单（到 文件:行 + 修法）

### F-1（medium）页签仍能打出字面量 `-0%`，R-19 / §12 D-6c 未彻底

- **位置**：
  - `src/client.tsx:512`：`<span className="sp-num">-{props.minOff}%</span>` —— 滑杆 `min={0}`（`:511`），拖到 0 即显示 `-0%`；
  - `src/client.tsx:134-136`：``return percent > 0 ? `-${Math.round(percent)}%` : ''`` —— 守卫用未取整的 `percent`，`0 < percent < 0.5` 时输出 `-0%`；调用点 `:531` 传入的是 `d.savings_percent`（`service.ts:282` 为 `Number(savings.toFixed(1))`，**允许 1 位小数**）。
- **证据**：`/tmp/rv-client.mjs` → `discountText(0.4) === "-0%"`；`/tmp/rv-zero.mjs`（`renderToStaticMarkup`，`minOff=0` + `savings_percent=0.4`）→ 渲染结果 **2 处** `-0%`。
- **修法**：
  1. `:134-136` 改为先取整再判：``const n = Math.round(percent); return n > 0 ? `-${n}%` : ''``（与 `registry.discountTag` 的语义对齐；顺带把 `discountText(95.02)` 的 `-95%` 行为保持不变）。
  2. `:512` 改为 ```{props.minOff > 0 ? `-${props.minOff}%` : '不限'}```，或复用修好的 `discountText(props.minOff)` 并在空串时回落 `不限`。
  3. `scripts/client-ssr.mjs` 补两条断言：`minOff=0` 的渲染结果 `lacks(…,'-0%')`；`savings_percent=0.4` 的 deals 行 `lacks(…,'-0%')`（现有 `:166` 只覆盖 price）。
- **备注**：宿主侧 `registry.discountTag(0.4)` 会输出 `-0.4%`（`:80-82`，不是字面 `-0%`）；上游 `discount_percent` 现为整数，暂不可达，但同一处建议一并取整，避免上游给小数时打出带小数的折扣。

### F-2（medium）`not_found` 定稿文案丢失查询词（`useReq` 捕获首帧工厂）

- **位置**：`src/client.tsx:211-233`（`useReq` 内 `const run = useCallback(async (fn) => { … notFound() … }, [])`，`:233` 依赖数组为空，`notFound` 被固定在**首帧**）；调用点 `:707`（`() => T.priceMiss(parseGames(priceDraft).games.join('、'))`）与 `:709`（`() => T.lowsMiss(lowsDraft.trim())`），而 `priceDraft`/`lowsDraft` 初值是 `''`（`:712,715`）。
- **后果**：§8.3 定稿 `未找到：${query}（可换英文关键词重试）` / `未找到该游戏：${query}（可换英文名重试）` 实际渲染成 `未找到：（…）`、`未找到该游戏：（…）`；§12.3 U-2 的「双层文案」因此只剩一层空壳。
- **证据**：React 闭包语义静态可判（`useCallback([])` 不会重建）；`client-ssr.mjs:125,163` 的用例是**直接构造 `Req.err` 字符串**，绕过了 `useReq`，所以离线链绿也测不出来（这也是本项的断言缺口）。
- **修法**（最小改动，且可离线断言）：把「文案工厂」从 hook 参数挪到**调用时**参数——
  ```ts
  // :218
  const run = useCallback(async (fn: () => Promise<Envelope<T>>, notice?: () => string) => {
    …
    const text = next.stage === 'not_found' && notice !== undefined ? notice() : errorNotice(next)
  }, [])
  ```
  调用点传当前渲染的闭包：`priceReq.run(() => postEnvelope(...), () => T.priceMiss(parseGames(priceDraft).games.join('、')))`、`lowsReq.run(fn, () => T.lowsMiss(lowsDraft.trim()))`。或者用 `const notFoundRef = useRef(notFound); notFoundRef.current = notFound` 并在 `run` 里读 `notFoundRef.current`。
  验证：`client-ssr.mjs` 加一条「`T.priceMiss` 由调用点注入」的结构断言（或把文案工厂抽成 `export function notFoundNotice(stage, query)` 单测）。

### F-3（medium）error 信封的 `data` 被丢弃，§5.2 的 `not_found` 行在页签永不展示

- **位置**：`src/client.tsx:225-227`（`next.status === 'error'` 时 `setState` 只保留 `p.env`）；渲染侧 `:416-418`（`priceRows` 只来自 `price.env?.data?.rows`）与 `:600-604`（表下汇总的 `priceMiss`）。
- **后果**：`steam_price` 全部未命中时服务端按 §5.2/§12 D-6a 回 `status=error` + `data.rows=[…not_found…]`（`service.ts:431-435`），但页签把 `data` 丢了 → ① 表下汇总 `priceMiss` 永远为空、`T.priceMiss('')` 出空查询词；② §8.2「未找到行置底并在表下汇总」在**全未命中**这一支不成立。
- **修法**：`Req<T>` 增加 `errEnv: Envelope<T> | null`（`:198-206`），错误分支写 `{ env: p.env, errEnv: next, … }`；`SteamView` 里 `const priceRows = (price.env ?? price.errEnv)?.data?.rows ?? []`（其余块不受影响），并让 `priceMiss` 从这份 rows 取查询词。这样既保留「错误态保留上次成功数据并标已过期」（§8.3 约束 3），又恢复 §5.2 的 `not_found` 行。

### F-4（low）史低卡用 `final_formatted` 而非 `fmtYuan`（R-18 展示层口径），且声明了服务端不返回的字段

- **位置**：`src/client.tsx:661`（`steamNow.final_formatted ?? '未定价'`）；类型 `src/client.tsx:68-75` 声明了 `initial_text?` / `final_text?`，而 `service.ts:657-665` 只回 `state/currency/initial_cents/final_cents/final_formatted/discount_percent/text`——**这两个字段永远不存在**。
- **证据**：实网 `/tmp/rv-lows.mjs` → `final_formatted = "¥ 298.00"`（**含空格**），`text = "¥298.00"`；`client-ssr.mjs:161` 之所以过，是因为 mock 里直接写了 `final_formatted:'¥ 69.75'`，把偏差写进了测试基线。同一页的 ① 表用的是 `original_text/final_text = fmtYuan`（`¥298.00`），于是页内出现两种金额写法。
- **修法**：`LowsSteamNow` 补 `final_cents: number | null`（服务端已有），卡片改用本地 `yuan(cents)`（与 `registry.fmtYuan` 同式），并删掉幻影字段 `initial_text/final_text`；`client-ssr.mjs` 的 `lows` mock 改成只给真实字段（`final_cents: 6975`），断言 `¥6975/100` 的格式化结果。

### F-5（low）①/② 表格列序与列集和 §8.2「列序固定」不一致

- **位置**：`src/client.tsx:466-471`（① 表头实为 **折扣 / 缩略图 / 名称 / 原价 / 现价 / appid**，§8.2 为 **折扣 / 原价 / 现价 / appid / 名称 / 缩略图**；`tbody` 同序 `:475-484`）；`src/client.tsx:526`（② 在 MC 与名称之间多出「店铺」列，§8.2 的列集为 折扣/现价/原价/好评率/MC/名称/appid）。
- **判据**：§8.2「列表字段（列序固定）」是明文约束，§12 未对此裁决。
- **修法**（二选一，不许两处不一致）：① 按 §8.2 重排 ① 的 `<th>/<td>` 并删掉 ② 的「店铺」列（店铺信息可移到 `title` 的 `title=` 提示里）；② 由队长在 §12 追加一条裁决把 §8.2 的列序列/列集改成实现现状。**改契约不改实现或反之，都必须留一条裁决记录。**

### F-6（low，文档）契约 3 处未闭合，其中 1 处会把后来者带偏

- **位置与修法**：
  1. `docs/steam-price-contract.md:91`（§12.5 F-1 新加的例外句）写「**status 仍为 'ok'**」——与 §5.2（全部未命中 → `error`+`not_found`）和实现（`service.ts:431-435`）都矛盾。改为：「唯一例外见 §2.2 与 §5.2：`steam_price` 全部未命中时 `status='error'`、`stage='not_found'`，`data` 仍携带 `rows`（全为 `not_found` 行）」。
  2. `docs/steam-price-contract.md:79` 的 `ok: boolean // status === 'ok'` 与同表第 66 行（`no_data` → `ok=true`）矛盾；实现按表格（`service.ts:110`）。改为 `// status !== 'error'`。
  3. `docs/steam-price-contract.md:874-875`（§12.5 F-3/F-4）声称「§9.2 的『>20 分批』改为不可构造项」「记进 §12.2 后续清单」，但 §12.2（`:838-845`）**没有这两行**。补两行：`多批分支（>20 appid） | not-run（不可构造，GAMES_MAX=BATCH=20；静态复核通过，见 review.md §6.3）`、`warnings 补 channel_failed: proxy | 后续项（T6 之后）`。

### F-7（low，可豁免）② 把 `warnings` 原样渲染进可见区（含英文底层错误）

- **位置**：`src/client.tsx:492,548,605,684`（`⚠ {w}`）。
- **问题**：`warnings` 里可能是 `channel_failed: proxy: connect ECONNREFUSED 127.0.0.1:9`、`truncated: 10→3` 这类半英文串，与 §8.3 面向人的中文语气不齐（§4.2 约束 3 只约束 `text`，不约束页签，故不算违规）。
- **修法**：加中文前缀（如 `诊断：`）并默认折叠；**或**由队长在 §12 书面豁免（写明「warnings 原样展示属诊断口，保留」）。二者任一即可。

---

## 4. §12.3 U-3：engineer-ui 自拟文案逐条判定

判定口径：与 §8.3 的**语气**（面向人的中文、陈述句、不夹英文底层错误、不打 `-0%`）是否一致；§8.3 定稿 12 条**不得改**（逐条核对：`client.tsx:99-111` 的 `T` 表与 §8.3 表逐字相同，含脚注）。

| # | 自拟文案 | 位置 | 判定 |
|---|---|---|---|
| 1 | 副标题「国区现价 · 全店史低」、标题「Steam 特惠」、右上「数据时间 HH:mm」「刷新」 | `:434-439` | **一致**（§8.2 定稿项，逐字） |
| 2 | 面板角标「国区 CNY · 折扣降序」「CheapShark USD · Steam 店 · 折扣降序」「Steam 国区现价 CNY · 单次最多 20 项」「Steam 国区现价 vs CheapShark 全店史低」 | `:454,497,559,638` | **一致**：信息性标签，口径与 R-46 同向；第 4 条与脚注信息重复但不冲突（可留） |
| 3 | 「查询于 YYYY-MM-DD HH:mm（快照，非实时）」 | `:387` | **一致**（U-3 已采纳；落实 R-44） |
| 4 | 「仅显示前 N 条（上游共 M 条）」 | `:424` | **一致**（U-3 已采纳；落实 R-31 的如实回报） |
| 5 | 「N 条」（② 面板头条数） | `:498` | **一致**（中性计数） |
| 6 | 「全店折扣流按需加载，避免每次打开页签都打上游」+「加载全店折扣流」 | `:502-505` | **一致**（说明性；§12.4 t8 已知） |
| 7 | 「最低折扣」「最低 MC」+ 值 `-{minOff}%` / `{minMc}` | `:510-517` | 文案一致；**值有 `-0%` 缺陷** → F-1 |
| 8 | 「未定价」「免费」「—」「未知」「未取到」 | `:586-587,661,672` | **一致**（U-3 已采纳；避免伪造价格） |
| 9 | 「已按 20 项上限截断（共输入 N 项）」 | `:763` | **一致**（U-3 已采纳；§8.2 要求「截断并提示」） |
| 10 | 「不知道 appid？按名字搜一下：」/ placeholder「游戏名（中/英文）」 | `:608,612` | **一致**（U-4 定稿的中性句；「没搜到…」已归位到 `no_data`） |
| 11 | 史低三卡标题「Steam 现价（国区 · CNY）」「全店史低（CheapShark · USD）」「当前全店最低（USD）」+ 副注「国区当前售价」「国区当前折扣价」「历史最低成交价」「CheapShark 无记录」 | `:659-673` | **语气一致**，但**取值口径**用 `final_formatted` → F-4 |
| 12 | 「已过期」徽标 + 「重试」；「读取失败：${msg}」 | `:369,371,231` | **一致**（§8.3 约束 3 + 定稿前缀） |
| 13 | 表头「店铺」（② 追加列） | `:526` | **列集与 §8.2 不符** → F-5 |
| 14 | `⚠ {warning}` 原样渲染（含英文底层串） | `:492,548,605,684` | 语气**略偏**（半英文）→ F-7（可豁免） |

结论：**没有一条自拟文案需要改 §8.3**；需要处理的是「值」与「列」两处（F-1/F-4/F-5），不是定稿文案本身。

---

## 5. R-19 专项复核明细

| 侧 | 站点 | 结论 |
|---|---|---|
| 宿主（t7 修的 6 处） | `service.ts:445`（price text）、`:480`（specials text）、`:562`（deals text）、`:664`（`steam_now.text`）、`:690`（Steam 现价段）、`:696`（当前全店最低段） | 全部走 `discountTag()`；`discountTag(0)===''`；无裸拼；`smoke` S10 6 组断言 ✓ |
| 宿主防御 | `registry.ts:80-82` | `percent > 0` 未取整 → `discountTag(0.4)===' -0.4%'`（非字面 `-0%`，上游现为整数，暂不可达）→ 建议按 F-1 一并取整 |
| 页签 | `client.tsx:512`、`:134-136`(+`:531`) | **FAIL**：字面 `-0%`，已渲染复现 2 处 → F-1 |
| 断言覆盖 | `smoke.mjs:212-257`（工具侧）、`client-ssr.mjs:166`（只 priceOk） | 覆盖不全：滑杆与 deals 列没有断言 → F-1 第 3 步 |

---

## 6. 正确性抽样（我复核过的语义点）

### 6.1 三态与部分成功

- `not_found`（全未命中）→ `error` + `data.rows`（全 `not_found`）：`service.ts:431-435` ✓（与 §5.2 一致；文档措辞错见 F-6）。
- 部分命中 → `ok` + `not_found` 追加行 + 文案尾 `；未找到 N 个：…`：`service.ts:421-451` ✓（`smoke` S4）。
- `success=false` → 行 `state='error'` + note，`ok`+`count=0`（§12.1）：`:213-218,429-441` ✓。
- `lows`：`steam_now=null` 不伪造（§12 D-6b）：`:653-666`；`hasData` 判空 → 无数据且 `successFalse` → `not_found`（§12.1）：`:673-682` ✓。

### 6.2 出网点与预算

- `getJson` 的通道循环、`remaining`/`budget` 计算、`errors` 聚合、`stage` 归纳（`errors.some(…endsWith(': timeout'))`）与 §4.2 伪代码等价：`http.ts:231-283` ✓。
- 预算耗尽：`makeCtx` 用 `budgetMs` 建 `deadline`（`service.ts:82`），`sleep` 越界即返回 false（`http.ts:286-294`）✓。

### 6.3 F-3 多批分支静态复核（§12.5 要求）

`service.ts:401-414`：
```
for (let k = 0; k < unique.length; k += BATCH) {
  chunk = unique.slice(k, k + BATCH)        // ≤ BATCH/批 ✓
  … 请求 …
  if (k + BATCH < unique.length && !(await sleep(BATCH_DELAY_MS, ctx.deadline)) && …) // 仅还有下一批时等 ✓
}
```
- 批大小 = `BATCH=20` ✓；仅在 `k+BATCH < length`（即确实还有下一批）时 sleep ✓；`GAMES_MAX=BATCH=20` ⇒ `unique.length ≤ 20` ⇒ 循环恒单次、`sleep` 分支不可达（与 F-3 结论一致，属防御代码，**逻辑正确**）。
- 唯一小瑕疵：`sleep` 预算耗尽后循环仍会进入下一批并立刻以 `remaining<=0` 抛 `timeout`（不会越界，只是多一次记账）；不可达分支，不判缺陷。

### 6.4 通道兜底（实网）

- 默认配置（`proxyUrl=7892` + `useDirectFallback=true`）：`smoke` S2–S7 全绿（走通 CONNECT 隧道）✓。
- 关兜底 + 坏代理：`smoke --negative` → `upstream_error`、`warnings=["channel_failed: proxy: connect ECONNREFUSED 127.0.0.1:9"]`、未偷偷直连 ✓。
- `channels()` 在 `proxyUrl=''` 时即使 `useDirectFallback=false` 也保留直连（`http.ts:85`）——§4.2 字面会得到「零通道」，实现做了防御性偏离；**合理，但不属 §12 已裁决项**，建议队长在 §12 补一句认可（否则下一个读者会以为是 bug）。

---

## 7. not-run / not-measured（按 §12.2，本轮同样不得写成通过）

| 项 | 状态 | 原因 |
|---|---|---|
| 真机装进 web profile（V1–V7） | **not-run** | 归 T6；本轮不重启宿主 |
| `https://` 形式代理 | **not-run** | 按 §12.2/D-1 不硬测；只验了 `http://127.0.0.1:7892` 与坏代理 |
| 宿主侧取消（`exec.signal` 端到端） | **not-measured** | 传递链静态确认（`tools.ts:40` → `service` → `http.ts:238,273`），未构造取消 |
| 插件 >20 appid 的多批行为 | **not-run（不可构造）** | `GAMES_MAX=BATCH=20`；仅静态复核（§6.3） |
| 价格/折扣数字正确性 | **not-measured** | 只断言结构与状态 |
| 页签真机渲染、首屏未命中 `deals` 路由 | **not-run** | §12.4 判间接断言足够；直接观测留给 T6 |
| README / tgz / `dsh web --dump-config` 的 steam entry | **not-run** | 归 T6（§9.1/§9.3/§9.4 V1） |

---

## 8. 交给 T6（不属 T5 判据，但会挡住「交付完成」）

1. `README.md`（§9.1 布局 + 能力表/装机/排障，照 tennis 章节）；仓库当前**没有**。
2. `npm pack` → `dsh-plugin-steam-price-0.1.0.tgz`；注意 `.gitignore` 已忽略 `lib/`，打包前必须先 `npm run build`（`files` 只含 `lib` + `cordis.patch.yml`）。
3. V1–V7 与回滚步骤（§9.4/§9.5）；V1 用 `dsh web --dump-config` 做离线判定。
4. 真机确认「首屏只打 `specials`、未命中 `deals` 路由」（§12.4 明确留给 T6）。
5. F-4（`warnings` 里补 `channel_failed: proxy: <原因>`）按 §12.5 排在 T6 之后。

---

## 9. 复现命令（退出码均为本轮实测）

```bash
cd /root/github/repos/dsh-plugin-steam-price
npm run build                                  # rc=0
node scripts/routes-shape.mjs                  # rc=0（5/5 buffered）
node scripts/client-ssr.mjs                    # rc=0
node scripts/smoke.mjs                         # rc=0（102 ✓ / 0 ✗）
node scripts/smoke.mjs --negative              # rc=0（5 ✓）

# 本轮评审自建（都在 /tmp，未进仓库）
node /tmp/rv-routes.mjs                        # 5 条路由 × 13 个真实 Request → 全 200 + 信封
node /tmp/rv-lows.mjs                           # 实网：final_formatted="¥ 298.00"；deals top20 savings>90
node /tmp/rv-client.mjs                         # discountText(0.4) === "-0%"
node /tmp/rv-zero.mjs                           # 渲染复现 2 处 "-0%"

# 静态
grep -rn "fetch(" src/                          # 仅 http.ts:246（宿主侧）+ client.tsx:183,188（同源相对路径）
grep -rnE "python|\.hermes|/root/|/tmp/" src/ scripts/ package.json cordis.patch.yml   # 零命中
grep -rnE "setInterval|cron|writeFile|fs\.|localStorage|playwright|games/lookup|games\?id=" src/  # 零命中
grep -rn ": any|as any|ts-ignore" src/           # 零命中
python3 - <<'PY'                                  # cordis.patch.yml 与 §6.2 逐字节比对 → identical: True
PY
```

---

## 10. 一句话交接

宿主侧（工具/口径/通道/路由/包元数据）**可以进 T6**；页签先按 **F-1/F-2/F-3**（medium）修完再装机，**F-4/F-5** 与 **F-6**（文档）同批收掉，**F-7** 由队长裁决豁免或加前缀。三条 medium 全在 `src/client.tsx` 的展示层，改动量在 30 行内，且都能用现有离线链补断言（无需引入 jsdom）。

*本文件是 T5 唯一写入仓库的产物；其余动作均为只读或发生在 `/tmp`。*

---

## 11. Round 2 复核（2026-11-28 18:48–19:02，`Asia/Shanghai`）

> **更新（attempt 2 · 19:02–19:12）**：R2-1 已被队长按方案 (a) 修掉，round 2 六项现已全部通过 → 结论改为 **pass**，见 **§11.6**。本节下文（含 11.1 表格里的「结论：needs_fix」与 §11.3/§11.4）都是 **attempt 1 的现场记录**，现由 §11.6 取代，保留以免丢失审计线索。

> 本节是 **round 2**，优先于 §0/§10 的 round 1 结论。复核对象：`t9`（修 round 1 的 F-1/F-2/F-3/F-4/F-7）+ 队长对 F-6 的契约修正；范围只含任务点名的 6 项。**round 1 已放行的宿主侧（5 工具 / 口径 / HTTP 通道 / 路由 / 包元数据）未重验**。
>
> 先确认一件前提：**t9 没有触到 core**。`src/{service,tools,routes,http,registry,types,index,config}.ts` 的 sha256 与 round 1（verify-report §1.1 快照）**逐字节相同**，例：`service.ts ebf4d950…3a54`、`tools.ts c8180170…fb532`、`routes.ts 0443c6f2…616e7`、`types.ts 00e42cc9…c210`。改动只在 `src/client.tsx`（844→898 行）与 `scripts/client-ssr.mjs`（209→232 行）。

| 项 | 值 |
|---|---|
| 复核范围 | F-1 / F-2 / F-3 / F-4 / F-6 / F-7（任务点名 6 项）+ engineer-ui 自报的 3 处「与任务修法不同」 |
| 复核方法 | 独立编译到 `/tmp`（不写仓库）+ 自建 48 条 renderToStaticMarkup 断言 + 静态接线核对 + 契约逐行核对 |
| 结论 | **needs_fix（1 条 low，纯文档一行）**；t9 的 5 条页签修复 **全部通过**，主机侧无回归 |
| Blocker | **0** |

### 11.1 本轮复核命令与证据

| # | 命令 | 退出码 / 观测 | 用途 |
|---|---|---|---|
| 1 | `npx tsc -p tsconfig.client.json --outDir /tmp/r2/lib` | **rc=0** | 用当前 `src` 独立编译，**不写仓库 `lib/`**（避免改动仓库文件） |
| 2 | `diff -q /tmp/r2/wrapped.js lib/client.js` | **IDENTICAL** | 证明仓库里的 `lib/client.js` 就是当前 `src` 的产物（t6 打包不会带旧代码） |
| 3 | `node /tmp/r2/probe.mjs`（我自建，48 条断言） | **rc=0，48 ✓ / 0 ✗** | F-1/F-2/F-3/F-4/F-7 的**独立复算**（不复用 `client-ssr` 的断言） |
| 4 | `node scripts/client-ssr.mjs --no-preview` | **rc=0，123 ✓ / 0 ✗** | 仓库自带离线链（用 `--no-preview` 避免写 `preview/`） |
| 5 | `node scripts/routes-shape.mjs` | **rc=0**（5/5 `requestBody=buffered`，effect dispose ✓） | 确认路由形状未被波及 |
| 6 | `grep -n '\.run(' src/client.tsx` / `grep -n 'useReq<'` | 7 处 `.run(` 全部传 `RunOptions` 对象（其中 2 处带 `notFound`）；`useReq<T>()` 5 处均无参 | F-2 的接线静态核对（防旧调用姿势残留） |
| 7 | `sed -n '/^const T = {/,/^} as const/p' src/client.tsx` | 11 条与 §8.3 定稿**逐字相同**（含脚注） | 确认 t9 未改 §8.3 定稿文案 |
| 8 | `grep -n 'console\.\|: any\|as any' src/client.tsx` | 零命中；`import` 仅 `react` | 无新增依赖 / 无 any |

> 关于「断言会不会空转」：我特意验证了 `zeroOff` 变体**确实把滑杆画出来了**——`minOff=0` 时渲染结果为 `...<span class="sp-num">不限</span></label>...`（若页面没画滑杆，`-0%` 计数为 0 就是假通过）。同理，`client-ssr.mjs:180` 的全文计数是在 19 个渲染变体上累加，我独立复算的总数为 **0**。

### 11.2 逐条结论

#### ① F-1（`-0%` 漏网）—— **通过**

| 断言 | 证据 |
|---|---|
| `discountText` 先 `Math.round` 再判 `>0` | `src/client.tsx:137-141`：``const r = Math.round(percent); return r > 0 ? `-${r}%` : ''`` |
| `0.4 → ''`、`0.4999 → ''`、`0.5 → '-1%'`、`0.6 → '-1%'`、`74.6 → '-75%'`、`-3 → ''` | probe 第 1 组 10 条断言全 ✓ |
| 滑杆 `minOff=0` 不再出 `-0%` | `src/client.tsx:557`：``{props.minOff > 0 ? `-${props.minOff}%` : '不限'}``；probe 渲染到 `>不限<` |
| `:531` 的折扣列改传取整后的值 | `src/client.tsx:576`：`discountText(Math.round(d.savings_percent))` |
| **整页渲染 `-0%` 出现 0 次** | probe 在 `zeroOff`（`minOff=0` + specials `discount_percent=0.4` + deals `savings_percent=0.4` 与 `0.0`）、`priceTab`、`lowsTab` 4 个变体上分别计数 + 合计，全为 **0**；0.4% 行的折扣单元格渲染成空串（`sp-cut sp-num"></td>`） |

#### ② F-2（`not_found` 丢查询词）—— **通过**

| 断言 | 证据 |
|---|---|
| `notFound` 在**信封返回时**求值，不在 hook 初始化时求值 | `src/client.tsx:247-253`：`run` 内 `const notice = next.stage === 'not_found' && opts.notFound !== undefined ? opts.notFound(next) : errorNotice(next)`；`opts` 由**本次调用**传入（`RunOptions` 见 `:232-237`），`useCallback` 依赖数组仍为 `[]` 但已无任何渲染期状态进入闭包 |
| `loadPrice` 的依赖数组含 `priceDraft`，`games` 在 callback 体内从**当前** draft 派生 | `src/client.tsx:770-778`：`const { games } = parseGames(priceDraft)`（体内第一行）→ `notFound: (env) => priceNotFound(env, games)`（闭包捕获的是本次调用的 `games`），依赖数组 `[priceReq, priceDraft]` |
| 史低同理 | `src/client.tsx:784-791`：`const game = lowsDraft.trim()` → `notFound: () => lowsNotFound(game)`，依赖 `[lowsReq, lowsDraft]` |
| 无「旧闭包被晚调用」的路径 | `onPriceSubmit={submitPrice}`/`onRefresh={refresh}`（`:806-820`）都是每次渲染重建的普通函数，DOM handler 每渲染替换；挂载 effect（`:797-804`）只调用 `loadSpecials`，不碰查价/史低 |
| 构造 `stage='not_found'` 信封 → 文案带本次查询词 | probe：`priceNotFound(envWithRows, ['黑神话','只狼'])` → `未找到：黑神话、只狼（可换英文关键词重试）`；渲染结果含该句、**不含** `未找到：（` |
| 信封 `not_found` 优先、入参回落 | `src/client.tsx:145-147`：`(env.data?.not_found?.length ? env.data.not_found : games)`；probe 双向断言 ✓ |

> engineer-ui 自报的「差异 1」成立：自动化只覆盖纯函数 + mock 渲染，`run()` 内那 3 行接线没有运行时覆盖。本评审的处置是**静态核对接线**（上表 2-4 行），结论：接线正确。建议后续给 `run` 加一条可注入 `setState` 的单元测试，但不阻塞。

#### ③ F-3（error 信封的 `data.rows` 被丢弃）—— **通过**

| 断言 | 证据 |
|---|---|
| `Req` 增加 `errEnv`，错误分支保留 error 信封 | `src/client.tsx:226-227`（字段）、`:254-256`（`errEnv: next`） |
| 查价 rows 取 `(env ?? errEnv).data.rows` | `src/client.tsx:444-445` |
| 表下汇总也从这份 rows 取查询词 | `src/client.tsx:461-463`（`priceMiss`）+ `:645-649`（`T.priceMiss(priceMiss.map(r => r.query).join('、'))`） |
| 构造 `status='error'、data.rows` 非空 → 页签展示这些 rows | probe：3 条 not_found 行（甲/乙/丙）都渲染成表格行、3 个「未找到」徽标、表下汇总 `未找到：甲游戏、乙游戏、丙游戏（可换英文关键词重试）` |
| 有旧数据时仍优先旧数据 + 「已过期」 | probe：`env` 与 `errEnv` 同时存在时渲染 `旧查询`/`Dota 2` + `>已过期<` + `>重试<` —— 与 §8.3 约束 3「错误态保留上次成功数据并标『已过期』」一致 |
| 史低块只把 `errEnv` 用于 warnings 是否算漏接 | **不算**：`steam_lows` 的失败信封 `data` 恒为 `null`（`src/service.ts:582,677,682` 三处 `envelope(..., null, ...)`），没有 rows 可展示；§5.5/§2.2 也未要求 `lows` 回传 rows。查价块才是 §5.2 明文要求回传 `not_found` 行的通路，已接上 |

#### ④ F-4（史低卡口径）—— **通过**

| 断言 | 证据 |
|---|---|
| 卡片走 `fmtYuan(final_cents)` | `src/client.tsx:706-708`：`final_cents !== null ? fmtYuan(final_cents) : (final_formatted ?? '未定价')`；`:154-156` 的 `fmtYuan(cents) = '¥' + (cents/100).toFixed(2)` |
| 显示 `¥298.00`（无空格） | probe：`final_cents=29800` + `final_formatted='¥ 298.00'` → 渲染含 `¥298.00`、**不含** `¥ 298.00` |
| 无 cents 才回落上游原样 | probe：`final_cents=null` → 渲染 `¥ 298.00`（回落分支） |
| `LowsSteamNow` 幻影字段已删 | `src/client.tsx:68-79` 只剩 `state/currency/initial_cents/final_cents/final_formatted/discount_percent/text`，与 `src/types.ts:232-242` 的 `SteamLowsSteamNow` **逐字段一致**；`initial_text`/`final_text` 在 steam_now 上已无任何读取点（`grep -n 'steamNow\.'` 只命中 `final_cents`/`state`/`final_formatted`/`discount_percent`） |

#### ⑤ F-7（warnings 前缀 + 次要样式）—— **通过**（含 2 条不阻塞的判断）

| 断言 | 证据 |
|---|---|
| 每条带「诊断：」前缀 | `src/client.tsx:420-422`（`diagnosticText`）、`:429`（每条经 `diagnosticText`）；probe 渲染 `诊断：channel_failed: …` |
| 次要样式、不裸奔成正文 | `src/client.tsx:424-432` 收敛为 `Warnings` 组件：`<details className="sp-warn"><summary>诊断信息（N）</summary>…`；`.sp-warn{font-size:11.5px;color:var(--sp-t2)}`（`client.tsx:339`）——11.5px + label-secondary，**默认折叠**，比 round 1 的裸 `<div>⚠ …</div>`（同字号但常驻展开）更「次要」 |
| 旧的裸 `⚠ ` 前缀已消失 | probe：渲染结果不含 `⚠`；`client-ssr.mjs:181` 亦断言 `lacks('specialsStale','>⚠ ')` |
| ① 是否满足「不许裸奔成正文」 | **满足**：折叠 + 小字号 + 次级色，且无 warnings 时组件返回 `null`（零占位） |
| ② 新文案「诊断信息（N）」是否可接受 | **可接受**（语气与 §8.3 一致：短名词 + 全角括号计数，无英文无感叹号）。它属 U-3 类自拟文案，**建议登记进 §12.3 的 U-3 清单**（一句话即可），避免下一轮评审重复讨论；这属记账，不是缺陷 |

> 折叠带来的代价（多一次点击）engineer-ui 已自报。判断：`warnings` 是排障信息，§4.2 约束 3 的意图是「错误细节不要进面向用户的 `text`」，折叠反而更贴合该意图；不判缺陷。

#### ⑥ F-6（契约 3 处闭合）—— **2 处通过、1 处仍未闭合**

| 子项 | 现状 | 结论 |
|---|---|---|
| §2 `data` 例外句 | `docs/steam-price-contract.md:91`：`status==='error' → null（唯一例外见 §5.2：steam_price 全部未命中时 status='error'、stage='not_found'，但 data 仍回传 rows 的 not_found 行）` —— 与 `src/service.ts:431-435` 实装行为**完全一致** | **已闭合** |
| §12.2 三行 | `:846-848` 已含「多批分支（不可构造）」`not-measured`、「`warnings` 补代理失败原因（F-4）」后续项、「页签首屏是否命中 `deals` 路由」not-run（T6） | **已闭合** |
| `:79` 的 `ok` 注释 | 仍是 `ok: boolean              // status === 'ok'` | **未闭合** → 见 §11.3 的 R2-1 |

### 11.3 Round 2 findings

#### R2-1（low，文档一行）`docs/steam-price-contract.md:79` 的 `ok` 注释与 §2 表格、实现、烟测三方矛盾，且 §12.6 的裁决前提本身不成立

- **位置**：`docs/steam-price-contract.md:79`（`ok: boolean // status === 'ok'`）。
- **矛盾三面**：
  1. 同文件 §2 表格（`:65-67`）：`no_data` 行明确 `ok = true`（只有 `error` 行是 `false`）；
  2. 实现：`src/service.ts:110` `ok: status !== 'error'`；
  3. 烟测：`scripts/smoke.mjs:55` 断言 `r.ok === (r.status !== 'error')`。
- **§12.6 的裁决前提有误**：§12.6（`:894`）写「`ok` 注释保持 `ok === (status === 'ok')`」。按该写法，`no_data` 信封的 `ok` 应为 `false`，与 §2 表格第 2 行、`service.ts:110`、`smoke.mjs:55` 三处**同时**冲突；本轮 `client-ssr`（123 ✓）与 round 1 的 `smoke`（102 ✓，其 `:55` 断言 `r.ok === (r.status !== 'error')`）都全绿，也说明现实现的 `ok` 语义是 `status !== 'error'`。因此「保持」等于把一处已知不一致留在文档里。
- **修法（二选一，必须自洽）**：
  - **(a) 推荐、零风险**：`:79` 改为 `ok: boolean              // status !== 'error'（no_data 也是 true，见下表）`；
  - (b) 若真要改成 `ok === (status === 'ok')`，则必须同时改 §2 表格第 2 行、`service.ts:110`、`smoke.mjs:55` 与页签（`SteamView` 不读 `ok`，但 `errorNotice` 之外的判断都基于 `status`），属口径变更、需要重跑 round 1 的 S1–S10 —— 不建议在 T6 前做。
- **影响**：纯文档；不影响运行期。留着的实际危害是「下一个实现者按注释把 `no_data` 的 `ok` 改成 `false`」时，`smoke.mjs:55` 会红、且与 §2 表格对不上。

### 11.4 verdict 与放行结论

- **总体 verdict：`needs_fix`** —— 按本轮任务规则「只有全部复核项通过才可给 pass；任何一条不通过就给 needs_fix」，第 6 项的第 3 个检查点（`:79` 的 `ok` 注释）仍未闭合。
- **必须说清的是**：t9 的 5 条页签缺陷（F-1/F-2/F-3/F-4/F-7）**全部复核通过**，48 条独立断言 + 仓库 123 条离线断言全绿，core 未被触碰，仓库 `lib/client.js` 与当前 `src` 逐字节一致。剩下的唯一缺口是**契约里的一行注释**（R2-1），与代码无关。
- 因此本轮**不写「t6 可放行」**。修掉 R2-1（一行）并回贴 `docs/review.md §11.3` 即可放行；若队长选择「以 §12.6 裁决为准、接受该注释」，请在 §12.6 补一句「已知与 §2 表格冲突，按 §2 表格为准」，并明确授权 T6 —— 否则下一轮评审仍会把它列为未闭合项。

### 11.5 本轮未做（不得读成通过）

| 项 | 状态 | 原因 |
|---|---|---|
| 真机装进 web profile（V1–V7）、页签真机渲染 | **not-run** | 归 T6 |
| `https://` 形式代理 / 宿主侧取消 / 多批分支运行期行为 | **not-run / not-measured** | 沿用 §7 与契约 §12.2，本轮不重测 |
| `run()` 内部接线的**运行时**覆盖 | **not-measured（静态核对通过）** | 离线 SSR 不执行 `useEffect`，无 DOM 仿真；见 §11.2② 的说明 |
| 价格/折扣数字正确性 | **不做断言** | 行情逐日变动 |

*Round 2 唯一写入仓库的文件仍是本文件（`docs/review.md`）；编译产物落在 `/tmp/r2/`，仓库 `lib/`、`preview/` 未由本轮改动。*

### 11.6 复核补记 · attempt 2（2026-11-28 19:02–19:12）：R2-1 已修，六项全部通过

> 本节是 attempt 2 的结论，**取代 §11.3 / §11.4 的 `needs_fix`**。复核范围仍是 round 2 的六项，重点是 attempt 1 唯一未闭合的 R2-1。

#### 11.6.1 变更盘点（这次到底改了什么）

| 对象 | 状态 | 证据 |
|---|---|---|
| `docs/steam-price-contract.md` | **唯一变更**（19:01） | `:79`、§12.6、新增 §12.7 三处 |
| `src/*.ts`（core 8 个） | 未变 | sha256 与 round 1 快照逐字节相同：`service ebf4d950…`、`tools c8180170…`、`routes 0443c6f2…` 等 8 个全同（本轮重算） |
| `src/client.tsx` / `scripts/client-ssr.mjs` | 未变 | mtime 仍是 `18:46:24` / `18:47:13` |
| `lib/client.js` | 未变，且与当前 `src` 产物一致 | mtime `18:48:33`；本轮把 `src` 重新编译到 `/tmp/r2/lib` 再 `diff` → **IDENTICAL**（T6 打包不会带旧代码） |

#### 11.6.2 R2-1 闭合证据（`docs/steam-price-contract.md:79`）

```ts
export interface SteamEnvelope<T> {
  ok: boolean              // status !== 'error'（no_data 也是 true，见下表）
```

- **三方现已一致**：契约 `:79` ↔ §2 表格 `:65-67`（`no_data` 行 `ok = true`）↔ 实现 `src/service.ts:110`（`ok: status !== 'error'`）↔ 烟测 `scripts/smoke.mjs:55`（断言 `r.ok === (r.status !== 'error')`）。
- **旧笔误已回收**：§12.6（`:894`）里那句「保持 `ok === (status === 'ok')`」已被同批改掉并登记为笔误；§12.7（`:899-908`）记录了 R2-1 的处置（按方案 a）与「T6 授权」的条件（t10 出 `pass` + 「t6 可放行」后派发 T6）。
- **全库复扫**：`grep -n "status === 'ok'" docs/steam-price-contract.md` 现只剩 §12.6/§12.7 两处**历史记录**（描述这处笔误本身），正文与 §2 表格已无矛盾表述。

#### 11.6.3 六项复算（本轮重跑，命令 + 退出码）

| # | 复核项 | 本轮证据 | 结论 |
|---|---|---|---|
| 1 | F-1 `-0%` | `/tmp/r2/probe.mjs`：`discountText(0/0.4/0.4999/-3) = ''`、`(0.5/0.6) = '-1%'`、`(74.6) = '-75%'`；`client.tsx:557` 滑杆 0 → 渲染「不限」；4 个变体（`minOff=0` + specials 0.4% + deals 0.4%/0.0%）`-0%` 合计 **0** 次 | **通过** |
| 2 | F-2 `not_found` 带词 | 接线静态复核仍成立（`client.tsx:247-253` 信封返回时求值、`:770-778` deps 含 `priceDraft` 且 `games` 体内派生）；构造 `stage='not_found'` 信封 → 渲染 `未找到：黑神话、只狼（…）`，不含 `未找到：（` | **通过** |
| 3 | F-3 error rows | `:444-445` `(env ?? errEnv).data.rows`；probe：3 行 not_found 全展示 + 3 徽标 + 汇总带词；有旧数据时显示旧数据 + 已过期 + 重试 | **通过** |
| 4 | F-4 史低口径 | probe：`final_cents=29800` → `¥298.00` 且**不含** `¥ 298.00`；`final_cents=null` → 回落 `¥ 298.00`；`LowsSteamNow`（`:68-79`）与 `types.ts:232-242` 逐字段一致，无幻影字段 | **通过** |
| 5 | F-7 warnings | probe：`<details class="sp-warn">` + `诊断信息（2）` + 2 条 `诊断：`；不含 `⚠`；`:339` 11.5px/label-secondary 次要样式 | **通过** |
| 6 | F-6 契约三处 | `:79` 已改（见 11.6.2）；`:91` 例外句仍与 `service.ts:431-435` 一致；§12.2 `:846-848` 三行仍在 | **3/3 通过** |

本轮命令（全部 0 退出）：

```bash
npx tsc -p tsconfig.client.json --outDir /tmp/r2/lib   # rc=0（不写仓库 lib/）
node /tmp/r2/wrap.cjs && diff -q /tmp/r2/wrapped.js lib/client.js   # IDENTICAL
node /tmp/r2/probe.mjs                                  # rc=0，48 ✓ / 0 ✗
node scripts/client-ssr.mjs --no-preview                # rc=0，123 ✓ / 0 ✗
node scripts/routes-shape.mjs                           # rc=0（5/5 buffered）
grep -n "status === 'ok'" docs/steam-price-contract.md   # 仅 §12.6/§12.7 历史记录
sha256sum src/*.ts                                      # 与 round 1 快照全同
```

#### 11.6.4 Round 2 最终 verdict

- **verdict：`pass`**。round 2 六项复核全部通过，R2-1 已闭合，无新增 finding，无回归（core 与页签源码本轮未变，仓库 `lib/` 与 `src/` 一致）。
- **t6 可放行** —— 明确一句：*T6（tgz + 装进 web profile + README + 离线加载校验）可以派发*；t9 的 5 条页签修复与 F-6 的 3 处契约文本均已验证闭合，round 1 的宿主侧放行结论继续有效。
- 仍需在 T6 里做、**不得读成通过**的项不变：V1–V7 真机验收、页签首屏未命中 `deals` 路由的真机确认、`https://` 代理、宿主侧取消、多批分支运行期行为、价格数字正确性（见 §7 与契约 §12.2）；另外 T6 派发时请注意 README 属 §9.1 布局项、`lib/` 被 `.gitignore` 忽略故打包前必须先 `npm run build`。

*本节仍只写 `docs/review.md` 一个仓库文件；编译与探针产物全部在 `/tmp/r2/`。*
