import { action, state } from '@/store/userApi'
import {
  addUserApi,
  getUserApiScript,
  removeUserApi as removeUserApiFromStore,
  setUserApiAllowShowUpdateAlert as setUserApiAllowShowUpdateAlertFromStore,
  setUserApiAutoUpdate as setUserApiAutoUpdateFromStore,
  updateUserApi as updateUserApiInStore,
} from '@/utils/data'
import { destroy, loadScript } from '@/utils/nativeModules/userApi'
import { log as writeLog } from '@/utils/log'
import { httpFetch } from '@/utils/request'
import { readFile, userApiSourceDir } from '@/utils/fs'
import settingState from '@/store/setting/state'
import { HOSTED_SOURCES } from '@/config/hostedSources'
import { BUNDLED_SOURCES } from '@/config/bundledSources'


export const setUserApi = async(apiId: string) => {
  global.lx.qualityList = {}
  setUserApiStatus(false, 'initing')

  const target = state.list.find(api => api.id === apiId)
  if (!target) throw new Error('api not found')
  const script = await getUserApiScript(target.id)
  loadScript({ ...target, script })
}

export const destroyUserApi = () => {
  destroy()
}


export const setUserApiStatus: typeof action['setStatus'] = (status, message) => {
  action.setStatus(status, message)
}

export const setUserApiList: typeof action['setUserApiList'] = (list) => {
  action.setUserApiList(list)
}

export const importUserApi = async(script: string, sourceUrl?: string, sourcePath?: string, sourceName?: string) => {
  const existing = state.list.find(api => {
    if (sourceUrl && api.sourceUrl == sourceUrl) return true
    if (!sourceUrl && sourceName && api.sourceName == sourceName && !api.sourceUrl) return true
    return false
  })
  if (existing) {
    const info = await updateUserApiInStore(existing.id, script, { sourceUrl, sourcePath, sourceName })
    if (info) {
      action.updateUserApi(info)
      return
    }
  }
  const info = await addUserApi(script, sourceUrl, sourcePath, sourceName)
  action.addUserApi(info)
}

export const removeUserApi = async(ids: string[]) => {
  const list = await removeUserApiFromStore(ids)
  action.setUserApiList(list)
}

export const setUserApiAllowShowUpdateAlert = async(id: string, enable: boolean) => {
  await setUserApiAllowShowUpdateAlertFromStore(id, enable)
  action.setUserApiAllowShowUpdateAlert(id, enable)
}

export const setUserApiAutoUpdate = async(id: string, enable: boolean) => {
  await setUserApiAutoUpdateFromStore(id, enable)
  action.setUserApiAutoUpdate(id, enable)
}

const isValidScript = (script: unknown): script is string => {
  return typeof script == 'string' && /^\/\*[\S|\s]+?\*\//.test(script) && script.length <= 9_000_000
}

// 托管音源随 APK 打包，优先用内置脚本；手机直连 GitHub raw 基本都会超时
const getBundledScript = (url: string): string | undefined => {
  const filename = url.split('/').pop()?.split('?')[0]
  if (!filename) return
  return BUNDLED_SOURCES.find(item => item.filename === filename)?.script
}

const HOSTED_REMOTE_TIMEOUT = 4000

const fetchRemoteScript = async(urls: string | string[], timeout = 8000): Promise<string> => {
  const list = Array.isArray(urls) ? urls : [urls]
  let lastErr: unknown
  for (const url of list) {
    try {
      const script = await httpFetch(url, { method: 'get', timeout }).promise.then(resp => resp.body)
      if (!isValidScript(script)) throw new Error('invalid script')
      return script
    } catch (err) {
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('fetch script failed')
}

/**
 * 托管音源优先走网络拉最新版（能联网时改完音源推送即可生效，不用重装），
 * 网络不通（GitHub raw 超时）才退回 APK 内置脚本，保证首次安装也有音源可用。
 */
const fetchHostedScript = async(urls: string | string[]): Promise<string> => {
  const list = Array.isArray(urls) ? urls : [urls]
  try {
    return await fetchRemoteScript(list, HOSTED_REMOTE_TIMEOUT)
  } catch (err) {
    const bundled = getBundledScript(list[0])
    if (!bundled) throw err
    writeLog.info(`[userApi] remote unavailable, use bundled ${list[0].split('/').pop() ?? ''}`)
    return bundled
  }
}

let autoUpdatePromise: Promise<number> | null = null

/**
 * 同步托管在 GitHub 的外部音源：未导入的自动导入，已存在的走后续更新检查。
 * 首次同步且当前未启用任何外部音源时，自动启用默认音源。
 */
const syncHostedSources = async(): Promise<Set<string>> => {
  const justImported = new Set<string>()
  const missing = HOSTED_SOURCES.filter(item => !state.list.some(api => api.sourceUrl == item.urls[0]))
  // 并行拉取，避免多个音源逐个超时把启动拖成几十秒
  const fetched = await Promise.all(missing.map(async(item) => {
    try {
      const script = await fetchHostedScript(item.urls)
      return { item, script }
    } catch (err: any) {
      writeLog.warn(`[userApi] hosted source import failed ${item.name}: ${err?.message ?? err}`)
      return null
    }
  }))
  for (const entry of fetched) {
    if (!entry) continue
    const { item, script } = entry
    const primaryUrl = item.urls[0]
    try {
      await importUserApi(script, primaryUrl, `${userApiSourceDir}/${item.filename}`, item.filename)
      const imported = state.list.find(api => api.sourceUrl == primaryUrl)
      if (!imported) continue
      justImported.add(imported.id)
      writeLog.info(`[userApi] hosted source imported ${item.name}`)
      const activeId = settingState.setting['common.apiSource']
      if (item.defaultEnable && !state.list.some(api => api.id == activeId)) {
        const { setApiSource } = await import('./apiSource')
        setApiSource(imported.id)
      }
    } catch (err: any) {
      writeLog.warn(`[userApi] hosted source import failed ${item.name}: ${err?.message ?? err}`)
    }
  }
  return justImported
}

/**
 * 自动检查外部音源是否有更新：
 * - 托管音源：启动时自动导入并按 GitHub 直链拉最新版，拉不到用内置脚本兜底
 * - 在线导入：按 sourceUrl 拉取最新脚本
 * - 本地导入：读取 sourcePath 对应文件（重新导入会覆盖到同一固定路径）
 * 有变化则原地覆盖脚本（id 不变，不丢启用状态和设置），若更新的正是当前启用的音源则立即重载。
 * 读取失败只记日志，不碰旧脚本，不影响听歌。
 */
const runAutoUpdate = async(onlyIds?: string[]): Promise<number> => {
  let updatedCount = 0
  const justImported = onlyIds ? new Set<string>() : await syncHostedSources()
  const targets = state.list.filter(api => {
    if (onlyIds && !onlyIds.includes(api.id)) return false
    if (justImported.has(api.id)) return false
    return (!!api.sourceUrl || !!api.sourcePath) && api.autoUpdate !== false
  })
  // 并行拉取，未联网时所有音源一起超时，不会一个接一个卡十几秒
  const fetched = await Promise.all(targets.map(async(api) => {
    try {
      const script = api.sourceUrl
        ? await fetchHostedScript(api.sourceUrl)
        : await readFile(api.sourcePath!, 'utf8')
      if (!isValidScript(script)) throw new Error('invalid script')
      return { api, script }
    } catch (err: any) {
      writeLog.warn(`[userApi] auto update failed ${api.name}: ${err?.message ?? err}`)
      return null
    }
  }))
  for (const entry of fetched) {
    if (!entry) continue
    const { api, script } = entry
    try {
      const current = await getUserApiScript(api.id)
      if (script === current) continue
      const info = await updateUserApiInStore(api.id, script)
      if (!info) continue
      action.updateUserApi(info)
      updatedCount++
      writeLog.info(`[userApi] auto updated ${info.name} ${info.version}`)
      if (settingState.setting['common.apiSource'] == api.id) {
        // 动态 import 避免与 core/apiSource 形成循环依赖
        const { setApiSource } = await import('./apiSource')
        setApiSource(api.id)
      }
    } catch (err: any) {
      writeLog.warn(`[userApi] auto update failed ${api.name}: ${err?.message ?? err}`)
    }
  }
  return updatedCount
}

export const autoUpdateUserApis = async(onlyIds?: string[]): Promise<number> => {
  if (autoUpdatePromise) return autoUpdatePromise
  const promise = runAutoUpdate(onlyIds).finally(() => {
    autoUpdatePromise = null
  })
  autoUpdatePromise = promise
  return promise
}

export const log = {
  r_info(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    writeLog.info(...params)
  },
  r_warn(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    writeLog.warn(...params)
  },
  r_error(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    writeLog.error(...params)
  },
  log(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.info(...params)
  },
  info(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.info(...params)
  },
  warn(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.warn(...params)
  },
  error(...params: any[]) {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
    if (global.lx.isEnableUserApiLog) writeLog.error(...params)
  },
}
