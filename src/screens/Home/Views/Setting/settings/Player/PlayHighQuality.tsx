import { memo, useMemo } from 'react'

import { StyleSheet, View } from 'react-native'

import SubTitle from '../../components/SubTitle'
import CheckBox from '@/components/common/CheckBox'
import CheckBoxItem from '../../components/CheckBoxItem'
import { useSettingValue } from '@/store/setting/hook'
import { updateSetting } from '@/core/common'
import { useI18n } from '@/lang'
import { TRY_QUALITYS_LIST } from '@/core/music/utils'

const WifiItem = ({ id, name }: { id: LX.Quality, name: string }) => {
  const q = useSettingValue('player.playQuality')
  return <CheckBox marginRight={8} check={q == id} label={name} onChange={() => { updateSetting({ 'player.playQuality': id }) }} need />
}

const MobileItem = ({ id, name }: { id: LX.Quality, name: string }) => {
  const q = useSettingValue('player.playQualityMobile')
  return <CheckBox marginRight={8} check={q == id} label={name} onChange={() => { updateSetting({ 'player.playQualityMobile': id }) }} need />
}

export default memo(() => {
  const t = useI18n()
  const enableMobileQuality = useSettingValue('player.enableMobileQuality')
  const playQualityList = useMemo(() => {
    return [...TRY_QUALITYS_LIST, '128k'].reverse() as LX.Quality[]
  }, [])

  return (
    <>
      <SubTitle title={t('setting_play_play_quality')}>
        <View style={styles.list}>
          {
            playQualityList.map((q) => <WifiItem name={q} id={q} key={q} />)
          }
        </View>
      </SubTitle>
      <CheckBoxItem
        check={enableMobileQuality}
        label={t('setting_play_mobile_quality_enable')}
        onChange={(enable) => { updateSetting({ 'player.enableMobileQuality': enable }) }}
      />
      {
        enableMobileQuality
          ? (
              <SubTitle title={t('setting_play_mobile_quality')}>
                <View style={styles.list}>
                  {
                    playQualityList.map((q) => <MobileItem name={q} id={q} key={q} />)
                  }
                </View>
              </SubTitle>
            )
          : null
      }
    </>
  )
})

const styles = StyleSheet.create({
  list: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
})
