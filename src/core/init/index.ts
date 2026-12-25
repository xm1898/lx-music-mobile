import { initSetting, showPactModal } from '@/core/common'
import registerPlaybackService from '@/plugins/player/service'
import initTheme from './theme'
import initI18n from './i18n'
import initUserApi from './userApi'
import initPlayer from './player'
import dataInit from './dataInit'
import initSync from './sync'
import initCommonState from './common'
import { initDeeplink } from './deeplink'
import { setApiSource } from '@/core/apiSource'
import { autoUpdateUserApis } from '@/core/userApi'
import commonActions from '@/store/common/action'
import settingState from '@/store/setting/state'
import { checkUpdate } from '@/core/version'
import { bootLog } from '@/utils/bootLog'
import { cheatTip } from '@/utils/tools'
import { initWy } from '@/core/wy'
import { initWyHistory } from '@/core/wyHistory'
import { clearMusicUrl } from '@/utils/data'
import { getData, saveData } from '@/plugins/storage'

let isFirstPush = true
const handlePushedHomeScreen = async() => {
  await cheatTip()
  if (settingState.setting['common.isAgreePact']) {
    if (isFirstPush) {
      isFirstPush = false
      void checkUpdate()
      void initDeeplink()
    }
  } else {
    if (isFirstPush) isFirstPush = false
    showPactModal()
  }
}

let isInited = false
export default async() => {
  if (isInited) return handlePushedHomeScreen
  bootLog('Initing...')
  commonActions.setFontSize(global.lx.fontSize)
  bootLog('Font size changed.')
  const setting = await initSetting()
  bootLog('Setting inited.')
  // console.log(setting)

  await initTheme(setting)
  bootLog('Theme inited.')
  await initI18n(setting)
  bootLog('I18n inited.')

  await initUserApi(setting)
  bootLog('User Api inited.')

  setApiSource(setting['common.apiSource'])
  bootLog('Api inited.')

  // 在线导入的外部音源：后台静默检查更新，不阻塞启动，失败不影响旧脚本
  void autoUpdateUserApis().then(count => {
    if (count) bootLog(`User api auto updated: ${count}`)
  })

  registerPlaybackService()
  bootLog('Playback Service Registered.')
  await initPlayer(setting)
  bootLog('Player inited.')
  await dataInit(setting)
  bootLog('Data inited.')
  // 升级后清一次已缓存的歌曲链接：旧链接可能是升级前音源给的 30 秒试听片段，且长期不过期
  try {
    const cacheVerKey = 'musicUrlCacheVersion'
    const appVer = String(process.versions.app ?? '')
    if (appVer && await getData<string>(cacheVerKey) !== appVer) {
      await clearMusicUrl()
      await saveData(cacheVerKey, appVer)
      bootLog('Music url cache cleared.')
    }
  } catch {}
  await initCommonState(setting)
  bootLog('Common State inited.')

  void initSync(setting)
  bootLog('Sync inited.')

  // 网易云账号：有 cookie 时后台校验并刷新信息，不阻塞启动
  void initWy()
  bootLog('Wy account inited.')

  // 网易云播放历史 / 听歌统计：读本地缓存，失败不影响启动
  void initWyHistory()
  bootLog('Wy history inited.')

  // syncSetting()

  isInited ||= true

  return handlePushedHomeScreen
}
