/** 业务层：5 个纯函数 search / price / specials / deals / lows，入参 + runtime → SteamEnvelope。
 *  tools.ts 与 routes.ts 共用这里，不重复实现第二套逻辑（契约 §7.1）。
 *  不读文件、不写状态：店铺名录的进程内缓存由 index.ts 持有并经 runtime.cache 传入。
 *
 *  参数校验与 text 渲染也在这里：路由与工具必须拿到逐字相同的 bad_input / not_found / text，
 *  所以校验只存在这一份（tools.ts 只声明参数 schema 并转发）。
 *  金额单位除 *_text / *_usd 外一律 cents（整数分），与上游一致。 */
import {
  APPID_RE, BATCH, BATCH_DELAY_MS, ENDPOINTS, GAMES_MAX, LIST_LIMIT_MAX, NAME_DELAY_MS, PAGE_SIZE_FLOOR, QUERY_MAX_LEN,
  REGION_CURRENCY, SEARCH_LIMIT_MAX, discountTag, fmtYuan, localMinute,
} from './registry.js'
import { SteamError, getJson, httpLimits, sleep } from './http.js'
import type { Config } from './config.js'
import type {
  RawAppDetailsWrap, RawDeal, RawPriceOverview, RawStore,
  SteamDealRow, SteamDealsData, SteamEnvelope, SteamLowsData,
  SteamPriceData, SteamPriceRow, SteamSearchData, SteamSearchItem,
  SteamSpecialItem, SteamSpecialsData, SteamStage, SteamStatus,
} from './types.js'

export interface SteamRuntime {
  cfg: Config
  /** /stores 的进程内缓存（可缺省：缺省 = 每次现查） */
  cache?: StoresCache
  /** 调用方取消信号 */
  signal?: AbortSignal
}

const FREE_NOTE = '免费/无价格档'
const SUCCESS_FALSE_NOTE = 'appdetails success=false'
const WARN_CHEAPSHARK = 'cheapshark_unavailable'
/** 补名前至少要剩这么多预算，否则直接判预算不足（避免每次都白等一次超时）。 */
const NAME_LOOKUP_MIN_REMAINING_MS = 1000

// ---------------- 店铺名录缓存（E7；纯内存，5 分钟，不落盘） ----------------

export interface StoresCache {
  /** 返回 storeID → storeName；E7 两通道皆失败时抛 SteamError（调用方自行降级）。 */
  load(deadline: number, cfg: Config, notes: string[], signal?: AbortSignal): Promise<Map<string, string>>
}

export function createStoresCache(ttlMs = 5 * 60_000): StoresCache {
  let entry: { at: number; map: Map<string, string> } | null = null
  let inflight: Promise<Map<string, string>> | null = null
  return {
    async load(deadline, cfg, notes, signal) {
      if (entry !== null && Date.now() - entry.at < ttlMs) return entry.map
      if (inflight !== null) return inflight
      inflight = (async () => {
        try {
          const map = storeMap(await getJson<unknown>(ENDPOINTS.stores(), deadline, cfg, { notes, signal }))
          entry = { at: Date.now(), map }
          return map
        } finally {
          inflight = null
        }
      })()
      return inflight
    },
  }
}

function storeMap(raw: unknown): Map<string, string> {
  const map = new Map<string, string>()
  for (const s of Array.isArray(raw) ? raw : []) {
    const id = str((s as RawStore).storeID)
    if (id !== '') map.set(id, str((s as RawStore).storeName))
  }
  return map
}

// ---------------- 小工具 ----------------

interface Ctx {
  cfg: Config
  deadline: number
  warnings: string[]
  signal?: AbortSignal
}

function makeCtx(rt: SteamRuntime): Ctx {
  return { cfg: rt.cfg, deadline: Date.now() + httpLimits(rt.cfg).budgetMs, warnings: [], signal: rt.signal }
}

function get<T>(ctx: Ctx, url: string): Promise<T> {
  return getJson<T>(url, ctx.deadline, ctx.cfg, { notes: ctx.warnings, signal: ctx.signal })
}

function rec(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string {
  if (typeof v === 'string') return v
  return typeof v === 'number' && Number.isFinite(v) ? String(v) : ''
}

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim() !== '') return Number.isFinite(Number(v)) ? Number(v) : null
  return null
}

function bool(v: unknown): boolean {
  return v === true || v === 1 || v === '1'
}

function envelope<T>(status: SteamStatus, stage: SteamStage, text: string, data: T | null, count: number, warnings: string[], t0: number): SteamEnvelope<T> {
  return {
    ok: status !== 'error',
    status,
    stage,
    text,
    queried_at: new Date().toISOString(),
    elapsed_ms: Date.now() - t0,
    count,
    warnings: [...new Set(warnings)],
    data,
  }
}

function badInput<T>(reason: string, t0: number): SteamEnvelope<T> {
  return envelope<T>('error', 'bad_input', `参数不合法：${reason}`, null, 0, [], t0)
}

/** 把一次传输失败的通道明细记进 warnings（text 面向用户，不塞底层报错，§4.2 强制约束 3）。 */
function noteTransport(ctx: Ctx, e: SteamError): void {
  for (const x of e.errors) ctx.warnings.push(`channel_failed: ${x}`)
}

/** 传输层失败 → error 信封（data:null）。 */
function transportFail<T>(ctx: Ctx, e: SteamError, t0: number): SteamEnvelope<T> {
  noteTransport(ctx, e)
  return envelope<T>('error', e.stage, e.message, null, 0, ctx.warnings, t0)
}

/** 多次传输失败后的归纳：任一次超时即 timeout，否则 upstream_error。 */
function transportStageOf(errors: readonly SteamError[]): SteamError {
  const firstTimeout = errors.find((e) => e.stage === 'timeout')
  if (firstTimeout !== undefined) return firstTimeout
  return errors.at(-1) as SteamError
}

/** 配置里的默认值：非数字回落 fallback，越界收回范围（配置面错值不该让工具整体报错）。 */
function cfgInt(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback
}

/** 整数入参：缺省取 fallback；必须是有限整数；越界 clamp 并标记。 */
function intArg(v: unknown, field: string, fallback: number, min: number, max: number): { value: number; clamped: boolean; error?: string } {
  if (v === undefined || v === null) return { value: fallback, clamped: false }
  if (typeof v !== 'number' || !Number.isFinite(v)) return { value: min, clamped: false, error: `${field} 必须是数字` }
  if (!Number.isInteger(v)) return { value: min, clamped: false, error: `${field} 必须是整数` }
  if (v < min || v > max) return { value: Math.min(max, Math.max(min, v)), clamped: true }
  return { value: v, clamped: false }
}

/** 百分比入参（允许小数）：NaN → 0，越界 clamp。 */
function percentArg(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0
}

function clampNote(ctx: Ctx, r: { clamped: boolean }): void {
  if (r.clamped) ctx.warnings.push('limit_clamped')
}

/** 必填字符串：trim 后 1–QUERY_MAX_LEN。 */
function textArg(v: unknown, field: string): { value: string; error?: string } {
  if (typeof v !== 'string') return { value: '', error: v === undefined || v === null ? `${field} 不能为空` : `${field} 必须是字符串` }
  const t = v.trim()
  if (t === '') return { value: '', error: `${field} 不能为空` }
  if (t.length > QUERY_MAX_LEN) return { value: t, error: `${field} 过长（最多 ${QUERY_MAX_LEN} 字符，收到 ${t.length}）` }
  return { value: t }
}

async function loadStores(rt: SteamRuntime, ctx: Ctx): Promise<Map<string, string>> {
  return (rt.cache ?? createStoresCache()).load(ctx.deadline, ctx.cfg, ctx.warnings, ctx.signal)
}

// ---------------- 上游字段映射 ----------------

interface PriceView {
  state: 'priced' | 'free'
  currency: string
  initial_cents: number | null
  final_cents: number | null
  final_formatted: string | null
  discount_percent: number
}

const FREE_VIEW: PriceView = { state: 'free', currency: REGION_CURRENCY, initial_cents: null, final_cents: null, final_formatted: null, discount_percent: 0 }

/** appdetails 的 price_overview 判定（R-15/R-16）：缺就如实记 free，不猜是哪一种。 */
function viewOf(wrap: unknown): PriceView {
  const po = rec(rec(wrap).data).price_overview as RawPriceOverview | null | undefined
  if (po === null || po === undefined || typeof po !== 'object') return FREE_VIEW
  const currency = str(po.currency)
  return {
    state: 'priced',
    currency: currency === '' ? REGION_CURRENCY : currency,
    initial_cents: num(po.initial),
    final_cents: num(po.final),
    final_formatted: str(po.final_formatted) === '' ? null : str(po.final_formatted),
    discount_percent: num(po.discount_percent) ?? 0,
  }
}

/** 一个 appid 的取价结论：view=null 表示没拿到价格档（success=false / 无条目），note 写明原因。 */
interface PriceSlot { view: PriceView | null; note: string }

function slotFromAppdetails(wrap: unknown): PriceSlot {
  const w = rec(wrap) as RawAppDetailsWrap
  if (w.success !== true) return { view: null, note: w.success === undefined ? 'appdetails 无该 appid 条目' : SUCCESS_FALSE_NOTE }
  const view = viewOf(w)
  return { view, note: view.state === 'free' ? FREE_NOTE : '' }
}

function mapSearchItem(it: unknown): SteamSearchItem | null {
  const o = rec(it)
  const appid = num(o.id)
  if (appid === null || !Number.isInteger(appid)) return null
  const price = rec(o.price)
  const initial = num(price.initial)
  const final = num(price.final)
  const currency = str(price.currency)
  const p = rec(o.platforms)
  return {
    appid,
    name: str(o.name),
    type: str(o.type),
    currency: currency === '' ? null : currency,
    initial_cents: initial,
    final_cents: final,
    initial_text: initial === null ? null : fmtYuan(initial),
    final_text: final === null ? null : fmtYuan(final),
    // 无上游字段，派生：(initial>0 ? round((initial-final)/initial*100) : null)
    discount_percent: initial !== null && final !== null && initial > 0 ? Math.round(((initial - final) / initial) * 100) : null,
    metascore: num(o.metascore),
    tiny_image: str(o.tiny_image),
    platforms: o.platforms !== null && typeof o.platforms === 'object'
      ? { windows: bool(p.windows), mac: bool(p.mac), linux: bool(p.linux) }
      : null,
  }
}

function mapSpecialItem(it: unknown): SteamSpecialItem | null {
  const o = rec(it)
  const appid = num(o.id)
  if (appid === null) return null
  const original = num(o.original_price) ?? 0
  const final = num(o.final_price) ?? 0
  return {
    appid,
    name: str(o.name),
    discount_percent: num(o.discount_percent) ?? 0,
    original_cents: original,
    final_cents: final,
    original_text: fmtYuan(original),
    final_text: fmtYuan(final),
    currency: str(o.currency),
    header_image: str(o.header_image),
    discount_expiration: num(o.discount_expiration) ?? 0,
  }
}

function mapDeal(r: unknown, storeNameOf: (id: string) => string): SteamDealRow {
  const o = rec(r)
  const savings = num(o.savings)
  const appid = num(o.steamAppID)
  const storeId = str(o.storeID)
  return {
    appid: appid !== null && Number.isInteger(appid) ? appid : null,
    title: str(o.title),
    title_cn: '',
    store_id: storeId,
    store_name: storeNameOf(storeId),
    sale_price_usd: str(o.salePrice),
    normal_price_usd: str(o.normalPrice),
    // R-37：savings 是字符串小数，输出保留 1 位小数（展示取整）。
    savings_percent: savings === null ? 0 : Number(savings.toFixed(1)),
    savings_raw: str(o.savings),
    metacritic_score: num(o.metacriticScore),
    steam_rating_percent: num(o.steamRatingPercent),
    steam_rating_text: str(o.steamRatingText),
    deal_id: str(o.dealID),
    thumb: str(o.thumb),
  }
}

function priceRow(query: string, appid: number | null, name: string, state: SteamPriceRow['state'], view: PriceView | null, note: string): SteamPriceRow {
  return {
    query,
    appid,
    name,
    state,
    currency: view === null ? REGION_CURRENCY : view.currency,
    initial_cents: view === null ? null : view.initial_cents,
    final_cents: view === null ? null : view.final_cents,
    initial_text: view === null || view.initial_cents === null ? null : fmtYuan(view.initial_cents),
    final_text: view === null || view.final_cents === null ? null : fmtYuan(view.final_cents),
    final_formatted: view === null ? null : view.final_formatted,
    discount_percent: view === null ? 0 : view.discount_percent,
    note,
  }
}

/** E1 取 items（原始数组）；通道失败抛 SteamError。 */
async function searchItems(ctx: Ctx, term: string): Promise<unknown[]> {
  const items = rec(await get<unknown>(ctx, ENDPOINTS.search(term))).items
  return Array.isArray(items) ? items : []
}

/** R-06：纯数字 token 直接当 appid、不搜索；否则 storesearch 取 items[0]。 */
async function resolveToken(ctx: Ctx, token: string): Promise<{ appid: number; name: string } | null> {
  if (APPID_RE.test(token)) return { appid: Number(token), name: '' }
  const first = mapSearchItem((await searchItems(ctx, token))[0])
  return first === null ? null : { appid: first.appid, name: first.name }
}

// ---------------- §5.1 steam_search ----------------

export async function search(args: unknown, rt: SteamRuntime): Promise<SteamEnvelope<SteamSearchData>> {
  const t0 = Date.now()
  const a = rec(args)
  const term = textArg(a.term, 'term')
  if (term.error !== undefined) return badInput(term.error, t0)
  const limit = intArg(a.limit, 'limit', 10, 1, SEARCH_LIMIT_MAX)
  if (limit.error !== undefined) return badInput(limit.error, t0)
  const ctx = makeCtx(rt)
  clampNote(ctx, limit)
  let raw: unknown[]
  try {
    raw = await searchItems(ctx, term.value)
  } catch (e) {
    if (e instanceof SteamError) return transportFail<SteamSearchData>(ctx, e, t0)
    throw e
  }
  const items = raw.map(mapSearchItem).filter((x): x is SteamSearchItem => x !== null).slice(0, limit.value)
  const data: SteamSearchData = { items, requested_limit: limit.value, term: term.value }
  if (items.length === 0) {
    return envelope('no_data', '', `没搜到「${term.value}」：换个关键词（中文没命中时试英文名）`, data, 0, ctx.warnings, t0)
  }
  const first = items[0]
  return envelope('ok', '', `搜到 ${items.length} 条：「${first.name}」appid ${first.appid} 等`, data, items.length, ctx.warnings, t0)
}

// ---------------- §5.2 steam_price ----------------

interface Slot { query: string; appid: number | null; name: string; unresolved: boolean }

export async function price(args: unknown, rt: SteamRuntime): Promise<SteamEnvelope<SteamPriceData>> {
  const t0 = Date.now()
  const games = rec(args).games
  if (!Array.isArray(games)) return badInput('games 必须是数组（1–20 项）', t0)
  if (games.length === 0) return badInput('games 不能为空（1–20 项）', t0)
  // 超上限不静默截断。
  if (games.length > GAMES_MAX) return badInput(`games 最多 ${GAMES_MAX} 项，收到 ${games.length} 项`, t0)
  const queries: string[] = []
  for (let i = 0; i < games.length; i += 1) {
    const g = games[i]
    if (typeof g !== 'string') return badInput(`games 第 ${i + 1} 项不是字符串`, t0)
    const q = g.trim()
    if (q === '') return badInput(`games 第 ${i + 1} 项为空`, t0)
    if (q.length > QUERY_MAX_LEN) return badInput(`games 第 ${i + 1} 项过长（最多 ${QUERY_MAX_LEN} 字符，收到 ${q.length}）`, t0)
    queries.push(q)
  }
  const ctx = makeCtx(rt)

  // ① 名字 → appid（数字不搜索）；解析不到进 not_found，继续处理其余项。
  const slots: Slot[] = []
  const notFound: string[] = []
  const transport: SteamError[] = []
  for (const q of queries) {
    try {
      const r = await resolveToken(ctx, q)
      if (r === null) notFound.push(q)
      else slots.push({ query: q, appid: r.appid, name: r.name, unresolved: false })
    } catch (e) {
      if (!(e instanceof SteamError)) throw e
      transport.push(e)
      slots.push({ query: q, appid: null, name: '', unresolved: true })
    }
  }

  // ② 按 appid 去重（保留首次出现顺序）。
  const seen = new Set<number>()
  const unique: Array<Slot & { appid: number }> = []
  for (const s of slots) {
    if (s.appid === null || seen.has(s.appid)) continue
    seen.add(s.appid)
    unique.push({ ...s, appid: s.appid })
  }
  const deduped = slots.filter((s) => s.appid !== null).length - unique.length
  if (deduped > 0) ctx.warnings.push(`dedupe: ${deduped}`)

  // ③ 批量取价：≤BATCH/批，批间 BATCH_DELAY_MS 且只在还有下一批时等（R-10/R-11）。
  const got = new Map<number, PriceSlot>()
  const BUDGET_NOTE = '预算耗尽，未取到价格'
  for (let k = 0; k < unique.length; k += BATCH) {
    const chunk = unique.slice(k, k + BATCH)
    try {
      const raw = rec(await get<unknown>(ctx, ENDPOINTS.prices(chunk.map((s) => s.appid))))
      for (const s of chunk) got.set(s.appid, slotFromAppdetails(raw[String(s.appid)]))
    } catch (e) {
      if (!(e instanceof SteamError)) throw e
      transport.push(e)
      for (const s of chunk) got.set(s.appid, { view: null, note: e.stage === 'timeout' ? BUDGET_NOTE : '上游通道不可达，未取到价格' })
    }
    if (k + BATCH < unique.length && !(await sleep(BATCH_DELAY_MS, ctx.deadline)) && !ctx.warnings.includes('budget_exhausted')) {
      ctx.warnings.push('budget_exhausted')
    }
  }

  // ④ 组装：与去重后的 appid 顺序一致，后面追加「未解析」行与 not_found 行。
  const rows: SteamPriceRow[] = unique.map((s) => {
    const slot = got.get(s.appid) ?? { view: null, note: BUDGET_NOTE }
    return priceRow(s.query, s.appid, s.name, slot.view === null ? 'error' : slot.view.state, slot.view, slot.note)
  })
  for (const s of slots) {
    if (s.unresolved) rows.push(priceRow(s.query, null, '', 'error', null, '未解析成 appid（上游通道不可达或超时）'))
  }
  for (const q of notFound) rows.push(priceRow(q, null, '', 'not_found', null, ''))
  for (const e of transport) noteTransport(ctx, e)
  const unresolvedCount = slots.filter((s) => s.unresolved).length
  if (unresolvedCount > 0) ctx.warnings.push(`resolve_failed: ${unresolvedCount}`)

  const gotCount = rows.filter((r) => r.state === 'priced' || r.state === 'free').length
  const data: SteamPriceData = { rows, not_found: [...notFound], appids_requested: unique.length }
  if (gotCount === 0) {
    // 全部未命中：rows 里全是 not_found 行（§5.2）。
    if (rows.length > 0 && rows.every((r) => r.state === 'not_found')) {
      return envelope('error', 'not_found', `未找到：${notFound.join('、')}（可换英文关键词重试）`, data, 0, ctx.warnings, t0)
    }
    // 一条价格都没拿到且有传输失败 → error / data:null。
    if (transport.length > 0) {
      const last = transportStageOf(transport)
      return envelope<SteamPriceData>('error', last.stage, last.message, null, 0, ctx.warnings, t0)
    }
  }

  const parts = rows.filter((r) => r.state !== 'not_found').map((r) => {
    const label = `「${r.name !== '' ? r.name : r.query}」`
    if (r.state === 'priced') return `${label}${r.final_text ?? ''}${discountTag(r.discount_percent)}`
    if (r.state === 'free') return `${label}${FREE_NOTE}`
    return `${label}${r.note !== '' ? r.note : '未取到价格'}`
  })
  let text = `Steam 国区价（cc=cn）：${parts.join('；')}`
  if (notFound.length > 0) text += `；未找到 ${notFound.length} 个：${notFound.join('、')}`
  return envelope('ok', '', text, data, gotCount, ctx.warnings, t0)
}

// ---------------- §5.3 steam_specials ----------------

export async function specials(args: unknown, rt: SteamRuntime): Promise<SteamEnvelope<SteamSpecialsData>> {
  const t0 = Date.now()
  const a = rec(args)
  const limit = intArg(a.limit, 'limit', cfgInt(rt.cfg.defaultLimit, 15, 1, LIST_LIMIT_MAX), 1, LIST_LIMIT_MAX)
  if (limit.error !== undefined) return badInput(limit.error, t0)
  const ctx = makeCtx(rt)
  clampNote(ctx, limit)
  let rawItems: unknown[]
  try {
    const items = rec(rec(await get<unknown>(ctx, ENDPOINTS.specials())).specials).items
    rawItems = Array.isArray(items) ? items : []
  } catch (e) {
    if (e instanceof SteamError) return transportFail<SteamSpecialsData>(ctx, e, t0)
    throw e
  }
  // R-21：折扣降序；Array.prototype.sort 稳定，同折扣保持上游顺序。不二次过滤（R-24）。
  const sorted = rawItems
    .map(mapSpecialItem)
    .filter((x): x is SteamSpecialItem => x !== null)
    .sort((x, y) => y.discount_percent - x.discount_percent)
  const items = sorted.slice(0, limit.value)
  const data: SteamSpecialsData = { items, upstream_count: sorted.length, requested_limit: limit.value }
  if (sorted.length > limit.value) ctx.warnings.push(`truncated: ${sorted.length}→${limit.value}`)
  if (items.length === 0) return envelope('no_data', '', '当前没有 Steam 特惠数据', data, 0, ctx.warnings, t0)
  const lines = items.map((i) => `${i.name}${discountTag(i.discount_percent)} ${i.original_text}→${i.final_text}`).join('；')
  const stamp = localMinute(new Date().toISOString())
  return envelope('ok', '', `Steam 特惠 top${items.length}（cc=cn，数据时间 ${stamp}）：${lines}`, data, items.length, ctx.warnings, t0)
}

// ---------------- §5.4 steam_deals ----------------

export async function deals(args: unknown, rt: SteamRuntime): Promise<SteamEnvelope<SteamDealsData>> {
  const t0 = Date.now()
  const a = rec(args)
  const limit = intArg(a.limit, 'limit', cfgInt(rt.cfg.defaultLimit, 15, 1, LIST_LIMIT_MAX), 1, LIST_LIMIT_MAX)
  const minMc = intArg(a.minMc, 'minMc', cfgInt(rt.cfg.defaultMinMc, 0, 0, 100), 0, 100)
  if (limit.error !== undefined) return badInput(limit.error, t0)
  if (minMc.error !== undefined) return badInput(minMc.error, t0)
  const minOff = a.minOff === undefined || a.minOff === null ? percentArg(rt.cfg.defaultMinOff) : percentArg(a.minOff)
  const ctx = makeCtx(rt)
  clampNote(ctx, limit)

  let rawRows: RawDeal[]
  try {
    // R-28/R-29：pageSize = max(limit*5, PAGE_SIZE_FLOOR)；metacritic 只在 minMc>0 时作为服务端参数。
    const raw = await get<unknown>(ctx, ENDPOINTS.deals(Math.max(limit.value * 5, PAGE_SIZE_FLOOR), minMc.value))
    rawRows = Array.isArray(raw) ? (raw as RawDeal[]) : []
  } catch (e) {
    if (e instanceof SteamError) return transportFail<SteamDealsData>(ctx, e, t0)
    throw e
  }
  // R-30：客户端再过滤（savings 是字符串小数 → 比较用 float），然后取前 limit 条；不重排。
  const passed = rawRows.filter((r) => {
    const o = rec(r)
    return Number.parseFloat(str(o.savings)) >= minOff && Math.trunc(num(o.metacriticScore) ?? 0) >= minMc.value
  })
  const kept = passed.slice(0, limit.value)

  let storeNames = new Map<string, string>()
  try {
    // E7 提前到补名之前：补名可能吃光预算，不该连店铺名一起丢。
    storeNames = await loadStores(rt, ctx)
  } catch (e) {
    if (!(e instanceof SteamError)) throw e
    noteTransport(ctx, e)
    ctx.warnings.push('stores_unavailable')
  }
  const rows = kept.map((r) => mapDeal(r, (id) => storeNames.get(id) ?? id))

  // 补国区名：逐 appid filters=basic（禁止批量，R-14），条间 NAME_DELAY_MS；预算不足则跳过。
  let budgetOut = false
  let lookups = 0
  for (const row of rows) {
    if (row.appid === null) continue
    if (lookups > 0 && !(await sleep(NAME_DELAY_MS, ctx.deadline))) { budgetOut = true; break }
    if (ctx.deadline - Date.now() < NAME_LOOKUP_MIN_REMAINING_MS) { budgetOut = true; break }
    lookups += 1
    try {
      const wrap = rec(rec(await get<unknown>(ctx, ENDPOINTS.basic(row.appid)))[String(row.appid)])
      const name = wrap.success === true ? str(rec(wrap.data).name) : ''
      if (name !== '') row.title_cn = name
    } catch (e) {
      if (!(e instanceof SteamError)) throw e
      noteTransport(ctx, e)
      if (ctx.deadline - Date.now() < NAME_LOOKUP_MIN_REMAINING_MS) { budgetOut = true; break }
    }
  }
  const failed = rows.filter((r) => r.title_cn === '').length
  if (budgetOut) ctx.warnings.push('name_lookup_budget_exhausted')
  if (passed.length > kept.length) ctx.warnings.push(`truncated: ${passed.length}→${kept.length}`)

  const data: SteamDealsData = {
    rows,
    fetched: rawRows.length,
    filtered_out: rawRows.length - passed.length,
    requested_limit: limit.value,
    min_off: minOff,
    min_mc: minMc.value,
    name_lookup_failed: failed,
  }
  if (rows.length === 0) {
    return envelope('no_data', '', '没有满足条件的折扣（可放宽最低折扣或 Metacritic）', data, 0, ctx.warnings, t0)
  }
  const lines = rows.map((r) => {
    const rating = r.steam_rating_percent === null ? '' : `，好评 ${Math.round(r.steam_rating_percent)}%`
    const mc = r.metacritic_score === null ? '' : `，MC ${r.metacritic_score}`
    return `${r.title_cn !== '' ? r.title_cn : r.title}${discountTag(Math.round(r.savings_percent))} $${r.sale_price_usd}（原价 $${r.normal_price_usd}${rating}${mc}）`
  })
  const stamp = localMinute(new Date().toISOString())
  const text = `CheapShark Steam 店折扣 top${rows.length}（USD，数据时间 ${stamp}）：${lines.join('；')}`
  return envelope('ok', '', text, data, rows.length, ctx.warnings, t0)
}

// ---------------- §5.5 steam_lows ----------------

export async function lows(args: unknown, rt: SteamRuntime): Promise<SteamEnvelope<SteamLowsData>> {
  const t0 = Date.now()
  const a = rec(args)
  const game = textArg(a.game, 'game')
  if (game.error !== undefined) return badInput(game.error, t0)
  const ctx = makeCtx(rt)

  let appid: number
  let name: string
  try {
    const r = await resolveToken(ctx, game.value)
    if (r === null) return envelope<SteamLowsData>('error', 'not_found', `未找到：${game.value}（可换英文关键词重试）`, null, 0, ctx.warnings, t0)
    appid = r.appid
    name = r.name
  } catch (e) {
    if (e instanceof SteamError) return transportFail<SteamLowsData>(ctx, e, t0)
    throw e
  }

  const data: SteamLowsData = {
    query: game.value,
    appid,
    name,
    title_en: '',
    steam_now: null,
    all_store_low_usd: null,
    current_best_usd: null,
  }
  const transport: SteamError[] = []
  const cs = (e: SteamError): void => { transport.push(e); noteTransport(ctx, e); ctx.warnings.push(WARN_CHEAPSHARK) }

  // ① E6 当前全店最低（顺带拿英文 title）；无 deal 则 title_en=''，不查 E8（R-35）。
  let deals: RawDeal[] = []
  try {
    const raw = await get<unknown>(ctx, ENDPOINTS.appDeals(appid))
    deals = Array.isArray(raw) ? (raw as RawDeal[]) : []
  } catch (e) {
    if (!(e instanceof SteamError)) throw e
    cs(e)
  }
  if (deals.length > 0) {
    const best = rec(deals[0])
    const storeId = str(best.storeID)
    data.title_en = str(best.title)
    data.current_best_usd = {
      price: str(best.salePrice),
      cut_percent: Math.round(num(best.savings) ?? 0),
      normal_price: str(best.normalPrice),
      store_id: storeId,
      store_name: storeId,
    }
    // ② E7 店铺映射：失败只是回落 store_id，不影响状态。
    try {
      data.current_best_usd.store_name = (await loadStores(rt, ctx)).get(storeId) ?? storeId
    } catch (e) {
      if (!(e instanceof SteamError)) throw e
      noteTransport(ctx, e)
      ctx.warnings.push('stores_unavailable')
    }
    // ③ E8 全店史低 = /games?title= 的 cheapest（R-33）。
    if (data.title_en !== '') {
      try {
        const raw = await get<unknown>(ctx, ENDPOINTS.gamesByTitle(data.title_en))
        const gs: unknown[] = Array.isArray(raw) ? raw : []
        // R-34：优先 steamAppID 精确相等，否则回落 gs[0]——如实标出，不悄悄改逻辑。
        const exact = gs.filter((g) => str(rec(g).steamAppID) === String(appid))
        if (exact.length === 0 && gs.length > 0) ctx.warnings.push(`cheapshark_title_fallback: ${data.title_en}`)
        const g = exact[0] ?? gs[0]
        const price = str(rec(g).cheapest)
        if (g !== undefined && price !== '' && Number.isFinite(Number(price))) {
          data.all_store_low_usd = { price, cheapest_deal_id: str(rec(g).cheapestDealID) }
        }
      } catch (e) {
        if (!(e instanceof SteamError)) throw e
        cs(e)
      }
    }
  }

  // ④ E2 Steam 现价。
  let successFalse = false
  try {
    const slot = slotFromAppdetails(rec(await get<unknown>(ctx, ENDPOINTS.prices([appid])))[String(appid)])
    if (slot.view === null) successFalse = true
    else {
      const v = slot.view
      data.steam_now = {
        state: v.state,
        currency: v.currency,
        initial_cents: v.initial_cents,
        final_cents: v.final_cents,
        final_formatted: v.final_formatted,
        discount_percent: v.discount_percent,
        text: v.state === 'free' ? FREE_NOTE : `${v.final_cents === null ? (v.final_formatted ?? '') : fmtYuan(v.final_cents)}${discountTag(v.discount_percent)}`,
      }
    }
  } catch (e) {
    if (!(e instanceof SteamError)) throw e
    transport.push(e)
    noteTransport(ctx, e)
  }

  const hasData = data.steam_now !== null || data.current_best_usd !== null || data.all_store_low_usd !== null
  if (!hasData) {
    // Steam 明确说没有这个 appid：按未找到处理，不猜。
    if (data.steam_now === null && successFalse) {
      return envelope<SteamLowsData>('error', 'not_found', `未找到：${game.value}（可换英文关键词重试）`, null, 0, ctx.warnings, t0)
    }
    if (transport.length > 0) {
      const last = transportStageOf(transport)
      return envelope<SteamLowsData>('error', last.stage, last.message, null, 0, ctx.warnings, t0)
    }
  }

  const label = name !== '' ? name : game.value
  const parts: string[] = []
  const now = data.steam_now
  if (now === null) parts.push('Steam 现价：无数据（Steam appdetails 未返回）')
  else if (now.state === 'free') parts.push(`Steam 现价：${FREE_NOTE}`)
  else parts.push(`Steam 现价 ${now.final_cents === null ? '' : fmtYuan(now.final_cents)}（CNY）${discountTag(now.discount_percent)}`)
  parts.push(data.all_store_low_usd === null
    ? '全店史低：无数据（CheapShark 无该作记录）'
    : `全店史低 $${data.all_store_low_usd.price}（USD，全店口径）`)
  parts.push(data.current_best_usd === null
    ? '当前全店最低：无数据'
    : `当前全店最低 $${data.current_best_usd.price}${discountTag(data.current_best_usd.cut_percent)} @ ${data.current_best_usd.store_name}（USD）`)
  if (data.title_en !== '') parts.push(`名字命中：${data.title_en}`)
  return envelope('ok', '', `「${label}」${parts.join('；')}`, data, 1, ctx.warnings, t0)
}
