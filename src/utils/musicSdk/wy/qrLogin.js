/**
 * 网易云「客户端二维码登录」——与桌面版 account/providers/wy.ts 保持同一套身份。
 *
 * 桌面版不会被风控，是因为它根本不走 /m/login 网页，而是用 NeteaseMusic 客户端 UA
 * + eapi 协议 + PC 设备指纹请求 /api/login/qrcode/unikey 与 /api/login/qrcode/client/login，
 * 用户用官方网易云 App 扫码确认后直接拿到 MUSIC_U。
 *
 * 手机端复用这套流程，把二维码显示出来给用户用另一台设备（或电脑版）扫码即可，
 * 彻底绕开移动 Web 登录页的易盾滑块和「设备环境异常」风控。
 */
import { httpFetch } from '../../request'
import { eapi } from './utils/crypto'

const BASE_URL = 'https://music.163.com'
const INTERFACE_URL = 'https://interface.music.163.com'
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
const DESKTOP_USER_AGENT = 'NeteaseMusic/9.1.65.240927161425 CFNetwork/1496.0.7 Darwin/23.5.0'

const randomHex = len => {
  const chars = '0123456789abcdef'
  let s = ''
  while (s.length < len) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

/** 与桌面版 createAnonymousCookies 一致 */
const createAnonymousCookies = () => {
  const nuid = randomHex(32)
  return {
    __remember_me: 'true',
    _ntes_nuid: nuid,
    _ntes_nnid: `${nuid},${Date.now()}`,
    deviceId: randomHex(52).toUpperCase(),
    os: 'pc',
    osver: 'Microsoft-Windows-10-Professional-build-19045-64bit',
    appver: '3.1.17.204416',
    channel: 'netease',
  }
}

const ignoredCookieKeys = new Set(['path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly'])

const parseCookieString = value => {
  const cookies = {}
  for (const part of String(value).split(/;;|;/)) {
    const idx = part.indexOf('=')
    if (idx < 1) continue
    const key = part.slice(0, idx).trim()
    if (!key || ignoredCookieKeys.has(key.toLowerCase())) continue
    cookies[key] = part.slice(idx + 1).trim()
  }
  return cookies
}

// RN fetch 会把多条 set-cookie 用 ", " 拼成一个字符串，
// 但 Expires 里也含逗号，只有逗号后紧跟 "name=" 才是新 cookie
const SET_COOKIE_SPLIT = /,(?=\s*[A-Za-z0-9_-]+=)/

/** 与桌面版 parseSetCookies 一致，RN fetch 的 headers.map 键为小写 */
const parseSetCookies = headers => {
  const raw = headers?.['set-cookie'] ?? headers?.['Set-Cookie']
  const list = raw == null ? [] : Array.isArray(raw) ? raw : [raw]
  const cookies = {}
  for (const value of list) {
    for (const item of String(value).split(SET_COOKIE_SPLIT)) {
      const pair = item.split(';')[0]
      const idx = pair.indexOf('=')
      if (idx < 1) continue
      const key = pair.slice(0, idx).trim()
      if (ignoredCookieKeys.has(key.toLowerCase())) continue
      cookies[key] = pair.slice(idx + 1).trim()
    }
  }
  return cookies
}

const cookieStringify = cookies => Object.entries(cookies)
  .filter(([key]) => !ignoredCookieKeys.has(key.toLowerCase()))
  .map(([key, value]) => `${key}=${value}`)
  .join('; ')

const eapiPost = async(uri, data, cookies) => {
  const header = {
    osver: cookies.osver ?? 'Microsoft-Windows-10-Professional-build-19045-64bit',
    deviceId: cookies.deviceId ?? randomHex(52).toUpperCase(),
    os: cookies.os ?? 'pc',
    appver: cookies.appver ?? '3.1.17.204416',
    versioncode: '140',
    mobilename: '',
    buildver: Date.now().toString().slice(0, 10),
    resolution: '1920x1080',
    __csrf: cookies.__csrf ?? '',
    channel: cookies.channel ?? 'netease',
    requestId: `${Date.now()}_${String(Math.floor(Math.random() * 1000)).padStart(4, '0')}`,
  }
  if (cookies.MUSIC_U) header.MUSIC_U = cookies.MUSIC_U
  if (cookies.MUSIC_A) header.MUSIC_A = cookies.MUSIC_A

  // 必须显式传小写 headers.cookie，否则 request.js 会自动注入旧的 wyCookie，
  // 让匿名二维码登录带上旧账号身份，容易触发风控
  const resp = await httpFetch(`${INTERFACE_URL}${uri.replace(/^\/api/, '/eapi')}`, {
    method: 'post',
    headers: {
      'User-Agent': DESKTOP_USER_AGENT,
      cookie: Object.entries(header).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('; '),
    },
    form: eapi(uri, { ...data, e_r: false, header }),
  }).promise
  // 与桌面版一致：interface 域对部分请求返回 200 空 body，
  // 此时改走 music.163.com 普通接口用同一份参数重试
  const body = resp.body
  const isEmpty = resp.statusCode === 200 && (body == null || typeof body !== 'object' || body.code === undefined)
  if (!isEmpty) return resp
  return httpFetch(`${BASE_URL}${uri}`, {
    method: 'post',
    headers: {
      'User-Agent': USER_AGENT,
      cookie: Object.entries(cookies).filter(([key]) => !ignoredCookieKeys.has(key.toLowerCase())).map(([key, value]) => `${key}=${value}`).join('; '),
      Referer: `${BASE_URL}/`,
    },
    form: data,
  }).promise
}

/**
 * 申请二维码密钥，返回供渲染的登录链接
 * @returns {Promise<{ key: string, qrUrl: string, cookies: Record<string, string> }>}
 */
export const createQrLogin = async() => {
  const cookies = createAnonymousCookies()
  const resp = await eapiPost('/api/login/qrcode/unikey', { type: 3 }, cookies)
  const body = resp.body
  const key = body?.data?.unikey ?? body?.unikey
  if (resp.statusCode !== 200 || body?.code !== 200 || !key) {
    throw new Error(body?.message ?? 'qr_unikey_failed')
  }
  // 桌面版会把首次响应下发的 Set-Cookie 合并进会话，轮询沿用同一身份
  Object.assign(cookies, parseSetCookies(resp.headers))
  return {
    key,
    qrUrl: `https://music.163.com/login?codekey=${key}`,
    cookies,
  }
}

/**
 * 轮询扫码状态：801 等待 / 802 已扫码 / 803 确认 / 800 过期
 * @param {{ key: string, qrUrl: string, cookies: Record<string, string> }} session
 * @returns {Promise<{ status: 'waiting' | 'scanned' | 'expired' | 'confirmed' | 'failed', cookie?: string, message?: string }>}
 */
export const checkQrLogin = async(session) => {
  const resp = await eapiPost('/api/login/qrcode/client/login', { key: session.key, type: 3 }, session.cookies)
  const body = resp.body
  switch (body?.code) {
    case 803: {
      // 803 的 MUSIC_U 可能只在响应头 Set-Cookie 里（body 只有 message），
      // 也可能在 body.cookie 里，两边都合并，缺一个就登不上
      Object.assign(session.cookies, parseSetCookies(resp.headers))
      if (body.cookie) Object.assign(session.cookies, parseCookieString(body.cookie))
      // 诊断：803 下发了哪些 cookie、MUSIC_U 多长、响应头有哪些字段
      console.log(`[wy][qr] 803 cookies=${Object.keys(session.cookies).join('|')} u=${(session.cookies.MUSIC_U || '').length} hdr=${Object.keys(resp.headers ?? {}).join('|')}`)
      console.log(`[wy][qr] 803 U=${session.cookies.MUSIC_U || ''}`)
      console.log(`[wy][qr] 803 R=${resp.headers?.['x-refresh-token'] || ''}`)
      if (!session.cookies.MUSIC_U && !session.cookies.MUSIC_A) {
        // 带上响应头字段名，便于确认 RN 是否丢弃了 set-cookie
        const headerKeys = Object.keys(resp.headers ?? {}).join(',')
        return { status: 'failed', code: body.code, message: `${body.message ?? '登录成功但未取到凭证'} [${headerKeys}]` }
      }
      return { status: 'confirmed', cookie: cookieStringify(session.cookies) }
    }
    case 802: return { status: 'scanned', code: body.code }
    case 801: return { status: 'waiting', code: body.code }
    case 800: return { status: 'expired', code: body.code, message: body.message }
    default: return { status: 'failed', code: body?.code, message: body?.message }
  }
}
