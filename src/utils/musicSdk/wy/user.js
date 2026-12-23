import { httpFetch } from '../../request'
import { weapi } from './utils/crypto'
import { WY_UA, WY_PC_UA } from './ua'

/**
 * 网易云账号相关接口
 *
 * 所有需要登录态的接口都必须显式传入 cookie，不从全局 setting 里读，
 * 这样可以避免「cookie 刚改但 state 还没同步」导致的请求错乱。
 */

const getCsrf = cookie => (cookie.match(/_csrf=([^(;|$)]+)/) || [])[1] || ''

const createHeaders = (cookie, ua = WY_UA) => ({
  'User-Agent': ua,
  origin: 'https://music.163.com',
  Referer: 'https://music.163.com',
  Cookie: cookie,
})

/**
 * 判断一份 cookie 是否具备登录态
 * MUSIC_U 是唯一的登录凭证（httpOnly），__csrf 只用于部分接口防伪，新版登录可能不下发，
 * 所以这里只校验 MUSIC_U，真正的有效性由 getAccountInfo 兜底验证
 */
export const isLoginCookie = cookie => {
  return typeof cookie == 'string' && cookie.includes('MUSIC_U=')
}

const request = (url, cookie, data = {}, retryNum = 0) => {
  const requestObj = httpFetch(url, {
    method: 'post',
    headers: createHeaders(cookie),
    form: weapi({ ...data, csrf_token: getCsrf(cookie) }),
  })
  return requestObj.promise.catch(err => {
    // 业务错误是下面各方法里自己 throw 的 snake_case 消息，重试没有意义；
    // 网络层错误是 requestMsg 里的中文提示，才值得重试
    const isBizError = /^[a-z0-9_]+$/.test(err.message || '')
    if (isBizError || retryNum >= 2) throw err
    return request(url, cookie, data, retryNum + 1)
  })
}

export default {
  /**
   * 拉取账号信息，同时用于校验 cookie 是否有效
   * @returns {Promise<{uid: string, nickname: string, avatarUrl: string, vipType: number}>}
   */
  async getAccountInfo(cookie) {
    if (!isLoginCookie(cookie)) throw new Error('cookie_invalid')

    let body
    let statusCode = 0
    // 两条登录通道的 cookie 形态不同：
    // 扫码登录是 PC 客户端会话 → 明文 GET + PC UA
    // 手机号登录是移动网页会话 → weapi 加密 + Android UA（1.9.4 起的稳定组合）
    const plainGet = async ua => httpFetch('https://music.163.com/api/nuser/account/get', {
      method: 'get',
      headers: createHeaders(cookie, ua),
    }).promise

    let resp = await plainGet(WY_PC_UA)
    body = resp.body
    statusCode = resp.statusCode
    console.log(`[wy][acct] plain-pc http=${statusCode} code=${body?.code} ok=${!!body?.account?.id}`)
    if (statusCode !== 200 || !body?.account?.id) {
      ;({ body, statusCode } = await request('https://music.163.com/weapi/w/nuser/account/get', cookie))
      console.log(`[wy][acct] weapi-w http=${statusCode} code=${body?.code} ok=${!!body?.account?.id}`)
    }
    if (statusCode !== 200 || !body?.account?.id) {
      resp = await plainGet(WY_UA)
      body = resp.body
      statusCode = resp.statusCode
      console.log(`[wy][acct] plain-android http=${statusCode} code=${body?.code} ok=${!!body?.account?.id}`)
    }
    if (statusCode !== 200 || !body?.account?.id) {
      // 新版路径拿不到时回落到旧版路径，两者返回结构一致
      const res = await request('https://music.163.com/weapi/nuser/account/get', cookie)
      body = res.body
      statusCode = res.statusCode
      console.log(`[wy][acct] weapi-old http=${statusCode} code=${body?.code} ok=${!!body?.account?.id}`)
    }

    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'get_account_failed')
    // 带上服务端 code/message 和 MUSIC_U 长度：正常凭证约 800+ 字符，
    // 长度明显偏短说明响应头里的 cookie 被截断了
    if (!body.account?.id) {
      const musicU = (cookie.match(/MUSIC_U=([^;]*)/) || [])[1] || ''
      // +R 表示带 MUSIC_R_U（桌面版会话里有），+C 表示带 __csrf
      const flags = `${cookie.includes('MUSIC_R_U=') ? '+R' : ''}${cookie.includes('__csrf=') ? '+C' : ''}`
      throw new Error(`login_expired(${body.code ?? 0}:${body.message ?? ''}) u${musicU.length}${flags}`)
    }

    const profile = body.profile || {}
    return {
      uid: String(body.account.id),
      nickname: profile.nickname || `用户${body.account.id}`,
      avatarUrl: profile.avatarUrl || '',
      vipType: Number(profile.vipType ?? body.account.vipType ?? 0),
    }
  },

  /**
   * 红心/取消红心
   */
  async likeSong(cookie, songId, like) {
    const { body, statusCode } = await request('https://music.163.com/weapi/song/like', cookie, {
      trackId: songId,
      like,
      time: 3,
      alg: 'itembased',
    })
    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'like_failed')
    return true
  },

  /**
   * 收藏歌曲到网易云歌单（「我喜欢的音乐」以外）
   * 网易云要求 trackIds 为 JSON 字符串数组，op=add 追加，已存在时接口幂等
   * @param {string} cookie
   * @param {number|string} playlistId 目标歌单 id
   * @param {number|string} songId 歌曲 id
   */
  async addTrackToPlaylist(cookie, playlistId, songId) {
    const { body, statusCode } = await request('https://music.163.com/weapi/playlist/manipulate/tracks', cookie, {
      op: 'add',
      pid: playlistId,
      trackIds: JSON.stringify([songId]),
      imgsz: 0,
    })
    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'collect_failed')
    return true
  },

  /**
   * 从网易云歌单移除歌曲（「我喜欢的音乐」以外）
   * 与 addTrackToPlaylist 同一个接口，op 换成 del。
   * @param {string} cookie
   * @param {number|string} playlistId 目标歌单 id
   * @param {number|string} songId 歌曲 id
   */
  async removeTrackFromPlaylist(cookie, playlistId, songId) {
    const { body, statusCode } = await request('https://music.163.com/weapi/playlist/manipulate/tracks', cookie, {
      op: 'del',
      pid: playlistId,
      trackIds: JSON.stringify([songId]),
      imgsz: 0,
    })
    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'remove_failed')
    return true
  },

  /**
   * 获取「我喜欢的音乐」全部歌曲 id
   */
  async getLikedSongList(cookie, uid) {
    const { body, statusCode } = await request('https://music.163.com/weapi/song/like/get', cookie, {
      uid: String(uid),
    })
    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'get_liked_failed')
    return (body.ids || []).map(String)
  },

  /**
   * 获取用户歌单列表
   */
  async getUserPlaylists(cookie, uid) {
    const { body, statusCode } = await request('https://music.163.com/weapi/user/playlist', cookie, {
      uid: String(uid),
      limit: 1000,
      offset: 0,
      includeVideo: true,
    })
    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'get_playlist_failed')
    return body.playlist || []
  },

  /**
   * 播放打点。日推质量完全依赖这个接口，不接的话日推只会是热门歌单水平。
   * @param {number|string} songId 歌曲 id
   * @param {number|string} sourceId 来源歌单/专辑 id，没有就传 0
   * @param {number} duration 已播放秒数
   */
  async scrobble(cookie, songId, sourceId, duration) {
    const { body, statusCode } = await request('https://music.163.com/weapi/feedback/weblog', cookie, {
      logs: JSON.stringify([{
        action: 'play',
        json: {
          id: songId,
          download: 0,
          type: 'song',
          sourceId: String(sourceId || 0),
          time: Math.floor(duration),
          end: 'playend',
          wifi: 0,
        },
      }]),
    })
    if (statusCode !== 200 || body.code !== 200) throw new Error(body.message || 'scrobble_failed')
    return true
  },
}
