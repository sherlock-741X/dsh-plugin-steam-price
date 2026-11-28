/** 唯一出网点（契约 §4）。tools 与 routes 都只能经 service → 这里发请求；其它文件出现 fetch( 即违规。
 *
 *  通道（R-38 / R-41）：顺序固定「代理 → 直连」，每个 URL 最多 2 次请求（代理 1 次 + 直连 1 次），
 *  同通道不重试、无退避。非 2xx / 非 JSON / 连接错误一律算该通道失败，转下一通道（R-43）。
 *  请求头只有两个：自定义 User-Agent + Accept-Encoding: identity（R-39）。
 *  时限：单请求 ≤ cfg.timeoutMs，且不超过整次调用的剩余预算（deadline）。
 *
 *  两条通道的传输实现（本文之外的实现细节，不改变上面的口径）：
 *  · 直连 = Node 内置 fetch（沿用宿主的 globalThis.fetch，不另起一套）。
 *  · 代理 = node:net / node:tls / node:https 的 HTTP CONNECT 隧道。为什么不用 fetch 走代理：
 *    内置 fetch 要按请求指定代理只能靠第三方的 ProxyAgent，而它不是 Node 内置模块
 *    （加依赖违反「零第三方运行时依赖」）；NODE_USE_ENV_PROXY 是进程级全局开关，会波及
 *    宿主与其它插件的出网。隧道只作用于传了 proxy 的这一个请求，零依赖、零全局副作用
 *    （与 dsh-plugin-sequoia/src/proxy.ts 同一做法）。 */
import { connect as netConnect } from 'node:net'
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https'
import { connect as tlsConnect } from 'node:tls'
import type { Duplex } from 'node:stream'
import type { RequestOptions } from 'node:https'
import type { TLSSocket } from 'node:tls'
import { ACCEPT_ENCODING, USER_AGENT } from './registry.js'
import type { Config } from './config.js'

/** 传输层只会产出这两种 stage；bad_input / not_found 由 service 判定，不在这里出现。 */
export type TransportStage = 'timeout' | 'upstream_error'

export class SteamError extends Error {
  override readonly name = 'SteamError'
  constructor(readonly stage: TransportStage, message: string, readonly errors: readonly string[] = []) {
    super(message)
  }
}

export const TIMEOUT_TEXT = '读取超时，稍后再试'

export interface HttpOptions {
  /** 每条通道各自的失败原因（已发生的回落会记一条 `channel_fallback: proxy→direct`） */
  readonly notes?: string[]
  /** 调用方取消信号（工具 exec.signal / 路由 Request.signal）；取消后立即停止，不再试下一通道 */
  readonly signal?: AbortSignal
}

const TIMEOUT_MS_MIN = 3000
const TIMEOUT_MS_MAX = 60000
const BUDGET_MS_MIN = 5000
const BUDGET_MS_MAX = 120000

function clampNumber(v: unknown, fallback: number, min: number, max: number): number {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** 配置允许范围之外或非数字的值一律收回允许范围（§4.2 强制约束 2 / §6.1 范围列）。 */
export function httpLimits(cfg: Config): { timeoutMs: number; budgetMs: number } {
  return {
    timeoutMs: clampNumber(cfg.timeoutMs, 20000, TIMEOUT_MS_MIN, TIMEOUT_MS_MAX),
    budgetMs: clampNumber(cfg.budgetMs, 30000, BUDGET_MS_MIN, BUDGET_MS_MAX),
  }
}

function timeoutError(): Error {
  return new DOMException('The operation was aborted due to timeout', 'TimeoutError')
}

function isTimeout(e: unknown): boolean {
  return e instanceof DOMException && e.name === 'TimeoutError'
}

function errText(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: unknown }).cause
    const c = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : ''
    const code = cause !== null && typeof cause === 'object' ? String((cause as { code?: unknown }).code ?? '') : ''
    const detail = [code, c].filter((s) => s !== '').join(' ')
    return detail !== '' ? `${e.message} (${detail})` : e.message
  }
  return String(e)
}

function channels(cfg: Config): Array<{ name: 'proxy' | 'direct'; proxy: string }> {
  const proxy = String(cfg.proxyUrl ?? '').trim()
  const out: Array<{ name: 'proxy' | 'direct'; proxy: string }> = []
  if (proxy !== '') out.push({ name: 'proxy', proxy })
  // 没配代理时，即使 useDirectFallback=false 也必须留一条直连（不允许出现零通道）。
  if (cfg.useDirectFallback !== false || proxy === '') out.push({ name: 'direct', proxy: '' })
  return out
}

// ---------------- 代理通道：HTTP CONNECT 隧道（零依赖） ----------------

function proxyParts(proxy: string): { host: string; port: number; auth: string | null; tls: boolean } {
  const u = new URL(proxy)
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error(`只支持 http:// 或 https:// 形式的代理地址：${proxy}`)
  const auth = u.username !== '' || u.password !== ''
    ? Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')
    : null
  return { host: u.hostname, port: u.port === '' ? (u.protocol === 'https:' ? 443 : 80) : Number(u.port), auth, tls: u.protocol === 'https:' }
}

/** 建一条到 host:port 的 TLS 连接：先经 HTTP CONNECT 代理建隧道，再在隧道里做 TLS 握手。 */
function openTls(proxy: string, host: string, port: number): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    let p: ReturnType<typeof proxyParts>
    try {
      p = proxyParts(proxy)
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)))
      return
    }
    const raw = p.tls
      ? tlsConnect({ host: p.host, port: p.port, servername: p.host })
      : netConnect({ host: p.host, port: p.port })
    const fail = (e: Error): void => { raw.destroy(); reject(e) }
    raw.once('error', fail)
    raw.once(p.tls ? 'secureConnect' : 'connect', () => {
      const head = [`CONNECT ${host}:${port} HTTP/1.1`, `Host: ${host}:${port}`]
      if (p.auth !== null) head.push(`Proxy-Authorization: Basic ${p.auth}`)
      raw.write(`${head.join('\r\n')}\r\n\r\n`)
    })
    let buf = ''
    const onData = (chunk: Buffer): void => {
      buf += chunk.toString('latin1')
      if (!buf.includes('\r\n\r\n')) return
      raw.off('data', onData)
      raw.off('error', fail)
      const sep = buf.indexOf('\r\n\r\n')
      const line = buf.slice(0, sep).split('\r\n')[0] ?? ''
      if (!/^HTTP\/\d(?:\.\d)? 200\b/.test(line)) {
        raw.destroy()
        reject(new Error(`代理拒绝建立隧道：${line}`))
        return
      }
      // 代理在 200 之后紧跟发来的字节属于 TLS 流，原样放回流头部。
      const rest = buf.slice(sep + 4)
      if (rest !== '') raw.unshift(Buffer.from(rest, 'latin1'))
      // 隧道已建好：在这条连接上做 TLS 握手
      const s = tlsConnect({ socket: raw, servername: host })
      s.once('secureConnect', () => { s.off('error', reject); resolve(s) })
      s.once('error', reject)
    }
    raw.on('data', onData)
  })
}

/** 只服务一次请求的 Agent：把建好的 TLS 套接字交给它；超时后迟到的套接字直接销毁，不泄漏。 */
class OneShotAgent extends HttpsAgent {
  private pending: Promise<TLSSocket> | null
  private released = false
  sock: TLSSocket | null = null

  constructor(socketPromise: Promise<TLSSocket>) {
    super({ keepAlive: false })
    this.pending = socketPromise
  }

  /** 请求已结束/超时：之后才建好的连接不再使用。 */
  release(): void {
    this.released = true
    this.sock?.destroy()
    this.destroy()
  }

  override createConnection(_options: RequestOptions, callback?: (err: Error | null, stream: Duplex) => void): Duplex | undefined {
    const p = this.pending
    this.pending = null
    if (p === null) {
      callback?.(new Error('连接已被使用'), null as unknown as Duplex)
      return undefined
    }
    void p.then(
      (s) => {
        if (this.released) {
          s.destroy()
          callback?.(new Error('请求已结束'), null as unknown as Duplex)
          return
        }
        this.sock = s
        callback?.(null, s)
      },
      (e: Error) => { callback?.(e, null as unknown as Duplex) },
    )
    return undefined
  }
}

async function tunneledGet(url: URL, headers: Record<string, string>, proxy: string, budgetMs: number): Promise<{ status: number; text: string }> {
  const host = url.hostname
  const port = url.port === '' ? 443 : Number(url.port)
  return new Promise((resolve, reject) => {
    let agent: OneShotAgent | null = null
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      agent?.release()
      reject(timeoutError())
    }, budgetMs)
    const fail = (e: unknown): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      agent?.release()
      reject(e instanceof Error ? e : new Error(String(e)))
    }
    try {
      agent = new OneShotAgent(openTls(proxy, host, port))
      const req = httpsRequest(url, { method: 'GET', headers, agent, servername: host }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => { chunks.push(c) })
        res.on('error', fail)
        res.on('aborted', () => { fail(new Error('响应中断')) })
        res.on('end', () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          agent?.release()
          resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') })
        })
      })
      req.on('error', fail)
      req.end()
    } catch (e) {
      fail(e)
    }
  })
}

// ---------------- 入口：每 URL 至多 2 次请求 ----------------

/** GET 一个 JSON 端点。失败抛 SteamError（stage = timeout | upstream_error）。 */
export async function getJson<T>(url: string, deadline: number, cfg: Config, opts: HttpOptions = {}): Promise<T> {
  const { timeoutMs } = httpLimits(cfg)
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, 'Accept-Encoding': ACCEPT_ENCODING }
  const errors: string[] = []
  const list = channels(cfg)
  for (let i = 0; i < list.length; i += 1) {
    const ch = list[i]
    if (opts.signal?.aborted) throw new SteamError('timeout', TIMEOUT_TEXT, ['调用已取消'])
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw new SteamError('timeout', TIMEOUT_TEXT, errors)
    const budget = Math.max(1, Math.min(timeoutMs, remaining))
    try {
      let status: number
      let body: string
      if (ch.proxy === '') {
        const res = await fetch(url, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(budget),
        })
        status = res.status
        if (!res.ok) {
          await res.body?.cancel()
          throw new Error(`HTTP ${status}`)
        }
        body = await res.text()
      } else {
        const r = await tunneledGet(new URL(url), headers, ch.proxy, budget)
        status = r.status
        body = r.text
        if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`)
      }
      let json: unknown
      try {
        json = JSON.parse(body)
      } catch {
        throw new Error(`HTTP ${status}: 响应不是 JSON`)
      }
      if (i > 0) opts.notes?.push('channel_fallback: proxy→direct')
      return json as T
    } catch (e) {
      // 调用方取消不是「通道失败」：立刻停，不再试下一通道。
      if (opts.signal?.aborted) throw new SteamError('timeout', TIMEOUT_TEXT, [...errors, '调用已取消'])
      errors.push(`${ch.name}: ${isTimeout(e) ? 'timeout' : errText(e)}`)
    }
  }
  const stage: TransportStage = errors.some((e) => e.endsWith(': timeout')) ? 'timeout' : 'upstream_error'
  throw new SteamError(
    stage,
    stage === 'timeout' ? TIMEOUT_TEXT : `上游通道不可达（代理与直连均失败）：${errors.at(-1) ?? ''}`,
    errors,
  )
}

/** 等待 ms，但不超过 deadline；返回 false = 预算已耗尽。 */
export function sleep(ms: number, deadline: number): Promise<boolean> {
  return new Promise((resolve) => {
    const wait = Math.min(ms, deadline - Date.now())
    if (wait <= 0) {
      resolve(false)
      return
    }
    setTimeout(() => resolve(deadline - Date.now() > 0), wait)
  })
}
