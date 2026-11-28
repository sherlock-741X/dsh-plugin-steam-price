/** 全插件共享类型：§2 三态信封 + §5 五工具的 Args/Data。
 *  契约：docs/steam-price-contract.md（字段名固定，前端页签与工具共用同一份形状）。 */

// ---------- §2 统一结果信封（三态） ----------

export type SteamStatus = 'ok' | 'no_data' | 'error'

/** 只在 status==='error' 时非空。全集，不得扩展。 */
export type SteamStage = '' | 'bad_input' | 'not_found' | 'upstream_error' | 'timeout'

export interface SteamEnvelope<T> {
  /** status === 'ok' */
  ok: boolean
  status: SteamStatus
  /** no_data 时为 '' */
  stage: SteamStage
  /** 人类可读摘要：一句话结论 + 关键数字；error 时是可操作的原因 */
  text: string
  /** 快照口径时间戳：ISO8601 UTC（new Date().toISOString()），UI 负责转本地 */
  queried_at: string
  elapsed_ms: number
  /** 本次结果条数：search/specials/deals = items 数；price = 实际拿到价格的条数；lows = 0/1 */
  count: number
  /** 降级与回落说明（去重、上游单页上限、name 查询失败、预算截断），正常时为空数组 */
  warnings: string[]
  /** status==='error' → null（唯一例外见 §5.2：steam_price 全部未命中时 rows 回传 not_found 行） */
  data: T | null
}

// ---------- 上游原始形状（只声明用到的字段，缺失一律当「无数据」处理，不猜） ----------

export interface RawPlatformMap { windows?: unknown; mac?: unknown; linux?: unknown }

export interface RawSearchItem {
  id?: unknown
  name?: unknown
  type?: unknown
  price?: { currency?: unknown; initial?: unknown; final?: unknown } | null
  metascore?: unknown
  tiny_image?: unknown
  platforms?: RawPlatformMap | null
}

export interface RawSpecialItem {
  id?: unknown
  name?: unknown
  discount_percent?: unknown
  original_price?: unknown
  final_price?: unknown
  currency?: unknown
  header_image?: unknown
  discount_expiration?: unknown
}

export interface RawPriceOverview {
  currency?: unknown
  initial?: unknown
  final?: unknown
  final_formatted?: unknown
  discount_percent?: unknown
}

export interface RawAppDetailsWrap {
  success?: unknown
  data?: { name?: unknown; price_overview?: RawPriceOverview | null } | null
}

export interface RawDeal {
  title?: unknown
  storeID?: unknown
  steamAppID?: unknown
  salePrice?: unknown
  normalPrice?: unknown
  savings?: unknown
  metacriticScore?: unknown
  steamRatingPercent?: unknown
  steamRatingText?: unknown
  dealID?: unknown
  thumb?: unknown
}

export interface RawCheapSharkGame {
  steamAppID?: unknown
  cheapest?: unknown
  cheapestDealID?: unknown
}

export interface RawStore {
  storeID?: unknown
  storeName?: unknown
}

// ---------- §5.1 steam_search ----------

export interface SteamSearchArgs { term: string; limit?: number }

export interface SteamSearchItem {
  /** 上游 item.id → number */
  appid: number
  /** 国区官方名 */
  name: string
  /** 上游 item.type 原样（'app' 等） */
  type: string
  currency: string | null
  /** 免费/无价格档时 item.price 缺失 → null */
  initial_cents: number | null
  final_cents: number | null
  /** fmtYuan(initial_cents) */
  initial_text: string | null
  final_text: string | null
  /** 无上游字段，派生：(initial>0 ? round((initial-final)/initial*100) : null) */
  discount_percent: number | null
  /** item.metascore 转 number，''→null */
  metascore: number | null
  tiny_image: string
  platforms: { windows: boolean; mac: boolean; linux: boolean } | null
}

export interface SteamSearchData { items: SteamSearchItem[]; requested_limit: number; term: string }

// ---------- §5.2 steam_price ----------

export interface SteamPriceArgs { games: string[] }

export type SteamPriceRowState = 'priced' | 'free' | 'not_found' | 'error'

export interface SteamPriceRow {
  /** 原始入参词（原样回显，便于前端对号） */
  query: string
  /** not_found 时为 null */
  appid: number | null
  /** 命中名；纯数字入参为空串 */
  name: string
  state: SteamPriceRowState
  /** 上游 currency；免费/未命中统一记 'CNY'（上游口径固定为 CNY） */
  currency: string
  initial_cents: number | null
  final_cents: number | null
  /** fmtYuan */
  initial_text: string | null
  final_text: string | null
  /** 上游原样（'¥ 298.00'，含空格） */
  final_formatted: string | null
  /** 无价格为 0 */
  discount_percent: number
  /** '免费/无价格档' | 'appdetails success=false' | ''（预算/通道未取到时另注明原因） */
  note: string
}

export interface SteamPriceData {
  /** 与去重后的 appid 顺序一致，后面追加 not_found 行 */
  rows: SteamPriceRow[]
  /** 解析失败的原始词 */
  not_found: string[]
  /** 去重后 appid 数 */
  appids_requested: number
}

// ---------- §5.3 steam_specials ----------

export interface SteamSpecialsArgs { limit?: number }

export interface SteamSpecialItem {
  appid: number
  /** 国区官方名 */
  name: string
  discount_percent: number
  original_cents: number
  final_cents: number
  original_text: string
  final_text: string
  /** 上游 currency（CNY） */
  currency: string
  header_image: string
  /** 上游折扣到期 epoch 秒；0/缺省 → 0 */
  discount_expiration: number
}

export interface SteamSpecialsData {
  items: SteamSpecialItem[]
  /** 上游返回条数（截断前） */
  upstream_count: number
  requested_limit: number
}

// ---------- §5.4 steam_deals ----------

export interface SteamDealsArgs { limit?: number; minOff?: number; minMc?: number }

export interface SteamDealRow {
  /** steamAppID → number；''/缺失 → null */
  appid: number | null
  /** CheapShark title（英文） */
  title: string
  /** 逐 appid filters=basic 的国区名；失败 '' */
  title_cn: string
  /** 上游 storeID（'1' = Steam） */
  store_id: string
  /** /stores 映射；映射不到回落 store_id */
  store_name: string
  /** 上游 salePrice（'1.99'，字符串原样） */
  sale_price_usd: string
  normal_price_usd: string
  /** Number(float(savings).toFixed(1))；展示取整 -95% */
  savings_percent: number
  /** 上游 savings 原样 */
  savings_raw: string
  metacritic_score: number | null
  steam_rating_percent: number | null
  /** 'Very Positive' 等，原样 */
  steam_rating_text: string
  deal_id: string
  thumb: string
}

export interface SteamDealsData {
  rows: SteamDealRow[]
  /** 上游本页条数（受 60 上限影响） */
  fetched: number
  /** 被 minOff/minMc 过滤掉的条数 */
  filtered_out: number
  requested_limit: number
  min_off: number
  min_mc: number
  name_lookup_failed: number
}

// ---------- §5.5 steam_lows ----------

export interface SteamLowsArgs { game: string }

export interface SteamLowsSteamNow {
  state: 'priced' | 'free'
  currency: string
  initial_cents: number | null
  final_cents: number | null
  /** 上游原样 '¥ 298.00' */
  final_formatted: string | null
  discount_percent: number
  /** '¥298.00 -12%' | '¥298.00'（折扣为 0 不打标记，R-19） | '免费/无价格档' */
  text: string
}

export interface SteamLowsData {
  query: string
  appid: number
  /** 命中名；纯数字入参为 ''，回落 query */
  name: string
  /** CheapShark deals[0].title；无 deal 为 '' */
  title_en: string
  /** Steam appdetails 无条目 / success=false / 通道失败时为 null（§5.5：缺的区块为 null） */
  steam_now: SteamLowsSteamNow | null
  /** null = 无数据 */
  all_store_low_usd: { price: string; cheapest_deal_id: string } | null
  current_best_usd: {
    /** 上游 salePrice */
    price: string
    /** round(float(savings)) */
    cut_percent: number
    normal_price: string
    store_id: string
    store_name: string
  } | null
}

export type SteamToolEnvelope =
  | SteamEnvelope<SteamSearchData>
  | SteamEnvelope<SteamPriceData>
  | SteamEnvelope<SteamSpecialsData>
  | SteamEnvelope<SteamDealsData>
  | SteamEnvelope<SteamLowsData>
