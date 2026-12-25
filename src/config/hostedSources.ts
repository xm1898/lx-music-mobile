/**
 * 托管在 GitHub 的外部音源脚本清单。
 * 手机端启动时会按直链自动导入 / 检查更新，原地覆盖本地脚本，
 * 老板只需在电脑版更新 sources/*.js 并推送，手机端无需再手动下载导入。
 */
export interface HostedSource {
  filename: string
  name: string
  urls: string[]
  /** 首次导入且当前未启用任何外部音源时，默认启用该音源 */
  defaultEnable?: boolean
}

const RAW_BASE = 'https://raw.githubusercontent.com/xm1898/lx-music-mobile/master/sources'
const CDN_BASE = 'https://cdn.jsdelivr.net/gh/xm1898/lx-music-mobile@master/sources'

const buildUrls = (filename: string): string[] => [
  `${RAW_BASE}/${filename}`,
  `${CDN_BASE}/${filename}`,
]

export const HOSTED_SOURCES: HostedSource[] = [
  { filename: '01-huibi.js', name: '回避聚合 (HuiBi Aggregate)', urls: buildUrls('01-huibi.js') },
  { filename: '02-xinghai.js', name: '星海音乐源', urls: buildUrls('02-xinghai.js'), defaultEnable: true },
  { filename: '03-stellarwave.js', name: '新星澜音乐源', urls: buildUrls('03-stellarwave.js') },
  { filename: '04-molan.js', name: '墨澜聚合音源', urls: buildUrls('04-molan.js') },
  { filename: '05-yuxi.js', name: '屿溪-终章（修复版）', urls: buildUrls('05-yuxi.js') },
  { filename: '06-dujia.js', name: '独家音源', urls: buildUrls('06-dujia.js') },
  { filename: '07-chixian.js', name: '栖弦Dev1.1.2蛊', urls: buildUrls('07-chixian.js') },
]
