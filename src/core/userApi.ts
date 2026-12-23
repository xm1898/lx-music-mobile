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
import settingState from '@/store/setting/state'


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

export const importUserApi = async(script: string, sourceUrl?: string) => {
  const existing = sourceUrl ? state.list.find(api => api.sourceUrl == sourceUrl) : undefined
  if (existing) {
    const info = await updateUserApiInStore(existing.id, script)
    if (info) {
      action.updateUserApi(info)
      return
    }
  }
  const info = await addUserApi(script, sourceUrl)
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

const fetchRemoteScript = async(url: string): Promise<string> => {
  const script = await httpFetch(url).promise.then(resp => resp.body)
  if (typeof script != 'string' || !/^\/\*[\S|\s]+?\*\//.test(script)) {
    throw new Error('invalid script')
  }
  if (script.length > 9_000_000) throw new Error('too large script')
  return script
}

let autoUpdateRunning = false

/**
 * 自动检查在线导入的外部音源是否有更新，有则原地覆盖脚本（id 不变，
 * 不丢启用状态和设置），若更新的正是当前启用的音源则立即重载。
 * 拉取失败只记日志，不碰旧脚本，不影响听歌。
 */
export const autoUpdateUserApis = async(onlyIds?: string[]): Promise<number> => {
  if (autoUpdateRunning) return 0
  autoUpdateRunning = true
  let updatedCount = 0
  try {
    const targets = state.list.filter(api => {
      if (onlyIds && !onlyIds.includes(api.id)) return false
      return !!api.sourceUrl && api.autoUpdate !== false
    })
    for (const api of targets) {
      try {
        const script = await fetchRemoteScript(api.sourceUrl!)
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
  } finally {
    autoUpdateRunning = false
  }
  return updatedCount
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
