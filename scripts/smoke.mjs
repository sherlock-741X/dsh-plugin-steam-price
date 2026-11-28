/** 无宿主冒烟（契约 §9.2 ③，S1–S9）：①工具注册（恰好 5 个 steam_*）②真实只读联网探测。
 *  只断言结构与状态，不断言任何价格数字（行情会变）。
 *
 * 用法：
 *   node scripts/smoke.mjs            S1–S9（S9 在同一进程里用配置覆盖跑：坏代理 + 关直连）
 *   node scripts/smoke.mjs --negative 只跑 S9（负向通道测试）
 * 纯只读 GET，不写任何文件、不引用任何外部工具目录。网络抖动导致的失败直接如实退出 1，不放宽断言。 */
import { CONFIG_DEFAULTS, liveConfig } from '../lib/config.js'
import { name, inject } from '../lib/index.js'
import { registerSteamTools } from '../lib/tools.js'
import { deals, lows, price, search, specials } from '../lib/service.js'
import { discountTag } from '../lib/registry.js'

const negativeOnly = process.argv.includes('--negative')

const expectedTools = ['steam_deals', 'steam_lows', 'steam_price', 'steam_search', 'steam_specials']
const expectedDescriptions = {
  steam_search: /只读.*status=ok.*no_data.*error.*storesearch/,
  steam_price: /只读.*国区现价.*not_found.*status=ok.*error/,
  steam_specials: /只读.*特惠榜.*快照口径.*status=ok.*no_data/,
  steam_deals: /只读.*CheapShark.*Metacritic.*title_cn.*status=ok.*no_data/,
  steam_lows: /只读.*全店史低.*全店口径.*status=ok.*error/,
}

function makeTools(overrides) {
  const registered = []
  const ctx = { tools: { register: (t) => registered.push(t) } }
  registerSteamTools(ctx, liveConfig({ ...CONFIG_DEFAULTS, ...overrides }))
  return registered
}

function pick(registered, toolName) {
  const t = registered.find((x) => x.name === toolName)
  if (t === undefined) throw new Error(`工具未注册: ${toolName}`)
  return t
}

/** 经工具定义执行（与宿主同一条路径：defineTool → service），返回信封。 */
const run = (registered, toolName, args) => pick(registered, toolName).execute(args, { signal: new AbortController().signal })

let fail = 0
const check = (label, ok, detail = '') => {
  if (!ok) fail = 1
  console.log(`    ${ok ? '✓' : '✗'} ${label}${detail !== '' ? `  ${detail}` : ''}`)
}
const isObject = (v) => v !== null && typeof v === 'object'

const envelopeKeys = ['ok', 'status', 'stage', 'text', 'queried_at', 'elapsed_ms', 'count', 'warnings', 'data']
const stages = ['', 'bad_input', 'not_found', 'upstream_error', 'timeout']

/** §2 信封形状：8 个字段齐全、类型正确、ok 与 status 一致、stage 只在 error 时非空。 */
function envelopeOk(label, r) {
  check(`${label} 信封 8 字段`, envelopeKeys.every((k) => k in r) && Object.keys(r).length === envelopeKeys.length, Object.keys(r).join(','))
  check(`${label} status/stage 合法`, ['ok', 'no_data', 'error'].includes(r.status) && stages.includes(r.stage), `${r.status}/${JSON.stringify(r.stage)}`)
  check(`${label} ok 与 status 一致`, r.ok === (r.status !== 'error') && (r.status === 'error') === (r.stage !== ''))
  check(`${label} 基础字段类型`, typeof r.text === 'string' && typeof r.queried_at === 'string' && !Number.isNaN(Date.parse(r.queried_at))
    && Number.isFinite(r.elapsed_ms) && Number.isInteger(r.count) && Array.isArray(r.warnings) && r.warnings.every((w) => typeof w === 'string'))
}

const isEnv = (v) => v === undefined || v === null
const num = (v) => (isEnv(v) ? undefined : Number(v))
const query = (v) => (isEnv(v) ? undefined : String(v))

/** 入参归一化：信封里的数字字段来自 query/body，统一成 service 的入参形状再交给 service。 */
const argsOf = {
  search: (a) => ({ term: query(a.term), limit: num(a.limit) }),
  price: (a) => (isObject(a) && Array.isArray(a.games) ? { games: a.games.map(String) } : { games: a?.games }),
  specials: (a) => ({ limit: num(a.limit) }),
  deals: (a) => ({ limit: num(a.limit), minOff: num(a.minOff), minMc: num(a.minMc) }),
  lows: (a) => ({ game: query(a.game) }),
}

/** service 函数名 = 工具名去掉 steam_ 前缀。 */
const serviceOf = { steam_search: search, steam_price: price, steam_specials: specials, steam_deals: deals, steam_lows: lows }

/** 路由与工具必须给出逐字相同的结果：同一入参分别经 service 与工具跑一遍，比对 status/stage/text。 */
async function sameAsService(registered, toolName, args, label) {
  const viaTool = await run(registered, toolName, args)
  const viaService = await serviceOf[toolName](argsOf[toolName]?.(args) ?? args, { cfg: liveConfig({ ...CONFIG_DEFAULTS }) })
  const same = viaTool.status === viaService.status && viaTool.stage === viaService.stage && viaTool.text === viaService.text
  check(`${label} 路由/工具同源（status+stage+text 一致）`, same, same ? '' : `${viaService.status}/${viaService.stage} vs ${viaTool.status}/${viaTool.stage}`)
  return viaTool
}

if (negativeOnly) {
  console.log('[S9] 失败路径：useDirectFallback:false + proxyUrl=http://127.0.0.1:9')
  const neg = makeTools({ useDirectFallback: false, proxyUrl: 'http://127.0.0.1:9' })
  const t0 = Date.now()
  const r = await run(neg, 'steam_specials', {})
  console.log(`    status=${r.status} stage=${JSON.stringify(r.stage)} data=${r.data} warnings=${JSON.stringify(r.warnings)} ${Date.now() - t0}ms`)
  check('S9 status=error', r.status === 'error')
  check("S9 stage∈{upstream_error,timeout}", r.stage === 'upstream_error' || r.stage === 'timeout')
  check('S9 data===null', r.data === null)
  check('S9 text 不夹带底层报错', r.stage === 'timeout' ? r.text === '读取超时，稍后再试' : r.text.startsWith('上游通道不可达（代理与直连均失败）：'), r.text)
  check('S9 没有偷偷直连（warnings 只含 proxy 一条通道失败）', r.warnings.filter((w) => w.startsWith('channel_failed:')).length === 1 && r.warnings.some((w) => w.startsWith('channel_failed: proxy:')), JSON.stringify(r.warnings))
  console.log(fail === 0 ? '\n全部通过' : '\n有失败项')
  process.exit(fail)
}

// ---------- S1 注册 ----------

const registered = makeTools({})
const names = registered.map((t) => t.name).sort()
console.log('[S1] 注册工具名集合:', names.join(', '))
check('S1 恰好 5 个 steam_* 工具', JSON.stringify(names) === JSON.stringify(expectedTools), registered.length + ' 个')
check('S1 插件导出 name / inject', name === 'dsh-plugin-steam-price' && JSON.stringify(inject) === JSON.stringify(['tools']), `${name} ${JSON.stringify(inject)}`)
for (const t of registered) {
  const props = Object.keys(t.parameters.properties ?? {}).sort()
  const expect = { steam_deals: ['limit', 'minMc', 'minOff'], steam_lows: ['game'], steam_price: ['games'], steam_search: ['limit', 'term'], steam_specials: ['limit'] }[t.name]
  check(`S1 ${t.name} 参数面`, JSON.stringify(props) === JSON.stringify(expect), props.join(','))
  check(`S1 ${t.name} description（中文 + 触发场景 + 三态）`, expectedDescriptions[t.name].test(t.description) && /触发：/.test(t.description))
  const out = t.output.schema.properties
  check(`S1 ${t.name} output.schema 8 字段全 required（data: json）`, JSON.stringify(Object.keys(out)) === JSON.stringify(envelopeKeys) && JSON.stringify(t.output.schema.required) === JSON.stringify(envelopeKeys.filter((k) => k !== 'data')) && Object.keys(out.data).length === 0)
}

// ---------- S2–S8 ----------

const has = (arr, pred) => Array.isArray(arr) && arr.every(pred)

console.log('[S2] steam_search({term:"艾尔登法环"})')
let r = await run(registered, 'steam_search', { term: '艾尔登法环' })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} count=${r.count} warnings=${JSON.stringify(r.warnings)}`)
envelopeOk('S2', r)
check("S2 status='ok'", r.status === 'ok', r.text)
if (r.status === 'ok') {
  check('S2 items[0].appid===1245620', r.data.items[0]?.appid === 1245620, String(r.data.items[0]?.appid))
  check("S2 currency==='CNY'", r.data.items[0]?.currency === 'CNY', String(r.data.items[0]?.currency))
  check('S2 金额为整数分且 *_text 自算（R-09/R-17）', r.data.items.every((i) => [i.initial_cents, i.final_cents].every((c) => c === null || Number.isInteger(c))
    && r.data.items.every((i) => (i.final_cents === null ? i.final_text === null : i.final_text === '¥' + (i.final_cents / 100).toFixed(2)))))
}

console.log('[S3] steam_price({games:["570"]})')
r = await run(registered, 'steam_price', { games: ['570'] })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} count=${r.count}`)
envelopeOk('S3', r)
check("S3 status='ok'", r.status === 'ok', r.text)
check("S3 rows[0].state==='free'", r.data?.rows?.[0]?.state === 'free', JSON.stringify(r.data?.rows?.[0]?.state))
check('S3 免费行不编价格（金额字段全 null）', r.data?.rows?.[0]?.initial_cents === null && r.data?.rows?.[0]?.final_cents === null)

console.log('[S4] steam_price({games:["艾尔登法环","zzzz-no-such-game-9999x"]})')
r = await run(registered, 'steam_price', { games: ['艾尔登法环', 'zzzz-no-such-game-9999x'] })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} count=${r.count} not_found=${JSON.stringify(r.data?.not_found)}`)
envelopeOk('S4', r)
check("S4 status='ok'", r.status === 'ok', r.text)
check('S4 not_found.length===1', r.data?.not_found?.length === 1)

console.log('[S5] steam_specials({limit:5})')
r = await run(registered, 'steam_specials', { limit: 5 })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} count=${r.count} upstream=${r.data?.upstream_count}`)
envelopeOk('S5', r)
check("S5 status='ok'", r.status === 'ok', r.text)
check('S5 items.length<=5', Array.isArray(r.data?.items) && r.data.items.length <= 5)
check('S5 折扣降序（R-21）', has(r.data?.items, (i, k, a) => k === 0 || a[k - 1].discount_percent >= i.discount_percent))
check('S5 text 带查询时间（R-44）', /数据时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(r.text))

console.log('[S6] steam_deals({limit:5,minOff:50,minMc:70})')
r = await run(registered, 'steam_deals', { limit: 5, minOff: 50, minMc: 70 })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} count=${r.count} fetched=${r.data?.fetched} name_fail=${r.data?.name_lookup_failed} warnings=${JSON.stringify(r.warnings)}`)
envelopeOk('S6', r)
check("S6 status='ok'", r.status === 'ok', r.text)
check('S6 每行 savings_percent>=50 且 metacritic_score>=70', has(r.data?.rows, (x) => x.savings_percent >= 50 && x.metacritic_score >= 70))
check('S6 USD 字段为字符串原样、店铺名已映射', has(r.data?.rows, (x) => typeof x.sale_price_usd === 'string' && x.store_id === '1' && x.store_name === 'Steam'))
check('S6 savings_percent 保留 1 位小数（R-37）', has(r.data?.rows, (x) => x.savings_percent === Number(Number(x.savings_raw).toFixed(1))))

console.log('[S7] steam_lows({game:"1245620"})')
r = await run(registered, 'steam_lows', { game: '1245620' })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} ${r.text}`)
envelopeOk('S7', r)
check("S7 status='ok'", r.status === 'ok')
check('S7 appid===1245620', r.data?.appid === 1245620)
check('S7 all_store_low_usd.price 为非空字符串', typeof r.data?.all_store_low_usd?.price === 'string' && r.data.all_store_low_usd.price !== '', String(r.data?.all_store_low_usd?.price))

console.log('[S8] 参数非法 → error/bad_input')
for (const [label, toolName, args, reason] of [
  ['steam_price({games:[]})', 'steam_price', { games: [] }, /games 不能为空/],
  ['steam_search({term:"  "})', 'steam_search', { term: '  ' }, /term 不能为空/],
  ['steam_lows({game:""})', 'steam_lows', { game: '' }, /game 不能为空/],
]) {
  r = await run(registered, toolName, args)
  envelopeOk(label, r)
  check(`${label} error/bad_input/data=null`, r.status === 'error' && r.stage === 'bad_input' && r.data === null && /^参数不合法：/.test(r.text) && reason.test(r.text), r.text)
}

console.log('[§10] no_data 抽查：steam_search({term:"zzzz-no-such-game-9999x"})')
r = await run(registered, 'steam_search', { term: 'zzzz-no-such-game-9999x' })
console.log(`    ${r.status} ${JSON.stringify(r.stage)} ${r.text}`)
envelopeOk('no_data', r)
check('no_data：ok=true / stage="" / data 为空集合', r.status === 'no_data' && r.ok === true && r.stage === '' && Array.isArray(r.data?.items) && r.data.items.length === 0)

console.log('[§7.1] 路由与工具同源')
for (const [label, toolName, args] of [
  ['search ok', 'steam_search', { term: '艾尔登法环' }],
  ['price 部分成功', 'steam_price', { games: ['艾尔登法环', 'zzzz-no-such-game-9999x'] }],
  ['price bad_input', 'steam_price', { games: [] }],
  ['lows 未找到', 'steam_lows', { game: 'zzzz-no-such-game-9999x' }],
]) {
  const viaTool = await sameAsService(registered, toolName, args, label)
  check(`${label} 状态符合预期`, label.includes('bad_input') ? viaTool.stage === 'bad_input' : label.includes('未找到') ? viaTool.stage === 'not_found' : viaTool.status === 'ok')
}

// ---------- S9 失败路径（配置覆盖，不需要真的断网） ----------

console.log('[S9] 失败路径：useDirectFallback:false + proxyUrl=http://127.0.0.1:9')
const neg = makeTools({ useDirectFallback: false, proxyUrl: 'http://127.0.0.1:9' })
const t0 = Date.now()
r = await run(neg, 'steam_specials', {})
console.log(`    status=${r.status} stage=${JSON.stringify(r.stage)} data=${r.data} warnings=${JSON.stringify(r.warnings)} ${Date.now() - t0}ms`)
check('S9 status=error', r.status === 'error')
check("S9 stage∈{upstream_error,timeout}", r.stage === 'upstream_error' || r.stage === 'timeout')
check('S9 data===null', r.data === null)

// ---------- S10 折扣为 0 不打 -0%（R-19；只断言结构，不断言价格） ----------

console.log('[S10] 折扣文本：discount=0 不打标记，>0 才打 -N%（R-19）')
check('S10 discountTag(0) 为空、discountTag(12) 为 " -12%"', discountTag(0) === '' && discountTag(12) === ' -12%')
/** 文本里的折扣标记必须与 discount_percent 完全对应：0 → 无标记；N>0 → 恰好一个 -N%。 */
const tagMatches = (text, percent) => {
  const tags = [...String(text).matchAll(/-(\d+)%/g)].map((m) => Number(m[1]))
  return percent === 0 ? tags.length === 0 : tags.length === 1 && tags[0] === percent
}
const priceRun = await run(registered, 'steam_price', { games: ['1245620'] })
console.log(`    price 1245620: ${priceRun.text}`)
if (priceRun.status === 'ok') {
  check("S10 price 1245620 的 text 不含 '-0%'", !priceRun.text.includes('-0%'), priceRun.text)
  for (const row of priceRun.data?.rows ?? []) {
    if (row.state !== 'priced') continue
    // 取信封 text 里属于这一行的片段（以「名称」开头），折扣标记必须与 discount_percent 对应。
    const label = `「${row.name !== '' ? row.name : row.query}」`
    const start = priceRun.text.indexOf(label)
    const part = start < 0 ? '' : priceRun.text.slice(start).split('；')[0]
    check(`S10 price 行 discount=${row.discount_percent} 文本标记对应`, tagMatches(part, row.discount_percent), part)
  }
}
const lowRun = await run(registered, 'steam_lows', { game: '1245620' })
console.log(`    lows 1245620: ${lowRun.text} | steam_now.text=${JSON.stringify(lowRun.data?.steam_now?.text)}`)
if (lowRun.status === 'ok') {
  check("S10 lows 信封 text 与 steam_now.text 不含 '-0%'", !lowRun.text.includes('-0%') && !String(lowRun.data?.steam_now?.text).includes('-0%'))
  if (lowRun.data?.steam_now?.state === 'priced') check('S10 lows steam_now.text 折扣标记对应', tagMatches(lowRun.data.steam_now.text, lowRun.data.steam_now.discount_percent))
  if (lowRun.data?.current_best_usd != null) check('S10 lows 当前最低折扣标记对应', tagMatches(lowRun.text.split('；').find((part) => part.startsWith('当前全店最低')) ?? '', lowRun.data.current_best_usd.cut_percent))
}
const spRun = await run(registered, 'steam_specials', { limit: 5 })
if (spRun.status === 'ok') {
  check("S10 specials text 不含 '-0%'", !spRun.text.includes('-0%'), spRun.text.slice(0, 80))
  // 每条（含首条）在信封 text 里的片段：名称后紧跟的折扣标记与 discount_percent 对应。
  check('S10 specials 每条（含首条）折扣标记对应', has(spRun.data?.items, (i) => {
    const seg = `${i.name}${discountTag(i.discount_percent)} `
    return spRun.text.includes(seg) && tagMatches(seg, i.discount_percent)
  }))
}
const dlRun = await run(registered, 'steam_deals', { limit: 3 })
if (dlRun.status === 'ok') {
  check("S10 deals text 不含 '-0%'", !dlRun.text.includes('-0%'), dlRun.text.slice(0, 80))
  check('S10 deals 每行折扣标记对应', has(dlRun.data?.rows, (x) => {
    const seg = `${x.title_cn !== '' ? x.title_cn : x.title}${discountTag(Math.round(x.savings_percent))} $${x.sale_price_usd}`
    return dlRun.text.includes(seg)
  }))
}

console.log(fail === 0 ? '\n全部通过' : '\n有失败项')
process.exit(fail)
