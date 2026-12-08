import { SPLIT_CHAR } from '@/config/constant'
import { getDislikeListRules } from './data'

const dislikeInfo: LX.Dislike.DislikeInfo = {
  names: new Set(),
  musicNames: new Set(),
  singerNames: new Set(),
  rules: '',
}

export const getDislikeInfo = async() => {
  updateDislikeInfo(await getDislikeListRules())
  return dislikeInfo
}

const updateDislikeInfo = (rules: string) => {
  dislikeInfo.names.clear()
  dislikeInfo.musicNames.clear()
  dislikeInfo.singerNames.clear()
  const list: string[] = []
  for (const item of rules.split('\n')) {
    if (!item) continue
    let [name, singer] = item.split(SPLIT_CHAR.DISLIKE_NAME)
    if (name) {
      name = name.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim()
      if (singer) {
        singer = singer.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim()
        const rule = `${name}${SPLIT_CHAR.DISLIKE_NAME}${singer}`
        dislikeInfo.names.add(rule)
        list.push(rule)
      } else {
        dislikeInfo.musicNames.add(name)
        list.push(name)
      }
    } else if (singer) {
      singer = singer.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim()
      dislikeInfo.singerNames.add(singer)
      list.push(`${SPLIT_CHAR.DISLIKE_NAME}${singer}`)
    }
  }
  dislikeInfo.rules = Array.from(new Set(list)).join('\n')
}

export const addDislikeInfo = async(infos: LX.Dislike.DislikeMusicInfo[]) => {
  updateDislikeInfo(dislikeInfo.rules + '\n' + infos.map(info => `${info.name ?? ''}${SPLIT_CHAR.DISLIKE_NAME}${info.singer ?? ''}`).join('\n'))
  return dislikeInfo
}

/**
 * 从规则里移除指定歌曲（取消不喜欢）。
 * 只删「歌曲名@歌手」这种精确规则；如果这首歌是靠「单独歌手名」命中的，
 * 不动规则，调用方需要提示用户去设置页的「不喜欢的歌曲」规则里手动删除。
 */
export const removeDislikeInfo = async(infos: LX.Dislike.DislikeMusicInfo[]) => {
  const targets = new Set(infos.map(info => {
    const name = (info.name ?? '').replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim()
    const singer = (info.singer ?? '').replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim()
    return `${name}${SPLIT_CHAR.DISLIKE_NAME}${singer}`
  }))
  const rules = dislikeInfo.rules.split('\n').filter(Boolean)
  const kept = rules.filter(rule => !targets.has(rule.toLocaleLowerCase().trim()))
  updateDislikeInfo(kept.join('\n'))
  // removed=0 表示这首歌是靠「单独歌名/歌手」规则命中的，
  // 那种规则影响范围更大，不在菜单里偷偷删，交给设置页手动处理
  return { info: dislikeInfo, removed: rules.length - kept.length }
}

export const overwirteDislikeInfo = async(rules: string) => {
  updateDislikeInfo(rules)
  return dislikeInfo
}

export const clearDislikeInfo = async() => {
  updateDislikeInfo('')
  return dislikeInfo
}
