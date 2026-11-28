/** dsh-plugin-steam-price —— Steam 游戏价格助手（纯 TS 只读：搜游戏 / 国区现价 / 特惠榜 / 全店折扣流 / 全店史低）。
 *  无外部脚本、无浏览器、无数据目录、无定时器；只读、无状态、不存任何密钥。
 *  apply 注册 5 个 steam_* 工具与 5 条同源路由，两者共用 service.ts。 */
import type { Context } from '@deepseek-ai/cordis'
import { Config, liveConfig } from './config.js'
import type { Config as ConfigType } from './config.js'
import { createStoresCache } from './service.js'
import { registerSteamTools } from './tools.js'
import { registerSteamRoutes } from './routes.js'

export const name = 'dsh-plugin-steam-price'
export const inject = ['tools']
export { Config }

export function apply(ctx: Context, config: ConfigType = {} as ConfigType): void {
  const cfg = liveConfig(config)
  // /stores 的进程内缓存挂在插件实例上（5 分钟，纯内存不落盘）；service 本身无状态。
  const cache = createStoresCache()
  registerSteamTools(ctx as unknown as { tools: { register: (t: unknown) => void } }, cfg, cache)
  registerSteamRoutes(ctx as unknown as { inject: (deps: string[], cb: (cctx: unknown) => void) => void }, cfg, cache)
}
