/** 口径常量 + E1–E8 端点构造（契约 §3 / §4.1）。
 *  无副作用；不 import 配置——口径只在这里定义一份，改口径 = 改这里 + 契约 §3 同一会话完成（R-47）。
 *  端点清单是全集，不得新增；CheapShark 的 lookup 与按 id 查询两个端点已废弃，禁止使用（R-36）。 */

/** R-01：Steam 区域固定 cc=cn → 价格币种 CNY。 */
export const CC = 'cn'
/** R-02：语言固定 schinese。 */
export const LANG = 'schinese'
/** R-10：appdetails 批量上限。 */
export const BATCH = 20
/** R-11：批量之间间隔；只在还有下一批时等待。 */
export const BATCH_DELAY_MS = 300
/** R-13：逐 appid filters=basic 之间间隔。 */
export const NAME_DELAY_MS = 120
/** R-28/R-31：折扣流 pageSize 下限（上游单页上限 60）。 */
export const PAGE_SIZE_FLOOR = 60
/** R-27：CheapShark 拒绝默认 curl UA，必须自定义 UA；口径常量，不进配置。 */
export const USER_AGENT = 'dsh-steam-price/1.0 (+dsh-plugin)'
/** R-39：不接受压缩，响应体一律明文 JSON。 */
export const ACCEPT_ENCODING = 'identity'
/** R-32：CheapShark 里 Steam 店的 storeID。 */
export const STEAM_STORE_ID = '1'
/** 上游 price_overview 缺失、currency 无从透传时使用的区域币种标记（R-01）。 */
export const REGION_CURRENCY = 'CNY'

export const STEAM_BASE = 'https://store.steampowered.com/api'
export const CS_BASE = 'https://www.cheapshark.com/api/1.0'

function steam(path: string, params: Record<string, string>): string {
  return `${STEAM_BASE}/${path}?${new URLSearchParams(params).toString()}`
}

function cheapshark(path: string, params: Record<string, string> = {}): string {
  const qs = new URLSearchParams(params).toString()
  return `${CS_BASE}/${path}${qs ? `?${qs}` : ''}`
}

/** §4.1 端点全集（E1–E8）。 */
export const ENDPOINTS = {
  /** E1 关键词搜索（R-06）：term + cc + l。 */
  search: (term: string): string => steam('storesearch', { term, cc: CC, l: LANG }),
  /** E2 价格（批量，R-12）：appids 逗号分隔 ≤ BATCH；不带 l（R-05）。 */
  prices: (appids: readonly number[]): string => steam('appdetails', { appids: appids.join(','), cc: CC, filters: 'price_overview' }),
  /** E3 单作基础信息/国区名（R-13/R-14）：只能单个 appid，禁止批量。 */
  basic: (appid: number): string => steam('appdetails', { appids: String(appid), cc: CC, l: LANG, filters: 'basic' }),
  /** E4 Steam 特惠榜（R-20）。 */
  specials: (): string => steam('featuredcategories', { cc: CC, l: LANG }),
  /** E5 折扣流（R-28/R-29）：metacritic 只在 minMc>0 时附加。 */
  deals: (pageSize: number, minMc: number): string => cheapshark('deals', {
    storeID: STEAM_STORE_ID,
    pageSize: String(pageSize),
    onSale: '1',
    sortBy: 'Savings',
    ...(minMc > 0 ? { metacritic: String(minMc) } : {}),
  }),
  /** E6 单作全店 deal（R-35）。 */
  appDeals: (appid: number): string => cheapshark('deals', { steamAppID: String(appid), sortBy: 'Price' }),
  /** E7 店铺名录（R-32）。 */
  stores: (): string => cheapshark('stores'),
  /** E8 全店史低（R-33）：title 用英文名。 */
  gamesByTitle: (titleEn: string): string => cheapshark('games', { title: titleEn }),
} as const

/** R-06：纯数字 token 直接当 appid、不搜索。 */
export const APPID_RE = /^\d{1,7}$/

/** 入参长度上限（§5 各工具 term/game/games 项）。 */
export const QUERY_MAX_LEN = 80
export const GAMES_MAX = 20
/** R-07：storesearch 单次最多 10 条 → steam_search 的 limit 上限。 */
export const SEARCH_LIMIT_MAX = 10
export const LIST_LIMIT_MAX = 50

/** R-17：金额格式化。 */
export function fmtYuan(cents: number): string {
  return '¥' + (cents / 100).toFixed(2)
}

/** R-19：折扣展示口径；discount_percent=0 不打折扣标记。 */
export function discountTag(percent: number): string {
  return percent > 0 ? ` -${percent}%` : ''
}

/** R-44：text 里写本地时间（queried_at 存 UTC，由 UI/工具转本地）。 */
export function localMinute(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
