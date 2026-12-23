import { forwardRef, memo, useImperativeHandle, useRef, useCallback, useEffect, useMemo, useState } from 'react'
import { View, StyleSheet, TouchableOpacity, ActivityIndicator, Image, TextInput } from 'react-native'
import WebView from 'react-native-webview'
import Clipboard from '@react-native-clipboard/clipboard'

import Modal, { type ModalType } from '@/components/common/Modal'
import { Icon } from '@/components/common/Icon'
import Text from '@/components/common/Text'
import { useTheme } from '@/store/theme/hook'
import { useStatusbarHeight } from '@/store/common/hook'
import { useI18n } from '@/lang'
import { loginWy } from '@/core/wy'
import { type WyAccountInfo } from '@/store/wy/state'
import { getWebviewCookie, setWebviewCookie, flushWebviewCookie } from '@/utils/nativeModules/cookieReader'
import { isLoginCookie } from '@/utils/musicSdk/wy/user'
import { createQrLogin, checkQrLogin } from '@/utils/musicSdk/wy/qrLogin'
import { WY_UA } from '@/utils/musicSdk/wy/ua'
import qrcode from '@/utils/vendor/qrcode'

const LOGIN_URL = 'https://music.163.com/m/login'
// source 必须是稳定引用：网易云页会随播放进度频繁重渲染，
// 内联 { uri } 每次都是新对象，会让 WebView 重载、打断易盾滑块拖拽
const LOGIN_SOURCE = { uri: LOGIN_URL }
// 两个 URL 都取一遍：cookie 的 path 不一定是 /，只查一个可能漏掉
const COOKIE_URLS = ['https://music.163.com', LOGIN_URL]
// 每 1.5 秒抓一次 cookie，比监听页面跳转可靠：
// 网易云登录是 SPA，路由变化不一定触发 navigationStateChange
const POLL_INTERVAL = 1500

/**
 * 登录页注入脚本：只处理「同意条款」这个 span 点击。
 *
 * 不要再改写 EventTarget.prototype.addEventListener —— 易盾会检测这个篡改，
 * 直接判定「设备环境异常」，账号登录整条通道都进不去。
 */
const INJECT_BEFORE_LOAD = `
(function() {
  if (window.__lxWyLoginPatch) return true;
  window.__lxWyLoginPatch = true;

  var startX = 0, startY = 0;

  document.addEventListener('touchstart', function(event) {
    if (!event.touches || event.touches.length !== 1) return;
    startX = event.touches[0].clientX;
    startY = event.touches[0].clientY;
  }, true);

  document.addEventListener('touchend', function(event) {
    if (!event.changedTouches || event.changedTouches.length !== 1) return;
    var touch = event.changedTouches[0];
    if (Math.abs(touch.clientX - startX) > 8 || Math.abs(touch.clientY - startY) > 8) return;

    var target = event.target;
    if (!target || !target.closest) return;
    if (target.closest('a[href*="official-terms"]')) return;

    var clickable = target.closest('span,label');
    if (!clickable) return;

    var terms = clickable.parentElement;
    if (!terms || !terms.textContent || terms.textContent.indexOf('同意') === -1 ||
        !terms.querySelector('a[href*="official-terms"]')) return;

    event.preventDefault();
    event.stopPropagation();
    clickable.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  }, true);

  return true;
})();
`

type LoginMode = 'qr' | 'web'
type QrStatus = 'loading' | 'waiting' | 'scanned' | 'expired' | 'failed'

const QR_STATUS_I18N = {
  loading: 'setting_wy_login_qr_loading',
  waiting: 'setting_wy_login_qr_waiting',
  scanned: 'setting_wy_login_qr_scanned',
  expired: 'setting_wy_login_qr_expired',
  failed: 'setting_wy_login_qr_failed',
} as const

// 与桌面版一致：PNG + 2 模块静区，避免无静区 SVG 被扫码器误读
const QrCodeView = ({ url }: { url: string }) => {
  const dataUrl = useMemo(() => {
    const qr = qrcode(0, 'M')
    qr.addData(url)
    qr.make()
    return qr.createDataURL(6, 2)
  }, [url])

  return (
    <View style={styles.qrBox}>
      <Image source={{ uri: dataUrl }} style={styles.qrImage} resizeMode="contain" />
    </View>
  )
}

export interface WebLoginModalType {
  show: () => void
}

const Header = ({ onClose, mode, onToggleMode }: {
  onClose: () => void
  mode: LoginMode
  onToggleMode: () => void
}) => {
  const theme = useTheme()
  const statusBarHeight = useStatusbarHeight()
  const t = useI18n()

  return (
    <View style={[styles.header, { height: 50 + statusBarHeight, paddingTop: statusBarHeight, backgroundColor: theme['c-content-background'] }]}>
      <TouchableOpacity onPress={onClose} style={styles.backButton}>
        <Icon name="chevron-left" size={20} color={theme['c-font']} />
      </TouchableOpacity>
      <Text size={16}>{t('setting_wy_login_title')}</Text>
      <TouchableOpacity onPress={onToggleMode} style={styles.modeButton}>
        <Text size={13} color={theme['c-primary-font']}>{t(mode === 'qr' ? 'setting_wy_login_account' : 'setting_wy_login_qr')}</Text>
      </TouchableOpacity>
    </View>
  )
}

export default memo(forwardRef<WebLoginModalType, {}>((_props, ref) => {
  const modalRef = useRef<ModalType>(null)
  const theme = useTheme()
  const t = useI18n()

  const [visible, setVisible] = useState(false)
  const [mode, setMode] = useState<LoginMode>('web')
  const [validating, setValidating] = useState(false)
  const [qrUrl, setQrUrl] = useState('')
  const [qrStatus, setQrStatus] = useState<QrStatus>('loading')
  const [qrMessage, setQrMessage] = useState('')
  const [cookieInput, setCookieInput] = useState('')
  const [showCookieInput, setShowCookieInput] = useState(false)
  const qrSessionRef = useRef<Awaited<ReturnType<typeof createQrLogin>> | null>(null)
  const qrBusyRef = useRef(false)
  const qrRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clearAutoRefresh = useCallback(() => {
    if (qrRefreshTimerRef.current != null) {
      clearTimeout(qrRefreshTimerRef.current)
      qrRefreshTimerRef.current = null
    }
  }, [])
  // 用 ref 防止轮询闭包读到旧值
  const doneRef = useRef(false)
  const busyRef = useRef(false)

  const handleClose = useCallback(() => {
    setVisible(false)
    modalRef.current?.setVisible(false)
  }, [])

  /**
   * 账号校验交给 WebView 做。
   * 手机端 okhttp 的 TLS 指纹会被网易云识别成第三方客户端，账号接口固定返回空 account，
   * 而 WebView 是 Chrome 内核，指纹与真实浏览器一致，能正常拿到账号。
   */
  const webviewRef = useRef<any>(null)
  const qrWebviewRef = useRef<any>(null)
  const acctResolverRef = useRef<((msg: any) => void) | null>(null)

  const fetchAccountViaWebview = useCallback(async() => new Promise<any>((resolve, reject) => {
    acctResolverRef.current = resolve
    // 两个模式各有一个 WebView：账号/手机号登录用弹窗里的 WebView，扫码模式用隐藏的二维码页 WebView，
    // 两者都在 https://music.163.com 源下，随便哪个都能带 CookieManager 里的登录态发起同源请求
    const target = webviewRef.current ?? qrWebviewRef.current
    if (!target) {
      acctResolverRef.current = null
      reject(new Error('webview_unavailable'))
      return
    }
    target.injectJavaScript(`
      fetch('https://music.163.com/api/nuser/account/get', { credentials: 'include' })
        .then(function(r){ return r.json() })
        .then(function(d){ window.ReactNativeWebView.postMessage(JSON.stringify({ __wyAcct: 1, body: d })) })
        .catch(function(e){ window.ReactNativeWebView.postMessage(JSON.stringify({ __wyAcct: 1, error: String(e) })) });
      true;
    `)
    setTimeout(() => {
      if (acctResolverRef.current === resolve) {
        acctResolverRef.current = null
        reject(new Error('webview_account_timeout'))
      }
    }, 8000)
  }), [])

  const handleWebviewMessage = useCallback((e: any) => {
    try {
      const msg = JSON.parse(String(e?.nativeEvent?.data ?? '{}'))
      if (msg?.__wyAcct) {
        const resolve = acctResolverRef.current
        acctResolverRef.current = null
        resolve?.(msg)
      }
    } catch {}
  }, [])

  const toAccount = useCallback((body: any) => {
    const id = body?.account?.id
    if (!id) throw new Error('account_empty')
    return {
      uid: String(id),
      nickname: body.profile?.nickname || `用户${id}`,
      avatarUrl: body.profile?.avatarUrl || '',
      vipType: Number(body.profile?.vipType ?? body.account.vipType ?? 0),
    }
  }, [])

  /**
   * 用 cookie 完成登录：
   * 先把凭证写进 WebView 的 CookieManager，再用 WebView（Chrome 内核 + Chrome TLS 指纹）
   * 请求一次账号接口拿 account。手机 okhttp 的 TLS 指纹会被网易云判成第三方客户端，
   * account 固定返回 null，直接 loginWy 会报 login_expired；WebView 校验失败才回落原生。
   */
  const loginWithCookie = useCallback(async(cookie: string, silent = false) => {
    let presetAccount: WyAccountInfo | undefined
    try {
      if (webviewRef.current ?? qrWebviewRef.current) {
        for (const item of cookie.split(';')) {
          const kv = item.trim()
          if (kv.includes('=')) await setWebviewCookie('https://music.163.com', kv)
        }
        const msg = await fetchAccountViaWebview()
        if (!msg.error && msg.body) presetAccount = toAccount(msg.body)
      }
    } catch (err: any) {
      console.log('[wy] webview validate skipped:', err?.message)
    }
    return loginWy(cookie, silent, presetAccount)
  }, [fetchAccountViaWebview, toAccount])

  const refreshQr = useCallback(async() => {
    clearAutoRefresh()
    qrBusyRef.current = true
    setQrStatus('loading')
    setQrMessage('')
    try {
      const session = await createQrLogin()
      qrSessionRef.current = session
      setQrUrl(session.qrUrl)
      setQrStatus('waiting')
    } catch (err: any) {
      console.warn('[wy] qr init failed:', err?.message)
      setQrMessage(String(err?.message ?? ''))
      setQrStatus('failed')
    } finally {
      qrBusyRef.current = false
    }
  }, [clearAutoRefresh])

  useImperativeHandle(ref, () => ({
    show() {
      clearAutoRefresh()
      doneRef.current = false
      busyRef.current = false
      qrBusyRef.current = false
      qrSessionRef.current = null
      setValidating(false)
      setMode('web')
      setQrUrl('')
      setQrStatus('loading')
      setQrMessage('')
      setCookieInput('')
      setShowCookieInput(false)
      setVisible(true)
      modalRef.current?.setVisible(true)
    },
  }))

  const openCookieInput = useCallback(async() => {
    setShowCookieInput(true)
    if (cookieInput) return
    // 剪贴板里已经有 cookie 就自动填进去，省一次粘贴
    try {
      const text = String(await Clipboard.getString() ?? '').trim()
      if (text.includes('MUSIC_U=')) setCookieInput(text)
    } catch {}
  }, [cookieInput])

  useEffect(() => {
    if (!visible || mode !== 'qr') return
    let timer: ReturnType<typeof setInterval>
    let active = true

    const check = async() => {
      const session = qrSessionRef.current
      if (!session || qrBusyRef.current || doneRef.current || busyRef.current) return
      qrBusyRef.current = true
      try {
        const res = await checkQrLogin(session)
        if (!active || doneRef.current) return
        if (res.status === 'confirmed' && res.cookie) {
          doneRef.current = true
          busyRef.current = true
          setValidating(true)
          try {
            await loginWithCookie(res.cookie)
            void flushWebviewCookie()
            handleClose()
          } catch (err: any) {
            console.warn('[wy] login validate failed:', err?.message)
            let lastErr: any = err
            // 兜底：隐藏 WebView 打开的二维码页由浏览器引擎自己完成登录并写 cookie，
            // 页面轮询到 803 后需要一点时间落盘，多轮重试
            let webCookie = ''
            for (let i = 0; i < 4 && !webCookie; i++) {
              await new Promise(resolve => setTimeout(resolve, 600))
              for (const url of COOKIE_URLS) {
                try {
                  const value = await getWebviewCookie(url)
                  if (value && isLoginCookie(value)) {
                    webCookie = value
                    break
                  }
                } catch {}
              }
            }
            if (webCookie && isLoginCookie(webCookie)) {
              try {
                await loginWithCookie(webCookie)
                void flushWebviewCookie()
                handleClose()
                return
              } catch (err2: any) {
                console.warn('[wy] webview cookie validate failed:', err2?.message)
                lastErr = err2
              }
            }
            // 803 之后 key 已被消费，两条通道都失败只能换一张新码
            doneRef.current = false
            qrSessionRef.current = null
            setQrMessage(String(lastErr?.message ?? ''))
            setQrStatus('failed')
            clearAutoRefresh()
            qrRefreshTimerRef.current = setTimeout(() => {
              qrRefreshTimerRef.current = null
              if (active) void refreshQr()
            }, 3000)
          }
        } else if (res.status === 'waiting') {
          setQrStatus('waiting')
        } else if (res.status === 'scanned') {
          setQrStatus('scanned')
        } else if (res.status === 'expired') {
          qrSessionRef.current = null
          setQrMessage(res.message ?? '')
          setQrStatus('expired')
          // 过期后自动续一张，qrSessionRef 为空期间轮询自动暂停
          clearAutoRefresh()
          qrRefreshTimerRef.current = setTimeout(() => {
            qrRefreshTimerRef.current = null
            if (active) void refreshQr()
          }, 3000)
        } else {
          setQrMessage(res.message ?? '')
          setQrStatus('failed')
        }
      } catch (err: any) {
        // 网络抖动不切状态，下一轮继续轮询
        console.warn('[wy] qr check failed:', err?.message)
      } finally {
        qrBusyRef.current = false
        busyRef.current = false
        setValidating(false)
      }
    }

    void refreshQr()
    timer = setInterval(() => { void check() }, POLL_INTERVAL)
    return () => {
      active = false
      clearInterval(timer)
      clearAutoRefresh()
    }
  }, [visible, mode, refreshQr, handleClose, clearAutoRefresh, loginWithCookie])


  // 扫码通道被服务端凭证问题卡住时的兜底：直接粘贴电脑版的 cookie
  const doCookieLogin = useCallback(async(raw: string) => {
    let value = raw.trim()
    // 允许只粘贴 MUSIC_U 的值（纯十六进制长串），自动补上前缀
    if (!value.includes('MUSIC_U=') && /^[0-9A-Fa-f]{500,}$/.test(value)) value = `MUSIC_U=${value}`
    if (!value.includes('MUSIC_U=')) {
      setQrMessage(t('setting_wy_login_cookie_invalid'))
      setQrStatus('failed')
      return
    }
    doneRef.current = true
    busyRef.current = true
    setValidating(true)
    try {
      await loginWithCookie(value)
      void flushWebviewCookie()
      handleClose()
    } catch (err: any) {
      console.warn('[wy] cookie login failed:', err?.message)
      doneRef.current = false
      setQrMessage(String(err?.message ?? ''))
      setQrStatus('failed')
    } finally {
      busyRef.current = false
      setValidating(false)
    }
  }, [handleClose, t, loginWithCookie])

  /**
   * 从 WebView 的 CookieManager 汇总 cookie（含 httpOnly 的 MUSIC_U）
   * 原生侧返回的已经是 "name=value; name2=value2"，这里只做去重合并
   */
  const collectCookie = useCallback(async() => {
    const map = new Map<string, string>()
    for (const url of COOKIE_URLS) {
      let raw = ''
      try {
        raw = await getWebviewCookie(url)
      } catch {
        continue
      }
      if (!raw) continue
      for (const part of raw.split(';')) {
        const item = part.trim()
        const idx = item.indexOf('=')
        if (idx < 1) continue
        const name = item.slice(0, idx)
        if (map.has(name)) continue
        map.set(name, item.slice(idx + 1))
      }
    }
    return Array.from(map, ([name, value]) => `${name}=${value}`).join('; ')
  }, [])

  useEffect(() => {
    if (!visible || mode !== 'web') return
    let timer: ReturnType<typeof setInterval>

    const check = async() => {
      if (doneRef.current || busyRef.current) return
      let cookie: string
      try {
        cookie = await collectCookie()
      } catch {
        return
      }
      if (!isLoginCookie(cookie)) return

      busyRef.current = true
      setValidating(true)
      try {
        // 用 WebView 校验账号，避开 okhttp 的 TLS 指纹风控
        await loginWithCookie(cookie)
        doneRef.current = true
        // 落盘，避免进程被系统回收后 WebView 里反而丢了登录态
        void flushWebviewCookie()
        handleClose()
      } catch (err: any) {
        // 拿到 MUSIC_U 但接口不认，通常是还没登录完成，下一轮再试
        console.log('[wy] login validate failed:', err.message)
      } finally {
        busyRef.current = false
        setValidating(false)
      }
    }

    timer = setInterval(() => { void check() }, POLL_INTERVAL)
    return () => { clearInterval(timer) }
  }, [visible, mode, handleClose, collectCookie, loginWithCookie])

  return (
    <Modal ref={modalRef} onHide={() => { setVisible(false) }} statusBarPadding={false} bgHide={false}>
      <View style={[styles.container, { backgroundColor: theme['c-content-background'] }]}>
        <Header
          onClose={handleClose}
          mode={mode}
          onToggleMode={() => { setMode(mode === 'qr' ? 'web' : 'qr') }}
        />
        {
          mode === 'qr'
            ? (
              <View style={styles.qrContainer}>
                <Text size={16}>{t('setting_wy_login_qr_title')}</Text>
                <Text size={12} style={styles.qrDesc}>{t('setting_wy_login_qr_desc')}</Text>
                {
                  qrUrl
                    ? <QrCodeView url={qrUrl} />
                    : (
                      <View style={styles.qrBox}>
                        {qrStatus === 'loading' ? <ActivityIndicator color={theme['c-primary-font']} /> : null}
                      </View>
                      )
                }
                <Text size={13} style={styles.qrStatus}>{t(QR_STATUS_I18N[qrStatus])}{qrMessage && (qrStatus === 'expired' || qrStatus === 'failed') ? `（${qrMessage}）` : ''}</Text>
                {
                  qrStatus === 'expired' || qrStatus === 'failed'
                    ? (
                      <TouchableOpacity onPress={() => { void refreshQr() }} style={styles.refreshButton}>
                        <Text size={13} color={theme['c-primary-font']}>{t('setting_wy_login_qr_refresh')}</Text>
                      </TouchableOpacity>
                      )
                    : null
                }
                <View style={styles.cookieBox}>
                  {showCookieInput
                    ? (
                      <>
                        <TextInput
                          value={cookieInput}
                          onChangeText={setCookieInput}
                          placeholder={t('setting_wy_login_cookie_placeholder')}
                          placeholderTextColor="#999999"
                          multiline
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={[styles.cookieInput, { color: theme['c-font'], borderColor: theme['c-border-background'] }]}
                        />
                        <View style={styles.cookieActions}>
                          <TouchableOpacity onPress={() => { setShowCookieInput(false) }} style={styles.cookieAction}>
                            <Text size={13} style={styles.cookieCancel}>{t('setting_wy_login_cookie_cancel')}</Text>
                          </TouchableOpacity>
                          <TouchableOpacity onPress={() => { void doCookieLogin(cookieInput) }} style={styles.cookieAction}>
                            <Text size={13} color={theme['c-primary-font']}>{t('setting_wy_login_cookie_submit')}</Text>
                          </TouchableOpacity>
                        </View>
                      </>
                      )
                    : (
                      <TouchableOpacity onPress={() => { void openCookieInput() }} style={styles.cookieEntry}>
                        <Text size={12} color={theme['c-primary-font']}>{t('setting_wy_login_cookie_entry')}</Text>
                      </TouchableOpacity>
                      )}
                </View>
                {/*
                  隐藏的兜底通道：让浏览器引擎自己打开同一个二维码页。
                  扫码确认后 MUSIC_U 由 CookieManager 写入，比手工拼 cookie 可靠。
                  只在原生 cookie 校验失败时才会用到它。
                */}
                {qrUrl
                  ? (
                    <WebView
                      key={qrUrl}
                      ref={qrWebviewRef}
                      source={{ uri: qrUrl }}
                      onMessage={handleWebviewMessage}
                      userAgent={WY_UA}
                      sharedCookiesEnabled
                      thirdPartyCookiesEnabled
                      domStorageEnabled
                      javaScriptEnabled
                      style={styles.qrWebview}
                    />
                    )
                  : null}
              </View>
              )
            : visible
              ? (
                <WebView
                  ref={webviewRef}
                  source={LOGIN_SOURCE}
                  injectedJavaScriptBeforeContentLoaded={INJECT_BEFORE_LOAD}
                  onMessage={handleWebviewMessage}
                  userAgent={WY_UA}
                  thirdPartyCookiesEnabled
                  sharedCookiesEnabled
                  domStorageEnabled
                  javaScriptEnabled
                  style={styles.webview}
                />
                )
              : null
        }
        {
          validating
            ? (
              <View style={styles.mask}>
                <ActivityIndicator color={theme['c-primary-font']} />
                <Text size={13} style={styles.maskText}>{t('setting_wy_login_validating')}</Text>
              </View>
              )
            : null
        }
      </View>
    </Modal>
  )
}))

const styles = StyleSheet.create({
  container: {
    flex: 1,
    flexDirection: 'column',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
  },
  backButton: {
    padding: 5,
    width: 34,
  },
  modeButton: {
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  qrContainer: {
    flex: 1,
    alignItems: 'center',
    paddingTop: 40,
    paddingHorizontal: 24,
  },
  qrDesc: {
    marginTop: 8,
    textAlign: 'center',
    opacity: 0.65,
  },
  qrBox: {
    width: 224,
    height: 224,
    marginTop: 24,
    padding: 12,
    backgroundColor: '#ffffff',
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  qrImage: {
    width: 200,
    height: 200,
  },
  qrWebview: {
    position: 'absolute',
    left: -300,
    top: 0,
    width: 200,
    height: 200,
    opacity: 0,
  },
  qrStatus: {
    marginTop: 20,
    textAlign: 'center',
  },
  refreshButton: {
    marginTop: 16,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 6,
  },
  cookieBox: {
    marginTop: 18,
    width: '100%',
    alignItems: 'center',
  },
  cookieEntry: {
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  cookieInput: {
    width: '100%',
    height: 88,
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 12,
    textAlignVertical: 'top',
  },
  cookieActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    width: '100%',
    marginTop: 8,
  },
  cookieAction: {
    paddingVertical: 6,
    paddingHorizontal: 14,
  },
  cookieCancel: {
    opacity: 0.6,
  },
  mask: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  maskText: {
    marginTop: 10,
  },
})
