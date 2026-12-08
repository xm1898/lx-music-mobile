import { useEffect, useMemo, useState } from 'react'
import { ScrollView, TouchableOpacity, View } from 'react-native'

import Text from '@/components/common/Text'
import { useMyList } from '@/store/list/hook'
import ListItem, { styles as listStyles } from './ListItem'
import CreateUserList from './CreateUserList'
import { useWindowSize } from '@/utils/hooks'
import { useTheme } from '@/store/theme/hook'
import { useI18n } from '@/lang'
import { createStyle } from '@/utils/tools'
import { scaleSizeW } from '@/utils/pixelRatio'
import { useWyAccount } from '@/store/wy/hook'
import { getMyPlaylists, type WyPlaylistItem } from '@/core/wy'

const styles = createStyle({
  list: {
    paddingLeft: 15,
    paddingRight: 2,
    paddingBottom: 5,
    flexDirection: 'row',
    flexWrap: 'wrap',
    // backgroundColor: 'rgba(0,0,0,0.2)'
    // justifyContent: 'center',
  },
  wyTitle: {
    width: '100%',
    paddingTop: 6,
    paddingBottom: 2,
  },
})
const MIN_WIDTH = scaleSizeW(150)
const PADDING = styles.list.paddingLeft + styles.list.paddingRight


const WyListItem = ({ playlist, isWySong, onPress, width }: {
  playlist: WyPlaylistItem
  isWySong: boolean
  onPress: () => void
  width: number
}) => {
  const theme = useTheme()
  // 非网易云来源的歌没法收藏，禁用态
  const disabled = !isWySong

  return (
    <View style={{ ...listStyles.listItem, width }}>
      <TouchableOpacity
        style={{
          ...listStyles.button,
          backgroundColor: theme['c-button-background'],
          borderColor: theme['c-primary-light-400-alpha-300'],
          opacity: disabled ? 0.4 : 1,
        }}
        onPress={onPress}
        disabled={disabled}
      >
        <Text numberOfLines={1} size={14} color={theme['c-button-font']}>{playlist.name}</Text>
      </TouchableOpacity>
    </View>
  )
}

const EditListItem = ({ itemWidth }: {
  itemWidth: number
}) => {
  const [isEdit, setEdit] = useState(false)
  const theme = useTheme()
  const t = useI18n()

  return (
    <View style={{ ...listStyles.listItem, width: itemWidth }}>
      <TouchableOpacity
        style={{ ...listStyles.button, borderColor: theme['c-primary-light-200-alpha-700'], borderStyle: 'dashed' }}
        onPress={() => { setEdit(true) }}
      >
        <Text style={{ opacity: isEdit ? 0 : 1 }} numberOfLines={1} size={14} color={theme['c-button-font']}>{t('list_create')}</Text>
      </TouchableOpacity>
      {
        isEdit
          ? <CreateUserList isEdit={isEdit} onHide={() => { setEdit(false) }} />
          : null
      }
    </View>
  )
}

export default ({ musicInfo, onPress, onWyCollect }: {
  musicInfo: LX.Music.MusicInfo
  onPress: (listInfo: LX.List.MyListInfo) => void
  onWyCollect?: (playlistId: string, playlistName: string) => void
}) => {
  const windowSize = useWindowSize()
  const allList = useMyList()
  const t = useI18n()
  const theme = useTheme()
  const account = useWyAccount()
  const [wyPlaylists, setWyPlaylists] = useState<WyPlaylistItem[]>([])
  const isWySong = musicInfo.source === 'wy'

  useEffect(() => {
    if (!account || !onWyCollect) {
      setWyPlaylists([])
      return
    }
    let active = true
    void getMyPlaylists().then((list) => {
      // 过滤掉「我喜欢的音乐」（id == uid）：红心入口统一在播放页，
      // 这里再列一个会和播放页红心形成「两个红心」
      if (active) setWyPlaylists(list.filter(pl => pl.id !== account.uid))
    }).catch(() => {
      if (active) setWyPlaylists([])
    })
    return () => { active = false }
  }, [account, onWyCollect])

  const itemWidth = useMemo(() => {
    let w = Math.floor(windowSize.width * 0.9 - PADDING)
    let n = Math.floor(w / MIN_WIDTH)
    if (n > 10) n = 10
    return Math.floor((w - 1) / n)
  }, [windowSize])

  return (
    <ScrollView style={{ flexGrow: 0 }}>
      <View style={styles.list} onStartShouldSetResponder={() => true}>
        { allList.map(info => <ListItem key={info.id} listInfo={info} musicInfo={musicInfo} onPress={onPress} width={itemWidth} />) }
        <EditListItem itemWidth={itemWidth} />
        {
          wyPlaylists.length
            ? <>
                <View style={styles.wyTitle}>
                  <Text size={13} color={theme['c-primary-font']}>{t('list_add_wy_title')}</Text>
                </View>
                { wyPlaylists.map(pl => (
                  <WyListItem
                    key={`wy_${pl.id}`}
                    playlist={pl}
                    isWySong={isWySong}
                    width={itemWidth}
                    onPress={() => { onWyCollect?.(pl.id, pl.name) }}
                  />
                )) }
              </>
            : null
        }
      </View>
    </ScrollView>
  )
}
