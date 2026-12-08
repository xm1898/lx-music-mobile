/**
 * 网易云统一 UA。
 *
 * 桌面版登录与所有接口请求共用同一 UA，所以不容易被风控判定为设备漂移。
 * 手机端之前登录 WebView 用 Android UA、接口却用 Windows/Linux UA，是频繁掉线的主因之一。
 *
 * 这里统一成登录页实际使用的 Android UA：登录和请求看到的是同一台"设备"。
 */
export const WY_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
