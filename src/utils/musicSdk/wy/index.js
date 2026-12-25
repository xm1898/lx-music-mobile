import leaderboard from './leaderboard'
import { apis } from '../api-source'
import settingState from '@/store/setting/state'
import * as apiCookie from './api-cookie'
import user from './user'
import dailyRec from './dailyRec'
import getLyric from './lyric'
import getMusicInfo from './musicInfo'
import musicSearch from './musicSearch'
import songList from './songList'
import library from './library'
import hotSearch from './hotSearch'
import comment from './comment'
// import tipSearch from './tipSearch'

const wy = {
  // tipSearch,
  leaderboard,
  musicSearch,
  songList,
  library,
  hotSearch,
  comment,
  user,
  dailyRec,
  getMusicUrl(songInfo, type) {
    // 启用自定义音源时优先走自定义音源（能拿到完整版）；
    // 只有未启用自定义音源时，登录后才走 Cookie 直连（普通账号遇到 VIP 歌只会拿到试听片段）
    const isUserApi = /^user_api/.test(settingState.setting['common.apiSource'] ?? '')
    if (settingState.setting['common.wyCookie'] && !isUserApi) return apiCookie.getMusicUrl(songInfo, type)
    return apis('wy').getMusicUrl(songInfo, type)
  },
  getLyric(songInfo) {
    return getLyric(songInfo.songmid)
  },
  getPic(songInfo) {
    const requestObj = getMusicInfo(songInfo.songmid)
    return requestObj.promise.then(info => info.al.picUrl)
  },
  getMusicDetailPageUrl(songInfo) {
    return `https://music.163.com/#/song?id=${songInfo.songmid}`
  },
}

export default wy
