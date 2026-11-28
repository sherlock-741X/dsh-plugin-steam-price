# dsh-plugin-steam-price 独立验证报告（T4）

| 项 | 值 |
|---|---|
| 任务 | t4 [T4] 独立验证工具语义与口径（对照 skill 参考实现） |
| 验证者 | `verifier`（独立于实现者；未参与源码编写） |
| 验证日期 | 2026-11-28（全部时间 `Asia/Shanghai`；各用例起止 18:02–18:22） |
| 验证对象 | `/root/github/repos/dsh-plugin-steam-price`（宿主侧 `src/{types,registry,http,service,tools,routes,config,index}.ts`） |
| 判据 | `docs/steam-price-contract.md` **v1.1（845 行，含 §12 队长裁决；§12 与正文冲突以 §12 为准）** + 参考实现 `/root/.hermes/skills/steam-price/scripts/steam_price.py`（301 行） |
| 方法 | 同输入对照：插件（经 tool/routes 真实调用）× 原脚本 `--json`；插件源码只读、只在 `/tmp` 写临时脚本；除本文件外未改动仓库任何文件 |
| 结论 | **必做 10 项：全部通过（10/10）。** 38 条用例 **38 PASS / 0 FAIL**；上游探针 12/12 与契约一致；离线校验（build / routes-shape / smoke / client-ssr）全绿 |
| Blocker | **0** |
| 非阻塞问题 | 5 条（1 medium / 1 low-实现 / 1 low-契约 / 2 info），见 §7 |

> 纪律声明：本报告只写实际测到的。**拿不到的写 `not-run`，不写通过**；**价格数字不做断言**（行情逐日变动，只断言结构与状态）；桩数据（本地 stub 提供的直连响应）逐条标注。

---

## 0. 结论摘要

1. **语义与脚本同构**：5 个工具在 30 条同输入用例中与 `--json` 输出逐字段一致——appid 解析、`initial/final/final_formatted/currency/discount_percent`、`savings` 过滤、`all_store_low_usd.cheapest`、`current_best_usd.price/cut/store`、模板文案与三态（脚本 exit 0/3/1 ↔ `ok`/`no_data`/`error`）全部对得上。
2. **口径无漂移**：R-01…R-47 逐条核对（§3），口径常量确实只在 `src/registry.ts` 一处定义；`cc=cn`、`l=schinese`、批量 20、`filters=basic` 只逐条、CheapShark 自定义 UA、`pageSize=max(limit*5,60)`、`metacritic` 仅在 `minMc>0`、史低取 `/games?title=` 的 `cheapest`、废弃端点零使用——均有运行证据。
3. **必做 10 项全部通过**，其中硬伤高发点单独确认：
   - 路由形状 `requestBody==='buffered'`：5/5 条（仓库脚本 rc=0 + 独立挂载复算）；
   - 同源路由真实可打：5 条都回 **HTTP 200 + 9 字段信封**，失败场景（`bad_input`）也是 200 + 信封，无 4xx、无空 body（§12 D-4）。
4. **§12 裁决项逐条复核通过**：D-1（CONNECT 隧道 + 坏代理回落 + `channel_fallback` 记账）、D-3（校验单点）、D-4（恒 200）、D-5（先店铺映射后补名）、D-6a/b/c（其中 D-6c 的 `-0%` 修复已在当前 `src` 生效）。
5. 发现 1 条 **medium**：工具参数 schema 与 §12.1「非整数 → `bad_input`」在**工具路径**冲突（宿主 schema 先抛 `ToolArgsError`，路由路径正常）——见 F-2，不影响任何已通过用例的语义结论，但会让模型侧看不到统一信封。

---

## 1. 验证对象、快照与环境

### 1.1 快照（验证结论对应的确切字节）

仓库在本次验证窗口内被队友并发编辑（T3/T7/T8）。为保证可复现，全部结论绑定下表 sha256；窗口末尾复核**宿主侧 8 个源文件与快照完全一致（`diff` 为空）**，故结论对当前仓库有效。

| 文件 | sha256（2026-11-28 18:18 复核） |
|---|---|
| `src/config.ts` | `6e4a8549a850abb38760a28a842a30c75a1561a7dbf219f7c54d4c24af03a768` |
| `src/http.ts` | `22c6ab82f2e2e1406328b6d2aa9249f55ff1ddce9b1d0d9a2ae0519b9f37ce3f` |
| `src/index.ts` | `bad9fa0cfad324c38ba634d5ebd422b7d173af56411e65424418a1b40ad5da03` |
| `src/registry.ts` | `09661e4b5b0f05d6f048f329a8127a57e18f98523eaa3882f1d2a36a55cf032f` |
| `src/routes.ts` | `0443c6f2ee863793d6bf278f55befa6fbe871c550339b96d10ab77ce0d3616e7` |
| `src/service.ts` | `ebf4d950e3b8e878a769a2b0ea4747272cf981cf780bba7a1a7c7f57e4b53a54` |
| `src/tools.ts` | `c818017032ef950d1844c43cd94749a0ad41e5c0a852eef6792d57897f7fb532` |
| `src/types.ts` | `00e42cc942551b20fd58c3cc12c6022604e53ff270904d6074ce1e118abfc210` |
| `src/client.tsx` | `3d91f30f6974e45f3387f92aca1a781d24eaf036a0487933b22bb8645b9d00fb`（不在 T4 语义判定范围，仅登记） |
| `cordis.patch.yml` | `2def04b263ce4bae67863d02ea9764495bfd21de1e9fa1396da8145039c5a688` |
| `docs/steam-price-contract.md` | `2872c39496227c2071d8b4b802f8caa10a0db7f90b038f945cc67ca6d844f01f`（845 行，§12 起于 815 行；**验证窗口内由队长追加 §12.3/§12.4，本报告按最终版判**） |

验证基线：`lib/` 由快照源码在 `/tmp` 独立重建（`npx tsc -p tsconfig.json` rc=0），**与仓库 `lib/` 的宿主侧 8 个 `.js` 逐字节相同**（`config/http/index/registry/routes/service/tools/types` 全 SAME），因此仓库里跑的 `lib` 就是当前 `src`。

### 1.2 环境

| 项 | 值 / 观测 |
|---|---|
| Node | `v22.23.1` |
| Python | `3.12.3` |
| 代理 | `http://127.0.0.1:7892`（mihomo）**open**，为 Steam/CheapShark 的可用通道 |
| 直连可达性 | **不稳定**：18:02–18:11 期间 `curl --noproxy '*'` 与 Node 内置 fetch 对 `store.steampowered.com` 均 connect timeout（`UND_ERR_CONNECT_TIMEOUT`）；18:12 起恢复（Node fetch 200 / 184 ms）。两条通道都真实拿到了数据，故本报告同时具备「回落成功」与「回落也失败」两类证据（F1/F2/F2b） |
| 参考脚本 | 走 7892 代理；`--json` 模式；退出码即三态（0/3/1） |
| 临时脚本 | `/tmp/steam-v1/{probe.py,t-net.mjs,t-core.mjs,t-fail.mjs,t-route.mjs,relay.mjs}`、`/tmp/steam-v2`（快照构建）。**均在 /tmp，未进仓库** |

### 1.3 可复现性说明

- 用例由 `/tmp/steam-v1/*.mjs` 驱动：`node t-core.mjs [caseId]` / `node t-fail.mjs [caseId]` / `node t-route.mjs [caseId]`；**不带参数跑全套，带参数只跑一条且退出码即该条结论**（0=PASS/1=FAIL）。每条 `RESULT` 行同时打印「期望 / 插件结果 / 脚本结果」。
- 上游探针 `/tmp/steam-v1/probe.py` 自包含（只用 urllib + 7892 代理），可直接重跑。
- 若要重建 harness：断言清单已逐条写进本报告 §2/§4/§5/§6 的「期望」列，`probe.py` 的逻辑与契约 §9.4 的探测脚本同构。临时目录被清理不影响本报告的结论溯源（每条都附命令与退出码）。

---

## 2. 必做用例（任务书 10 项）

### 2.1 总表

| # | 用例 | 期望 | 插件结果 | 原脚本结果 | 一致 | 命令与退出码 | 日期 |
|---|---|---|---|---|---|---|---|
| 1 | 中文名查价（艾尔登法环） | appid=1245620、CNY、逐字段等值 | `ok`，`items[0].appid=1245620`，「艾尔登法环」，CNY | `search` 首条 id=1245620 同名；`price` initial/final/ff/currency/dc 全等 | ✅ | `node t-core.mjs C1a` rc=0；`python3 steam_price.py --json price 艾尔登法环` rc=0 | 11-28 |
| 1 | 多作同名取首个（刺客信条，10 个候选） | 取 `storesearch.items[0]` | appid 3751950 | `price 刺客信条` → 3751950 | ✅ | `node t-core.mjs C1c` rc=0 | 11-28 |
| 1 | 纯 appid 直查 | 不搜索、`name=''`、价格等值 | appid 1245620，`name=''`，¥298.00 | 同（脚本 `names` 里无数值 token） | ✅ | `node t-core.mjs C1d` rc=0 | 11-28 |
| 1 | 纯数字 term 走搜索（不短路） | `steam_search("570")` 仍走 storesearch | items=[570,222566,2257950,1357580] | `search 570` 同序同集合 | ✅ | `node t-core.mjs C1e` rc=0 | 11-28 |
| 2 | 免费作（Dota 2 / 570） | `state=free`、金额全 null、不猜价 | `free`，initial/final=null，`note=免费/无价格档` | `{"price":"免费/无价格档"}` | ✅ | `node t-core.mjs C2a` rc=0 | 11-28 |
| 2 | 未单独定价样本（730/1172470/271590） | 一律如实报 free | 三行全 `free`、金额 null | 三条均「免费/无价格档」 | ✅ | `node t-core.mjs C2b` rc=0 | 11-28 |
| 2 | DLC 有独立定价（2778580 黄金树幽影） | `priced`，不误判 free | ¥198.00，dc=0 | ¥198.00 / `¥ 198.00` / CNY | ✅ | `node t-core.mjs C2c` rc=0 | 11-28 |
| 2 | 不存在 appid（9999999） | `success=false` 如实记，不编价 | `state=error`、`note=appdetails success=false`、`ok`+`count=0`（§12.1） | `{"error":"appdetails success=false"}` | ✅ | `node t-core.mjs C2d` rc=0 | 11-28 |
| 3 | `not_found` 语义 | `error`/`not_found` + §2.1 文案 | `未找到：zzzz…（可换英文关键词重试）`，rows 全 not_found | exit 1，`not_found=[…]` | ✅ | `node t-core.mjs C3a` rc=0；脚本 rc=1 | 11-28 |
| 3 | 部分命中（§2.2） | `ok`、not_found 追加行 + 文案尾巴 | `ok` count=1，rows 2 行，text 尾 `；未找到 1 个：…` | exit 0，keys=[1245620]，not_found 1 | ✅ | `node t-core.mjs C3b` rc=0 | 11-28 |
| 3 | `upstream_error` 语义 | `error`/`upstream_error`，stage 在注册表内 | `上游通道不可达（代理与直连均失败）：proxy: connect ECONNREFUSED …`，data=null | 脚本 `全部通道失败 …` → exit 1 | ✅ | `node t-fail.mjs F2b` rc=0 | 11-28 |
| 3 | `timeout` 语义 | `error`/`timeout` + 固定客话 | `读取超时，稍后再试`，data=null，3004 ms | 脚本 20 s 超时后 exit 1（同类） | ✅ | `node t-fail.mjs F4` rc=0 | 11-28 |
| 4 | specials top5 折扣降序 + 国区中文名 | 降序、逐条等值 | 5 条：90/80/75/70/65，名称/原价/现价与脚本逐条相同（「底特律：化身为人」等中文名） | `specials 5 --json` 同序同值 | ✅ | `node t-core.mjs C4` rc=0 | 11-28 |
| 4 | 排序稳定性（R-21） | 同折扣保持上游顺序 | limit=10：ids 与脚本逐位相同，cuts=90,80,75,70,65,56,50,40,40,30 | 同 | ✅ | `node t-core.mjs C4b` rc=0 | 11-28 |
| 5 | deals min-off/min-mc 过滤 | 每行 savings≥50 且 MC≥70，序列与脚本同 | fetched=60，5 行 [1238840/1238860/1238820/1238880/1238810]，store=Steam | 同 5 条，savings=95.023756… | ✅ | `node t-core.mjs C5a` rc=0；`python3 … deals 5 --min-off 50 --min-mc 70` rc=0 | 11-28 |
| 5 | minOff=90 二次过滤 | 客户端 float 过滤生效 | 50 行，最小 savings_raw=95.00475 | 同代码路径（S:204-206） | ✅ | `node t-core.mjs C5c` rc=0 | 11-28 |
| 5 | CheapShark 自定义 UA 生效 | UA=`dsh-steam-price/1.0 (+dsh-plugin)` | 常量与唯一请求头一致；线上 UA 200 | `curl/8.5.0` UA → **400**；`node` UA → 400 | ✅ | `node t-core.mjs C5b` rc=0；`python3 probe.py`（P10）rc=0 | 11-28 |
| 6 | lows 双币种（1245620） | Steam CNY + 全店史低 USD + 当前最低，逐字段等值 | Steam ¥298.00（CNY，dc=0）；史低 `$52.69`；当前最低 `$52.69 -12% @ GameBillet`（store_id 23）；`title_en=ELDEN RING` | `steam_now="¥ 298.00 (-0%)"`；low `52.69`；best `52.69 / cut 12.168695 / GameBillet` | ✅（数字同一时点） | `node t-core.mjs C6a` rc=0；`python3 … lows 1245620` rc=0 | 11-28 |
| 6 | 史低取自 `/games?title=` 的 `cheapest`（非废弃端点） | 用 E8，禁用 `/games/lookup`、`/games?id=` | `all_store_low_usd.price=52.69`，`cheapest_deal_id` 有值；端点上无 `/games/lookup`/`?id=`；探针 lookup=**500**、id=**404** | 脚本同取 `cheapest`（S:244-253） | ✅ | `node t-core.mjs C6a` rc=0；`python3 probe.py`（P7/P11）rc=0 | 11-28 |
| 6 | 当前有折扣场景（1222140） | dc>0 与脚本一致 | dc=90，`¥13.60 -90%`，`$3.99 @ Steam` | `¥ 13.60 (-90%)` | ✅ | `node t-core.mjs C6b` rc=0 | 11-28 |
| 6 | 当前无折扣场景（R-19/D-6c） | 不出现 `-0%` | `steam_now.text="¥298.00"`，信封 text 无 `-0%` | 脚本原样会打 `(-0%)`（S:260-261）；§12 D-6c 判 R-19 优先 | ✅（按 §12 判） | `node t-core.mjs C6c` rc=0 | 11-28 |
| 7 | 通道兜底：坏代理 → 自动直连仍出数据 | `ok` + `channel_fallback: proxy→direct` | `ok` count=3，warnings `["channel_fallback: proxy→direct","truncated: 10→3"]`，498 ms | —（脚本两通道顺序相同 S:30-39） | ✅ | `node t-fail.mjs F2` rc=0 | 11-28 |
| 7 | 关兜底 → 只剩代理通道 | `error`/`upstream_error`，data=null | 1 条 `channel_failed: proxy`，data=null | 脚本 2 通道都试 → 失败 exit 1 | ✅ | `node t-fail.mjs F2b` rc=0 | 11-28 |
| 7 | 真代理隧道可用（关兜底） | 有数据 | `ok` count=3（多轮 848–2387 ms） | — | ✅ | `node t-fail.mjs F1` rc=0 | 11-28 |
| 8 | 批量边界 >20 appid | 不静默截断 | 21 项 → `error`/`bad_input`：`参数不合法：games 最多 20 项，收到 21 项` | 脚本 nargs=+ 无上限（可接受 21 项） | ✅（差异为契约明确要求） | `node t-core.mjs C8a` rc=0 | 11-28 |
| 8 | 20 个 appid 单批、不丢结果 | 1 条 appdetails 连接、20 行 | `ok` count=20、rows=20、上游连接 **1**（本地 CONNECT 中继计数）、states {priced:14, free:6} | — | ✅ | `node t-core.mjs C8b` rc=0 | 11-28 |
| 8 | 批间 300 ms | 仅多批时 sleep | **not-run（不可达）**：`GAMES_MAX=20 == BATCH=20`，第二批永不触发（见 F-3） | 脚本 22 项走 2 批，1531 ms（含 0.3 s sleep）rc=0 | ✅ 脚本侧证实、插件侧不可达 | `node t-core.mjs C8c` rc=0 | 11-28 |
| 8 | appid 去重 | 1 行、warnings 记 dedupe | `['570','570','Dota 2']` → 1 行，`dedupe: 2` | 脚本 dict 天然合并 | ✅ | `node t-core.mjs C8d` rc=0 | 11-28 |
| 9 | 路由形状（硬伤高发点） | 5 条路由、全 `requestBody='buffered'` | 5/5 `buffered`，methods 对表，effect 可 dispose | — | ✅ | `node scripts/routes-shape.mjs` **rc=0**；`node t-route.mjs R3` rc=0 | 11-28 |
| 10 | 同源路由实际可打（5 条各 1 次） | 200 + §2 信封 | 5/5 `HTTP 200`、`application/json; charset=utf-8`、9 字段信封、`status=ok` | — | ✅ | `node t-route.mjs R1` rc=0 | 11-28 |
| 10 | 路由失败场景（D-4） | 仍 200 + 信封（不 4xx/空 body） | 5/5：`/search` 缺 term、`/lows` 缺 game、`/price` body `{}`、`/price` 非法 JSON、`/deals?limit=abc` → 全 200 + `error`/`bad_input` | — | ✅ | `node t-route.mjs R2` rc=0 | 11-28 |

### 2.2 附加用例（超出必做清单，用于补齐三态与边界）

| 用例 | 期望 | 插件结果 | 对照 | 命令 |
|---|---|---|---|---|
| 三态映射（脚本 exit 3 ↔ `no_data`） | `最终幻想` 0 命中 → `no_data` | `ok=true`、`stage=''`、items=0、text=`没搜到「最终幻想」：换个关键词（中文没命中时试英文名）` | 脚本 `search 最终幻想` → `[]`，**exit 3** | `node t-core.mjs C12` rc=0 |
| `no_data`（deals 过滤空） | text 逐字、data 仍带计数 | `没有满足条件的折扣（可放宽最低折扣或 Metacritic）`，fetched=60、filtered_out=60、rows=0 | §5.4 | `node t-core.mjs C11` rc=0 |
| text 模板（§5） | 5 条模板逐字 | search/price/deals/bad_input/no_data 全匹配 | §2.1/§5 | `node t-core.mjs C9` rc=0 |
| 入参校验（信封路径） | 空数组/81 字符/空串/含空白项 → `bad_input` | 5/5 `error`+`bad_input`+`data:null` | 脚本无此校验 | `node t-core.mjs C10a` rc=0 |
| 入参校验（两条路径分歧） | §12.1 非整数 → `bad_input` | 路由路径 ✅ `参数不合法：limit 必须是整数`（HTTP 200）；**工具路径抛 `ToolArgsError`**（见 F-2） | §12.1 | `node t-core.mjs C10b` rc=0 |
| lows 未找到（真实数据） | `error`/`not_found`、data=null | `未找到：9999999（可换英文关键词重试）` | 脚本 `lows 9999999` **exit 0**（脚本不校验 appid 存在性，误报「免费/无价格档」）；§12.1 判插件行为 | `node t-core.mjs C6d` rc=0 |
| lows 名字解析失败 | `error`/`not_found` | 同上模板，data=null | 脚本 `! 未找到` → exit 1 | `node t-core.mjs C6e` rc=0 |
| D-6b `steam_now=null` | 不伪造价格 | `steam_now=null`，`all_store_low_usd=52.69`，text 明写「Steam 现价：无数据」 | **桩**（直连响应为本地 stub，标注非上游数据） | `node t-fail.mjs D-6b` rc=0 |

---

## 3. 口径注册表 R-01…R-47 逐条核验

「证据」列的运行用例见 §2；标 `静态` 的为逐行读码确认（含 grep）。

### 3.1 Steam 区域 / 语言 / 命名

| 口径 | 实现位置 | 证据 | 结论 |
|---|---|---|---|
| R-01 `cc=cn` → CNY | `src/registry.ts:6`；所有 E1/E2/E3/E4 构造带 `cc` | C5b URL 逐条、C1b `currency=CNY` | ✅ |
| R-02 `l=schinese`（E1/E3/E4 带） | `registry.ts:8`；`ENDPOINTS.search/basic/specials` | C5b 三个 URL 均含 `l=schinese` | ✅ |
| R-03 币种透传上游 | `service.ts:199-207`（`viewOf`） | C1b/C2c currency=CNY=脚本 | ✅ |
| R-04 国区官方名原样 | `service.ts:229-246`（`str(o.name)`，无映射表） | C4 名称与脚本逐条相同（含英文名作品） | ✅ |
| R-05 价格请求不带 `l` | `registry.ts:43` | C5b：`prices` URL 无 `&l=` | ✅ |
| R-06 数字 token 直接当 appid | `registry.ts:65`（`APPID_RE=/^\d{1,7}$/`）、`service.ts:316-320` | C1d（appid 直查，name=''） | ✅ |
| R-07 storesearch 单次 ≤10 → `limit` 上限 10 | `registry.ts:71` | C1c（候选 10 条）、C5b 常量 | ✅ |
| R-08 中文命中不保证 | `service.ts:343`（no_data 文案） | C12：`最终幻想` 0 条（脚本 exit 3）；P1：`艾尔登法环` 5 条 | ✅ |
| R-09 `item.price` 无 `final_formatted`，必须自算 | `service.ts:236-237`（`fmtYuan`） | P1 `price_keys=[currency,final,initial]`、`any_final_formatted=false`；C1a 断言 `final_text === '¥'+cents/100` | ✅ |

### 3.2 appdetails 批量与价格判定

| 口径 | 实现位置 | 证据 | 结论 |
|---|---|---|---|
| R-10 批量 ≤20 | `registry.ts:10`；`service.ts:401` | C8b：20 appid = 1 条上游连接 | ✅ |
| R-11 批间 0.3 s 且仅多批时 | `registry.ts:12`；`service.ts:411` | **不可达**（F-3）：`GAMES_MAX=20` | ⚠️ 代码正确但死分支 |
| R-12 价格用 `filters=price_overview` | `registry.ts:43` | C5b URL | ✅ |
| R-13 名字用 `filters=basic` 单 appid + 120 ms | `registry.ts:14,45`；`service.ts:528-542` | C5a `title_cn` 命中中文名；C5b `basic` URL 单 appid | ✅ |
| R-14 禁止批量 basic | 代码无批量路径 | P2：`appids=1245620,632360&filters=basic` → **HTTP 400** | ✅ |
| R-15 `success=false` 记错误不猜 | `service.ts:213-218` | C2d | ✅ |
| R-16 `price_overview` 缺失 → 免费/无价格档 | `service.ts:196-208` | P3（570 → `data:[]`）、P6（570/730/1172470/578080/271590 → data 为 list 无 `price_overview`）；C2a/C2b | ✅ |
| R-17 `fmtYuan` | `registry.ts:75-77` | C1b `¥298.00` | ✅ |
| R-18 `final_formatted` 原样保留 | `service.ts:205` | C1b `'¥ 298.00'`（含空格，与 `¥298.00` 并存） | ✅ |
| R-19 折扣标记只在 >0 | `registry.ts:80-82`；6 处调用（service 480/562/664/690/696 + 445） | C6c、C6b、smoke S10；`grep` 无残留 `-${...}%` 拼接 | ✅ |

### 3.3 featuredcategories

| 口径 | 实现位置 | 证据 | 结论 |
|---|---|---|---|
| R-20 端点与 `specials.items` | `registry.ts:47`；`service.ts:465` | C4 | ✅ |
| R-21 折扣降序、稳定排序 | `service.ts:471-475`（原生 `sort` 稳定） | C4b：cuts 含两个 40 且顺序与脚本逐位相同 | ✅ |
| R-22 截断 limit 默认 15 | `service.ts:476`；`config.ts:28` | C4（limit 5 → 5 条，`upstream_count=10`）；C4b | ✅ |
| R-23 上游约 10 条 | — | P12：count=10，cuts 30–90 | ✅ |
| R-24 不做二次过滤 | `service.ts:471-476`（仅 map/sort/slice） | 静态 + C4b（10 条全保留） | ✅ |

### 3.4 CheapShark

| 口径 | 实现位置 | 证据 | 结论 |
|---|---|---|---|
| R-25 基址 keyless | `registry.ts:27` | P8 200 | ✅ |
| R-26 USD 全店口径、35 家店 | `types.ts:203`；`deal` 出参 | P8：`/stores` count=**35**、id1=Steam、id23=GameBillet | ✅ |
| R-27 必须自定义 UA | `registry.ts:18`；`http.ts:233` | P10：curl UA **400**、node UA **400**、插件 UA **200**；C5b 常量 | ✅ |
| R-28 deals URL | `registry.ts:49-55` | C5b：`storeID=1&pageSize=60&onSale=1&sortBy=Savings` | ✅ |
| R-29 `metacritic` 仅 minMc>0 | `registry.ts:54` | C5b：minMc=0 → 无该参数；=70 → `&metacritic=70` | ✅ |
| R-30 客户端二次过滤后截断、不重排 | `service.ts:508-512` | C5a（序列与脚本相同）、C5c（minOff=90） | ✅ |
| R-31 单页上限 60，如实回报 fetched/filtered_out | `service.ts:547-555` | P9：pageSize=75 只回 **60**；C5a `fetched=60`；C11 `filtered_out=60` | ✅ |
| R-32 `/stores` 映射、Steam=1 | `service.ts:63-70, 268-290` | P8；C5a 每行 `store_id='1'`、`store_name='Steam'`；C6a `23 → GameBillet` | ✅ |
| R-33 全店史低 = `/games?title=` 的 `cheapest` | `registry.ts:61`；`service.ts:630-647` | P11：`Elden Ring` → 9 条、`cheapest=52.69`、精确命中 appid 1245620；C6a `52.69` | ✅ |
| R-34 优先 `steamAppID` 精确、否则 `gs[0]` 并标注 title_en | `service.ts:636-641`（警告 `cheapshark_title_fallback`） | 静态 + C6a text 含「名字命中：ELDEN RING」 | ✅ |
| R-35 当前最低 = `deals?steamAppID&sortBy=Price` 的 `deals[0]`，无 deal 不查 E8 | `registry.ts:57`；`service.ts:603-611` | C6a best=52.69/GameBillet；C6d（无 deal → 判 not_found） | ✅ |
| R-36 禁用 `/games/lookup`、`/games?id=` | `registry.ts` 端点全集无此二者 | P7：lookup **500**、`?id=` **404**；C5b `forbiddenAbsent=true`；全仓库 grep 无命中 | ✅ |
| R-37 `savings` 字符串小数 → float 过滤、输出 1 位小数 | `service.ts:270-283`、`508-511` | C5a：脚本 `95.023756` → 插件 `95`（`savings_percent=95`） | ✅ |

### 3.5 网络通道与失败

| 口径 | 实现位置 | 证据 | 结论 |
|---|---|---|---|
| R-38 顺序固定「代理→直连」 | `http.ts:80-87` | F2（坏代理→直连成功）、F2b（关兜底只剩代理）、F1（只代理也出数据→隧道可用） | ✅（隧道实现见 D-1） |
| R-39 头只有 UA + `Accept-Encoding: identity` | `http.ts:233` | C5b 常量与源码断言；P10 UA 生效性 | ✅ |
| R-40 单请求超时 20 s（可配 3–60 s） | `config.ts:26`；`http.ts:54-59` | F4（`timeoutMs=3000` → 3004 ms 超时） | ✅ |
| R-41 每 URL ≤2 次、同通道不重试 | `http.ts:236-276`（单循环，无退避） | F2b（1 条 channel_failed）、F2（2 条通道各 1 次）、F4（1 次后 timeout） | ✅ |
| R-42 全通道失败 → 聚合错误、面向用户客话 | `http.ts:278-282`；`service.ts:132-135` | F2b text `上游通道不可达（代理与直连均失败）：proxy: connect ECONNREFUSED …`（底层细节只进 warnings） | ✅ |
| R-43 非 2xx/非 JSON/连接错误 → 换通道 | `http.ts:245-262` | 静态 + F2（ECONNREFUSED 触发切换）；P10 的 400 亦属此路径 | ✅ |

### 3.6 展示与对话层

| 口径 | 实现位置 | 证据 | 结论 |
|---|---|---|---|
| R-44 快照口径带时间 | `service.ts:481-482, 564-565`；信封 `queried_at` | C4/C5a/C6b text 含「数据时间 2026-11-28 18:xx」；所有用例 `queried_at` 可解析 | ✅ |
| R-45 用插件输出的国区名，不自译 | 无别名表（N-05） | C4 名称与脚本逐条相同；`grep` 无映射表 | ✅ |
| R-46 两币种并列且标注口径 | `service.ts:690-696` | C6a text：`Steam 现价 ¥298.00（CNY）… 全店史低 $52.69（USD，全店口径）…` | ✅ |
| R-47 改口径双处同步 | `registry.ts:1-2` 头注释、单点常量 | 静态：`CC/LANG/BATCH/…` 只在 registry 定义（`grep` 确认无第二处字面量） | ✅ |

**口径冲突裁决执行情况**：本报告一切以 §3 + 脚本常量为准；与正文冲突处按 §12 判（D-6c 的 `-0%`、D-6b 的 `steam_now|null`、§12.1 的两条自定行为均按 §12 判定为通过）。脚本侧 `lows 9999999 → exit 0 且报「免费/无价格档」` 与插件 `not_found` 的差异属 §12.1 明文裁决（判插件），已在 §2.2 记录。

---

## 4. §12 裁决项复核

| 裁决 | 要求 | 实测 | 结论 |
|---|---|---|---|
| D-1 CONNECT 隧道 | 仍在 `src/http.ts`；真代理可用；坏代理回落并记 `channel_fallback`；`https://` 代理 not-run | 隧道代码在 `http.ts:89-226`（`node:net/tls/https`）；F1（只代理 → ok）；F2（坏代理 → 直连真实数据 + `channel_fallback: proxy→direct`）；F2b（关兜底 → `upstream_error`）；`https://` 代理 **not-run**（按 §12.2 不硬测） | ✅ |
| D-2 构建期钉死宿主版本 | devDeps 精确版本、peer 仍 `*` | `package.json`：`dsh-tools@0.2.2-rc.5`、`dsh-util-values@0.2.2-rc.5`、`cordis@4.1.0`、`schemastery@3.19.0`；`peerDependencies.dsh-tools="*"`；`npm run build` rc=0 | ✅ |
| D-3 校验与 text 单点 | 校验/渲染在 `service.ts`，`tools.ts` 只声明 schema | 静态：`tools.ts` 无 `bad_input`/`fmtYuan`/文案拼装；`service.ts` 有 `textArg/intArg/percentArg` 与全部 text | ✅ |
| D-4 路由恒 200 | 失败也 200 + 信封 | R2：5/5 失败场景 HTTP 200 + 9 字段信封 + `bad_input` | ✅ |
| D-5 先店铺映射后补名 | E7 在补名前 | 静态：`service.ts:514-523`（loadStores）先于 `:528-542`（补名循环） | ✅ |
| D-6a error/data 语义 | §2.2 部分成功即 ok | C3b（部分命中 ok）、C3a（全未命中 error，但 `data.rows` 全 not_found 行） | ✅ 按 §5.2 具体条款；仍存 1 处文档缝隙（F-1） |
| D-6b `steam_now` 可 null | 失败或 `success=false` 置 null，不伪造 | D-6b 用例（桩）：`steam_now=null` + text「Steam 现价：无数据」；真实侧 C6d（`success=false` → `not_found`，不出价格） | ✅ |
| D-6c R-19 无 `-0%` | 用户可见文本一律不打 `-0%` | 当前 `src` 6 处全用 `discountTag()`；C6c（`¥298.00`，无 `-0%`）、C6b（`-90%`）、smoke S10 全绿 | ✅（t7 已落地） |

§12.3/§12.4（U-1…U-6）属页签与离线校验链裁决（T3/T5/T8 范围），不在 T4 语义判据内。仅顺带核到一条：**U-1 已落地**——`package.json` 的 devDependencies 含 `react-dom ^19.2.0`，`scripts/client-ssr.mjs:12-19` 只认本仓库 `node_modules`、缺失即非 0 退出（不再有跨仓库候选列表），本机 `node scripts/client-ssr.mjs` rc=0。U-2…U-6 的文案/懒加载判定留给 T5 评审。

---

## 5. 上游探针（`python3 /tmp/steam-v1/probe.py`，rc=0，2026-11-28 18:07）

| 探针 | 观测 | 对应口径 |
|---|---|---|
| P1 storesearch | 200；`total=5`，`items[0]={id:1245620,name:艾尔登法环}`，`price_keys=[currency,final,initial]`，`any_final_formatted=false` | R-06/R-09 |
| P2 `filters=basic` 批量 | **400**（`appids=1245620,632360`） | R-14 |
| P3 570 `price_overview` | 200；`{"success":true,"data":[]}` | R-16 |
| P4 9999999 | 200；`{"9999999":{"success":false}}` | R-15 |
| P5 单个 basic | 200；`name=艾尔登法环`、`is_free=false` | E3/R-13 |
| P6 10 个 appid 画像 | 570/730/1172470/578080/271590 → `data` 为 `[]`（无 `price_overview`）；2778580/252490/292030/1091500/990080 → 有 `price_overview`（含 `final_formatted`） | R-16/R-18 |
| P7 废弃端点 | `/games/lookup?appID=` → **500**；`/games?id=` → **404** | R-36 |
| P8 `/stores` | 200；**35** 家；`id1=Steam`；`id23=GameBillet` | R-26/R-32 |
| P9 `/deals?pageSize=75` | 200；实际 **60** 条 | R-31 |
| P10 UA | `curl/8.5.0` → **400**；`node` → **400**；`dsh-steam-price/1.0 (+dsh-plugin)` → **200** | R-27 |
| P11 `/games?title=Elden Ring` | 200；9 条；`g0={steamAppID:1245620,cheapest:52.69,cheapestDealID:present}`；精确命中 1 条 | R-33/R-34 |
| P12 `featuredcategories` | 200；**10** 条；cuts=75,56,70,80,30,40,50,40,65,90（排序前） | R-23 |

---

## 6. 构建与离线校验（契约 §9.2）

| 校验 | 命令 | 结果 | 说明 |
|---|---|---|---|
| 构建 | `npm run build`（在 `/tmp/steam-v2` 快照，18:11） | **rc=0**，`Successfully wrapped lib/client.js` | 注：18:00 前后同一命令曾因 `src/client.tsx` 类型错 rc=2；T3/T8 落地后已转绿——本报告按 18:11 后的产物判 |
| ① 路由形状 | `node scripts/routes-shape.mjs` | **rc=0**；`injected=[["connection"]]`、5 条路由全 `requestBody=buffered`、effect dispose ✓ | 硬伤高发点单独确认 |
| ② 客户端离线 SSR（额外，T3/T5 范围） | `node scripts/client-ssr.mjs` | **rc=0**；预览写入 `preview/index.html` | 仅作交叉参考，未做真机渲染判定 |
| ③ 冒烟 | `node scripts/smoke.mjs` | **rc=0**；**102 ✓ / 0 ✗**（S1–S10 全绿） | 其 S9 与我的 F2b 同一结论 |
| ③ 负向 | `node scripts/smoke.mjs --negative` | **rc=0**；4 ✓ | `warnings` 只有 `channel_failed: proxy`，未偷偷直连 |
| 静态：唯一出网点 | `grep -rn 'fetch(' src/` | 宿主侧仅 `src/http.ts:246`；`src/client.tsx:183,188` 为页签同源 fetch（`API='/api/dsh-plugin-steam-price'`，相对路径→同源，符合 V7） | §4.2 约束 4 / §7.1 |
| 静态：硬边界 N-01…N-11 | `grep -rnE 'setInterval|cron|fs\.write|writeFile|localStorage|playwright|patchright|games/lookup|/games\?id=|python|\.hermes' src/` | **无匹配**；`setTimeout` 仅 2 处（`http.ts:192` 超时、`:293` sleep），无定时器/常驻 | §1.2 |
| 静态：三方依赖 | `grep -h "^import .* from '[^.]" src/` | 仅 `node:*`、`@deepseek-ai/*`、`react`（客户端） | 「零第三方运行时依赖」 |
| 静态：`cordis.patch.yml` | 与契约 §6.2 模板 diff | **逐字节相同**（`PATCH_IDENTICAL_TO_CONTRACT_6.2`） | §6.2 |
| 静态：`package.json` | `dsh`/`engines`/`exports`/`files` | `capabilities=[tools:register,network:egress]`、`bundle.patch`、`client.platform=web+inject=slots`、`engines.dsh>=0.2.2-0 <0.3.0`、`node>=22.19.0`、`exports .` + `./client` | 与 §6.2 一致 |

---

## 7. 问题清单

### Blocker

**无。** 必做 10 项与 §12 裁决项全部通过；未发现语义错误、口径漂移、假数据或违规出网。

### 非阻塞问题

| # | 严重度 | 问题 | 位置 | 证据 | 建议 |
|---|---|---|---|---|---|
| F-1 | low（契约文档缝隙） | §2 写「`status==='error'` → `data:null`」，但 §5.2 要求 `steam_price` 全部未命中时回传全 `not_found` 的 `rows`；实测 `data` 非 null。§12 D-6a 只覆盖了「部分命中=ok」，未覆盖这一例 | 实现：`src/service.ts:434`；契约：`docs/steam-price-contract.md:91`（§2 类型注释）、`:828`（D-6a） | `node t-core.mjs C3a`：`status=error, stage=not_found, data.rows=[{state:'not_found'}]` | 契约 §2 补一句「唯一例外：`steam_price` 全未命中时 `data` 携带 `rows`（§5.2）」；**实现不改** |
| F-2 | **medium**（工具路径偏离 §12.1） | §12.1「`limit`/`minMc` 等非整数 → `bad_input`」只在**路由路径**成立；**工具路径**被 `defineTool` 的 schema 先拦下，抛 `ToolArgsError`，模型侧看不到 §2 信封 | `src/tools.ts:55,88,102,104`（`type:'integer'`）、`src/tools.ts:70`（`games` array）；对照 `src/service.ts:151-157`（`intArg` 的 bad_input 分支） | `node t-core.mjs C10b`：工具 `steam_deals({limit:2.5})` → `THROW ToolArgsError: invalid arguments: "limit" must be an integer`；路由 `GET /deals?limit=2.5` → HTTP 200 + `参数不合法：limit 必须是整数` | 二选一：① schema 放宽为 `number`/`string` 并在 `service` 判 → 工具也回统一信封；② 在 §12.1 明确「工具路径以宿主 schema 拒绝为准，信封只保证 schema 内取值」。两者都需同步 `smoke.mjs` 断言 |
| F-3 | low（死分支 / 契约不可达项） | 多批逻辑（`≤BATCH` 分批 + 批间 300 ms）在 `GAMES_MAX=20` 且 `BATCH=20` 下**永不触发**；§9.2 的「>20 分批」验收无法经工具/路由构造 | `src/registry.ts:10`（BATCH=20）、`:69`（GAMES_MAX=20）；`src/service.ts:401-414`（循环与 `sleep(BATCH_DELAY_MS)`） | `node t-core.mjs C8a`（21 项 → bad_input）、`C8b`（20 项 → 上游连接数 **1**）、`C8c`（脚本 22 项走 2 批 rc=0） | 契约 §3 R-11 或 §9.2 记一句「多批分支当前不可达（上限=批量）」；若确实想支持 >20，放开 `GAMES_MAX` 并加一条多批用例 |
| F-4 | info | 回落成功后**不记** `channel_failed`，只剩 `channel_fallback: proxy→direct`；代理失败原因只在不落地的 `errors[]` 里，用户/页签看不到为什么降级 | `src/http.ts:269`（回落备注）vs `:274`（失败原因仅内部累积，成功路径不回写 `notes`） | `node t-fail.mjs F2`：`warnings=["channel_fallback: proxy→direct","truncated: 10→3"]`，`failedChannels=[]` | 合同 §4.2 注 3 允许（「可选」），不要求改；若想排障友好，可在回落成功时补一条 `channel_failed: proxy: …` 形态的 warning |
| F-5 | info（契约文档内部不一致） | §4.2 伪代码写 `'User-Agent': cfg.userAgent ?? UA`，而 §6.1 明确 `userAgent` **不进配置**、实现写死在 `registry.ts` | 契约 `docs/steam-price-contract.md:226`；实现 `src/registry.ts:18`、`src/http.ts:233` | `node t-core.mjs C5b`：`UA` 常量 = `dsh-steam-price/1.0 (+dsh-plugin)`、`headerLineOk=true`；`config.ts` 无 `userAgent` 字段 | 删掉 §4.2 里的 `cfg.userAgent ??`，改为 `UA`（文档笔误） |

另记两条**环境/差异说明**（不判缺陷）：

- **E-1 直连波动**：18:02–18:11 本机直连 Steam 全 timeout（`curl --noproxy`、Node fetch 皆然），18:12 起恢复。因此「坏代理回落仍出数据」该项在 18:02–18:11 时段属 `not-run`，恢复后由 F2 实测通过；两段证据均已保留。
- **E-2 appids 逗号编码**：`registry.ts:43` 用 `URLSearchParams` 拼 `appids`，逗号被编码为 `%2C`（`appids=570%2C730`），与脚本的字面逗号形式不同。Steam 接受该形式（C8b：20 个 appid 单请求拿到 20 行），语义等价，仅登记。

---

## 8. not-run / not-measured（按 §12.2，禁止写成通过）

| 项 | 状态 | 原因 |
|---|---|---|
| `https://` 形式代理 | **not-run** | 按 §12 D-1/§12.2 不硬测；本机只有 `http://127.0.0.1:7892` |
| 真机装进 web profile（V1–V7） | **not-run** | 归 T6；需重启宿主，本轮未做 |
| 宿主侧取消（`exec.signal` 贯通到请求） | **not-measured** | 传递链已实现（`tools.ts:37-41` → `service` → `http.ts:238,273`），未构造取消场景 |
| 价格/折扣数字的**正确性**（是否等于商店页实时价） | **not-measured** | 只断言结构与状态；数值仅代表 2026-11-28 18:0x–18:2x 快照，且仅用于「与脚本同一时点一致」的比对 |
| 页签真机渲染、首屏是否只拉 specials（U-5） | **not-run** | T3/T5/T6 范围；本轮只跑离线 `client-ssr.mjs`（rc=0） |
| 插件 >20 appid 的多批行为 | **not-run（不可达）** | F-3：契约上限使其不可构造 |

---

## 9. 复现命令汇总（退出码均为实测）

```bash
# 0) 快照与宿主侧构建（不写仓库）
cd /root/github/repos/dsh-plugin-steam-price
tar -cf - --exclude=.git --exclude=node_modules --exclude=lib . | (mkdir -p /tmp/steam-v1 && cd /tmp/steam-v1 && tar -xf -)
ln -s "$PWD/node_modules" /tmp/steam-v1/node_modules && cd /tmp/steam-v1 && npx tsc -p tsconfig.json   # rc=0
# 宿主侧 8 个 .js 与仓库逐字节比对（client.js 需另跑 tsconfig.client.json，不属于 T4 判据）
for f in config http index registry routes service tools types; do
  diff -q /root/github/repos/dsh-plugin-steam-price/lib/$f.js /tmp/steam-v1/lib/$f.js || echo "DIFF $f"
done                                                                                                      # 无输出 = 全同

# 1) 上游口径探针（12 项）
python3 /tmp/steam-v1/probe.py                                                                            # rc=0

# 2) 语义对照（30 条）：工具 × 原脚本 --json
node /tmp/steam-v1/t-core.mjs                                                                             # rc=0, 30/30 PASS
node /tmp/steam-v1/t-core.mjs C1a      # 单条：rc=0
python3 /root/.hermes/skills/steam-price/scripts/steam_price.py --json price 艾尔登法环                    # rc=0

# 3) 失败面与通道（5 条）
node /tmp/steam-v1/t-fail.mjs                                                                             # rc=0, 5/5 PASS

# 4) 同源路由（3 条：真实可打 / 失败仍 200 / 挂载形状）
node /tmp/steam-v1/t-route.mjs                                                                            # rc=0, 3/3 PASS

# 5) 仓库自带离线校验
cd /root/github/repos/dsh-plugin-steam-price
node scripts/routes-shape.mjs                                                                             # rc=0
node scripts/smoke.mjs                                                                                    # rc=0（102 ✓ / 0 ✗）
node scripts/smoke.mjs --negative                                                                         # rc=0
cd /tmp/steam-v2 && npm run build && node scripts/client-ssr.mjs                                          # rc=0 / rc=0
```

关键对照命令（脚本侧，可逐条重跑）：

```bash
S=/root/.hermes/skills/steam-price/scripts/steam_price.py
python3 $S --json search 艾尔登法环        # rc=0
python3 $S --json search 最终幻想          # rc=3（0 条）
python3 $S --json price 570 730 1172470 271590 2778580 9999999   # rc=0
python3 $S --json price zzzz-no-such-game-9999x                  # rc=1
python3 $S --json specials 10                                    # rc=0
python3 $S --json deals 5 --min-off 50 --min-mc 70               # rc=0
python3 $S --json lows 1245620                                   # rc=0
python3 $S --json lows 9999999                                   # rc=0（脚本不校验存在性，报「免费/无价格档」）
```

---

## 10. 逐项结论对照任务书

| 任务书必做项 | 覆盖用例 | 结论 |
|---|---|---|
| 1) 中文名查价 / 多作取首个 / 纯 appid | C1a C1b C1c C1d C1e | 通过 |
| 2) 免费作与未单独定价/DLC 如实报 | C2a C2b C2c C2d + P3/P6 | 通过（不猜价） |
| 3) `not_found` / `upstream_error` / `timeout`，stage 必须在注册表 | C3a C3b F2b F4（全部用例另用 `envOk` 断言 stage∈{'' ,bad_input, not_found, upstream_error, timeout}） | 通过 |
| 4) specials top5 降序 + 国区中文名 | C4 C4b | 通过 |
| 5) deals min-off/min-mc + CheapShark UA | C5a C5b C5c + P10 | 通过（UA 必需性双向验证：curl UA 400 / 插件 UA 200） |
| 6) lows 双币种 + `/games?title=` 的 `cheapest` + 无折扣 | C6a C6b C6c C6d C6e + P7/P11 | 通过（废弃端点零使用） |
| 7) 通道兜底（坏代理 → 直连出数据） | F1 F2 F2b F4 | 通过（真实数据；含关兜底负向） |
| 8) 批量边界 >20 | C8a C8b C8c C8d | 通过（插件按契约拒绝、20 项单批不丢；多批分支不可达见 F-3） |
| 9) 路由形状（`requestBody='buffered'`） | 仓库 `routes-shape.mjs` + R3 | 通过（rc=0，5/5） |
| 10) 同源路由实际可打（§2 信封） | R1 R2 | 通过（5/5 200 + 信封；失败场景亦 200） |

---

*报告生成：2026-11-28 18:22（Asia/Shanghai）。本文件是本次验证唯一写入仓库的文件；其余动作均为只读或发生在 `/tmp`。*
