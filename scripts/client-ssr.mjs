/** 客户端包离线自检 + mock SSR 渲染预览（无宿主、无网络、不启真浏览器）。契约 §9.2 ②。
 *  ① loader id / 导出 / 两个 slot 注册声明 / apply 返回 dispose
 *  ② 纯函数口径（stage→文案、R-19、20 项截断）
 *  ③ 用 mock 信封渲染 SteamView，断言三块标题与空态/错误态文案，产出 preview/index.html
 *  用法：node scripts/client-ssr.mjs [--no-preview] */
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(new URL('../package.json', import.meta.url))

/** react-dom 仅离线校验用（devDependencies），只认本仓库 node_modules；缺了直接非 0 退出，不借兄弟插件的安装。 */
const NM = fileURLToPath(new URL('../node_modules', import.meta.url))
if (!existsSync(`${NM}/react-dom/server.js`) || !existsSync(`${NM}/react/index.js`)) {
  console.log('✗ 本仓库缺少 react-dom（或 react）：请在仓库根执行 npm install --no-audit --no-fund')
  process.exit(2)
}
const React = require(`${NM}/react`)
const { renderToStaticMarkup } = require(`${NM}/react-dom/server`)

let def = null
globalThis.window = { __ModuleLoader__: { load: (d) => { def = d } } }
require(fileURLToPath(new URL('../lib/client.js', import.meta.url)))
const mod = def === null ? null : (() => {
  const d = def
  return d.factory((id) => (id === 'react' ? React : require(id.startsWith('.') ? `${NM}/${id.slice(2)}` : id)))
})()

let failed = 0
const check = (name, ok) => { console.log(`  ${ok ? '✓' : '✗'} ${name}`); if (!ok) failed += 1 }
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ── ① 注册声明 ──
console.log('[① loader 与导出]')
check('loader id === dsh-plugin-steam-price', mod !== null && def.id === 'dsh-plugin-steam-price')
if (mod === null) { console.log('  ✗ 客户端包未注册到 window.__ModuleLoader__'); process.exit(1) }
console.log('导出:', Object.keys(mod).join(', '))
check('inject === [\"slots\"]', eq(mod.inject, ['slots']))
check('导出 apply / SteamPage / SteamView 均为函数', [mod.apply, mod.SteamPage, mod.SteamView].every((f) => typeof f === 'function'))

const calls = []
const dispose = mod.apply({
  slots: {
    inject: (name, cb) => { calls.push(['inject', name]); cb() },
    register: (decl, comp) => { calls.push(['register', decl, decl.name === 'sidebar.panellist' ? typeof comp : typeof comp]); return () => {} },
  },
})
for (const c of calls) console.log('  ', JSON.stringify(c[1]))
const sidebar = calls.find((c) => c[0] === 'register' && c[1].name === 'sidebar.panellist')
const main = calls.find((c) => c[0] === 'register' && c[1].name === 'main')
check('inject sidebar.panellist', calls.some((c) => c[0] === 'inject' && c[1] === 'sidebar.panellist'))
check('inject main', calls.some((c) => c[0] === 'inject' && c[1] === 'main'))
check('sidebar 声明 {name, id, order:45} 且 label 为函数', sidebar !== undefined && sidebar[1].id === 'dsh-plugin-steam-price' && sidebar[1].order === 45 && typeof sidebar[1].label === 'function' && sidebar[1].label() === 'Steam 特惠')
check('main 声明 {name, key}', main !== undefined && main[1].key === 'dsh-plugin-steam-price')
check('注册次数恰为 2', calls.filter((c) => c[0] === 'register').length === 2)
check('图标为函数（自绘，非第三方组件）', sidebar[2] === 'function' && main[2] === 'function')
check('apply 返回 dispose', typeof dispose === 'function')
if (typeof dispose === 'function') { dispose(); check('dispose 可调用', true) }

// ── ② 纯函数口径 ──
console.log('[② 纯函数口径]')
const at = '2026-11-28T09:52:32.000Z'
const env = (status, stage, text, data = null) => ({ ok: status === 'ok', status, stage, text, queried_at: at, elapsed_ms: 12, count: 0, warnings: [], data })
check('upstream_error → 契约文案', mod.errorNotice(env('error', 'upstream_error', '上游通道不可达（代理与直连均失败）：x')) === '读取失败：上游通道不可达（代理与直连都失败）')
check('timeout → 契约文案', mod.errorNotice(env('error', 'timeout', '读取超时，稍后再试')) === '读取超时，稍后再试')
check('bad_input → 参数不合法：<reason>', mod.errorNotice(env('error', 'bad_input', '参数不合法：games 至少 1 项')) === '参数不合法：games 至少 1 项')
check('not_found → 透出信封 text', mod.errorNotice(env('error', 'not_found', '未找到：x（可换英文关键词重试）')) === '未找到：x（可换英文关键词重试）')
check('R-19 discountText(0)/(0.4)/(-1) 均为空', mod.discountText(0) === '' && mod.discountText(0.4) === '' && mod.discountText(-1) === '')
check('R-19 discountText(0.6)=-1% / 75 / 74.6 取整', mod.discountText(0.6) === '-1%' && mod.discountText(75) === '-75%' && mod.discountText(74.6) === '-75%')
check('R-18 fmtYuan(29800)=¥298.00', mod.fmtYuan(29800) === '¥298.00')
check('F-7 诊断前缀', mod.diagnosticText('channel_fallback: proxy→direct') === '诊断：channel_fallback: proxy→direct')
check('queried_at UTC → 本地 HH:mm', mod.localClock(at) === new Date(at).toTimeString().slice(0, 5))
const pg = mod.parseGames('艾尔登法环，570, 艾尔登法环\n巫师3、730; ;;')
check('逗号/中文逗号/换行分隔 + 去重', eq(pg, { games: ['艾尔登法环', '570', '巫师3', '730'], total: 4 }))
const pg25 = mod.parseGames(Array.from({ length: 25 }, (_, i) => `g${i}`).join('\n'))
check('前端按 20 项上限截断', pg25.games.length === 20 && pg25.total === 25)

// ── ③ mock SSR ──
console.log('[③ mock SSR]')
const noop = () => {}
const actions = { onTab: noop, onRefresh: noop, onSort: noop, onMinOff: noop, onMinMc: noop, onPriceDraft: noop, onPriceSubmit: noop, onSearchDraft: noop, onSearchSubmit: noop, onPick: noop, onLowsDraft: noop, onLowsSubmit: noop }
const idle = () => ({ env: null, loading: false, err: '', stale: false, errEnv: null })
const ok = (data, warnings = []) => ({ env: { ...env('ok', '', '', data), warnings }, loading: false, err: '', stale: false, errEnv: null })
const noData = (data) => ({ env: env('no_data', '', '', data), loading: false, err: '', stale: false, errEnv: null })
const erroredRaw = (stage, text, notice, data = null) => ({ env: null, loading: false, err: notice, stale: false, errEnv: data === null ? null : env('error', stage, text, data) })
const errored = (stage, text, prev = null, data = null) => ({ env: prev, loading: false, err: mod.errorNotice(env('error', stage, text)), stale: prev !== null, errEnv: data === null ? null : env('error', stage, text, data) })
const loading = () => ({ env: null, loading: true, err: '', stale: false, errEnv: null })

const specials = [
  { appid: 1245620, name: '艾尔登法环', discount_percent: 75, original_cents: 27900, final_cents: 6975, original_text: '¥ 279.00', final_text: '¥ 69.75', currency: 'CNY', header_image: '' },
  { appid: 1091500, name: '赛博朋克 2077', discount_percent: 50, original_cents: 29800, final_cents: 14900, original_text: '¥ 298.00', final_text: '¥ 149.00', currency: 'CNY', header_image: '' },
]
const deals = { rows: [
  { appid: 620, title: 'Portal 2', title_cn: '传送门 2', store_name: 'Steam', sale_price_usd: '1.99', normal_price_usd: '9.99', savings_percent: 80.1, metacritic_score: 95, steam_rating_percent: 98, deal_id: 'd1' },
  { appid: null, title: 'Some Pack', title_cn: '', store_name: 'Fanatical', sale_price_usd: '1.49', normal_price_usd: '39.99', savings_percent: 96.2, metacritic_score: null, steam_rating_percent: null, deal_id: 'd2' },
] }
const price = { rows: [
  { query: '艾尔登法环', appid: 1245620, name: '艾尔登法环', state: 'priced', initial_text: '¥ 279.00', final_text: '¥ 69.75', final_formatted: '¥ 69.75', discount_percent: 75, note: '' },
  { query: '570', appid: 570, name: 'Dota 2', state: 'free', initial_text: null, final_text: null, final_formatted: null, discount_percent: 0, note: '免费/无价格档' },
  { query: 'zzzz-no-such-game-9999x', appid: null, name: '', state: 'not_found', initial_text: null, final_text: null, final_formatted: null, discount_percent: 0, note: '' },
] }
const lows = {
  query: '1245620', appid: 1245620, name: '', title_en: 'ELDEN RING',
  steam_now: { state: 'priced', currency: 'CNY', initial_cents: 39800, final_cents: 29800, final_formatted: '¥ 298.00', discount_percent: 25, text: '¥298.00 (-25%)' },
  all_store_low_usd: { price: '29.99', cheapest_deal_id: 'c1' },
  current_best_usd: { price: '34.99', cut_percent: 75, normal_price: '39.99', store_id: '1', store_name: 'Steam' },
}

const noopOpen = () => {}
const base = { ...actions, onDealsOpen: noopOpen, dealsOn: false, stamp: at, search: idle(), minOff: 50, minMc: 0, priceDraft: '', priceHint: '', searchDraft: '', lowsDraft: '', sort: { key: 'discount_percent', dir: -1 }, specials: idle(), deals: idle(), price: idle(), lows: idle() }
const render = (over) => renderToStaticMarkup(React.createElement(mod.SteamView, { ...base, ...over }))
const FOOT = 'Steam 现价=国区 CNY；全店史低/最低=CheapShark USD（全店 30+ 正版店口径），两币种不可相减、不做汇率换算'

const html = {
  specialsOk: render({ tab: 'specials', specials: ok({ items: specials, upstream_count: 30, requested_limit: 30 }), dealsOn: true, deals: ok(deals) }),
  specialsNoData: render({ tab: 'specials', specials: noData({ items: [], upstream_count: 0, requested_limit: 30 }), dealsOn: true, deals: noData({ rows: [] }) }),
  specialsStale: render({ tab: 'specials', specials: ok({ items: specials, upstream_count: 2, requested_limit: 30 }), dealsOn: true, deals: errored('upstream_error', '上游通道不可达（代理与直连均失败）：ECONNRESET', { ...env('ok', '', '', deals), warnings: ['channel_fallback: proxy→direct'] }) }),
  loading: render({ tab: 'specials', specials: loading() }),
  dealsIdle: render({ tab: 'specials', specials: ok({ items: specials, upstream_count: 2, requested_limit: 30 }) }),
  priceIdle: render({ tab: 'price' }),
  priceCut: render({ tab: 'price', priceHint: '已按 20 项上限截断（共输入 25 项）' }),
  priceOk: render({ tab: 'price', price: ok(price) }),
  priceMiss: render({ tab: 'price', price: errored("not_found", "未找到：黑神话（可换英文关键词重试）") }),
  priceTimeout: render({ tab: 'price', price: errored('timeout', '读取超时，稍后再试') }),
  priceBad: render({ tab: 'price', price: errored('bad_input', '参数不合法：games 超过 20 项') }),
  priceSearch: render({ tab: 'price', search: noData({ items: [], requested_limit: 8, term: 'zzz' }) }),
  lowsOk: render({ tab: 'lows', lows: ok(lows) }),
  lowsNoCheap: render({ tab: 'lows', lows: ok({ ...lows, steam_now: null, all_store_low_usd: null, current_best_usd: null }) }),
  lowsMiss: render({ tab: 'lows', lows: errored("not_found", "未找到该游戏：nope（可换英文名重试）") }),
  upstream: render({ tab: 'specials', specials: errored('upstream_error', 'x') }),
  // F-2：not_found 文案带本次查询词（lowsDraft 即本次提交的入参）
  lowsMissWord: render({ tab: 'lows', lowsDraft: '艾尔登法环', lows: erroredRaw('not_found', '未找到：艾尔登法环（可换英文关键词重试）', mod.lowsNotFound('艾尔登法环')) }),
  // F-3：error 信封回传的 3 条 not_found 行
  priceErrRows: render({ tab: 'price', price: erroredRaw('not_found', '未找到：zzz（可换英文关键词重试）', mod.priceNotFound({ ok: false, status: 'error', stage: 'not_found', text: '', queried_at: at, elapsed_ms: 1, count: 0, warnings: [], data: { rows: [], not_found: ['甲游戏', '乙游戏', '丙游戏'] } }, ['提交词']), { rows: [
    { query: '甲游戏', appid: null, name: '', state: 'not_found', initial_text: null, final_text: null, final_formatted: null, discount_percent: 0, note: '' },
    { query: '乙游戏', appid: null, name: '', state: 'not_found', initial_text: null, final_text: null, final_formatted: null, discount_percent: 0, note: '' },
    { query: '丙游戏', appid: null, name: '', state: 'not_found', initial_text: null, final_text: null, final_formatted: null, discount_percent: 0, note: '' },
  ] }) }),
  // F-1：滑杆 0 + 0.4% 折扣的折扣流行，整页不得出现 -0%
  zeroOff: render({ tab: 'specials', dealsOn: true, minOff: 0, specials: ok({ items: [{ ...specials[1], discount_percent: 0.4 }], upstream_count: 1, requested_limit: 30 }), deals: ok({ rows: [{ ...deals.rows[0], savings_percent: 0.4 }] }) }),
}

for (const [k, v] of Object.entries(html)) {
  check(`${k}: 无 undefined/NaN/[object Object] 泄露`, !/undefined|NaN|\[object/.test(v))
}
const has = (k, text, note = '') => check(`${k} 含「${text}」${note}`, html[k].includes(text))
const lacks = (k, text) => check(`${k} 不含「${text}」`, !html[k].includes(text))

// 三块标题 + 顶部
has('specialsOk', 'Steam 特惠'); has('specialsOk', '国区现价 · 全店史低'); has('specialsOk', '>刷新<'); has('specialsOk', '数据时间 ')
has('specialsOk', '特惠榜'); has('specialsOk', '查价'); has('specialsOk', '史低'); has('specialsOk', '① Steam 特惠'); has('specialsOk', '② 全店折扣流')
// ① 字段：折扣 / 原价 → 现价 CNY / 中文名 / 跳商店页 / 条数上限
has('specialsOk', '-75%'); has('specialsOk', '¥ 279.00'); has('specialsOk', '¥ 69.75'); has('specialsOk', '艾尔登法环'); has('specialsOk', '仅显示前 2 条（上游共 30 条）')
has('specialsOk', 'href="https://store.steampowered.com/app/1245620"')
// ② 字段：折扣 / 现价 / 原价 USD / 好评率 / MC / title_cn 优先
has('specialsOk', '-80%'); has('specialsOk', '$1.99'); has('specialsOk', '$9.99'); has('specialsOk', '98%'); has('specialsOk', '>95<'); has('specialsOk', '传送门 2'); has('specialsOk', 'Some Pack')
has('specialsOk', '最低折扣'); has('specialsOk', '最低 MC'); has('specialsOk', FOOT)
// 空态
has('specialsNoData', '当前没有 Steam 特惠数据'); has('specialsNoData', '没有满足条件的折扣（可放宽最低折扣或 Metacritic）'); has('specialsNoData', FOOT)
// 骨架
has('loading', 'sp-skel'); lacks('loading', '当前没有 Steam 特惠数据')
// 错误态：保留上次数据 + 已过期 + 重试
has('specialsStale', '>已过期<'); has('specialsStale', '读取失败：上游通道不可达（代理与直连都失败）'); has('specialsStale', '>重试<'); has('specialsStale', '传送门 2')
// 查价
has('priceIdle', '输入游戏名或 appid，多个用逗号分隔'); has('priceOk', '折扣中'); has('priceOk', '>免费<'); has('priceOk', '艾尔登法环')
has('priceCut', '已按 20 项上限截断（共输入 25 项）'); has('priceMiss', '未找到：黑神话（可换英文关键词重试）'); has('priceTimeout', '读取超时，稍后再试'); has('priceTimeout', '>重试<')
// U-5 懒加载：首屏计划只有 specials；deals 未触发时只画占位
check('U-5 首屏取数计划只有 specials、没有 deals', eq(mod.mountPlan(), ['specials']))
has('dealsIdle', '加载全店折扣流'); has('dealsIdle', '艾尔登法环'); lacks('dealsIdle', '$1.99'); lacks('dealsIdle', 'class="sp-skel"'); lacks('dealsIdle', '没有满足条件的折扣')
has('specialsOk', '$1.99', '（dealsOn 后才出折扣流）')
// U-4：搜索空文案只在 no_data 出现
lacks('priceIdle', '没搜到'); lacks('priceOk', '没搜到'); has('priceIdle', '不知道 appid？按名字搜一下：')
// ── T5 评审回归（F-1 / F-2 / F-3 / F-4 / F-7）──
has('lowsMissWord', '未找到该游戏：艾尔登法环（可换英文名重试）')
for (const w of ['甲游戏', '乙游戏', '丙游戏']) has('priceErrRows', w, '（error 信封的 not_found 行）')
has('priceErrRows', '未找到：甲游戏、乙游戏、丙游戏（可换英文关键词重试）')
has('lowsOk', '¥298.00'); lacks('lowsOk', '¥ 298.00'); has('lowsOk', '$29.99')
check('F-2 查价 not_found 词优先取信封 not_found（本次提交词与信封不同）', mod.priceNotFound({ data: { rows: [], not_found: ['甲游戏'] } }, ['提交词']) === '未找到：甲游戏（可换英文关键词重试）' && mod.priceNotFound({ data: null }, ['提交词']) === '未找到：提交词（可换英文关键词重试）')
has('zeroOff', '不限'); lacks('zeroOff', '-0%')
{ const n = Object.values(html).reduce((acc, v) => acc + (v.match(/-0%/g) ?? []).length, 0); check('F-1 全部渲染结果里 -0% 出现 0 次', n === 0) }
has('specialsStale', '诊断信息（1）', '（warnings 折叠 + 前缀）'); lacks('specialsStale', '>⚠ ')
has('priceBad', '参数不合法：games 超过 20 项'); has('priceSearch', '没搜到，换个关键词（中文没命中时试英文名）')
// 史低：CNY + USD 双币种、名字命中、null 区块
has('lowsOk', '¥298.00', '（F-4 R-18）'); has('lowsOk', '$29.99'); has('lowsOk', '$34.99'); has('lowsOk', '名字命中：'); has('lowsOk', 'ELDEN RING'); has('lowsOk', 'Steam 现价（国区 · CNY）'); has('lowsOk', '全店史低（CheapShark · USD）')
has('lowsNoCheap', '全店史低：无数据（CheapShark 无该作记录）'); has('lowsNoCheap', '未知')
has('lowsMiss', '未找到该游戏：nope（可换英文名重试）'); has('lowsMiss', '输入一个游戏名或 appid')
has('upstream', '读取失败：上游通道不可达（代理与直连都失败）'); has('upstream', '>重试<')
// R-19
lacks('priceOk', '-0%')

if (failed > 0) { console.log(`\n✗ ${failed} 项未通过`); process.exitCode = 1 } else { console.log('\n全部通过') }

if (!process.argv.includes('--no-preview') && failed === 0) {
  // 宿主 ui-theme 的亮/暗两套真实 token（同 tennis 预览），预览必须注入才能看出主题适配。
  const LIGHT = `--dsw-alias-bg-base:#fff;--dsw-alias-label-primary:#0f1115;--dsw-alias-label-secondary:#61666b;
    --dsw-alias-border-l2:rgba(0,0,0,.10);--dsw-alias-border-l3:rgba(0,0,0,.12);
    --dsw-alias-brand-primary:#0f1115;--dsw-alias-button-primary-fill:#0f1115;--dsw-alias-label-primary-foreground:#fff;
    --dsw-alias-state-success-primary:#22c55e;--dsw-alias-state-warn-primary:#f59e0b;--dsw-alias-state-error-primary:#ec1313;`
  const DARK = `--dsw-alias-bg-base:#151517;--dsw-alias-label-primary:#f9fafb;--dsw-alias-label-secondary:#a8adb5;
    --dsw-alias-border-l2:rgba(255,255,255,.12);--dsw-alias-border-l3:rgba(255,255,255,.16);
    --dsw-alias-brand-primary:#f9fafb;--dsw-alias-button-primary-fill:#f9fafb;--dsw-alias-label-primary-foreground:#151517;
    --dsw-alias-state-success-primary:#22c55e;--dsw-alias-state-warn-primary:#f59e0b;--dsw-alias-state-error-primary:#f25a5a;`
  const page = (n, label, body, scheme) => `<section class="preview"><h2>${n} ${label}</h2>
<div class="frame ${scheme}">${body}</div></section>`
  const out = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Steam 特惠 · 离线渲染预览（亮/暗双主题）</title>
<style>
  body{margin:0;background:#0f1012;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif;
    padding:28px 20px 60px;color:#8b93a1}
  .preview{max-width:1080px;margin:0 auto 30px}
  .preview h2{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;margin:0 0 10px 4px;color:#7c8492}
  .frame{border:1px solid #2b2b31;border-radius:18px;overflow:hidden;background:var(--dsw-alias-bg-base);height:auto}
  .frame.light{color-scheme:light;${LIGHT}}
  .frame.dark{color-scheme:dark;${DARK}}
</style></head><body>
${page('①', '特惠榜 · 有数据（亮色）', html.specialsOk, 'light')}
${page('②', '特惠榜 · 有数据（暗色）', html.specialsOk, 'dark')}
${page('③', '折扣流上游失败 · 保留旧数据标已过期（亮色）', html.specialsStale, 'light')}
${page('④', '加载骨架（亮色）', html.loading, 'light')}
${page('⑤', '两段空态（亮色）', html.specialsNoData, 'light')}
${page('⑥', '查价 · 折扣中 / 免费 / 未找到（亮色）', html.priceOk, 'light')}
${page('⑦', '查价 · 未输入（亮色）', html.priceIdle, 'light')}
${page('⑧', '史低 · CNY 现价 + USD 史低（暗色）', html.lowsOk, 'dark')}
${page('⑨', '史低 · CheapShark 无记录（亮色）', html.lowsNoCheap, 'light')}
${page('⑩', '上游不可达（亮色）', html.upstream, 'light')}
</body></html>`
  mkdirSync(fileURLToPath(new URL('../preview', import.meta.url)), { recursive: true })
  const file = fileURLToPath(new URL('../preview/index.html', import.meta.url))
  writeFileSync(file, out, 'utf8')
  console.log('预览已写入', file)
}
