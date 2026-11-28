/** 路由形状守卫（无网络、无宿主）：契约 §9.2 ①。
 *  ① 5 条 /api/dsh-plugin-steam-price/* 路由都注册上了；② 每条都声明 requestBody==='buffered'；
 *  ③ 方法与路径逐条对得上 §7.2 路由表。
 *
 *  为什么必须查 requestBody：宿主（dsh-client-connection）的 bridge() 只在
 *  requestBody === 'buffered' 时走「无 body 组 Request」的分支；缺省会落到 streaming
 *  分支，用 GET + 流式 body 组 Request 直接抛 TypeError（Request with GET/HEAD method
 *  cannot have body），宿主回 400 + 空 body，页签只看到「Unexpected end of JSON input」。 */
import { ROUTE_PREFIX, registerSteamRoutes } from '../lib/routes.js'

const registered = []
const injected = []
const disposed = []
const ctx = {
  inject(deps, cb) {
    injected.push(deps)
    cb({
      effect(fn, label) { const d = fn(); disposed.push([label, typeof d === 'function']); return d },
      connection: { fetch: { register: (def) => registered.push(def) } },
    })
  },
}
registerSteamRoutes(ctx, {})

const expected = [
  ['GET', '/specials'],
  ['GET', '/deals'],
  ['GET', '/search'],
  ['POST', '/price'],
  ['GET', '/lows'],
]

let fail = 0
console.log('[1] injected deps:', JSON.stringify(injected))
if (injected.length !== 1 || injected[0][0] !== 'connection') { console.log('    ✗ 应只 inject connection 一次'); fail = 1 }

console.log('[2] 注册路由数:', registered.length)
const keys = registered.map((r) => `${r.methods.join(',')} ${r.path}`)
for (const [method, path] of expected) {
  if (!keys.includes(`${method} ${ROUTE_PREFIX}${path}`)) { console.log(`    ✗ 缺路由: ${method} ${ROUTE_PREFIX}${path}`); fail = 1 }
}
if (registered.length !== expected.length) { console.log('    ✗ 路由数不符:', keys.join(' | ')); fail = 1 }

console.log('[3] requestBody / methods / fetch 声明:')
for (const r of registered) {
  const rb = r.requestBody
  const okPath = typeof r.path === 'string' && r.path.startsWith(`${ROUTE_PREFIX}/`)
  const okMethods = Array.isArray(r.methods) && r.methods.length > 0 && typeof r.fetch === 'function'
  console.log(`    ${rb === 'buffered' && okPath && okMethods ? '✓' : '✗'} ${r.path} ${JSON.stringify(r.methods)} requestBody=${String(rb)}`)
  if (rb !== 'buffered') { console.log('      ↳ requestBody 必须是 buffered（streaming 同样会让 GET 报 400 + 空 body）'); fail = 1 }
  if (!okPath || !okMethods) { console.log('      ↳ path / methods / fetch 不合法'); fail = 1 }
}

console.log('[4] effect dispose:', disposed.length === expected.length && disposed.every((d) => d[1]) ? '✓' : '✗')
if (disposed.length !== expected.length || !disposed.every((d) => d[1])) fail = 1

console.log(fail === 0 ? '\n全部通过' : '\n有失败项')
process.exit(fail)
