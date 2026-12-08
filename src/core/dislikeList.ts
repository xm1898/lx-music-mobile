import { action } from '@/store/dislikeList'


export const addDislikeInfo = async(infos: LX.Dislike.DislikeMusicInfo[]) => {
  await global.dislike_event.dislike_music_add(infos)
}

/** 取消不喜欢：返回实际删除的规则条数，0 表示这首歌是靠更宽泛的规则命中的 */
export const removeDislikeInfo = async(infos: LX.Dislike.DislikeMusicInfo[]): Promise<number> => {
  return global.dislike_event.dislike_music_remove(infos)
}

export const overwirteDislikeInfo = async(rules: string) => {
  await global.dislike_event.dislike_data_overwrite(rules)
}

export const clearDislikeInfo = async() => {
  await global.dislike_event.dislike_music_clear()
}


export const hasDislike = (info: LX.Music.MusicInfo | LX.Download.ListItem | null) => {
  if (!info) return false
  return action.hasDislike(info)
}


export const setDislikeInfo = (info: LX.Dislike.DislikeInfo) => {
  action.setDislikeInfo(info)
}

export { getDislikeInfo } from '@/utils/dislikeManage'
