import { useState, useEffect, useRef } from 'react'
import { callApi } from '../api/client'
import { addAccount, fetchAccounts, updateAccount, deleteAccount, type StoredAccount } from '../api/accounts'
import { decryptAccounts } from '../utils/crypto'

type Account = StoredAccount

interface LoginPageProps {
  cookie: string
  setCookie: (v: string) => void
}

type LoginMethod = 'phone' | 'email' | 'qrcode' | 'captcha' | 'guest'

const ACTIVE_KEY = 'netease_active_account'

export default function LoginPage({ cookie, setCookie }: LoginPageProps) {
  const [method, setMethod] = useState<LoginMethod>('captcha')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [captcha, setCaptcha] = useState('')
  const [countrycode, setCountrycode] = useState('86')
  const [captchaSent, setCaptchaSent] = useState(false)
  const [captchaCountdown, setCaptchaCountdown] = useState(0)
  const [logging, setLogging] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null)
  const [loginResult, setLoginResult] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null)
  const [showDetail, setShowDetail] = useState<string | null>(null)
  const [detailData, setDetailData] = useState<Record<string, any> | null>(null)
  const [migrating, setMigrating] = useState(false)
  const [qrKey, setQrKey] = useState('')
  const [qrImg, setQrImg] = useState('')
  const [qrStatus, setQrStatus] = useState('')
  const qrTimerRef = useRef<number | null>(null)
  const captchaTimerRef = useRef<number | null>(null)
  const migratedRef = useRef(false)

useEffect(() => {
    (async () => {
      try {
        const accs = await fetchAccounts()
        setAccounts(accs)
        if (accs.length > 0) setActiveAccountId(accs[0].id)
        // send accounts to port 8001 for cookie access
        try {
          await fetch('http://localhost:8001/api/accounts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(accs),
          })
        } catch {}
      } catch { /* ignore */ }
    })()
  }, [])

  const showMsg = (type: 'success' | 'error' | 'info', text: string) => {
    setLoginResult({ type, text })
    setTimeout(() => setLoginResult(null), 6000)
  }

  const migrateLocalAccounts = async () => {
    setMigrating(true)
    try {
      const STORAGE_KEY = 'netease_accounts'
      const saved = localStorage.getItem(STORAGE_KEY)
      if (!saved) { showMsg('info', '本地无账号数据'); return }
      const parsed = JSON.parse(saved)
      const localAccounts = await decryptAccounts(parsed)
      if (localAccounts.length === 0) { showMsg('info', '本地账号为空'); return }
      let synced = 0
      for (const acc of localAccounts) {
        try {
          await addAccount({
            name: acc.name || acc.nickname || '账号',
            phone: acc.phone,
            email: acc.email,
            cookie: acc.cookie,
            nickname: acc.nickname || '',
            avatar: acc.avatar || '',
            vipType: acc.vipType || 0,
            uid: acc.uid || 0,
            loginTime: acc.loginTime || Date.now(),
            status: acc.status || 'unknown',
          })
          synced++
        } catch { /* skip duplicates */ }
      }
      showMsg('success', `已同步 ${synced} 个账号到后端`)
      localStorage.removeItem('netease_accounts')
      const accs = await fetchAccounts()
      setAccounts(accs)
    } catch (e: any) {
      showMsg('error', `同步失败: ${e.message}`)
    }
    setMigrating(false)
  }

  // ==================== Captcha Methods ====================
  const sendCaptcha = async (targetPhone?: string) => {
    const p = targetPhone || phone
    if (!p) { showMsg('error', '请输入手机号'); return }
    setLogging(true)
    try {
      const res = await callApi('/captcha/sent/v1', { phone: p, countrycode })
      if (res.data?.code === 200) {
        setCaptchaSent(true)
        showMsg('success', '验证码已发送')
        let countdown = 60
        setCaptchaCountdown(countdown)
        captchaTimerRef.current = window.setInterval(() => {
          countdown--
          setCaptchaCountdown(countdown)
          if (countdown <= 0 && captchaTimerRef.current) {
            clearInterval(captchaTimerRef.current)
            setCaptchaSent(false)
          }
        }, 1000)
      } else {
        showMsg('error', `发送失败: ${res.data?.message || '未知错误'}`)
      }
    } catch (e: any) {
      showMsg('error', `发送异常: ${e.message}`)
    }
    setLogging(false)
  }

  const verifyCaptcha = async () => {
    if (!phone || !captcha) { showMsg('error', '请输入手机号和验证码'); return }
    setLogging(true)
    try {
      const res = await callApi('/captcha/verify', { phone, captcha })
      if (res.data?.code === 200) {
        showMsg('success', '验证码校验通过')
      } else {
        showMsg('error', `校验失败: ${res.data?.message || '验证码错误'}`)
      }
    } catch (e: any) {
      showMsg('error', `校验异常: ${e.message}`)
    }
    setLogging(false)
  }

  // ==================== QR Code Login ====================
  const getQrKey = async () => {
    setLogging(true)
    try {
      const res = await callApi('/login/qr/key', { timestamp: Date.now() })
      if (res.data?.code === 200 && res.data?.data?.unikey) {
        const key = res.data.data.unikey
        setQrKey(key)
        showMsg('info', '二维码 Key 已获取')
        const createRes = await callApi('/login/qr/create', { key, qrimg: '1', timestamp: Date.now() })
        if (createRes.data?.code === 200 && createRes.data?.data?.qrimg) {
          setQrImg(createRes.data.data.qrimg)
          showMsg('info', '请使用网易云音乐 APP 扫描二维码')
          startQrPolling(key)
        }
      } else {
        showMsg('error', `获取 Key 失败: ${res.data?.message || '未知错误'}`)
      }
    } catch (e: any) {
      showMsg('error', `异常: ${e.message}`)
    }
    setLogging(false)
  }

  const startQrPolling = (key: string) => {
    if (qrTimerRef.current) clearInterval(qrTimerRef.current)
    qrTimerRef.current = window.setInterval(async () => {
      try {
        const res = await callApi('/login/qr/check', { key, timestamp: Date.now() })
        const code = res.data?.code
        const status = res.data?.message || ''
        if (code === 803) {
          setQrStatus('登录成功')
          if (res.data?.cookie) addAccountFromCookie(res.data.cookie)
          if (qrTimerRef.current) clearInterval(qrTimerRef.current)
        } else if (code === 800) {
          setQrStatus('二维码已过期，请重新获取')
          if (qrTimerRef.current) clearInterval(qrTimerRef.current)
        } else if (code === 801) {
          setQrStatus('等待扫码...')
        } else if (code === 802) {
          setQrStatus('已扫码，等待确认...')
        } else {
          setQrStatus(status)
        }
      } catch {
        setQrStatus('轮询异常')
      }
    }, 3000)
  }

  const stopQrPolling = () => {
    if (qrTimerRef.current) clearInterval(qrTimerRef.current)
    setQrKey('')
    setQrImg('')
    setQrStatus('')
  }

  // ==================== Anonymous Login ====================
  const guestLogin = async () => {
    setLogging(true)
    try {
      const res = await callApi('/register/anonimous', {})
      if (res.error) {
        showMsg('error', `游客登录失败: ${res.error}`)
        return
      }
      const data = res.data || {}
      if (data.code === 200 && data.cookie) {
        addAccountFromCookie(data.cookie, '游客账号')
        showMsg('success', '游客登录成功')
      } else if (data.code && data.code !== 200) {
        showMsg('error', `游客登录失败: ${data.msg || data.message || `错误码 ${data.code}`}`)
      } else {
        showMsg('error', `游客登录失败: ${data.msg || data.message || '响应格式异常'}`)
      }
    } catch (e: any) {
      showMsg('error', `异常: ${e?.message || '未知错误'}`)
    }
    setLogging(false)
  }

  // ==================== Phone/Email Login ====================
  const handlePhoneLogin = async (captchaCode?: string) => {
    if (!phone) { showMsg('error', '请输入手机号'); return }
    if (!password && !captchaCode) { showMsg('error', '请输入密码或验证码'); return }
    setLogging(true)
    const params: Record<string, any> = { phone, countrycode }
    if (captchaCode) {
      params.captcha = captchaCode
    } else {
      params.password = password
    }
    try {
      const res = await callApi('/login/cellphone', params)
      if (res.data?.code === 200 && res.data?.cookie) {
        addAccountFromCookie(res.data.cookie)
        showMsg('success', `登录成功: ${res.data.profile?.nickname || phone}`)
      } else {
        showMsg('error', `登录失败: ${res.data?.message || '请检查账号密码'}`)
      }
    } catch (e: any) {
      showMsg('error', `异常: ${e.message}`)
    }
    setLogging(false)
  }

  const handleEmailLogin = async () => {
    if (!email) { showMsg('error', '请输入邮箱'); return }
    if (!password) { showMsg('error', '请输入密码'); return }
    setLogging(true)
    try {
      const res = await callApi('/login', { email, password })
      if (res.data?.code === 200 && res.data?.cookie) {
        addAccountFromCookie(res.data.cookie)
        showMsg('success', `登录成功: ${res.data.profile?.nickname || email}`)
      } else {
        showMsg('error', `登录失败: ${res.data?.message || '请检查账号密码'}`)
      }
    } catch (e: any) {
      showMsg('error', `异常: ${e.message}`)
    }
    setLogging(false)
  }

  // ==================== Common Helpers ====================
  const addAccountFromCookie = async (c: string, overrideName?: string) => {
    const newAccount: Omit<Account, 'id'> = {
      name: overrideName || phone || email || '账号',
      phone: method !== 'email' && method !== 'guest' ? phone : undefined,
      email: method === 'email' ? email : undefined,
      cookie: c,
      loginTime: Date.now(),
      vipType: 0,
      status: 'unknown',
      nickname: '',
      avatar: '',
      uid: 0,
    }
    try {
      const saved = await addAccount(newAccount)
      setAccounts(prev => {
        if (prev.some(a => a.id === saved.id)) return prev
        return [...prev, { ...saved, cookie: c }]
      })
      setActiveAccountId(saved.id)
      localStorage.setItem(ACTIVE_KEY, saved.id)
      setCookie(c)
      setTimeout(() => checkAccountStatus({ ...saved, cookie: c }), 500)
    } catch (e: any) {
      showMsg('error', `保存账号失败: ${e.message}`)
    }
  }

  // ==================== Account Management ====================
  const checkAccountStatus = async (account: Account) => {
    setAccounts(prev => prev.map(a => a.id === account.id ? { ...a, status: 'checking' as const } : a))
    try {
      const res = await callApi('/login/status', { cookie: account.cookie })
      if (res.data?.data?.code === 200 && res.data?.data?.profile) {
        const profile = res.data.data.profile
        await updateAccount(account.id, {
          status: 'valid',
          nickname: profile.nickname || account.nickname,
          avatar: profile.avatarUrl || account.avatar,
          uid: profile.userId || account.uid,
          vipType: profile.vipType ?? account.vipType,
        })
        setAccounts(prev => prev.map(a => a.id === account.id ? { ...a, status: 'valid' as const, nickname: profile.nickname || a.nickname, avatar: profile.avatarUrl || a.avatar, uid: profile.userId, vipType: profile.vipType ?? a.vipType } : a))
      } else {
        await updateAccount(account.id, { status: 'expired' })
        setAccounts(prev => prev.map(a => a.id === account.id ? { ...a, status: 'expired' as const } : a))
      }
    } catch {
      await updateAccount(account.id, { status: 'expired' })
      setAccounts(prev => prev.map(a => a.id === account.id ? { ...a, status: 'expired' as const } : a))
    }
  }

  const checkAllAccounts = async () => {
    for (const acc of accounts) {
      await checkAccountStatus(acc)
      await new Promise(r => setTimeout(r, 400))
    }
  }

  const loadAccountDetail = async (acc: Account) => {
    setShowDetail(acc.id)
    setDetailData(null)
    const results: Record<string, any> = {}

    const apis = [
      { key: '登录状态', path: '/login/status' },
      { key: '账号信息', path: '/user/account' },
      { key: '用户等级', path: '/user/level' },
      { key: '订阅数', path: '/user/subcount' },
      { key: '绑定信息', path: '/user/binding' },
    ]

    for (const api of apis) {
      try {
        const res = await callApi(api.path, { cookie: acc.cookie })
        results[api.key] = res.data
      } catch (e: any) {
        results[api.key] = { error: e.message }
      }
    }
    setDetailData(results)
  }

  const refreshAccount = async (acc: Account) => {
    setLogging(true)
    try {
      const res = await callApi('/login/refresh', { cookie: acc.cookie })
      if (res.data?.code === 200 && res.data?.cookie) {
        await updateAccount(acc.id, { cookie: res.data.cookie, status: 'valid', loginTime: Date.now() })
        setAccounts(prev => prev.map(a => a.id === acc.id ? { ...a, cookie: res.data.cookie, status: 'valid' as const } : a))
        if (activeAccountId === acc.id) setCookie(res.data.cookie)
        showMsg('success', '刷新登录成功')
      } else {
        showMsg('error', `刷新失败: ${res.data?.message || '未知错误'}`)
      }
    } catch (e: any) {
      showMsg('error', `异常: ${e.message}`)
    }
    setLogging(false)
  }

  const logoutAccount = async (acc: Account) => {
    // 异步登出（不阻塞删除）
    callApi('/logout', { cookie: acc.cookie }).catch(() => {})
    try {
      await deleteAccount(acc.id)
    } catch { /* server delete failed, still remove from local */ }
    setAccounts(prev => prev.filter(a => a.id !== acc.id))
    if (activeAccountId === acc.id) {
      setActiveAccountId(null)
      setCookie('')
      localStorage.removeItem(ACTIVE_KEY)
    }
  }

  const switchAccount = (acc: Account) => {
    setActiveAccountId(acc.id)
    setCookie(acc.cookie)
    localStorage.setItem(ACTIVE_KEY, acc.id)
    showMsg('success', `已切换到: ${acc.nickname || acc.name}`)
  }

  const formatTime = (ts: number) => {
    const d = new Date(ts)
    return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  }

  const getStatusBadge = (status: Account['status']) => {
    const map: Record<string, { bg: string; label: string }> = {
      valid: { bg: '#52c41a', label: '正常' },
      expired: { bg: '#ff4d4f', label: '失效' },
      checking: { bg: '#faad14', label: '检查中' },
      unknown: { bg: '#d9d9d9', label: '未知' },
    }
    const s = map[status]
    return <span style={{ fontSize: 9, padding: '1px 4px', background: s.bg, color: '#fff', borderRadius: 3 }}>{s.label}</span>
  }

  const methods: { key: LoginMethod; label: string; icon: string }[] = [
    { key: 'captcha', label: '短信验证', icon: '📱' },
    { key: 'phone', label: '密码登录', icon: '🔑' },
    { key: 'email', label: '邮箱登录', icon: '📧' },
    { key: 'qrcode', label: '扫码登录', icon: '📷' },
    { key: 'guest', label: '游客登录', icon: '👤' },
  ]

  return (
    <div className="player-page">
      <header className="player-header">
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>🔐 账号管理</h1>
        <p className="text-muted mb-0" style={{ fontSize: 12 }}>5 种登录方式 · 23 个认证接口 · 多账号管理</p>
      </header>

      {loginResult && (
        <div
          className={`player-card`}
          style={{
            borderColor: loginResult.type === 'success' ? '#52c41a' : loginResult.type === 'error' ? '#ff4d4f' : '#1890ff',
            background: loginResult.type === 'success' ? '#f6ffed' : loginResult.type === 'error' ? '#fff2f0' : '#e6f7ff',
          }}
          role="alert"
          aria-live="polite"
        >
          <span style={{ fontSize: 13 }}>{loginResult.text}</span>
        </div>
      )}

      {/* Login Method Selector */}
      <section className="player-card" aria-label="登录方式">
        <label className="param-label">选择登录方式</label>
        <div className="mode-grid" role="radiogroup" aria-label="登录方式">
          {methods.map(m => (
            <div
              key={m.key}
              className={`mode-card ${method === m.key ? 'active' : ''}`}
              onClick={() => { setMethod(m.key); stopQrPolling(); setLoginResult(null) }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { setMethod(m.key); stopQrPolling(); setLoginResult(null) } }}
              role="radio"
              aria-checked={method === m.key}
              tabIndex={method === m.key ? 0 : -1}
            >
              <div className="mode-icon" aria-hidden="true">{m.icon}</div>
              <div className="mode-name">{m.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Captcha Login */}
      {method === 'captcha' && (
        <section className="player-card" aria-label="短信验证码登录">
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>短信验证码登录</h3>
          <div className="param-group">
            <label htmlFor="captcha-phone" className="param-label">手机号</label>
            <div className="d-flex gap-2">
              <input
                id="captcha-phone-country"
                type="text"
                className="form-control param-input"
                style={{ width: 60, flexShrink: 0 }}
                placeholder="86"
                value={countrycode}
                onChange={(e) => setCountrycode(e.target.value)}
              />
              <input
                id="captcha-phone"
                type="tel"
                className="form-control param-input"
                placeholder="请输入手机号"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </div>
          <div className="param-group">
            <label htmlFor="captcha-code" className="param-label">验证码</label>
            <div className="d-flex gap-2">
              <input
                id="captcha-code"
                type="text"
                className="form-control param-input"
                placeholder="输入 6 位验证码"
                value={captcha}
                onChange={(e) => setCaptcha(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && captcha) verifyCaptcha() }}
                maxLength={6}
              />
              <button
                className="btn-call"
                onClick={() => sendCaptcha()}
                disabled={logging || captchaSent}
                style={{ whiteSpace: 'nowrap', padding: '8px 16px', fontSize: 13 }}
              >
                {captchaCountdown > 0 ? `${captchaCountdown}s` : captchaSent ? '已发送' : '获取验证码'}
              </button>
            </div>
          </div>
          <div className="d-flex gap-2">
            <button className="btn-call flex-fill" onClick={verifyCaptcha} disabled={logging || !captcha || !phone}>
              {logging ? '校验中...' : '校验验证码'}
            </button>
            <button className="btn-call flex-fill" onClick={() => handlePhoneLogin(captcha)} disabled={logging || !captcha || !phone}>
              {logging ? '登录中...' : '验证码登录'}
            </button>
          </div>
        </section>
      )}

      {/* Phone Password Login */}
      {method === 'phone' && (
        <section className="player-card" aria-label="手机号密码登录">
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>手机号 + 密码登录</h3>
          <div className="param-group">
            <label htmlFor="phone-login-phone" className="param-label">手机号</label>
            <input
              id="phone-login-phone"
              type="tel"
              className="form-control param-input"
              placeholder="请输入手机号"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div className="param-group">
            <label htmlFor="phone-login-pwd" className="param-label">密码</label>
            <input
              id="phone-login-pwd"
              type="password"
              className="form-control param-input"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handlePhoneLogin() }}
            />
          </div>
          <button className="btn-call w-100" onClick={() => handlePhoneLogin()} disabled={logging}>
            {logging ? '登录中...' : '登录'}
          </button>
        </section>
      )}

      {/* Email Login */}
      {method === 'email' && (
        <section className="player-card" aria-label="邮箱登录">
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>邮箱 + 密码登录</h3>
          <div className="param-group">
            <label htmlFor="email-login-email" className="param-label">163 邮箱</label>
            <input
              id="email-login-email"
              type="email"
              className="form-control param-input"
              placeholder="example@163.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="param-group">
            <label htmlFor="email-login-pwd" className="param-label">密码</label>
            <input
              id="email-login-pwd"
              type="password"
              className="form-control param-input"
              placeholder="请输入密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleEmailLogin() }}
            />
          </div>
          <button className="btn-call w-100" onClick={handleEmailLogin} disabled={logging}>
            {logging ? '登录中...' : '登录'}
          </button>
        </section>
      )}

      {/* QR Code Login */}
      {method === 'qrcode' && (
        <section className="player-card" aria-label="扫码登录">
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>扫码登录</h3>
          <p style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
            使用网易云音乐 APP 扫描下方二维码登录
          </p>
          <div className="d-flex gap-2 mb-3">
            <button className="btn-call" onClick={getQrKey} disabled={logging}>
              {logging ? '生成中...' : qrKey ? '重新生成' : '获取二维码'}
            </button>
            {qrKey && (
              <button className="btn btn-sm btn-outline-secondary" onClick={stopQrPolling}>
                停止轮询
              </button>
            )}
          </div>
          {qrImg && (
            <div style={{ textAlign: 'center', margin: '12px 0' }}>
              <img src={qrImg} alt="登录二维码" style={{ maxWidth: 200, borderRadius: 8, border: '1px solid #eee' }} />
            </div>
          )}
          {qrStatus && (
            <div style={{ textAlign: 'center', fontSize: 13, color: '#666', marginTop: 8 }}>
              {qrStatus}
            </div>
          )}
          {!qrKey && !qrImg && (
            <div className="empty-state" style={{ padding: 20 }}>
              <div style={{ fontSize: 40, marginBottom: 8 }}>📷</div>
              <p style={{ fontSize: 12, color: '#999' }}>点击「获取二维码」开始扫码登录</p>
            </div>
          )}
        </section>
      )}

      {/* Guest Login */}
      {method === 'guest' && (
        <section className="player-card" aria-label="游客登录">
          <h3 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>游客登录</h3>
          <p style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
            无需注册，直接获取游客 cookie，可调用大部分公开接口。
            部分需要登录的接口可能受限。
          </p>
          <button className="btn-call w-100" onClick={guestLogin} disabled={logging}>
            {logging ? '登录中...' : '一键游客登录'}
          </button>
        </section>
      )}

      {/* Account List */}
      <section className="player-card" aria-label="已保存账号">
        <div className="d-flex align-items-center justify-content-between mb-2">
          <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
            已保存账号 ({accounts.length})
          </h2>
          <div className="d-flex gap-1">
            <button className="btn btn-sm btn-outline-success" onClick={migrateLocalAccounts} disabled={migrating}>
              {migrating ? '同步中...' : '⬆ 同步到后端'}
            </button>
            {accounts.length > 0 && (
              <button className="btn btn-sm btn-outline-primary" onClick={checkAllAccounts}>
                全部检查
              </button>
            )}
          </div>
        </div>

        {accounts.length === 0 ? (
          <div className="empty-state" style={{ padding: 20 }}>
            <div className="empty-icon" aria-hidden="true">👤</div>
            <p style={{ fontSize: 12 }}>还没有添加账号，请在上方登录</p>
          </div>
        ) : (
          <div className="artist-list" role="list" aria-label="账号列表">
            {accounts.map(acc => (
              <div
                key={acc.id}
                className={`artist-item ${activeAccountId === acc.id ? 'selected' : ''}`}
                role="listitem"
              >
                <div className="artist-avatar" aria-hidden="true">
                  {acc.avatar ? (
                    <img src={acc.avatar} alt="" style={{ width: 36, height: 36, borderRadius: '50%' }} />
                  ) : '🎵'}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="artist-name" style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                    {acc.nickname || acc.name}
                    {acc.vipType > 0 && (
                      <span style={{ fontSize: 9, padding: '1px 4px', background: '#ff4d4f', color: '#fff', borderRadius: 3 }}>VIP</span>
                    )}
                     {acc.uid != null && acc.uid > 0 && (
                       <span style={{ fontSize: 9, padding: '1px 4px', background: '#722ed1', color: '#fff', borderRadius: 3 }}>UID:{acc.uid}</span>
                     )}
                    {getStatusBadge(acc.status)}
                    {activeAccountId === acc.id && (
                      <span style={{ fontSize: 9, padding: '1px 4px', background: '#1890ff', color: '#fff', borderRadius: 3 }}>当前</span>
                    )}
                  </div>
                  <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>
                    {acc.phone || acc.email || '游客'} · {formatTime(acc.loginTime)}
                  </div>
                </div>
                <div className="d-flex gap-1 flex-wrap" style={{ justifyContent: 'flex-end' }}>
                  {activeAccountId !== acc.id && (
                    <button
                      className="btn btn-sm btn-outline-primary"
                      style={{ fontSize: 10, padding: '2px 6px' }}
                      onClick={() => switchAccount(acc)}
                    >
                      切换
                    </button>
                  )}
                  <button
                    className="btn btn-sm btn-outline-info"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => checkAccountStatus(acc)}
                    disabled={acc.status === 'checking'}
                  >
                    检查
                  </button>
                  <button
                    className="btn btn-sm btn-outline-secondary"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => refreshAccount(acc)}
                    disabled={logging}
                  >
                    刷新
                  </button>
                  <button
                    className="btn btn-sm btn-outline-warning"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => loadAccountDetail(acc)}
                  >
                    详情
                  </button>
                  <button
                    className="btn btn-sm btn-outline-danger"
                    style={{ fontSize: 10, padding: '2px 6px' }}
                    onClick={() => logoutAccount(acc)}
                    aria-label={`删除账号 ${acc.nickname || acc.name}`}
                  >
                    删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Account Detail Modal */}
      {showDetail && (
        <div className="modal-overlay" onClick={() => { setShowDetail(null); setDetailData(null) }}>
          <div className="modal-content" onClick={e => e.stopPropagation()} role="dialog" aria-label="账号详情" style={{ maxWidth: 480 }}>
            <div className="d-flex align-items-center justify-content-between mb-3">
              <h5 style={{ margin: 0, fontSize: 15 }}>账号详情</h5>
              <button className="btn btn-sm btn-link" onClick={() => { setShowDetail(null); setDetailData(null) }}>
                关闭
              </button>
            </div>
            {!detailData ? (
              <div style={{ textAlign: 'center', padding: 20 }}>
                <div className="spinner-border text-primary" role="status" style={{ width: 24, height: 24 }}>
                  <span className="visually-hidden">加载中...</span>
                </div>
                <p style={{ fontSize: 12, color: '#666', marginTop: 8 }}>正在调用 5 个认证接口...</p>
              </div>
            ) : (
              <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
                {Object.entries(detailData).map(([key, val]) => (
                  <div key={key} style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: '#333', marginBottom: 4 }}>{key}</div>
                    <pre style={{
                      background: '#f8f9fa',
                      borderRadius: 8,
                      padding: 10,
                      fontSize: 11,
                      margin: 0,
                      whiteSpace: 'pre-wrap',
                      wordBreak: 'break-all',
                      maxHeight: 150,
                      overflow: 'auto',
                    }}>
                      {JSON.stringify(val, null, 2)}
                    </pre>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Current Cookie */}
      {cookie && (
        <section className="player-card" aria-label="当前 Cookie">
          <h2 className="param-label" style={{ fontSize: 14 }}>当前 Cookie</h2>
          <div style={{ background: '#f8f9fa', borderRadius: 8, padding: 10, wordBreak: 'break-all', fontSize: 11, color: '#666', maxHeight: 80, overflow: 'auto' }}>
            {cookie}
          </div>
        </section>
      )}

      <style>{`
        .modal-overlay {
          position: fixed; top: 0; left: 0; right: 0; bottom: 0;
          background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center;
          z-index: 9999;
        }
        .modal-content {
          background: #fff; border-radius: 12px; padding: 24px; width: 92%; max-width: 480px;
          box-shadow: 0 8px 32px rgba(0,0,0,0.2);
        }
      `}</style>
    </div>
  )
}
