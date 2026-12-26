import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import OnlineList, { type OnlineListType, type OnlineListProps } from '@/components/OnlineList'
import songListApi from '@/utils/musicSdk/wy/songList'
import { getAlbumSongs, getArtistSongs, getDailyRecRefreshStatus, refreshDailyRecommend, removeFromPlaylist, syncDailyRecommend, WY_DAILY_LIST_ID } from '@/core/wy'
import { confirmDialog, toast } from '@/utils/tools'
import { useI18n } from '@/lang'
import { getListMusics } from '@/utils/listManage'
import { toNewMusicInfo } from '@/utils'
import Header from './Header'
import { handlePlay } from './listAction'
import { type WyDetailInfo } from '@/store/wy/state'

export interface MusicListProps {
  componentId: string
  info: WyDetailInfo
}

export interface MusicListType {
  loadList: (info: WyDetailInfo) => void
}

interface LoadResult {
  list: LX.Music.MusicInfoOnline[]
  /** 接口返回的副标题（歌单作者/简介、专辑信息等），比外面传的 desc 更全 */
  desc?: string
}

const loadSongs = async(info: WyDetailInfo): Promise<LoadResult> => {
  switch (info.type) {
    case 'artist':
      return { list: await getArtistSongs(info.id) }
    case 'album':
      return { list: await getAlbumSongs(info.id) }
    case 'dailyRec': {
      // 每日推荐：先确保当天已同步（带缓存判断，当天只请求一次，跨天自动刷新一批），
      // 再从固定用户列表 wy_daily_rec 读歌曲，避免每次进页都打网易云接口触发风控
      await syncDailyRecommend()
      const list = await getListMusics(WY_DAILY_LIST_ID)
      return { list: list as LX.Music.MusicInfoOnline[], desc: list.length ? `${list.length}首` : '' }
    }
    case 'playlist':
    default: {
      // 用户歌单走上游歌单接口（已打 cookie 补丁），自动处理分页与批量详情
      const result = await songListApi.getListDetail(String(info.id), 1)
      const author = result.info?.author ? `${result.info.author}` : ''
      const count = result.total ? `${result.total}` : ''
      const desc = [author, count && `${count}首`].filter(Boolean).join(' · ')
      return {
        list: result.list.map(toNewMusicInfo) as LX.Music.MusicInfoOnline[],
        desc,
      }
    }
  }
}

export default forwardRef<MusicListType, MusicListProps>(({ info }, ref) => {
  const listRef = useRef<OnlineListType>(null)
  const isUnmountedRef = useRef(false)
  const loadedListRef = useRef<LX.Music.MusicInfoOnline[]>([])
  const infoRef = useRef(info)
  infoRef.current = info
  // 接口返回的副标题（歌单作者/曲目数）比入参更全，拉到后覆盖
  const [desc, setDesc] = useState(info.desc ?? '')
  const [dailyRefreshing, setDailyRefreshing] = useState(false)
  const [dailyRefreshed, setDailyRefreshed] = useState(false)
  const t = useI18n()

  const doLoad = async(detailInfo: WyDetailInfo, resetDesc: boolean) => {
    listRef.current?.setStatus('loading')
    try {
      const result = await loadSongs(detailInfo)
      if (isUnmountedRef.current) return
      loadedListRef.current = result.list
      if (result.desc && resetDesc) setDesc(result.desc)
      listRef.current?.setList(result.list)
      listRef.current?.setStatus('end')
    } catch (err) {
      if (isUnmountedRef.current) return
      console.warn('WyDetail load failed', err)
      listRef.current?.setStatus('error')
    }
  }

  useImperativeHandle(ref, () => ({
    async loadList(detailInfo) {
      loadedListRef.current = []
      await doLoad(detailInfo, true)
    },
  }))

  useEffect(() => {
    isUnmountedRef.current = false
    return () => {
      isUnmountedRef.current = true
    }
  }, [])

  // 每日推荐：进入页面时查询今天是否已经手动刷新过（网易每天只给换一批一次）
  useEffect(() => {
    if (info.type !== 'dailyRec') return
    void getDailyRecRefreshStatus().then(({ refreshed }) => {
      if (!isUnmountedRef.current) setDailyRefreshed(refreshed)
    }).catch(() => {})
  }, [info.type, info.id])

  const handleDailyRefresh = useCallback(async() => {
    if (dailyRefreshing || dailyRefreshed) return
    setDailyRefreshing(true)
    try {
      const count = await refreshDailyRecommend()
      if (!isUnmountedRef.current) setDailyRefreshed(true)
      toast(t('wy_daily_refresh_success', { count }))
      await doLoad(infoRef.current, true)
    } catch (err: any) {
      const msg = typeof err?.message == 'string' ? (err.message as string) : ''
      if (msg == 'already_refreshed') {
        if (!isUnmountedRef.current) setDailyRefreshed(true)
        toast(t('wy_daily_refreshed_today'))
      } else if (msg == 'not_login') {
        toast(t('setting_wy_need_login'))
      } else if (msg == 'empty') {
        toast(t('setting_wy_daily_rec_empty'))
      } else {
        toast(t('wy_daily_refresh_failed'))
      }
    } finally {
      if (!isUnmountedRef.current) setDailyRefreshing(false)
    }
  }, [dailyRefreshing, dailyRefreshed, t])

  const listId = `wy_${info.type}_${info.id}`

  const handlePlayList: OnlineListProps['onPlayList'] = (index) => {
    if (!loadedListRef.current.length) return
    void handlePlay(listId, loadedListRef.current, index)
  }

  const handleRefresh: OnlineListProps['onRefresh'] = () => {
    void doLoad(infoRef.current, false)
  }

  // 从自己的歌单移除歌曲：确认后调接口，成功重新拉一遍列表
  const handleRemoveFromPlaylist: OnlineListProps['onRemoveFromPlaylist'] = async(musicInfo) => {
    const detail = infoRef.current
    const confirm = await confirmDialog({
      message: t('list_remove_from_playlist_tip', { name: musicInfo.name }),
      cancelButtonText: t('cancel_button_text_2'),
      confirmButtonText: t('confirm_button_text'),
      bgClose: false,
    })
    if (!confirm) return
    try {
      await removeFromPlaylist(detail.id, musicInfo)
      toast(t('list_remove_from_playlist_success'))
      handleRefresh()
    } catch (err) {
      const msg = (err as { message?: unknown })?.message
      toast(typeof msg == 'string' ? msg : t('list_remove_from_playlist_failed'))
    }
  }

  const header = useMemo(() => (
    <Header
      name={info.name}
      desc={desc}
      picUrl={info.picUrl}
      onPlay={() => { handlePlayList(0) }}
      onRefreshDaily={info.type == 'dailyRec' ? () => { void handleDailyRefresh() } : undefined}
      refreshingDaily={dailyRefreshing}
      refreshedDaily={dailyRefreshed}
    />
  // handlePlayList 只读 ref 和组件级 listId，引用稳定，不需要进依赖
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [info.name, info.picUrl, info.type, desc, dailyRefreshing, dailyRefreshed, handleDailyRefresh])

  return <OnlineList
    ref={listRef}
    onPlayList={handlePlayList}
    onRefresh={handleRefresh}
    onLoadMore={() => {}}
    onRemoveFromPlaylist={handleRemoveFromPlaylist}
    canRemoveFromPlaylist={info.type == 'playlist' && info.isOwn === true}
    ListHeaderComponent={header}
  />
})
