import { getData, saveData } from '@/plugins/storage'
import { storageDataPrefix } from '@/config/constant'

// 保持对外导出：调用方从 device 也能拿到统一 UA
export { WY_UA } from './ua'

/**
 * 网易云「设备指纹」——与桌面版 account/providers/wy.ts 的 createAnonymousCookies 一致。
 *
 * 桌面版登录（客户端二维码）和接口请求共用同一套 PC 客户端 deviceId/_ntes_nuid，
 * 所以不容易被风控；手机端之前只有裸 MUSIC_U cookie、且登录 UA 与请求 UA 不一致，
 * 才频繁掉线。这里生成同一套持久化 PC 设备指纹，第一次登录后固定复用。
 */

export interface WyDevice {
  __remember_me: string
  _ntes_nuid: string
  _ntes_nnid: string
  deviceId: string
  os: string
  osver: string
  appver: string
  channel: string
}

const randomHex = (len: number): string => {
  const chars = '0123456789abcdef'
  let s = ''
  while (s.length < len) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

/** 合并多段 cookie 字符串，同名 key 以最后出现的为准 */
export const mergeCookies = (...parts: Array<string | null | undefined>): string => {
  const map = new Map<string, string>()
  for (const part of parts) {
    if (!part) continue
    for (const item of part.split(';')) {
      const idx = item.indexOf('=')
      if (idx < 1) continue
      const key = item.slice(0, idx).trim()
      const value = item.slice(idx + 1).trim()
      if (key) map.set(key, value)
    }
  }
  return Array.from(map, ([key, value]) => `${key}=${value}`).join('; ')
}

let deviceCache: WyDevice | null = null
let deviceCookieCache = ''
let loadingPromise: Promise<WyDevice> | null = null

const toCookie = (device: WyDevice): string => Object.entries(device).map(([key, value]) => `${key}=${value}`).join('; ')

export const getWyDeviceCookie = (): string => deviceCookieCache

const doLoad = async(): Promise<WyDevice> => {
  let device = await getData<WyDevice>(storageDataPrefix.wyDevice)
  if (!device?.deviceId || !device?._ntes_nuid) {
    const nuid = randomHex(32)
    device = {
      __remember_me: 'true',
      _ntes_nuid: nuid,
      _ntes_nnid: `${nuid},${Date.now()}`,
      deviceId: randomHex(52).toUpperCase(),
      os: 'pc',
      osver: 'Microsoft-Windows-10-Professional-build-19045-64bit',
      appver: '3.1.17.204416',
      channel: 'netease',
    }
    await saveData(storageDataPrefix.wyDevice, device)
  }
  const loaded = device
  deviceCache = loaded
  deviceCookieCache = toCookie(loaded)
  return loaded
}

/** 读取（或首次生成）设备指纹，并同步内存缓存。登录前、initWy 时调用。 */
export const loadWyDevice = async(): Promise<WyDevice> => {
  if (deviceCache) return deviceCache
  // 并发调用共用同一个 promise，避免首次生成时写出两份不同的 deviceId
  if (!loadingPromise) {
    loadingPromise = doLoad().finally(() => { loadingPromise = null })
  }
  return loadingPromise
}
