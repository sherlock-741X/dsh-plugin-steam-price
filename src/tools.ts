/** 5 个只读工具的 defineTool 包装（契约 §5）。
 *  这里只做两件事：声明参数 schema、把调用转发给 service.ts。
 *  参数校验、三态判定、text 渲染全在 service（routes.ts 走同一份，避免第二套逻辑）。
 *  返回统一 SteamEnvelope（JSON 文本），不含 HTTP、不含业务过滤。 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { deals, lows, price, search, specials, type StoresCache } from './service.js'
import type { Config } from './config.js'
import type { SteamEnvelope } from './types.js'

type TextBlock = { type: 'text'; text: string }

/** 信封的信封类型视图：与 SteamEnvelope 同形，data 交给 schema 的 json 节点。 */
type ToolResult = Omit<SteamEnvelope<JsonValue>, 'data'> & { data: JsonValue }

const resultOutput = {
  schema: {
    type: 'object',
    additionalProperties: true,
    properties: {
      ok: { type: 'boolean', required: true },
      status: { type: 'string', required: true },
      stage: { type: 'string', required: true },
      text: { type: 'string', required: true },
      queried_at: { type: 'string', required: true },
      elapsed_ms: { type: 'number', required: true },
      count: { type: 'number', required: true },
      warnings: { type: 'array', items: { type: 'string' }, required: true },
      data: { type: 'json' },
    },
  },
  render: (_args: unknown, value: unknown): TextBlock[] => [{ type: 'text', text: JSON.stringify(value) }],
} as const

/** 工具级协作超时：覆盖配置允许的最大总预算（budgetMs ≤ 120000），由 exec.signal 贯通到每次请求。 */
const TOOL_TIMEOUT_MS = 125000

function runtime(cfg: Config, cache: StoresCache | undefined, exec: ToolRunContext) {
  return { cfg, cache, signal: exec.signal }
}

function toResult(v: SteamEnvelope<unknown>): ToolResult {
  return { ...v, data: (v.data ?? null) as JsonValue }
}

export function registerSteamTools(ctx: { tools: { register: (t: unknown) => void } }, cfg: Config, cache?: StoresCache): void {
  const reg = (t: unknown): void => { ctx.tools.register(t) }

  reg(defineTool({
    name: 'steam_search',
    description: '只读：按关键词搜 Steam 商店，返回 appid 与国区价格概览。中文关键词可用但不保证命中（实测「最终幻想」0 条），空结果时改用英文名重试。返回 status=ok 有数据 / no_data 无匹配 / error 看 stage。价格字段来自 storesearch（cents），不提供折扣历史。触发：用户只要 appid、确认游戏名对不对、查价/史低没命中需要换关键词。',
    parameters: {
      term: { type: 'string', required: true, description: '游戏名关键词（中英文均可），1–80 字符' },
      limit: { type: 'integer', description: '返回条数，默认 10，范围 1–10（storesearch 单次上限），越界自动收回' },
    },
    output: resultOutput,
    timeoutMs: TOOL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return toResult(await search(args, runtime(cfg, cache, exec)))
    },
  }))

  reg(defineTool({
    name: 'steam_price',
    description: '只读：查一个或多个 Steam 游戏的**国区现价**（CNY，cc=cn）。入参每项可以是中文名、英文名或纯数字 appid；名字会先经 storesearch 解析成 appid（取首条命中），解析不到的进 not_found。返回逐条 initial/final（分）+ discount_percent。price_overview 缺失时如实标 free（免费/DLC 未定价/已下架/区域不可售，不区分、不猜）。status=ok 至少一条有结果 / error 全部未命中或上游失败。触发：「XX 多少钱」「XX 有折扣吗」「这几个哪个便宜」。',
    parameters: {
      games: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: '游戏名或 appid 列表，1–20 项；可混中文名、英文名与纯数字 appid',
      },
    },
    output: resultOutput,
    timeoutMs: TOOL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return toResult(await price(args, runtime(cfg, cache, exec)))
    },
  }))

  reg(defineTool({
    name: 'steam_specials',
    description: '只读：拉 Steam 国区当前特惠榜（featuredcategories.specials，cc=cn/l=schinese），按折扣百分比降序取前 N 条。上游一次通常只给约 10 条，limit 调大也不会变多。返回原价/现价（CNY 分）+ 折扣百分比；这是**快照口径**，引用请带查询时间。status=ok 有数据 / no_data 上游无特惠 / error 看 stage。触发：「现在有什么折扣」「Steam 全场特惠」「今天特惠榜」「最近打折的游戏」。',
    parameters: {
      limit: { type: 'integer', description: '返回条数，默认取配置 defaultLimit（15），范围 1–50，越界自动收回' },
    },
    output: resultOutput,
    timeoutMs: TOOL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return toResult(await specials(args, runtime(cfg, cache, exec)))
    },
  }))

  reg(defineTool({
    name: 'steam_deals',
    description: '只读：拉 CheapShark 的 Steam 店折扣流（USD，全店比价平台的 Steam 店口径），可按最低折扣百分比与最低 Metacritic 分过滤，附带 Steam 好评率。默认按折扣降序，头部多是极高折扣的小体量作品；要看口碑请提高 minMc。返回含国区中文名 title_cn（逐 appid 查不到时留空并计入 name_lookup_failed）。status=ok / no_data（无可过滤结果）/ error。触发：「Steam 折扣流」「好评率高的折扣」「Metacritic 70 分以上的打折游戏」「值得买的折扣」。',
    parameters: {
      limit: { type: 'integer', description: '返回条数，默认取配置 defaultLimit（15），范围 1–50，越界自动收回' },
      minOff: { type: 'number', description: '最低折扣百分比 0–100（允许小数），默认取配置 defaultMinOff（0）' },
      minMc: { type: 'integer', description: '最低 Metacritic 分 0–100，默认取配置 defaultMinMc（0）；>0 时才作为上游参数' },
    },
    output: resultOutput,
    timeoutMs: TOOL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return toResult(await deals(args, runtime(cfg, cache, exec)))
    },
  }))

  reg(defineTool({
    name: 'steam_lows',
    description: '只读：查一个游戏的「Steam 国区现价（CNY）」与「CheapShark 全店史低/当前最低（USD）」，给出跨币种的两个口径用于判断值不值得买。史低取 /games?title= 的 cheapest（全店口径，不是 Steam 平台史低）；先按英文名匹配该 appid，匹配不到会回落首条并在 text 里标注命中的 title_en 供核对。price_overview 缺失如实报 free。status=ok 或 error（未找到/上游失败）；CheapShark 侧无数据时对应字段为 null。触发：「XX 史低多少」「历史最低价」「XX 值不值得买（要史低对比）」「全平台最低」。',
    parameters: {
      game: { type: 'string', required: true, description: '一个游戏名（中英文）或纯数字 appid，1–80 字符' },
    },
    output: resultOutput,
    timeoutMs: TOOL_TIMEOUT_MS,
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      return toResult(await lows(args, runtime(cfg, cache, exec)))
    },
  }))
}
