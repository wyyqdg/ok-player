import { useState, useEffect, useRef, useCallback } from 'react'
import { callApi } from '../api/client'
import { getAccountCookie, fetchAccounts, type StoredAccount } from '../api/accounts'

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

interface AccountStatus {
  nickname: string
  userId: number
  cookie: string
  playing: boolean
  currentSongId: number
  currentSongName: string
  roomIn: boolean
  errors: number
}

interface RoomInfo {
  roomId: string
  users: { userId: number; nickname: string }[]
}

export default function DualMonitorPage() {
  const [accounts, setAccounts] = useState<StoredAccount[]>([])
  const [status, setStatus] = useState<AccountStatus[]>([])
  const [room, setRoom] = useState<RoomInfo | null>(null)
  const [log, setLog] = useState<string[]>([])
  const [polling, setPolling] = useState(false)
  const [roomInput, setRoomInput] = useState('')
  const [cookie1, setCookie1] = useState('')
  const [cookie2, setCookie2] = useState('')
  const [playingBoth, setPlayingBoth] = useState(false)
  const [progress, setProgress] = useState<{ a1: number; a2: number }>({ a1: 0, a2: 0 })
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const logRef = useRef<string[]>([])

  const addLog = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    const entry = `[${ts}] ${msg}`
    logRef.current = [...logRef.current.slice(-100), entry]
    setLog(logRef.current)
  }, [])

  const getCookie = async (id: string) => {
    try {
      return await getAccountCookie(id)
    } catch {
      return ''
    }
  }

  // Get all accounts on mount
  useEffect(() => {
    fetchAccounts().then(setAccounts).catch(() => {})
  }, [])

  // Check single account play status via heartbeat
  const checkAccount = async (account: StoredAccount, idx: number): Promise<AccountStatus> => {
    const cookie = await getCookie(account.id)
    const result: AccountStatus = {
      nickname: account.nickname || 'unknown',
      userId: account.userId || 0,
      cookie,
      playing: false,
      currentSongId: 0,
      currentSongName: '',
      roomIn: false,
      errors: 0,
    }

    if (!cookie) {
      result.errors = 1
      return result
    }

    try {
      // Check listen together status
      const res = await callApi('/listentogether/status', { cookie }, 'GET')
      if (res.data?.code === 200 && res.data?.data?.roomInfo) {
        result.roomIn = true
        const roomUsers = res.data.data.roomInfo.roomUsers || []
        result.users = roomUsers
        // Get playing song
        const playlistRes = await callApi('/listentogether/sync/playlist/get', {
          roomId: res.data.data.roomInfo.roomId, cookie,
        })
        const playlist = playlistRes.data?.data?.playlist?.displayList?.result || []
        if (playlist.length > 0) {
          result.currentSongId = playlist[0]
          result.currentSongName = `songId ${playlist[0]}`
        }
      }
    } catch (e: any) {
      result.errors += 1
      result.currentSongName = `ERR: ${e.message?.substring(0, 40) || 'api error'}`
    }

    return result
  }

  // Poll room via listen-loop status page
  const checkListenLoop = useCallback(async () => {
    try {
      const res = await fetch('http://localhost:8001', { signal: AbortSignal.timeout(5000) })
      const html = await res.text()
      // Parse the status page
      const songMatch = html.match(/class="song-name">([^<]+)/)
      const progressMatch = html.match(/class="big">(\d+)/)
      const roomMatch = html.match(/房间 ID[^<]*<[^>]*>([^<]+)/)
      const userMatch = html.match(/房间用户[^<]*<[^>]*>\((\d+)\)/)

      if (songMatch) {
        const currentSong = songMatch[1]
        const played = progressMatch ? parseInt(progressMatch[1]) : 0
        setProgress({ a1: played, a2: played })

        const roomId = roomMatch ? roomMatch[1] : 'unknown'
        const userCount = userMatch ? parseInt(userMatch[1]) : 0

        setRoom({ roomId, users: [] })

        // Both accounts are in the room when user count >= 2
        const bothPlaying = userCount >= 2 && played > 0
        setPlayingBoth(bothPlaying)

        if (bothPlaying) {
          if (status.length === 0) {
            addLog(`✅ 双账号同步播放中 - 房间 ${roomId} - ${currentSong}`)
          }
        } else {
          addLog(`⚠️ 房间内用户数不足: ${userCount} - ${currentSong}`)
        }

        return bothPlaying
      }
    } catch (e) {
      addLog('listen-loop 状态页不可达')
      setPlayingBoth(false)
      return false
    }
    return false
  }, [status, addLog])

  // Dual account detection - checks room status via both accounts
  const checkDualStatus = useCallback(async () => {
    if (accounts.length < 2) {
      // Fallback to listen-loop status page
      await checkListenLoop()
      return
    }

    const a1 = accounts[0]
    const a2 = accounts[1]

    const [s1, s2] = await Promise.all([
      checkAccount(a1, 0),
      checkAccount(a2, 1),
    ])

    setStatus([s1, s2])

    const bothPlaying = s1.roomIn && s2.roomIn
    setPlayingBoth(bothPlaying)

    if (bothPlaying) {
      addLog(`✅ 双账号都在房间 - ${s1.nickname} + ${s2.nickname} - ${s1.currentSongName}`)
    } else {
      const details = []
      details.push(`${s1.nickname}: ${s1.roomIn ? '在房间' : '不在房间'}`)
      details.push(`${s2.nickname}: ${s2.roomIn ? '在房间' : '不在房间'}`)
      if (s1.errors) details.push(`${s1.nickname}: ${s1.errors}个错误`)
      if (s2.errors) details.push(`${s2.nickname}: ${s2.errors}个错误`)
      addLog(`⚠️ 未同步 - ${details.join(' | ')}`)
    }
  }, [accounts, checkListenLoop, addLog])

  // Start polling
  const startPolling = useCallback(async () => {
    if (polling) return
    setPolling(true)
    addLog('--- 开始实时检测 ---')

    // Check listen-loop status page first
    await checkListenLoop()

    timerRef.current = setInterval(async () => {
      if (accounts.length >= 2) {
        await checkDualStatus()
      } else {
        await checkListenLoop()
      }
    }, 15000)
  }, [polling, checkListenLoop, checkDualStatus, addLog, accounts])

  const stopPolling = useCallback(() => {
    setPolling(false)
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    addLog('--- 停止检测 ---')
  }, [addLog])

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  // Set cookies from account storage
  const loadCookies = async () => {
    if (accounts.length >= 1) {
      const c1 = await getCookie(accounts[0].id)
      setCookie1(c1)
    }
    if (accounts.length >= 2) {
      const c2 = await getCookie(accounts[1].id)
      setCookie2(c2)
    }
  }

  useEffect(() => {
    if (accounts.length > 0) loadCookies()
  }, [accounts])

  return (
    <div style={{ padding: 20, maxWidth: 1000, margin: '0 auto' }}>
      <h2 style={{ fontSize: 22, fontWeight: 600, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 10 }}>
        双账号播放检测
        {playingBoth && <span style={{ fontSize: 14, background: '#238636', color: '#fff', padding: '2px 10px', borderRadius: 12 }}>✅ 同步播放中</span>}
        {!playingBoth && polling && <span style={{ fontSize: 14, background: '#d29922', color: '#fff', padding: '2px 10px', borderRadius: 12 }}>⏳ 检测中...</span>}
      </h2>
      <p style={{ color: '#666', fontSize: 13, margin: '0 0 20px' }}>实时监测两个账号是否都在房间里同步播放音乐</p>

      {/* Progress bars */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
        <div style={{ background: '#fff', border: '1px solid #e5e5e5', borderRadius: 8, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>账号1 - {accounts[0]?.name || '未加载'}</span>
            <span style={{ fontSize: 13, color: progress.a1 > 0 ? '#238636' : '#f85149' }}>
              {progress.a1 > 0 ? `🎵 ${progress.a1}/300` : '⏹ 未播放'}
            </span>
          </div>
          <div style={{ height: 8, background: '#e5e5e5', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{
              height: '100%', width: `${Math.min((progress.a1 / 300) * 100, 100)}%`,
              background: progress.a1 > 0 ? '#238636' : '#e5e5e5',
              transition: 'width 1s ease',
            }} />
          </div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e5e5e5', borderRadius: 8, padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>账号2 - {accounts[1]?.name || '未加载'}</span>
            <span style={{ fontSize: 13, color: progress.a2 > 0 ? '#238636' : '#f85149' }}>
              {progress.a2 > 0 ? `🎵 ${progress.a2}/300` : '⏹ 未播放'}
            </span>
          </div>
          <div style={{ height: 8, background: '#e5e5e5', borderRadius: 4, overflow: 'hidden' }}>
            <div style={{
              height: '100%', width: `${Math.min((progress.a2 / 300) * 100, 100)}%`,
              background: progress.a2 > 0 ? '#238636' : '#e5e5e5',
              transition: 'width 1s ease',
            }} />
          </div>
        </div>
      </div>

      {/* Room info */}
      {room && (
        <div style={{ background: '#fff', border: '1px solid #e5e5e5', borderRadius: 8, padding: 14, marginBottom: 12, fontSize: 13 }}>
          <strong>房间:</strong> <code style={{ background: '#f8f9fa', padding: '2px 6px', borderRadius: 4 }}>{room.roomId}</code>
          {room.users.length > 0 && <span style={{ marginLeft: 12 }}>用户: {room.users.map(u => u.nickname).join(', ')}</span>}
        </div>
      )}

      {/* Account detail status */}
      {status.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
          {status.map((s, i) => (
            <div key={i} style={{
              background: s.roomIn ? '#f0f9e8' : '#fff5f5',
              border: `1px solid ${s.roomIn ? '#238636' : '#f85149'}`,
              borderRadius: 8, padding: 14,
            }}>
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 6 }}>
                {s.nickname} ({s.userId})
              </div>
              <div style={{ fontSize: 12, color: '#666', lineHeight: 1.8 }}>
                在房间: {s.roomIn ? '✅' : '❌'}<br />
                当前歌曲: {s.currentSongName || '无'}<br />
                错误数: {s.errors}<br />
                Cookie: {s.cookie ? '✅' : '❌'}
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
          onClick={checkDualStatus}
          disabled={polling}
          className="btn"
          style={{ padding: '10px 20px', fontSize: 14 }}
        >
          立即检测一次
        </button>
      </div>

      {/* Log */}
      <div style={{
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
          大好人歌单 ({SONG_IDS.length}首) - 点击展开
        </summary>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '10px 0', fontSize: 11 }}>
          {SONG_IDS.map((id, i) => (
            <span key={i} style={{
              background: '#f8f9fa', border: '1px solid #e5e5e5', borderRadius: 4, padding: '3px 8px',
              color: progress.a1 > i ? '#238636' : '#666',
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
