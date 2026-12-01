import { useState, useEffect, useRef, useCallback } from 'react'
import { fetchAccounts, type StoredAccount } from '../api/accounts'

const SONG_IDS = [
  3411994905, 3411994809, 3411994496, 3411994294, 3411993624, 3411993543,
  3411978360, 3411978343, 3411978320, 3411978311, 3411978298, 3411978177,
  3411978153, 3411978060, 3411977396, 3411977388, 3411977365, 3411977251,
  3411977201, 3411976394, 3411976351, 3411976342, 3411975455, 3411975386,
  3411975342, 3411975155, 3411974767, 3411974721, 3411974677, 3411974662,
  3411974581, 3411974506, 3411974477, 3411973756, 3411973716, 3411973548,
  3411966218, 3411966192, 3411966110, 3411965270, 3411965209, 3411965205,
  3411965201, 3411965115, 3411036110, 3411032545, 3410971186, 3410971161,
  3410969721, 3410962841, 3410962711, 3410766237, 3410766182, 3410766102,
  3410766079, 3410766065, 3410765960, 3410765893, 3410765838, 3410765623,
  3410765555, 3410765466, 3410765368, 3410765069, 3410764984, 3410764866,
  3410764755, 3410764645, 3410764520, 3410764331, 3410764244, 3410763833,
  3410763782, 3410763749, 3410495687, 2706486524
]

interface ListenStatus {
  running: boolean
  stale: boolean
  status: string
  roomId: string | number
  members: (string | number)[]
  currentSongId: string | number
  currentSongName: string
  progress: { account1: number; account2: number }
  totalPlayed: number
  totalSongs: number
  maxSongs: number
  lastError: string
}

export default function DualMonitorPage() {
  const [accounts, setAccounts] = useState<StoredAccount[]>([])
  const [status, setStatus] = useState<ListenStatus | null>(null)
  const [connectionError, setConnectionError] = useState('')
  const [log, setLog] = useState<string[]>([])
  const [polling, setPolling] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const logRef = useRef<string[]>([])
  const pendingRef = useRef(false)
  const requestRef = useRef<AbortController | null>(null)
  const playingBoth = !connectionError && status?.running === true && !status.stale && status.status === 'playing'
  const stateLabel = connectionError || (status
    ? status.stale ? '数据已过期，播放状态未知'
      : playingBoth ? '同步播放中'
        : `未播放（${status.status}，${status.running ? '运行中' : '已停止'}）`
    : '等待检测')

  const addLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    const entry = `[${ts}] ${msg}`
    logRef.current = [...logRef.current.slice(-100), entry]
    setLog(logRef.current)
  }, [])

  // Get all accounts on mount
  useEffect(() => {
    fetchAccounts().then(setAccounts).catch(() => {})
  }, [])

  // All detection paths use the read-only playback status API.
  const checkListenLoop = useCallback(async () => {
    if (pendingRef.current) return
    pendingRef.current = true
    const controller = new AbortController()
    requestRef.current = controller
    try {
      const res = await fetch('/listen-status/api/status', {
        cache: 'no-store',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data: ListenStatus = await res.json()
      if (controller.signal.aborted) return
      setStatus(data)
      setConnectionError('')
      const playing = data.running && !data.stale && data.status === 'playing'
      addLog(`${playing ? '✅ 双账号同步播放中' : '⚠️ 未播放'} - ${data.stale ? '数据已过期' : data.status} - ${data.currentSongName || '无歌曲'} - ${data.progress.account1} / ${data.progress.account2} 秒 - 已完成 ${data.totalPlayed} 首${data.lastError ? ` - ERR: ${data.lastError}` : ''}`)
    } catch {
      if (controller.signal.aborted) return
      setConnectionError('状态接口不可达，播放状态未知；保留上次数据')
      addLog('ERR: listen-loop 状态接口不可达')
    } finally {
      if (requestRef.current === controller) requestRef.current = null
      pendingRef.current = false
    }
  }, [addLog])

  // Start polling
  const startPolling = useCallback(async () => {
    if (timerRef.current) return
    setPolling(true)
    addLog('--- 开始实时检测 ---')

    timerRef.current = setInterval(checkListenLoop, 15000)
    await checkListenLoop()
  }, [checkListenLoop, addLog])

  const stopPolling = useCallback(() => {
    setPolling(false)
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    requestRef.current?.abort()
    addLog('--- 停止检测 ---')
  }, [addLog])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
      requestRef.current?.abort()
    }
  }, [])

  return (
    <div style={{ padding: 20, maxWidth: 1000, margin: '0 auto' }}>
      <h2 style={{ fontSize: 22, fontWeight: 600, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 10 }}>
        双账号播放检测
        <span role="status" style={{ fontSize: 14, background: playingBoth ? '#238636' : '#76520d', color: '#fff', padding: '2px 10px', borderRadius: 12 }}>{stateLabel}</span>
      </h2>
      <p style={{ color: '#666', fontSize: 13, margin: '0 0 20px' }}>实时监测两个账号是否都在房间里同步播放音乐</p>

      {/* Progress bars */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
        {(['account1', 'account2'] as const).map((key, i) => (
          <div key={key} style={{ background: '#fff', border: '1px solid #e5e5e5', borderRadius: 8, padding: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontWeight: 600, fontSize: 14 }}>账号{i + 1} - {accounts.find(account => String(account.uid) === String(status?.members[i]))?.nickname || status?.members[i] || '未加载'}</span>
              <span style={{ fontSize: 13, color: playingBoth ? '#238636' : '#666' }}>
                {playingBoth ? '🎵 播放中' : '⏹ 未确认播放'} · {status?.progress[key] ?? 0} 秒
              </span>
            </div>
            <div style={{ fontSize: 13, marginBottom: 8, overflowWrap: 'anywhere' }}>
              {playingBoth ? '当前歌曲' : '最近歌曲'}：{status?.currentSongName || '无'}<br />
              已完成 {status?.totalPlayed ?? 0} 首 / 上限 {status?.maxSongs || '—'} 首
            </div>
            <div role="progressbar" aria-label={`账号${i + 1}完成首数`} aria-valuemin={0}
              aria-valuemax={status?.maxSongs || 300} aria-valuenow={status?.totalPlayed ?? 0}
              aria-valuetext={`已完成 ${status?.totalPlayed ?? 0} 首，上限 ${status?.maxSongs || '未知'} 首`}
              style={{ height: 8, background: '#e5e5e5', borderRadius: 4, overflow: 'hidden' }}>
              <div style={{
                height: '100%', width: `${status?.maxSongs ? Math.min((status.totalPlayed / status.maxSongs) * 100, 100) : 0}%`,
                background: '#238636', transition: 'width 1s ease',
              }} />
            </div>
          </div>
        ))}
      </div>

      {/* Room info */}
      {status && (
        <div style={{ background: '#fff', border: '1px solid #e5e5e5', borderRadius: 8, padding: 14, marginBottom: 12, fontSize: 13 }}>
          <strong>房间:</strong> <code style={{ background: '#f8f9fa', padding: '2px 6px', borderRadius: 4 }}>{status.roomId || '无'}</code>
          <span style={{ marginLeft: 12 }}>用户({status.members.length}): {status.members.join(', ') || '无'}</span>
          <span style={{ marginLeft: 12 }}>歌单共 {status.totalSongs} 首</span>
        </div>
      )}

      {/* Account detail status */}
      {status && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
          {(['account1', 'account2'] as const).map((key, i) => (
            <div key={i} style={{
              background: playingBoth ? '#f0f9e8' : '#fff5f5',
              border: `1px solid ${playingBoth ? '#238636' : '#f85149'}`,
              borderRadius: 8, padding: 14,
            }}>
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>
                账号{i + 1} ({status.members[i] ?? '未知成员'})
              </div>
              <div style={{ fontSize: 12, color: '#666', lineHeight: 1.8 }}>
                播放状态: {stateLabel}<br />
                歌曲: {status.currentSongName || '无'} ({status.currentSongId || '无 ID'})<br />
                播放进度: {status.progress[key]} 秒；已完成 {status.totalPlayed} 首<br />
                最近错误: {status.lastError || '无'}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Control buttons */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <button
          onClick={startPolling}
          disabled={polling}
          className="btn-primary"
          style={{ padding: '10px 20px', fontSize: 14 }}
        >
          开始实时检测
        </button>
        <button
          onClick={stopPolling}
          disabled={!polling}
          className="btn"
          style={{ padding: '10px 20px', fontSize: 14 }}
        >
          停止检测
        </button>
        <button
          onClick={checkListenLoop}
          disabled={polling}
          className="btn"
          style={{ padding: '10px 20px', fontSize: 14 }}
        >
          立即检测一次
        </button>
      </div>

      {/* Log */}
      <div role="log" aria-label="播放检测日志" style={{
        background: '#1e1e1e', color: '#d4d4d4', borderRadius: 8,
        padding: 14, maxHeight: 400, overflowY: 'auto', fontSize: 12, lineHeight: 1.8,
        fontFamily: 'monospace',
      }}>
        {log.length === 0 && <span style={{ color: '#888' }}>等待检测...</span>}
        {log.map((l, i) => (
          <div key={i} style={{ color: l.includes('✅') ? '#3fb950' : l.includes('⚠') ? '#d29922' : l.includes('ERR') || l.includes('异常') ? '#f85149' : '#d4d4d4' }}>
            {l}
          </div>
        ))}
      </div>

      {/* Song list reference */}
      <details style={{ marginTop: 16 }}>
        <summary style={{ cursor: 'pointer', fontSize: 13, color: '#666' }}>
          大好人歌单参考 ({SONG_IDS.length}首，非实时列表) - 点击展开
        </summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '10px 0', fontSize: 11 }}>
          {SONG_IDS.map((id, i) => (
            <span key={i} style={{
              background: '#f8f9fa', border: '1px solid #e5e5e5', borderRadius: 4, padding: '3px 8px',
              color: '#666',
            }}>#{i + 1} {id}</span>
          ))}
        </div>
      </details>

      <style>{`
        .btn { padding: 8px 16px; border-radius: 6px; border: 1px solid #e5e5e5; font-size: 13px; cursor: pointer; background: #f8f9fa; color: #333; }
        .btn:hover { background: #e5e5e5; }
        .btn:disabled { opacity: .4; cursor: not-allowed; }
        .btn-primary { padding: 8px 16px; border-radius: 6px; border: none; font-size: 13px; cursor: pointer; background: #238636; color: #fff; }
        .btn-primary:hover { opacity: .85; }
        .btn-primary:disabled { opacity: .4; cursor: not-allowed; }
      `}</style>
    </div>
  )
}
