import { useState, useCallback, useRef } from 'react'
import { callApi } from '../api/client'

interface Account {
  id: string
  name: string
  phone?: string
  email?: string
  password?: string
  cookie: string
  avatar?: string
  nickname?: string
  loginTime: number
  vipType: number
  status: 'unknown' | 'valid' | 'expired' | 'checking'
  uid?: number
}

interface TaskResult {
  accountId: string
  accountName: string
  taskType: string
  taskName: string
  status: 'success' | 'error' | 'skip'
  message: string
  timestamp: number
}

interface TaskDef {
  id: string
  name: string
  description: string
  icon: string
  category: 'basic' | 'musician' | 'vip' | 'yunbei' | 'scrobble'
  enabled: boolean
  accounts: string[]
  risk: 'low' | 'medium' | 'high'
  songIds?: number[]
  playTime?: number
}

interface ScrobbleSong {
  id: number
  name: string
  artists: { id: number; name: string }[]
  duration: number
}

const STORAGE_KEY = 'netease_accounts'

const DEFAULT_TASKS: TaskDef[] = [
  { id: 'daily_signin', name: '每日签到', description: '每日签到获取经验值', icon: '📅', category: 'basic', enabled: true, accounts: [], risk: 'low' },
  { id: 'musician_sign', name: '音乐人签到', description: '音乐人专属每日签到', icon: '🎸', category: 'musician', enabled: true, accounts: [], risk: 'low' },
  { id: 'musician_cloudbean', name: '领取云豆', description: '领取音乐人云豆奖励', icon: '🫘', category: 'musician', enabled: true, accounts: [], risk: 'low' },
  { id: 'musician_tasks', name: '音乐人任务', description: '完成音乐人每日任务', icon: '📋', category: 'musician', enabled: true, accounts: [], risk: 'medium' },
  { id: 'musician_vip_tasks', name: '音乐人VIP任务', description: '完成音乐人VIP专属任务', icon: '👑', category: 'musician', enabled: true, accounts: [], risk: 'medium' },
  { id: 'vip_sign', name: 'VIP签到', description: 'VIP每日签到获取成长值', icon: '💎', category: 'vip', enabled: true, accounts: [], risk: 'low' },
  { id: 'vip_tasks', name: 'VIP任务', description: '完成VIP每日任务', icon: '🎯', category: 'vip', enabled: true, accounts: [], risk: 'medium' },
  { id: 'yunbei_sign', name: '云贝签到', description: '云贝每日签到', icon: '💰', category: 'yunbei', enabled: true, accounts: [], risk: 'low' },
  { id: 'yunbei_tasks', name: '云贝任务', description: '完成云贝推歌等任务', icon: '📋', category: 'yunbei', enabled: true, accounts: [], risk: 'medium' },
  { id: 'yunbei_rcmd_song', name: '云贝推歌', description: '推荐歌曲获取云贝', icon: '🎵', category: 'yunbei', enabled: true, accounts: [], risk: 'medium' },
  { id: 'scrobble', name: '听歌打卡', description: '模拟听歌并打卡记录', icon: '🎧', category: 'scrobble', enabled: true, accounts: [], risk: 'medium', songIds: [], playTime: 180 },
]

const CATEGORY_NAMES: Record<string, string> = {
  basic: '基础任务',
  musician: '音乐人任务',
  vip: 'VIP任务',
  yunbei: '云贝任务',
  scrobble: '听歌打卡',
}

const CATEGORY_COLORS: Record<string, string> = {
  basic: '#52c41a',
  musician: '#722ed1',
  vip: '#eb2f96',
  yunbei: '#fa8c16',
  scroble: '#13c2c2',
  scrobble: '#13c2c2',
}

// Security utilities
const SecurityUtils = {
  // Random jitter to avoid pattern detection
  jitter: (baseMs: number, percent: number = 30): number => {
    const jitterAmount = baseMs * (percent / 100)
    return baseMs + (Math.random() * 2 - 1) * jitterAmount
  },

  // Progressive backoff
  backoff: (attempt: number, baseMs: number = 1000): number => {
    return Math.min(baseMs * Math.pow(2, attempt) + Math.random() * 500, 30000)
  },

  // Validate session before task
  validateSession: async (cookie: string): Promise<boolean> => {
    try {
      const res = await callApi('/login/status', { cookie })
      return res.data?.data?.code === 200 && res.data?.data?.profile
    } catch {
      return false
    }
  },

  // Secure cookie storage (obfuscation)
  obfuscate: (str: string): string => {
    return btoa(encodeURIComponent(str).split('').map((c, i) =>
      String.fromCharCode(c.charCodeAt(0) ^ ((i % 7) + 1))
    ).join(''))
  },

  deobfuscate: (str: string): string => {
    try {
      return decodeURIComponent(atob(str).split('').map((c, i) =>
        String.fromCharCode(c.charCodeAt(0) ^ ((i % 7) + 1))
      ).join(''))
    } catch {
      return str
    }
  },

  // Request fingerprint randomization
  generateFingerprint: (): string => {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 15)}`
  }
}

export default function TasksPage() {
  const [accounts] = useState<Account[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    } catch { return [] }
  })
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState<TaskResult[]>([])
  const [progress, setProgress] = useState({ current: 0, total: 0 })
  const [taskDefs, setTaskDefs] = useState<TaskDef[]>(DEFAULT_TASKS)
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [delayMs, setDelayMs] = useState(1500)
  const [concurrency, setConcurrency] = useState(1)
  const [safeMode, setSafeMode] = useState(true)
  const [validateSession, setValidateSession] = useState(true)
  const [useJitter, setUseJitter] = useState(true)
  const [maxRetries, setMaxRetries] = useState(2)
  const [stopOnError, setStopOnError] = useState(false)
  const [scrobbleSongs, setScrobbleSongs] = useState<ScrobbleSong[]>([])
  const [scrobbleSearch, setScrobbleSearch] = useState('')
  const [scrobbleResults, setScrobbleResults] = useState<ScrobbleSong[]>([])
  const [scrobbleSearching, setScrobbleSearching] = useState(false)
  const [scrobblePlayTime, setScrobblePlayTime] = useState(180)
  const [showScrobblePanel, setShowScrobblePanel] = useState(false)
  const stopRef = useRef(false)
  const consecutiveErrors = useRef(0)

  const updateTaskDef = (id: string, updates: Partial<TaskDef>) => {
    setTaskDefs(prev => prev.map(t => t.id === id ? { ...t, ...updates } : t))
  }

  const toggleAccountSelection = (id: string) => {
    setSelectedAccounts(prev =>
      prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
    )
  }

  const selectAllAccounts = () => {
    setSelectedAccounts(prev =>
      prev.length === accounts.length ? [] : accounts.map(a => a.id)
    )
  }

  const selectCategory = (category: string, enabled: boolean) => {
    setTaskDefs(prev => prev.map(t =>
      t.category === category ? { ...t, enabled } : t
    ))
  }

  // Secure API call with all safety measures
  const secureCallApi = async (path: string, params: Record<string, any>, cookie: string, attempt: number = 0): Promise<any> => {
    try {
      const result = await callApi(path, { ...params, cookie })
      consecutiveErrors.current = 0
      return result
    } catch (error: any) {
      if (attempt < maxRetries) {
        const backoffTime = SecurityUtils.backoff(attempt, 1000)
        await new Promise(r => setTimeout(r, backoffTime))
        return secureCallApi(path, params, cookie, attempt + 1)
      }
      consecutiveErrors.current++
      throw error
    }
  }

  // Execute single task with full security
  const executeTask = async (account: Account, taskDef: TaskDef): Promise<TaskResult> => {
    const accountName = account.nickname || account.phone || account.email || '未知'

    // Session validation
    if (validateSession) {
      const isValid = await SecurityUtils.validateSession(account.cookie)
      if (!isValid) {
        return {
          accountId: account.id,
          accountName,
          taskType: taskDef.id,
          taskName: taskDef.name,
          status: 'error',
          message: '会话已失效，请重新登录',
          timestamp: Date.now(),
        }
      }
    }

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        let res: any

        switch (taskDef.id) {
          case 'daily_signin':
            res = await secureCallApi('/daily_signin', { type: 1 }, account.cookie)
            if (res.data?.code === 200) {
              return okResult(account, taskDef, `签到成功，获得 ${res.data?.point || 0} 点经验`)
            }
            if (res.data?.code === -2) return skipResult(account, taskDef, '今日已签到')
            throw new Error(res.data?.msg || res.data?.message || '签到失败')

          case 'musician_sign':
            res = await secureCallApi('/musician/sign', {}, account.cookie)
            if (res.data?.code === 200) {
              return okResult(account, taskDef, '音乐人签到成功')
            }
            if (res.data?.code === -2 || res.data?.msg?.includes('已签到')) {
              return skipResult(account, taskDef, '今日已签到')
            }
            throw new Error(res.data?.msg || res.data?.message || '签到失败')

          case 'musician_cloudbean':
            res = await secureCallApi('/musician/cloudbean/obtain', {}, account.cookie)
            if (res.data?.code === 200) {
              return okResult(account, taskDef, `领取云豆成功，获得 ${res.data?.data?.cloudBean || 0} 云豆`)
            }
            if (res.data?.code === -2 || res.data?.msg?.includes('已领取')) {
              return skipResult(account, taskDef, '今日已领取')
            }
            throw new Error(res.data?.msg || res.data?.message || '领取失败')

          case 'musician_tasks':
            res = await secureCallApi('/musician/tasks', {}, account.cookie)
            if (res.data?.code === 200) {
              const tasks = res.data?.data?.tasks || res.data?.data || []
              if (Array.isArray(tasks) && tasks.length > 0) {
                let done = 0
                for (const t of tasks) {
                  if (stopRef.current) break
                  try {
                    await secureCallApi('/musician/task/finish', {
                      taskId: t.taskId || t.id,
                      period: t.period || 1,
                    }, account.cookie)
                    done++
                    await sleep(SecurityUtils.jitter(500, 20))
                  } catch { /* continue */ }
                }
                return okResult(account, taskDef, `完成 ${done}/${tasks.length} 个任务`)
              }
              return skipResult(account, taskDef, '没有待完成的任务')
            }
            throw new Error(res.data?.msg || res.data?.message || '获取任务失败')

          case 'musician_vip_tasks':
            res = await secureCallApi('/musician/vip/tasks', {}, account.cookie)
            if (res.data?.code === 200) {
              const tasks = res.data?.data?.tasks || res.data?.data || []
              if (Array.isArray(tasks) && tasks.length > 0) {
                let done = 0
                for (const t of tasks) {
                  if (stopRef.current) break
                  try {
                    await secureCallApi('/musician/vip/task/finish', {
                      taskId: t.taskId || t.id,
                      period: t.period || 1,
                    }, account.cookie)
                    done++
                    await sleep(SecurityUtils.jitter(500, 20))
                  } catch { /* continue */ }
                }
                return okResult(account, taskDef, `完成 ${done}/${tasks.length} 个VIP任务`)
              }
              return skipResult(account, taskDef, '没有待完成的VIP任务')
            }
            throw new Error(res.data?.msg || res.data?.message || '获取VIP任务失败')

          case 'vip_sign':
            res = await secureCallApi('/vip/sign', {}, account.cookie)
            if (res.data?.code === 200) {
              return okResult(account, taskDef, `VIP签到成功，获得 ${res.data?.data?.growthValue || 0} 成长值`)
            }
            if (res.data?.code === -2 || res.data?.msg?.includes('已签到')) {
              return skipResult(account, taskDef, '今日已签到')
            }
            throw new Error(res.data?.msg || res.data?.message || 'VIP签到失败')

          case 'vip_tasks':
            res = await secureCallApi('/vip/tasks', {}, account.cookie)
            if (res.data?.code === 200) {
              const tasks = res.data?.data?.tasks || res.data?.data || []
              if (Array.isArray(tasks) && tasks.length > 0) {
                let done = 0
                for (const t of tasks) {
                  if (stopRef.current) break
                  try {
                    await secureCallApi('/vip/task/finish', {
                      taskId: t.taskId || t.id,
                      period: t.period || 1,
                    }, account.cookie)
                    done++
                    await sleep(SecurityUtils.jitter(500, 20))
                  } catch { /* continue */ }
                }
                return okResult(account, taskDef, `完成 ${done}/${tasks.length} 个VIP任务`)
              }
              return skipResult(account, taskDef, '没有待完成的VIP任务')
            }
            throw new Error(res.data?.msg || res.data?.message || '获取VIP任务失败')

          case 'yunbei_sign':
            res = await secureCallApi('/yunbei/sign', {}, account.cookie)
            if (res.data?.code === 200) {
              return okResult(account, taskDef, `云贝签到成功，获得 ${res.data?.point || 0} 云贝`)
            }
            if (res.data?.code === -2 || res.data?.msg?.includes('已签到')) {
              return skipResult(account, taskDef, '今日已签到')
            }
            throw new Error(res.data?.msg || res.data?.message || '云贝签到失败')

          case 'yunbei_tasks':
            res = await secureCallApi('/yunbei/tasks/todo', {}, account.cookie)
            if (res.data?.code === 200) {
              const tasks = res.data?.data || []
              if (Array.isArray(tasks) && tasks.length > 0) {
                let done = 0
                for (const t of tasks) {
                  if (stopRef.current) break
                  try {
                    await secureCallApi('/yunbei/task/finish', {
                      userTaskId: t.userTaskId,
                    }, account.cookie)
                    done++
                    await sleep(SecurityUtils.jitter(500, 20))
                  } catch { /* continue */ }
                }
                return okResult(account, taskDef, `完成 ${done}/${tasks.length} 个云贝任务`)
              }
              return skipResult(account, taskDef, '没有待完成的云贝任务')
            }
            throw new Error(res.data?.msg || res.data?.message || '获取云贝任务失败')

          case 'yunbei_rcmd_song':
            const rcmdRes = await secureCallApi('/yunbei/rcmd/song', {}, account.cookie)
            if (rcmdRes.data?.code === 200 && rcmdRes.data?.data?.songId) {
              const songId = rcmdRes.data.data.songId
              const finishRes = await secureCallApi('/yunbei/task/finish', {
                userTaskId: rcmdRes.data.data.userTaskId,
              }, account.cookie)
              if (finishRes.data?.code === 200) {
                return okResult(account, taskDef, `推歌成功: ${rcmdRes.data.data.songName || songId}`)
              }
              throw new Error(finishRes.data?.msg || '完成推歌失败')
            }
            if (rcmdRes.data?.code === -2) {
              return skipResult(account, taskDef, '今日已推歌')
            }
            throw new Error(rcmdRes.data?.msg || rcmdRes.data?.message || '获取推歌任务失败')

          case 'scrobble':
            const songIds = taskDef.songIds || []
            const playTime = taskDef.playTime || 180
            if (songIds.length === 0) {
              return skipResult(account, taskDef, '未选择歌曲')
            }
            let scrobbled = 0
            for (const songId of songIds) {
              if (stopRef.current) break
              try {
                const scrobbleRes = await secureCallApi('/scrobble/v1', {
                  id: songId,
                  sourceid: songId,
                  time: playTime,
                }, account.cookie)
                if (scrobbleRes.data?.code === 200) {
                  scrobbled++
                }
                await sleep(SecurityUtils.jitter(500, 30))
              } catch { /* continue */ }
            }
            if (scrobbled > 0) {
              return okResult(account, taskDef, `打卡 ${scrobbled}/${songIds.length} 首歌曲`)
            }
            throw new Error('所有歌曲打卡失败')

          default:
            throw new Error(`未知任务类型: ${taskDef.id}`)
        }
      } catch (error: any) {
        if (attempt === maxRetries) {
          return {
            accountId: account.id,
            accountName,
            taskType: taskDef.id,
            taskName: taskDef.name,
            status: 'error',
            message: error.message || '请求失败',
            timestamp: Date.now(),
          }
        }
        // Progressive backoff between retries
        await sleep(SecurityUtils.backoff(attempt, 1000))
      }
    }

    return {
      accountId: account.id,
      accountName,
      taskType: taskDef.id,
      taskName: taskDef.name,
      status: 'error',
      message: '未知错误',
      timestamp: Date.now(),
    }
  }

  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

  const okResult = (account: Account, taskDef: TaskDef, message: string): TaskResult => ({
    accountId: account.id,
    accountName: account.nickname || account.phone || account.email || '未知',
    taskType: taskDef.id,
    taskName: taskDef.name,
    status: 'success',
    message,
    timestamp: Date.now(),
  })

  const skipResult = (account: Account, taskDef: TaskDef, message: string): TaskResult => ({
    accountId: account.id,
    accountName: account.nickname || account.phone || account.email || '未知',
    taskType: taskDef.id,
    taskName: taskDef.name,
    status: 'skip',
    message,
    timestamp: Date.now(),
  })

  // Search songs for scrobble
  const searchScrobbleSongs = async () => {
    if (!scrobbleSearch.trim()) return
    setScrobbleSearching(true)
    setScrobbleResults([])
    try {
      const res = await callApi('/search', { keywords: scrobbleSearch, type: 1, limit: 20 })
      if (res.data?.result?.songs) {
        const songs: ScrobbleSong[] = res.data.result.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          duration: s.duration || s.dt || 240000,
        }))
        setScrobbleResults(songs)
      }
    } finally {
      setScrobbleSearching(false)
    }
  }

  const addScrobbleSong = (song: ScrobbleSong) => {
    setScrobbleSongs(prev => {
      if (prev.some(s => s.id === song.id)) return prev
      return [...prev, song]
    })
    setScrobbleResults([])
    setScrobbleSearch('')
  }

  const removeScrobbleSong = (id: number) => {
    setScrobbleSongs(prev => prev.filter(s => s.id !== id))
  }

  // Sync scrobble config to taskDefs
  const syncScrobbleConfig = useCallback(() => {
    setTaskDefs(prev => prev.map(t =>
      t.id === 'scrobble' ? { ...t, songIds: scrobbleSongs.map(s => s.id), playTime: scrobblePlayTime } : t
    ))
  }, [scrobbleSongs, scrobblePlayTime])

  // Run all enabled tasks with maximum safety
  const runAllTasks = useCallback(async () => {
    // Sync scrobble config before running
    syncScrobbleConfig()

    const enabledTasks = taskDefs.filter(t => t.enabled)
    const selectedAccs = accounts.filter(a => selectedAccounts.includes(a.id))

    if (enabledTasks.length === 0 || selectedAccs.length === 0) return

    stopRef.current = false
    consecutiveErrors.current = 0
    setRunning(true)
    setResults([])

    const totalTasks = enabledTasks.length * selectedAccs.length
    let current = 0
    const allResults: TaskResult[] = []

    // Sort tasks by risk level (low risk first)
    const sortedTasks = [...enabledTasks].sort((a, b) => {
      const riskOrder = { low: 0, medium: 1, high: 2 }
      return riskOrder[a.risk] - riskOrder[b.risk]
    })

    const queue: { task: TaskDef; account: Account }[] = []
    for (const task of sortedTasks) {
      for (const account of selectedAccs) {
        queue.push({ task, account })
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0 && !stopRef.current) {
        const item = queue.shift()
        if (!item) break

        // Safe mode: extra delay for high-risk tasks
        if (safeMode && item.task.risk !== 'low') {
          await sleep(SecurityUtils.jitter(2000, 40))
        }

        current++
        setProgress({ current, total: totalTasks })

        const result = await executeTask(item.account, item.task)
        allResults.push(result)
        setResults([...allResults])

        // Stop on too many consecutive errors
        if (stopOnError && consecutiveErrors.current >= 3) {
          stopRef.current = true
          break
        }

        // Delay between tasks with optional jitter
        if (!stopRef.current && queue.length > 0) {
          const delay = useJitter ? SecurityUtils.jitter(delayMs) : delayMs
          await sleep(delay)
        }
      }
    })

    await Promise.all(workers)

    setRunning(false)
    setProgress({ current: 0, total: 0 })
  }, [taskDefs, accounts, selectedAccounts, delayMs, concurrency, safeMode, validateSession, useJitter, maxRetries, stopOnError])

  const stopAll = () => {
    stopRef.current = true
    setRunning(false)
  }

  const clearResults = () => setResults([])

  const formatTime = (ts: number) => new Date(ts).toLocaleTimeString()

  const successCount = results.filter(r => r.status === 'success').length
  const errorCount = results.filter(r => r.status === 'error').length
  const skipCount = results.filter(r => r.status === 'skip').length

  const enabledTaskCount = taskDefs.filter(t => t.enabled).length
  const totalTasks = enabledTaskCount * selectedAccounts.length

  const taskCategories = taskDefs.reduce((acc, t) => {
    if (!acc[t.category]) acc[t.category] = []
    acc[t.category].push(t)
    return acc
  }, {} as Record<string, TaskDef[]>)

  return (
    <div className="tasks-page">
      <h2 className="mb-2">
        <span aria-hidden="true">🎯</span> 自动任务签到
        {safeMode && <span className="badge bg-info ms-2" style={{ fontSize: 10 }}>安全模式</span>}
      </h2>
      <p className="text-muted mb-3" style={{ fontSize: 12 }}>
        安全执行 · 会话验证 · 随机抖动 · 渐进退避 · 风险分级
      </p>

      <div className="row g-3">
        {/* Account Selection */}
        <div className="col-12 col-lg-3">
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center py-2">
              <h6 className="mb-0" style={{ fontSize: 13 }}>
                <span aria-hidden="true">👥</span> 账号 ({selectedAccounts.length}/{accounts.length})
              </h6>
              <button className="btn btn-sm btn-outline-secondary py-0" style={{ fontSize: 11 }} onClick={selectAllAccounts}>
                {selectedAccounts.length === accounts.length ? '取消' : '全选'}
              </button>
            </div>
            <div className="card-body p-2">
              {accounts.length === 0 ? (
                <div className="alert alert-warning m-1 py-1" style={{ fontSize: 11 }}>
                  请先到「账号管理」添加账号
                </div>
              ) : (
                <div className="account-select-list">
                  {accounts.map(acc => (
                    <div
                      key={acc.id}
                      className={`account-select-item ${selectedAccounts.includes(acc.id) ? 'selected' : ''}`}
                      onClick={() => toggleAccountSelection(acc.id)}
                      role="checkbox"
                      aria-checked={selectedAccounts.includes(acc.id)}
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggleAccountSelection(acc.id) }}
                    >
                      <input
                        type="checkbox"
                        checked={selectedAccounts.includes(acc.id)}
                        onChange={() => toggleAccountSelection(acc.id)}
                        className="me-2"
                      />
                      <div className="d-flex flex-column">
                        <span className="account-select-name" style={{ fontSize: 12 }}>
                          {acc.nickname || acc.name}
                          {acc.vipType > 0 && <span className="badge bg-warning ms-1 py-0" style={{ fontSize: 8 }}>VIP</span>}
                          {acc.status === 'expired' && <span className="badge bg-danger ms-1 py-0" style={{ fontSize: 8 }}>失效</span>}
                        </span>
                        <span className="account-select-id text-muted" style={{ fontSize: 10 }}>
                          {acc.phone || acc.email}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Scrobble Song Selection */}
        <div className="col-12">
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center py-2">
              <h6 className="mb-0" style={{ fontSize: 13 }}>
                <span aria-hidden="true">🎧</span> 听歌打卡 - 选择歌曲 ({scrobbleSongs.length} 首)
              </h6>
              <button
                className="btn btn-sm btn-outline-info py-0"
                style={{ fontSize: 11 }}
                onClick={() => setShowScrobblePanel(!showScrobblePanel)}
              >
                {showScrobblePanel ? '收起' : '展开'}
              </button>
            </div>
            {showScrobblePanel && (
              <div className="card-body p-2">
                <div className="row g-2">
                  <div className="col-12 col-md-6">
                    <div className="input-group input-group-sm">
                      <input
                        type="text"
                        className="form-control"
                        placeholder="搜索歌曲名、歌手..."
                        value={scrobbleSearch}
                        onChange={(e) => setScrobbleSearch(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') searchScrobbleSongs() }}
                      />
                      <button
                        className="btn btn-primary"
                        onClick={searchScrobbleSongs}
                        disabled={scrobbleSearching}
                      >
                        {scrobbleSearching ? '...' : '搜索'}
                      </button>
                    </div>
                    {scrobbleResults.length > 0 && (
                      <div className="scrobble-results mt-1">
                        {scrobbleResults.map(song => (
                          <div key={song.id} className="scrobble-result-item" onClick={() => addScrobbleSong(song)}>
                            <span className="scrobble-song-name">{song.name}</span>
                            <span className="scrobble-song-artist text-muted">
                              {song.artists.map(a => a.name).join('/')}
                            </span>
                            <button className="btn btn-sm btn-outline-success py-0">+</button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="col-12 col-md-6">
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <small className="text-muted">已选歌曲</small>
                      <div className="d-flex gap-2 align-items-center">
                        <small className="text-muted">播放时长:</small>
                        <select
                          className="form-select form-select-sm py-0"
                          style={{ fontSize: 11, width: 'auto' }}
                          value={scrobblePlayTime}
                          onChange={(e) => setScrobblePlayTime(Number(e.target.value))}
                        >
                          <option value={60}>60s</option>
                          <option value={120}>120s</option>
                          <option value={180}>180s</option>
                          <option value={240}>240s</option>
                          <option value={300}>300s</option>
                        </select>
                      </div>
                    </div>
                    <div className="scrobble-selected-list">
                      {scrobbleSongs.length === 0 ? (
                        <small className="text-muted">还没有选择歌曲</small>
                      ) : (
                        scrobbleSongs.map(song => (
                          <div key={song.id} className="scrobble-selected-item">
                            <span className="scrobble-song-name">{song.name}</span>
                            <span className="scrobble-song-artist text-muted">
                              {song.artists.map(a => a.name).join('/')}
                            </span>
                            <button
                              className="btn btn-sm btn-outline-danger py-0"
                              onClick={() => removeScrobbleSong(song.id)}
                            >x</button>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Task Configuration */}
        <div className="col-12 col-lg-5">
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center py-2">
              <h6 className="mb-0" style={{ fontSize: 13 }}>
                <span aria-hidden="true">⚙️</span> 任务配置 ({enabledTaskCount}/{taskDefs.length})
              </h6>
              <div className="d-flex gap-1">
                <button className="btn btn-sm btn-outline-success py-0" style={{ fontSize: 11 }} onClick={() => setTaskDefs(prev => prev.map(t => ({ ...t, enabled: true })))}>
                  全选
                </button>
                <button className="btn btn-sm btn-outline-secondary py-0" style={{ fontSize: 11 }} onClick={() => setTaskDefs(prev => prev.map(t => ({ ...t, enabled: false })))}>
                  清空
                </button>
              </div>
            </div>
            <div className="card-body p-2">
              <div className="task-categories">
                {Object.entries(taskCategories).map(([catId, tasks]) => (
                  <div key={catId} className="task-category">
                    <div className="category-header">
                      <span className="category-dot" style={{ background: CATEGORY_COLORS[catId] }} />
                      <span className="category-name" style={{ fontSize: 12 }}>{CATEGORY_NAMES[catId]}</span>
                      <div className="category-actions">
                        <button className="btn btn-sm btn-link p-0 me-1" style={{ fontSize: 10 }} onClick={() => selectCategory(catId, true)}>全选</button>
                        <button className="btn btn-sm btn-link p-0" style={{ fontSize: 10 }} onClick={() => selectCategory(catId, false)}>清空</button>
                      </div>
                    </div>
                    {tasks.map(task => (
                      <div key={task.id} className="task-item">
                        <div className="form-check form-check-inline mb-0">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            id={`task-${task.id}`}
                            checked={task.enabled}
                            onChange={(e) => updateTaskDef(task.id, { enabled: e.target.checked })}
                          />
                          <label className="form-check-label d-flex align-items-center" htmlFor={`task-${task.id}`}>
                            <span className="task-icon me-1" style={{ fontSize: 13 }} aria-hidden="true">{task.icon}</span>
                            <span className="task-name" style={{ fontSize: 12 }}>{task.name}</span>
                            {task.risk !== 'low' && <span className="badge bg-warning text-dark ms-1 py-0" style={{ fontSize: 8 }}>风险</span>}
                          </label>
                        </div>
                        <small className="text-muted d-block" style={{ marginLeft: 22, fontSize: 10 }}>
                          {task.description}
                        </small>
                      </div>
                    ))}
                  </div>
                ))}
              </div>

              {/* Security Settings */}
              <div className="mt-2 p-2 bg-light rounded">
                <h6 style={{ fontSize: 12 }} className="mb-2">🛡️ 安全设置</h6>
                <div className="row g-2 mb-2">
                  <div className="col-6">
                    <label htmlFor="task-delay" className="form-label mb-0" style={{ fontSize: 11 }}>
                      请求间隔: {delayMs}ms
                    </label>
                    <input type="range" className="form-range" id="task-delay" min={800} max={5000} step={100} value={delayMs} onChange={(e) => setDelayMs(Number(e.target.value))} />
                  </div>
                  <div className="col-6">
                    <label htmlFor="task-concurrency" className="form-label mb-0" style={{ fontSize: 11 }}>
                      并发数: {concurrency}
                    </label>
                    <input type="range" className="form-range" id="task-concurrency" min={1} max={2} step={1} value={concurrency} onChange={(e) => setConcurrency(Number(e.target.value))} />
                  </div>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  <div className="form-check form-check-inline mb-0">
                    <input className="form-check-input" type="checkbox" id="safe-mode" checked={safeMode} onChange={(e) => setSafeMode(e.target.checked)} />
                    <label className="form-check-label" htmlFor="safe-mode" style={{ fontSize: 11 }}>安全模式</label>
                  </div>
                  <div className="form-check form-check-inline mb-0">
                    <input className="form-check-input" type="checkbox" id="validate-session" checked={validateSession} onChange={(e) => setValidateSession(e.target.checked)} />
                    <label className="form-check-label" htmlFor="validate-session" style={{ fontSize: 11 }}>会话验证</label>
                  </div>
                  <div className="form-check form-check-inline mb-0">
                    <input className="form-check-input" type="checkbox" id="use-jitter" checked={useJitter} onChange={(e) => setUseJitter(e.target.checked)} />
                    <label className="form-check-label" htmlFor="use-jitter" style={{ fontSize: 11 }}>随机抖动</label>
                  </div>
                  <div className="form-check form-check-inline mb-0">
                    <input className="form-check-input" type="checkbox" id="stop-error" checked={stopOnError} onChange={(e) => setStopOnError(e.target.checked)} />
                    <label className="form-check-label" htmlFor="stop-error" style={{ fontSize: 11 }}>出错停止</label>
                  </div>
                </div>
                <div className="mt-1">
                  <label htmlFor="max-retries" className="form-label mb-0" style={{ fontSize: 11 }}>
                    最大重试: {maxRetries}
                  </label>
                  <input type="range" className="form-range" id="max-retries" min={0} max={3} step={1} value={maxRetries} onChange={(e) => setMaxRetries(Number(e.target.value))} />
                </div>
                <small className="text-muted" style={{ fontSize: 10 }}>
                  预计执行 {totalTasks} 个任务，约 {Math.ceil(totalTasks * (delayMs + (useJitter ? delayMs * 0.3 : 0)) / 1000)}s
                </small>
              </div>
            </div>
          </div>
        </div>

        {/* Run Control & Results */}
        <div className="col-12 col-lg-4">
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center py-2">
              <h6 className="mb-0" style={{ fontSize: 13 }}>
                <span aria-hidden="true">🚀</span> 执行控制
              </h6>
              {!running ? (
                <button
                  className="btn btn-sm btn-success py-0"
                  onClick={runAllTasks}
                  disabled={selectedAccounts.length === 0 || enabledTaskCount === 0}
                >
                  开始执行
                </button>
              ) : (
                <button className="btn btn-sm btn-danger py-0" onClick={stopAll}>停止</button>
              )}
            </div>
            <div className="card-body p-2">
              {running && (
                <div className="mb-2">
                  <div className="d-flex justify-content-between mb-1">
                    <small style={{ fontSize: 11 }}>执行进度</small>
                    <small style={{ fontSize: 11 }}>{progress.current}/{progress.total}</small>
                  </div>
                  <div className="progress" style={{ height: 6 }}>
                    <div
                      className="progress-bar progress-bar-striped progress-bar-animated"
                      role="progressbar"
                      style={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
                      aria-valuenow={progress.current}
                      aria-valuemin={0}
                      aria-valuemax={progress.total}
                    />
                  </div>
                </div>
              )}

              {results.length > 0 && (
                <>
                  <div className="results-summary mb-2 d-flex align-items-center gap-1">
                    <span className="badge bg-success py-0" style={{ fontSize: 10 }}>成功: {successCount}</span>
                    <span className="badge bg-warning text-dark py-0" style={{ fontSize: 10 }}>跳过: {skipCount}</span>
                    <span className="badge bg-danger py-0" style={{ fontSize: 10 }}>失败: {errorCount}</span>
                    <button className="btn btn-sm btn-link ms-auto p-0" style={{ fontSize: 10 }} onClick={clearResults}>清空</button>
                  </div>
                  <div className="results-list">
                    {results.map((result, idx) => (
                      <div key={idx} className={`result-item result-${result.status}`}>
                        <div className="result-header">
                          <span className="result-account">{result.accountName}</span>
                          <span className="result-task">{result.taskName}</span>
                        </div>
                        <div className="result-message">{result.message}</div>
                        <div className="result-time text-muted">{formatTime(result.timestamp)}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {results.length === 0 && !running && (
                <div className="text-center text-muted py-3" style={{ fontSize: 12 }}>
                  <p className="mb-1">📋 选择账号和任务后点击开始</p>
                  <small>安全模式已启用：会话验证 + 随机抖动 + 渐进退避</small>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .tasks-page { padding: 0.75rem; }
        .account-select-list { max-height: 320px; overflow-y: auto; }
        .account-select-item {
          padding: 6px 10px; border-radius: 6px; cursor: pointer;
          transition: background 0.15s; margin-bottom: 2px;
          display: flex; align-items: center; gap: 8px;
        }
        .account-select-item:hover { background: #f0f0f0; }
        .account-select-item.selected { background: #e3f2fd; border: 1px solid #90caf9; }
        .account-select-name { font-size: 12px; font-weight: 500; }
        .account-select-id { font-size: 10px; }
        .task-categories { display: flex; flex-direction: column; gap: 8px; }
        .task-category { border: 1px solid #f0f0f0; border-radius: 6px; padding: 8px; }
        .category-header {
          display: flex; align-items: center; gap: 6px; margin-bottom: 4px;
          padding-bottom: 4px; border-bottom: 1px solid #f0f0f0;
        }
        .category-dot { width: 8px; height: 8px; border-radius: 50%; }
        .category-name { font-size: 12px; font-weight: 600; flex: 1; }
        .category-actions { font-size: 10px; }
        .task-item { padding: 2px 0; }
        .task-icon { font-size: 14px; }
        .task-name { font-size: 12px; }
        .results-list { max-height: 350px; overflow-y: auto; font-size: 11px; }
        .result-item {
          padding: 5px 8px; border-radius: 4px; margin-bottom: 3px;
          border-left: 3px solid #d9d9d9;
        }
        .result-item.result-success { border-left-color: #52c41a; background: #f6ffed; }
        .result-item.result-error { border-left-color: #ff4d4f; background: #fff2f0; }
        .result-item.result-skip { border-left-color: #faad14; background: #fffbe6; }
        .result-header { display: flex; justify-content: space-between; }
        .result-account { font-weight: 600; }
        .result-task { color: #666; font-size: 10px; }
        .result-message { margin-top: 1px; }
        .result-time { font-size: 9px; }
        .form-range { height: 4px; }
        .scrobble-results {
          max-height: 150px; overflow-y: auto; border: 1px solid #eee;
          border-radius: 4px; padding: 4px;
        }
        .scrobble-result-item {
          padding: 4px 8px; border-radius: 4px; cursor: pointer;
          display: flex; align-items: center; gap: 6px; font-size: 11px;
        }
        .scrobble-result-item:hover { background: #f0f0f0; }
        .scrobble-selected-list {
          max-height: 120px; overflow-y: auto; border: 1px solid #eee;
          border-radius: 4px; padding: 4px;
        }
        .scrobble-selected-item {
          padding: 4px 8px; border-radius: 4px; margin-bottom: 2px;
          display: flex; align-items: center; gap: 6px; font-size: 11px;
          background: #f6ffed;
        }
        .scrobble-song-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .scrobble-song-artist { font-size: 10px; max-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      `}</style>
    </div>
  )
}
