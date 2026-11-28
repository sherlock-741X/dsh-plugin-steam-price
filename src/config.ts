/** 配置面（契约 §6.1，schemastery，全部 volatile：改配置即时生效，不重载插件）。
 *  只放运维面（通道、超时、默认展示量）；口径常量（cc / l / 批大小 / 批间间隔 / UA / 端点）
 *  写死在 src/registry.ts，不在这里暴露，避免双处口径。零密钥字段：上游 API 全部 keyless。 */
import Schema from '@deepseek-ai/schemastery'

export interface Config {
  /** 第一通道代理；空串 = 不走代理直接直连。〔S:23〕〔K:41〕 */
  readonly proxyUrl?: string
  /** 代理失败后是否直连兜底；false = 只走代理（负向测试用）。〔S:30-39〕〔K:59〕 */
  readonly useDirectFallback?: boolean
  /** 单请求超时 ms，范围 3000–60000。〔S:45〕 */
  readonly timeoutMs?: number
  /** 单次工具调用总预算 ms，范围 5000–120000；耗尽即停（已拿到的照常返回）。 */
  readonly budgetMs?: number
  /** specials / deals 的 limit 默认值，1–50。 */
  readonly defaultLimit?: number
  /** deals 的 minOff 默认值，0–100。 */
  readonly defaultMinOff?: number
  /** deals 的 minMc 默认值，0–100。 */
  readonly defaultMinMc?: number
}

const fields = () => ({
  proxyUrl: Schema.string().default('http://127.0.0.1:7892').description('第一通道代理（mihomo）；空 = 直连，失败自动直连兜底'),
  useDirectFallback: Schema.boolean().default(true).description('代理失败后是否直连兜底（false = 只走代理，仅负向测试用）'),
  timeoutMs: Schema.number().default(20000).description('单请求超时（毫秒），3000–60000'),
  budgetMs: Schema.number().default(30000).description('单次工具调用总预算（毫秒），5000–120000'),
  defaultLimit: Schema.number().default(15).description('特惠榜/折扣流默认条数（1–50）'),
  defaultMinOff: Schema.number().default(0).description('折扣流默认最低折扣%（0–100）'),
  defaultMinMc: Schema.number().default(0).description('折扣流默认最低 Metacritic 分（0–100）'),
})

/** 七项配置，全部 volatile。 */
export const Config = Schema.object(
  Object.fromEntries(Object.entries(fields()).map(([k, s]) => [k, s.volatile()])),
)

export const CONFIG_DEFAULTS = {
  proxyUrl: 'http://127.0.0.1:7892',
  useDirectFallback: true,
  timeoutMs: 20000,
  budgetMs: 30000,
  defaultLimit: 15,
  defaultMinOff: 0,
  defaultMinMc: 0,
} as const

/** 新代字段是 volatile 引用，取值要经 .get()。 */
export function readLive(v: unknown): unknown {
  if (v !== null && typeof v === 'object' && typeof (v as { get?: unknown }).get === 'function') {
    return (v as { get: () => unknown }).get()
  }
  return v
}

/** 摊平成可直接读的 live 视图（改配置即时生效，不是快照）。缺项回落默认值。 */
export function liveConfig(raw: Config | undefined): Config {
  const src = (raw ?? {}) as Record<string, unknown>
  return new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => {
      if (typeof k !== 'string') return undefined
      const v = readLive(src[k])
      return v === undefined || v === null ? (CONFIG_DEFAULTS as Record<string, unknown>)[k] : v
    },
    has: (_t, k) => typeof k === 'string' && k in CONFIG_DEFAULTS,
    ownKeys: () => Reflect.ownKeys(CONFIG_DEFAULTS),
    getOwnPropertyDescriptor: (_t, k) => ({
      enumerable: true,
      configurable: true,
      value: typeof k === 'string' ? readLive(src[k]) : undefined,
    }),
  }) as Config
}
