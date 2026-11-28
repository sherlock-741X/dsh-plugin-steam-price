/** 页签宿主侧路由（同源 /api/dsh-plugin-steam-price/*，契约 §7.2）。
 *  只做三件事：解析 query/body、调用 service.ts、把 SteamEnvelope 原样回给页签。
 *  不重复实现过滤/格式化——与 tools.ts 共用同一份 service。
 *
 *  HTTP 状态码恒为 200：成败由信封的 status/stage 表达（与工具返回同一形状），
 *  页签无论是先判 res.ok 还是直接 res.json() 都拿得到完整信封。 */
import { deals, lows, price, search, specials, type StoresCache } from './service.js'
import type { Config } from './config.js'

export const ROUTE_PREFIX = '/api/dsh-plugin-steam-price'

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

/** query 里的数字参数：缺省/空串 = 未传；非数字交给 service 判 bad_input（与工具同一份校验）。 */
function queryNumber(q: URLSearchParams, key: string): number | undefined {
  const s = q.get(key)
  return s === null || s === '' ? undefined : Number(s)
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await request.json()
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

type RouteDef = Record<string, unknown>

export function buildSteamRoutes(cfg: Config, cache?: StoresCache): RouteDef[] {
  const rt = (signal?: AbortSignal) => ({ cfg, cache, signal })
  return [
    {
      path: `${ROUTE_PREFIX}/specials`,
      methods: ['GET'],
      // 必填，GET 也不例外：宿主 bridge 只在 requestBody === 'buffered' 时走「无 body 组 Request」分支。
      requestBody: 'buffered',
      fetch: async (request: Request) => jsonResponse(await specials({ limit: queryNumber(new URL(request.url).searchParams, 'limit') }, rt(request.signal))),
    },
    {
      path: `${ROUTE_PREFIX}/deals`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const q = new URL(request.url).searchParams
        const args = { limit: queryNumber(q, 'limit'), minOff: queryNumber(q, 'minOff'), minMc: queryNumber(q, 'minMc') }
        return jsonResponse(await deals(args, rt(request.signal)))
      },
    },
    {
      path: `${ROUTE_PREFIX}/search`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        const q = new URL(request.url).searchParams
        return jsonResponse(await search({ term: q.get('term'), limit: queryNumber(q, 'limit') }, rt(request.signal)))
      },
    },
    {
      path: `${ROUTE_PREFIX}/price`,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request: Request) => {
        // body 不是对象 / 缺 games / 类型不符都交给 service 判 bad_input（与工具同一份校验文案）。
        return jsonResponse(await price(await readJsonBody(request), rt(request.signal)))
      },
    },
    {
      path: `${ROUTE_PREFIX}/lows`,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request: Request) => jsonResponse(await lows({ game: new URL(request.url).searchParams.get('game') }, rt(request.signal))),
    },
  ]
}

export function registerSteamRoutes(ctx: { inject: (deps: string[], cb: (cctx: unknown) => void) => void }, cfg: Config, cache?: StoresCache): void {
  ctx.inject(['connection'], (cctxRaw: unknown) => {
    const cctx = cctxRaw as {
      effect: (fn: () => () => void, label?: string) => unknown
      connection?: { fetch?: { register?: (def: Record<string, unknown>) => unknown } }
    }
    const register = cctx.connection?.fetch?.register
    if (typeof register !== 'function') {
      // 静默跳过会让页签拿到 404/空响应，这类失败必须显式可见。
      console.warn('[dsh-plugin-steam-price] connection 服务不可用：/api 路由未注册，页签将无法取数')
      return
    }
    for (const def of buildSteamRoutes(cfg, cache)) {
      cctx.effect(() => { register.call(null, def); return () => {} }, 'steam-price: ' + String(def.path))
    }
  })
}
