/** 「Steam 特惠」页签（客户端半边）：左侧栏入口 + 主面板页面。契约 docs/steam-price-contract.md §8。
 *  三块：特惠榜（① Steam 特惠 + ② 全店折扣流）· 查价 · 史低。
 *  数据只走同源只读路由 /api/dsh-plugin-steam-price/*（§7.2），零第三方依赖、零浏览器依赖。
 *  成败按信封 status 判（路由 HTTP 状态码恒 200）；错误态保留上次成功数据并标「已过期」。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const PANEL_ID = 'dsh-plugin-steam-price'
const LABEL = 'Steam 特惠'

/** 客户端插件必须导出的服务依赖：宿主等这些服务就绪后才调用 apply（缺了入口不出现）。 */
export const inject = ['slots']

/* ───────────────────────── 读取形状（与 src/types.ts 同形，仅声明页签用到的字段） ───────────────────────── */

type SteamStatus = 'ok' | 'no_data' | 'error'

interface Envelope<T> {
  ok: boolean
  status: SteamStatus
  stage: string
  text: string
  queried_at: string
  elapsed_ms: number
  count: number
  warnings: string[]
  data: T | null
}

interface SpecialItem {
  appid: number
  name: string
  discount_percent: number
  original_text: string
  final_text: string
  original_cents: number
  final_cents: number
  currency: string
  header_image: string
}

interface SpecialsData { items: SpecialItem[]; upstream_count: number }

interface DealRow {
  appid: number | null
  title: string
  title_cn: string
  store_name: string
  sale_price_usd: string
  normal_price_usd: string
  savings_percent: number
  metacritic_score: number | null
  steam_rating_percent: number | null
  deal_id: string
}

interface PriceRow {
  query: string
  appid: number | null
  name: string
  state: 'priced' | 'free' | 'not_found' | 'error'
  initial_text: string | null
  final_text: string | null
  final_formatted: string | null
  discount_percent: number
  note: string
}

/** 与 src/types.ts 的 SteamLowsSteamNow 逐字段对齐（服务端没有的幻影字段不声明）。 */
interface LowsSteamNow {
  state: 'priced' | 'free'
  currency: string
  initial_cents: number | null
  final_cents: number | null
  /** 上游原样（'¥ 298.00'，含空格），仅在无 cents 时回落展示（R-18） */
  final_formatted: string | null
  discount_percent: number
  text: string
}

interface LowsData {
  query: string
  appid: number
  name: string
  title_en: string
  steam_now: LowsSteamNow | null
  all_store_low_usd: { price: string } | null
  current_best_usd: { price: string; cut_percent: number; normal_price: string; store_name: string } | null
}

interface SearchItem { appid: number; name: string; type: string; final_text: string | null }

/* ───────────────────────── 常量与文案 ───────────────────────── */

const API = '/api/dsh-plugin-steam-price'

/** §8.2：页签显式传参，与配置默认值无关。 */
const SPECIALS_LIMIT = 30
const DEALS_LIMIT = 20
const MAX_GAMES = 20

/** §8.3 空态 / 错误态文案（逐字照抄，不得自创）。 */
const T = {
  specialsEmpty: '当前没有 Steam 特惠数据',
  dealsEmpty: '没有满足条件的折扣（可放宽最低折扣或 Metacritic）',
  searchEmpty: '没搜到，换个关键词（中文没命中时试英文名）',
  priceIdle: '输入游戏名或 appid，多个用逗号分隔',
  priceMiss: (q: string) => `未找到：${q}（可换英文关键词重试）`,
  lowsIdle: '输入一个游戏名或 appid',
  lowsNoCheap: '全店史低：无数据（CheapShark 无该作记录）',
  lowsMiss: (q: string) => `未找到该游戏：${q}（可换英文名重试）`,
  upstream: '读取失败：上游通道不可达（代理与直连都失败）',
  timeout: '读取超时，稍后再试',
  footnote: 'Steam 现价=国区 CNY；全店史低/最低=CheapShark USD（全店 30+ 正版店口径），两币种不可相减、不做汇率换算',
} as const

type Tab = 'specials' | 'price' | 'lows'
const TABS: Array<{ key: Tab; label: string }> = [
  { key: 'specials', label: '特惠榜' },
  { key: 'price', label: '查价' },
  { key: 'lows', label: '史低' },
]

const BAD_INPUT_PREFIX = '参数不合法：'

/** 信封 → 可见提示文案（§8.3）。stage 不在注册表内时原样透出上游 text。 */
export function errorNotice(env: Envelope<unknown>): string {
  if (env.stage === 'upstream_error') return T.upstream
  if (env.stage === 'timeout') return T.timeout
  if (env.stage === 'bad_input') {
    const reason = env.text.startsWith(BAD_INPUT_PREFIX) ? env.text.slice(BAD_INPUT_PREFIX.length) : env.text
    return `${BAD_INPUT_PREFIX}${reason}`
  }
  return env.text
}

/** R-19：折扣为 0 不打 -0%。 */
export function discountText(percent: number): string {
  // 先取整再判：否则 0.4 会四舍五入成 0 却仍打 -0%。
  const r = Math.round(percent)
  return r > 0 ? `-${r}%` : ''
}

/** §8.3 not_found 文案工厂（F-2）：在本次取数返回时求值，保证带上本次查询词。
 *  查价：查询词优先取信封回传的 not_found，缺失时回落本次提交的入参。 */
export function priceNotFound(env: Envelope<{ rows: PriceRow[]; not_found: string[] }>, games: string[]): string {
  return T.priceMiss((env.data?.not_found?.length ? env.data.not_found : games).join('、'))
}

export function lowsNotFound(game: string): string {
  return T.lowsMiss(game)
}

/** R-18 fmtYuan：展示层用 cents 自算（'¥298.00'），不用上游带空格的 final_formatted。 */
export function fmtYuan(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`
}

const pad2 = (n: number): string => String(n).padStart(2, '0')

/** queried_at（ISO8601 UTC）→ 本地 HH:mm（R-44）。 */
export function localClock(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** queried_at → 本地「YYYY-MM-DD HH:mm」，供块内标注查询时间。 */
export function localStamp(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return '—'
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${localClock(iso)}`
}

/** 逗号 / 中文逗号 / 换行分隔 → 去重；前端按 20 项上限截断。 */
export function parseGames(raw: string): { games: string[]; total: number } {
  const parts = raw.split(/[\n\r，,、;；]+/).map((s) => s.trim()).filter((s) => s !== '')
  const uniq: string[] = []
  for (const p of parts) if (!uniq.includes(p)) uniq.push(p)
  return { games: uniq.slice(0, MAX_GAMES), total: uniq.length }
}

const storeUrl = (appid: number): string => `https://store.steampowered.com/app/${appid}`

/* ───────────────────────── 数据层 ───────────────────────── */

async function readEnvelope<T>(res: Response, path: string): Promise<Envelope<T>> {
  const raw = await res.text()
  let body: unknown = null
  try {
    body = JSON.parse(raw)
  } catch {
    body = null
  }
  if (body === null || typeof body !== 'object') {
    throw new Error(`HTTP ${res.status}：${path} 返回的不是 JSON 信封（路由未注册或缺少 requestBody 声明）`)
  }
  return body as Envelope<T>
}

async function getEnvelope<T>(path: string): Promise<Envelope<T>> {
  const res = await fetch(path, { cache: 'no-store', credentials: 'same-origin' })
  return readEnvelope<T>(res, path)
}

async function postEnvelope<T>(path: string, payload: unknown): Promise<Envelope<T>> {
  const res = await fetch(path, {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return readEnvelope<T>(res, path)
}

interface Req<T> {
  /** 最近一次非 error 的信封；null = 尚无数据 */
  env: Envelope<T> | null
  loading: boolean
  /** 可见错误文案（信封 error 或传输失败）；'' = 无 */
  err: string
  /** 出错时仍留着上次成功数据 → 已过期 */
  stale: boolean
  /** 最近一次 error 信封的原样数据（§5.2 全部未命中时回传 not_found 行）；env 为空时用它渲染 */
  errEnv: Envelope<T> | null
}

const IDLE: Req<never> = { env: null, loading: false, err: '', stale: false, errEnv: null }

interface RunOptions<T> {
  /** 本次取数 */
  fetch: () => Promise<Envelope<T>>
  /** stage==='not_found' 时的可见文案工厂：在调用时求值，才能带上本次查询词 */
  notFound?: (env: Envelope<T>) => string
}

/** 单个数据块的取数状态：成功即替换；error 时保留上次数据并标过期。 */
function useReq<T>() {
  const [state, setState] = useState<Req<T>>(IDLE as Req<T>)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  const run = useCallback(async (opts: RunOptions<T>): Promise<void> => {
    setState((p) => ({ ...p, loading: true, err: '' }))
    try {
      const next = await opts.fetch()
      if (!alive.current) return
      // §8.3：not_found 用页签定稿文案；工厂在本次调用时求值（不进依赖数组，避免闭包拿到首帧的空输入）。
      const notice = next.stage === 'not_found' && opts.notFound !== undefined ? opts.notFound(next) : errorNotice(next)
      setState((p) => next.status === 'error'
        ? { env: p.env, loading: false, err: notice, stale: p.env !== null, errEnv: next }
        : { env: next, loading: false, err: '', stale: false, errEnv: null })
    } catch (e) {
      if (!alive.current) return
      const msg = e instanceof Error ? e.message : String(e)
      setState((p) => ({ env: p.env, loading: false, err: `读取失败：${msg}`, stale: p.env !== null, errEnv: null }))
    }
  }, [])
  return { state, run }
}

/* ───────────────────────── 样式（只用宿主主题 token --dsw-alias-*） ───────────────────────── */

export const STEAM_CSS = `
/* 主题适配约定：文字一律用 label token，淡色块用 color-mix(label N%)，亮/暗自动对比度。 */
.sp{--sp-t1:var(--dsw-alias-label-primary,#1f2937);--sp-t2:var(--dsw-alias-label-secondary,#6b7280);
  --sp-brand:var(--dsw-alias-brand-primary,currentColor);
  --sp-line:var(--dsw-alias-border-l2,rgba(127,127,127,.28));
  --sp-line3:var(--dsw-alias-border-l3,rgba(127,127,127,.18));
  --sp-a:var(--dsw-alias-state-success-primary,#22c55e);
  --sp-e:var(--dsw-alias-state-error-primary,#ef4444);
  --sp-tint:color-mix(in srgb,var(--sp-t1) 3%,transparent);
  --sp-tint2:color-mix(in srgb,var(--sp-t1) 6%,transparent);
  --sp-tint3:color-mix(in srgb,var(--sp-t1) 10%,transparent);
  box-sizing:border-box;height:100%;min-height:0;overflow-y:auto;padding:22px clamp(16px,3vw,40px) 56px;
  display:flex;flex-direction:column;gap:14px;color:var(--sp-t1);background:transparent;font-size:13px;line-height:20px}
.sp *{box-sizing:border-box}
.sp-num{font-variant-numeric:tabular-nums;font-feature-settings:"tnum"}
.sp-hero{display:flex;flex-wrap:wrap;gap:12px 16px;align-items:flex-end;justify-content:space-between;
  padding:16px 20px;border-radius:16px;border:.5px solid var(--sp-line);
  background:linear-gradient(135deg,color-mix(in srgb,var(--sp-brand) 9%,transparent),transparent 70%)}
.sp-title{margin:0;font-size:22px;line-height:30px;font-weight:650;letter-spacing:-.01em;color:var(--sp-t1)}
.sp-sub{margin-top:2px;font-size:12px;color:var(--sp-t2)}
.sp-clock{font-size:12px;color:var(--sp-t2);white-space:nowrap}
.sp-seg{display:inline-flex;padding:2px;gap:2px;border-radius:9px;background:var(--sp-tint2);border:.5px solid var(--sp-line)}
.sp-seg button{font:inherit;font-size:12px;line-height:18px;padding:4px 14px;border:0;border-radius:7px;
  background:transparent;color:var(--sp-t2);cursor:pointer;transition:background .15s,color .15s}
.sp-seg button.sel{background:var(--sp-tint3);color:var(--sp-t1);font-weight:600;box-shadow:inset 0 0 0 .5px var(--sp-line)}
.sp-seg button:hover:not(.sel){color:var(--sp-t1)}
.sp-panel{border:.5px solid var(--sp-line);border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:10px;background:var(--sp-tint)}
.sp-panel-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between}
.sp-panel-title{font-size:13px;font-weight:620;display:flex;align-items:center;gap:8px;color:var(--sp-t1)}
.sp-panel-title i{font-style:normal;font-size:11px;font-weight:400;color:var(--sp-t2)}
.sp-btn{font:inherit;font-size:12px;line-height:18px;padding:6px 13px;border-radius:9px;cursor:pointer;
  border:.5px solid var(--sp-line);background:transparent;color:var(--sp-t1);transition:background .15s,transform .12s}
.sp-btn:hover:not(:disabled){background:var(--sp-tint2)}
.sp-btn:active:not(:disabled){transform:translateY(1px)}
.sp-btn:disabled{opacity:.42;cursor:not-allowed}
.sp-btn.primary{background:var(--dsw-alias-button-primary-fill,var(--sp-t1));border-color:transparent;
  color:var(--dsw-alias-label-primary-foreground,var(--dsw-alias-bg-base,#fff));font-weight:600}
.sp-btn.primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,var(--sp-t1)))}
.sp-input{font:inherit;font-size:12px;line-height:18px;padding:6px 9px;border-radius:8px;
  border:.5px solid var(--sp-line);background:var(--dsw-alias-bg-base,transparent);color:var(--sp-t1);min-width:0}
.sp-input::placeholder{color:var(--sp-t2)}
.sp-input:focus{outline:none;border-color:var(--sp-brand)}
.sp-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.sp-field{display:flex;flex-direction:column;gap:4px}
.sp-field>label{font-size:11px;color:var(--sp-t2)}
.sp-range{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--sp-t2)}
.sp-range input{accent-color:var(--sp-brand);width:120px}
.sp-table{width:100%;border-collapse:collapse;font-size:12px;line-height:18px}
.sp-table th,.sp-table td{text-align:left;padding:7px 9px;border-bottom:.5px solid var(--sp-line3);font-weight:400;color:var(--sp-t1);vertical-align:middle}
.sp-table th{color:var(--sp-t2);white-space:nowrap;font-size:11px}
.sp-table th.sort{cursor:pointer;user-select:none}
.sp-table th.sort:hover{color:var(--sp-t1)}
.sp-table tr:hover td{background:var(--sp-tint2)}
.sp-table a{color:var(--sp-t1);text-decoration:none;border-bottom:.5px dotted var(--sp-line)}
.sp-table a:hover{color:var(--sp-brand);border-bottom-color:currentColor}
.sp-thumb{width:46px;height:22px;border-radius:4px;object-fit:cover;display:block;background:var(--sp-tint3)}
.sp-badge{display:inline-block;font-size:10.5px;line-height:16px;padding:1px 7px;border-radius:99px;
  border:.5px solid var(--sp-line);background:var(--sp-tint2);color:var(--sp-t2);white-space:nowrap}
.sp-badge.sale{color:var(--sp-t1);border-color:color-mix(in srgb,var(--sp-a) 48%,transparent);background:color-mix(in srgb,var(--sp-a) 14%,transparent)}
.sp-badge.miss{color:var(--sp-e);border-color:color-mix(in srgb,var(--sp-e) 42%,transparent);background:color-mix(in srgb,var(--sp-e) 10%,transparent)}
.sp-badge.err{color:var(--sp-t1);border-color:color-mix(in srgb,var(--sp-e) 55%,transparent);background:color-mix(in srgb,var(--sp-e) 16%,transparent)}
.sp-badge.stale{color:var(--sp-t2);border-style:dashed}
.sp-cut{color:var(--sp-t1);font-weight:620}
.sp-was{text-decoration:line-through;color:var(--sp-t2)}
.sp-mut{color:var(--sp-t2)}
.sp-empty{font-size:12px;line-height:18px;padding:12px 14px;border-radius:10px;border:.5px dashed var(--sp-line);
  background:var(--dsw-alias-bg-base,transparent);color:var(--sp-t2);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.sp-error{font-size:12px;line-height:18px;padding:10px 14px;border-radius:10px;
  border:.5px solid color-mix(in srgb,var(--sp-e) 42%,transparent);background:color-mix(in srgb,var(--sp-e) 10%,transparent);
  color:var(--sp-t1);display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.sp-note{font-size:11.5px;color:var(--sp-t2)}
.sp-warn{font-size:11.5px;color:var(--sp-t2)}
.sp-foot{font-size:11.5px;line-height:18px;color:var(--sp-t2);padding:0 4px}
.sp-skel{border-radius:7px;background:linear-gradient(90deg,var(--sp-tint2) 25%,var(--sp-tint3) 50%,var(--sp-tint2) 75%);
  background-size:200% 100%;animation:sp-shimmer 1.2s linear infinite}
@keyframes sp-shimmer{from{background-position:200% 0}to{background-position:-200% 0}}
@media (prefers-reduced-motion:reduce){.sp-skel{animation:none}}
.sp-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.sp-card{padding:12px 14px;border-radius:12px;border:.5px solid var(--sp-line);background:var(--dsw-alias-bg-base,transparent);display:flex;flex-direction:column;gap:4px}
.sp-card span{font-size:11px;color:var(--sp-t2)}
.sp-card b{font-size:18px;line-height:24px;font-weight:640;color:var(--sp-t1)}
@media (max-width:640px){.sp-cards{grid-template-columns:1fr}}
`

/* ───────────────────────── 视图（纯展示，便于离线渲染预览） ───────────────────────── */

export interface SteamVM {
  tab: Tab
  /** 顶部「数据时间 HH:mm」：各块最近一次信封的 queried_at */
  stamp: string
  specials: Req<SpecialsData>
  /** deals 是否已触发过：false = 未取数，只显示轻量占位（U-5 懒加载） */
  deals: Req<{ rows: DealRow[] }>
  dealsOn: boolean
  price: Req<{ rows: PriceRow[] }>
  search: Req<{ items: SearchItem[] }>
  lows: Req<LowsData>
  minOff: number
  minMc: number
  priceDraft: string
  /** 查价输入超 20 项被截断时的提示；'' = 无 */
  priceHint: string
  searchDraft: string
  lowsDraft: string
  /** R-21：点表头只做前端重排，不改抓取口径 */
  sort: { key: 'discount_percent' | 'original_cents' | 'final_cents' | 'name' | 'appid'; dir: 1 | -1 }
}

export interface SteamActions {
  onTab: (t: Tab) => void
  onRefresh: () => void
  /** 首次拉取全店折扣流 */
  onDealsOpen: () => void
  onSort: (k: SteamVM['sort']['key']) => void
  onMinOff: (v: number) => void
  onMinMc: (v: number) => void
  onPriceDraft: (v: string) => void
  onPriceSubmit: () => void
  onSearchDraft: (v: string) => void
  onSearchSubmit: () => void
  onPick: (term: string) => void
  onLowsDraft: (v: string) => void
  onLowsSubmit: () => void
}

function StatusLine(props: { req: Req<unknown>; retry: () => void }) {
  const { req } = props
  if (req.stale) {
    return (
      <div className="sp-error" role="alert">
        <span className="sp-badge stale">已过期</span>
        <span>{req.err}</span>
        <button className="sp-btn" onClick={props.retry} disabled={req.loading}>重试</button>
      </div>
    )
  }
  if (req.err !== '') {
    return (
      <div className="sp-error" role="alert">
        <span>{req.err}</span>
        <button className="sp-btn" onClick={props.retry} disabled={req.loading}>重试</button>
      </div>
    )
  }
  return null
}

function Stamp(props: { iso: string }) {
  return <>查询于 {localStamp(props.iso)}（快照，非实时）</>
}

/** F-7：warnings 是排障用的底层英文串，统一加「诊断：」前缀，次要样式。 */
export function diagnosticText(w: string): string {
  return `诊断：${w}`
}

function Warnings(props: { list: string[] }) {
  if (props.list.length === 0) return null
  return (
    <details className="sp-warn">
      <summary>诊断信息（{props.list.length}）</summary>
      {props.list.map((w) => <div key={w}>{diagnosticText(w)}</div>)}
    </details>
  )
}

function Skel(props: { w: string | number }) {
  return <div className="sp-skel" style={{ height: 12, width: props.w }} />
}

export function SteamView(props: SteamVM & SteamActions) {
  const { tab, stamp, specials, deals, price, search, lows } = props
  const specialsItems = specials.env?.data?.items ?? []
  const dealsRows = deals.env?.data?.rows ?? []
  const searchItems = search.env?.data?.items ?? []
  const upstreamCount = specials.env?.data?.upstream_count ?? specialsItems.length
  // F-3：error 信封回传的 not_found 行也要能展示 → env 为空时取 errEnv 的数据。
  const priceRows = (price.env ?? price.errEnv)?.data?.rows ?? []
  const lowsData = lows.env?.data ?? null

  const sortedSpecials = useMemo(() => {
    const rows = [...specialsItems]
    const k = props.sort.key
    rows.sort((a, b) => {
      const av = a[k]
      const bv = b[k]
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))
      return cmp * props.sort.dir
    })
    return rows
  }, [specialsItems, props.sort])

  // §8.2：入参顺序（去重后）；未找到行置底并在表下汇总。
  const priceHit = priceRows.filter((r) => r.state !== 'not_found')
  const priceMiss = priceRows.filter((r) => r.state === 'not_found')
  const priceOrdered = [...priceHit, ...priceMiss]
  const lowsQuery = lowsData?.query ?? props.lowsDraft.trim()
  const lowsTitle = lowsData === null ? '' : (lowsData.title_en !== '' ? lowsData.title_en : (lowsData.name !== '' ? lowsData.name : lowsData.query))
  const steamNow = lowsData?.steam_now ?? null

  const specialsCut = specialsItems.length > 0 && upstreamCount > specialsItems.length
    ? `仅显示前 ${specialsItems.length} 条（上游共 ${upstreamCount} 条）`
    : ''

  return (
    <div className="sp">
      <style>{STEAM_CSS}</style>

      {/* ── 顶部 ── */}
      <div className="sp-hero">
        <div>
          <h1 className="sp-title">Steam 特惠</h1>
          <div className="sp-sub">国区现价 · 全店史低</div>
        </div>
        <div className="sp-row">
          {stamp !== '' ? <span className="sp-clock sp-num">数据时间 {localClock(stamp)}</span> : null}
          <button className="sp-btn" onClick={props.onRefresh}>刷新</button>
        </div>
      </div>

      <div className="sp-seg" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'sel' : ''} onClick={() => props.onTab(t.key)}>{t.label}</button>
        ))}
      </div>

      {/* ══ 特惠榜 ══ */}
      {tab === 'specials' ? (
        <>
          <div className="sp-panel" role="tabpanel">
            <div className="sp-panel-head">
              <div className="sp-panel-title">① Steam 特惠 <i>{specials.env ? <Stamp iso={specials.env.queried_at} /> : '国区 CNY · 折扣降序'}</i></div>
              {specialsCut !== '' ? <span className="sp-note">{specialsCut}</span> : null}
            </div>
            <StatusLine req={specials} retry={props.onRefresh} />
            {specials.loading && specials.env === null ? (
              <div className="sp-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                {[92, 78, 85, 70, 88].map((w) => <Skel key={w} w={`${w}%`} />)}
              </div>
            ) : sortedSpecials.length > 0 ? (
              <table className="sp-table">
                <thead>
                  <tr>
                    <th className="sort" onClick={() => props.onSort('discount_percent')}>折扣{props.sort.key === 'discount_percent' ? (props.sort.dir === 1 ? ' ↑' : ' ↓') : ''}</th>
                    <th>缩略图</th>
                    <th className="sort" onClick={() => props.onSort('name')}>名称{props.sort.key === 'name' ? (props.sort.dir === 1 ? ' ↑' : ' ↓') : ''}</th>
                    <th className="sort" onClick={() => props.onSort('original_cents')}>原价{props.sort.key === 'original_cents' ? (props.sort.dir === 1 ? ' ↑' : ' ↓') : ''}</th>
                    <th className="sort" onClick={() => props.onSort('final_cents')}>现价{props.sort.key === 'final_cents' ? (props.sort.dir === 1 ? ' ↑' : ' ↓') : ''}</th>
                    <th className="sort" onClick={() => props.onSort('appid')}>appid{props.sort.key === 'appid' ? (props.sort.dir === 1 ? ' ↑' : ' ↓') : ''}</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedSpecials.map((it) => (
                    <tr key={it.appid}>
                      <td className="sp-cut sp-num">{discountText(it.discount_percent)}</td>
                      <td>{it.header_image !== '' ? <img className="sp-thumb" src={it.header_image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="sp-mut">—</span>}</td>
                      <td><a href={storeUrl(it.appid)} target="_blank" rel="noopener noreferrer">{it.name !== '' ? it.name : String(it.appid)}</a></td>
                      <td className="sp-num">{it.original_text}</td>
                      <td className="sp-num">{it.final_text}</td>
                      <td className="sp-num sp-mut">{it.appid}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : specials.env !== null ? (
              <div className="sp-empty" role="status">{T.specialsEmpty}</div>
            ) : specials.err === '' ? (
              <div className="sp-empty" role="status">{T.specialsEmpty}</div>
            ) : null}
            <Warnings list={specials.env?.warnings ?? []} />
          </div>

          <div className="sp-panel" role="tabpanel">
            <div className="sp-panel-head">
              <div className="sp-panel-title">② 全店折扣流 <i>{deals.env ? <Stamp iso={deals.env.queried_at} /> : 'CheapShark USD · Steam 店 · 折扣降序'}</i></div>
              {props.dealsOn && deals.env ? <span className="sp-note">{dealsRows.length} 条</span> : null}
            </div>
            {!props.dealsOn ? (
              /* U-5：未触发 → 轻量占位，不发请求、不画空表、不转圈 */
              <div className="sp-empty" role="status">
                <span>全店折扣流按需加载，避免每次打开页签都打上游</span>
                <button className="sp-btn" onClick={props.onDealsOpen}>加载全店折扣流</button>
              </div>
            ) : (
              <>
            <StatusLine req={deals} retry={props.onRefresh} />
            <div className="sp-row">
              <label className="sp-range">最低折扣
                <input type="range" min={0} max={90} step={5} value={props.minOff} onChange={(e) => props.onMinOff(Number(e.target.value))} />
                <span className="sp-num">{props.minOff > 0 ? `-${props.minOff}%` : '不限'}</span>
              </label>
              <label className="sp-range">最低 MC
                <input type="range" min={0} max={100} step={10} value={props.minMc} onChange={(e) => props.onMinMc(Number(e.target.value))} />
                <span className="sp-num">{props.minMc}</span>
              </label>
            </div>
            {deals.loading && deals.env === null ? (
              <div className="sp-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                {[90, 76, 84, 72].map((w) => <Skel key={w} w={`${w}%`} />)}
              </div>
            ) : dealsRows.length > 0 ? (
              <table className="sp-table">
                <thead>
                  <tr><th>折扣</th><th>现价</th><th>原价</th><th>好评率</th><th>MC</th><th>店铺</th><th>名称</th><th>appid</th></tr>
                </thead>
                <tbody>
                  {dealsRows.map((d, i) => (
                    <tr key={`${d.deal_id ?? ''}-${String(d.appid ?? '')}-${i}`}>
                      <td className="sp-cut sp-num">{discountText(Math.round(d.savings_percent))}</td>
                      <td className="sp-num">${d.sale_price_usd}</td>
                      <td className="sp-num sp-was">${d.normal_price_usd}</td>
                      <td className="sp-num">{d.steam_rating_percent === null ? '—' : `${d.steam_rating_percent}%`}</td>
                      <td className="sp-num">{d.metacritic_score === null ? '—' : d.metacritic_score}</td>
                      <td className="sp-mut">{d.store_name}</td>
                      <td>{d.appid !== null ? <a href={storeUrl(d.appid)} target="_blank" rel="noopener noreferrer">{d.title_cn !== '' ? d.title_cn : d.title}</a> : (d.title_cn !== '' ? d.title_cn : d.title)}</td>
                      <td className="sp-num sp-mut">{d.appid ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : deals.env !== null ? (
              <div className="sp-empty" role="status">{T.dealsEmpty}</div>
            ) : deals.err === '' ? (
              <div className="sp-empty" role="status">{T.dealsEmpty}</div>
            ) : null}
            <Warnings list={deals.env?.warnings ?? []} />
              </>
            )}
          </div>
        </>
      ) : null}

      {/* ══ 查价 ══ */}
      {tab === 'price' ? (
        <div className="sp-panel" role="tabpanel">
          <div className="sp-panel-head">
            <div className="sp-panel-title">查价 <i>{price.env ? <Stamp iso={price.env.queried_at} /> : 'Steam 国区现价 CNY · 单次最多 20 项'}</i></div>
          </div>
          <div className="sp-row">
            <input
              className="sp-input"
              style={{ flex: '1 1 260px' }}
              placeholder={T.priceIdle}
              value={props.priceDraft}
              onChange={(e) => props.onPriceDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); props.onPriceSubmit() } }}
            />
            <button className="sp-btn primary" onClick={props.onPriceSubmit} disabled={price.loading || props.priceDraft.trim() === ''}>查价</button>
          </div>
          {props.priceHint !== '' ? <div className="sp-note" role="status">{props.priceHint}</div> : null}
          <StatusLine req={price} retry={props.onPriceSubmit} />
          {price.loading && price.env === null ? (
            <div className="sp-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              {[86, 74, 80].map((w) => <Skel key={w} w={`${w}%`} />)}
            </div>
          ) : priceOrdered.length > 0 ? (
            <table className="sp-table">
              <thead><tr><th>查询词</th><th>名称</th><th>现价</th><th>原价</th><th>折扣</th><th>appid</th><th>状态</th></tr></thead>
              <tbody>
                {priceOrdered.map((r) => (
                  <tr key={r.query}>
                    <td className="sp-mut">{r.query}</td>
                    <td>{r.name !== '' ? r.name : <span className="sp-mut">—</span>}</td>
                    <td className="sp-num">{r.state === 'free' ? '免费' : (r.final_text ?? '未定价')}</td>
                    <td className="sp-num">{r.state === 'free' ? '—' : (r.initial_text ?? '—')}</td>
                    <td className="sp-num">{r.state === 'not_found' ? '—' : discountText(r.discount_percent)}</td>
                    <td className="sp-num sp-mut">{r.appid ?? '—'}</td>
                    <td>{r.state === 'not_found' ? <span className="sp-badge miss">未找到</span> : r.state === 'free' ? <span className="sp-badge">免费</span> : r.state === 'priced' && r.discount_percent > 0 ? <span className="sp-badge sale">折扣中</span> : r.state === 'priced' ? <span className="sp-badge">—</span> : <span className="sp-badge err" title={r.note}>错误</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : price.env !== null && priceOrdered.length === 0 ? (
            <div className="sp-empty" role="status">{T.priceIdle}</div>
          ) : price.env === null && price.err === '' ? (
            <div className="sp-empty" role="status">{T.priceIdle}</div>
          ) : null}
          {priceMiss.length > 0 ? (
            <div className="sp-empty" role="status">
              <span>{T.priceMiss(priceMiss.map((r) => r.query).join('、'))}</span>
            </div>
          ) : null}
          <Warnings list={(price.env ?? price.errEnv)?.warnings ?? []} />

          <div className="sp-row" style={{ borderTop: '.5px solid var(--sp-line3)', paddingTop: 10 }}>
            <span className="sp-note">不知道 appid？按名字搜一下：</span>
            <input
              className="sp-input"
              style={{ flex: '0 1 200px' }}
              placeholder="游戏名（中/英文）"
              value={props.searchDraft}
              onChange={(e) => props.onSearchDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); props.onSearchSubmit() } }}
            />
            <button className="sp-btn" onClick={props.onSearchSubmit} disabled={search.loading || props.searchDraft.trim() === ''}>搜索</button>
          </div>
          {search.err !== '' ? <StatusLine req={search} retry={props.onSearchSubmit} /> : null}
          {search.env !== null ? (
            searchItems.length > 0 ? (
              <div className="sp-row">
                {searchItems.map((s) => (
                  <button key={`${s.type}-${s.appid}`} className="sp-badge" title={`appid ${s.appid}`} onClick={() => props.onPick(s.name)}>{s.name} · {s.appid}{s.final_text !== null ? ` · ${s.final_text}` : ''}</button>
                ))}
              </div>
            ) : search.env.status === 'no_data' ? (
              <div className="sp-empty" role="status">{T.searchEmpty}</div>
            ) : null
          ) : null}
        </div>
      ) : null}

      {/* ══ 史低 ══ */}
      {tab === 'lows' ? (
        <div className="sp-panel" role="tabpanel">
          <div className="sp-panel-head">
            <div className="sp-panel-title">史低 <i>{lows.env ? <Stamp iso={lows.env.queried_at} /> : 'Steam 国区现价 vs CheapShark 全店史低'}</i></div>
          </div>
          <div className="sp-row">
            <input
              className="sp-input"
              style={{ flex: '1 1 260px' }}
              placeholder={T.lowsIdle}
              value={props.lowsDraft}
              onChange={(e) => props.onLowsDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); props.onLowsSubmit() } }}
            />
            <button className="sp-btn primary" onClick={props.onLowsSubmit} disabled={lows.loading || props.lowsDraft.trim() === ''}>查史低</button>
          </div>
          <StatusLine req={lows} retry={props.onLowsSubmit} />
          {lows.loading && lowsData === null ? (
            <div className="sp-cards">
              {[0, 1, 2].map((i) => <div key={i} className="sp-card"><Skel w={56} /><Skel w={96} /></div>)}
            </div>
          ) : lowsData !== null ? (
            <>
              <div className="sp-cards">
                <div className="sp-card">
                  <span>Steam 现价（国区 · CNY）{steamNow === null ? ' · 未取到' : ''}</span>
                  <b className="sp-num">{steamNow === null ? '未知' : steamNow.state === 'free' ? '免费'
                    : steamNow.final_cents !== null ? fmtYuan(steamNow.final_cents)
                    : (steamNow.final_formatted ?? '未定价')}</b>
                  <span>{steamNow !== null && steamNow.discount_percent > 0 ? `${discountText(steamNow.discount_percent)} · 国区当前折扣价` : '国区当前售价'}</span>
                </div>
                <div className="sp-card">
                  <span>全店史低（CheapShark · USD）</span>
                  <b className="sp-num">{lowsData.all_store_low_usd === null ? '—' : `$${lowsData.all_store_low_usd.price}`}</b>
                  <span>{lowsData.all_store_low_usd === null ? 'CheapShark 无记录' : '历史最低成交价'}</span>
                </div>
                <div className="sp-card">
                  <span>当前全店最低（USD）</span>
                  <b className="sp-num">{lowsData.current_best_usd === null ? '—' : `$${lowsData.current_best_usd.price}`}</b>
                  <span>{lowsData.current_best_usd === null ? '—' : `${lowsData.current_best_usd.store_name} · ${discountText(lowsData.current_best_usd.cut_percent) || '无折扣'} · 原价 $${lowsData.current_best_usd.normal_price}`}</span>
                </div>
              </div>
              {lowsData.all_store_low_usd === null ? <div className="sp-empty" role="status">{T.lowsNoCheap}</div> : null}
              <div className="sp-note">
                名字命中：<a href={storeUrl(lowsData.appid)} target="_blank" rel="noopener noreferrer">{lowsTitle}</a>
                <span className="sp-mut"> · appid {lowsData.appid}</span>
              </div>
            </>
          ) : lows.err === '' ? (
            <div className="sp-empty" role="status">{T.lowsIdle}</div>
          ) : null}
          <Warnings list={(lows.env ?? lows.errEnv)?.warnings ?? []} />
        </div>
      ) : null}

      {/* ── 口径脚注（三块下方常驻） ── */}
      <div className="sp-foot">{T.footnote}</div>
    </div>
  )
}

/* ───────────────────────── 页面容器：取数 + 交互 ───────────────────────── */

type Block = 'specials' | 'deals' | 'price' | 'lows'

/** U-5：进入页签的首次取数计划 —— 只有 ① Steam 特惠；② 折扣流、查价、史低按需触发。 */
export function mountPlan(): Block[] {
  return ['specials']
}

export function SteamPage() {
  const [tab, setTab] = useState<Tab>('specials')
  const specialsReq = useReq<SpecialsData>()
  const dealsReq = useReq<{ rows: DealRow[] }>()
  const priceReq = useReq<{ rows: PriceRow[]; not_found: string[] }>()
  const searchReq = useReq<{ items: SearchItem[] }>()
  const lowsReq = useReq<LowsData>()
  const [minOff, setMinOff] = useState(50)
  const [minMc, setMinMc] = useState(0)
  const [priceDraft, setPriceDraft] = useState('')
  const [priceHint, setPriceHint] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [lowsDraft, setLowsDraft] = useState('')
  const [sort, setSort] = useState<SteamVM['sort']>({ key: 'discount_percent', dir: -1 })
  /** 各块是否已经触发过取数（刷新只重拉取过的块）。 */
  const touched = useRef<Record<Block, boolean>>({ specials: false, deals: false, price: false, lows: false })
  const [dealsOn, setDealsOn] = useState(false)

  const loadSpecials = useCallback(() => specialsReq.run({ fetch: () => getEnvelope<SpecialsData>(`${API}/specials?limit=${SPECIALS_LIMIT}`) }), [specialsReq])
  const loadDeals = useCallback(() => dealsReq.run({ fetch: () => getEnvelope<{ rows: DealRow[] }>(`${API}/deals?limit=${DEALS_LIMIT}&minOff=${minOff}&minMc=${minMc}`) }), [dealsReq, minOff, minMc])
  const loadPrice = useCallback(() => {
    const { games } = parseGames(priceDraft)
    if (games.length === 0) return Promise.resolve()
    return priceReq.run({
      fetch: () => postEnvelope<{ rows: PriceRow[]; not_found: string[] }>(`${API}/price`, { games }),
      // 查询词优先取信封回传的 not_found，缺失时回落本次提交的入参。
      notFound: (env) => priceNotFound(env, games),
    })
  }, [priceReq, priceDraft])
  const loadSearch = useCallback(() => {
    const term = searchDraft.trim()
    if (term === '') return Promise.resolve()
    return searchReq.run({ fetch: () => getEnvelope<{ items: SearchItem[] }>(`${API}/search?term=${encodeURIComponent(term)}&limit=8`) })
  }, [searchReq, searchDraft])
  const loadLows = useCallback(() => {
    const game = lowsDraft.trim()
    if (game === '') return Promise.resolve()
    return lowsReq.run({
      fetch: () => getEnvelope<LowsData>(`${API}/lows?game=${encodeURIComponent(game)}`),
      notFound: () => lowsNotFound(game),
    })
  }, [lowsReq, lowsDraft])

  const touch = (t: Tab): void => { touched.current[t] = true }

  // 页签进入时只取「特惠榜」一块；查价/史低按需触发（避免每次打开打 3 组上游）。
  // 滑杆改动即重拉由 onMinOff/onMinMc 显式触发；本 effect 只在挂载时执行一次（只取 ①，不取 deals）。
  useEffect(() => {
    for (const b of mountPlan()) {
      touched.current[b] = true
      if (b === 'specials') void loadSpecials()
      if (b === 'deals') { setDealsOn(true); void loadDeals() }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const refresh = (): void => {
    if (touched.current.specials) void loadSpecials()
    if (touched.current.deals) void loadDeals()
    if (touched.current.price) void loadPrice()
    if (touched.current.lows) void loadLows()
  }

  const submitPrice = (): void => {
    touch('price')
    // §8.2：前端按 20 项上限截断并提示。
    const { total } = parseGames(priceDraft)
    setPriceHint(total > MAX_GAMES ? `已按 ${MAX_GAMES} 项上限截断（共输入 ${total} 项）` : '')
    void loadPrice()
  }
  const submitLows = (): void => { touch('lows'); void loadLows() }

  /** 顶部数据时间：各块最近一次信封里最新的 queried_at。 */
  const stamp = [specialsReq.state, dealsReq.state, priceReq.state, lowsReq.state]
    .map((s) => s.env?.queried_at ?? '')
    .reduce((acc, iso) => (iso !== '' && (acc === '' || Date.parse(iso) > Date.parse(acc)) ? iso : acc), '')

  return (
    <SteamView
      tab={tab}
      stamp={stamp}
      specials={specialsReq.state}
      deals={dealsReq.state}
      dealsOn={dealsOn}
      price={priceReq.state}
      search={searchReq.state}
      lows={lowsReq.state}
      minOff={minOff}
      minMc={minMc}
      priceDraft={priceDraft}
      priceHint={priceHint}
      searchDraft={searchDraft}
      lowsDraft={lowsDraft}
      sort={sort}
      onTab={setTab}
      onRefresh={refresh}
      onDealsOpen={() => { touched.current.deals = true; setDealsOn(true); void loadDeals() }}
      onSort={(key) => setSort((p) => (p.key === key ? { key, dir: p.dir === 1 ? -1 : 1 } : { key, dir: key === 'appid' ? 1 : -1 }))}
      onMinOff={(v) => { setMinOff(v); touched.current.deals = true; setDealsOn(true); void dealsReq.run({ fetch: () => getEnvelope<{ rows: DealRow[] }>(`${API}/deals?limit=${DEALS_LIMIT}&minOff=${v}&minMc=${minMc}`) }) }}
      onMinMc={(v) => { setMinMc(v); touched.current.deals = true; setDealsOn(true); void dealsReq.run({ fetch: () => getEnvelope<{ rows: DealRow[] }>(`${API}/deals?limit=${DEALS_LIMIT}&minOff=${minOff}&minMc=${v}`) }) }}
      onPriceDraft={setPriceDraft}
      onPriceSubmit={submitPrice}
      onSearchDraft={setSearchDraft}
      onSearchSubmit={() => { void loadSearch() }}
      onPick={(term) => { setPriceDraft((p) => (p.trim() === '' ? term : `${p}，${term}`)); setTab('price') }}
      onLowsDraft={setLowsDraft}
      onLowsSubmit={submitLows}
    />
  )
}

function SteamIcon(props: { size?: number }) {
  const size = typeof props?.size === 'number' ? props.size : 16
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {/* 自绘：价签轮廓 + 百分号 */}
      <path d="M8.6 1.8h4.1a1.5 1.5 0 0 1 1.5 1.5v4.1a1.5 1.5 0 0 1-.44 1.06l-5.3 5.3a1.5 1.5 0 0 1-2.12 0l-3.7-3.7a1.5 1.5 0 0 1 0-2.12l5.3-5.3a1.5 1.5 0 0 1 1.06-.44Z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
      <circle cx="10.9" cy="5.1" r="1" fill="currentColor" />
      <path d="m6.2 9.8 2.6-2.6" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="6.1" cy="7.4" r=".75" stroke="currentColor" strokeWidth=".9" />
      <circle cx="8.9" cy="9.6" r=".75" stroke="currentColor" strokeWidth=".9" />
    </svg>
  )
}

interface SlotsContext {
  slots: {
    inject: (name: string, cb: () => (() => void) | void) => unknown
    register: (decl: Record<string, unknown>, component: unknown) => unknown
  }
}

/** 注册左侧栏入口 + 主面板页面，返回卸载器（宿主卸载插件时调用）。 */
export function apply(ctx: SlotsContext): () => void {
  const disposers: Array<() => void> = []
  const track = (d: unknown): void => {
    if (typeof d === 'function') disposers.push(d as () => void)
  }
  // 左侧栏入口：order 45 与 tennis/sequoia 的 40 错开；label 必须是取值函数。
  ctx.slots.inject('sidebar.panellist', () =>
    track(ctx.slots.register(
      { name: 'sidebar.panellist', id: PANEL_ID, order: 45, label: () => LABEL },
      SteamIcon,
    )))
  // 主面板页面：与入口同 id（键控槽 key）。
  ctx.slots.inject('main', () =>
    track(ctx.slots.register({ name: 'main', key: PANEL_ID }, SteamPage)))
  return () => { for (const d of disposers) d() }
}
