/**
 * 网易云 UA。
 *
 * 扫码登录走的是 PC 客户端协议（NeteaseMusic UA + PC 设备指纹），
 * 因此登录后的账号/歌单接口也必须用 PC 浏览器 UA，否则 MUSIC_U
 * 会被判成设备不匹配，account 接口返回空 account。
 *
 * WY_UA 只给 WebView 登录页用（账号密码通道要移动端 UA 才不触发风控）。
 */
export const WY_PC_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'

export const WY_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
