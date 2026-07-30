import { useState, useEffect, useRef, useCallback } from 'react'
import { callApi } from '../api/client'
import { getAccountCookie, fetchAccounts, type StoredAccount } from '../api/accounts'

interface Track {
  id: number
  name: string
  al: { picUrl: string }
  ar: { name: string }[]
}

interface Artist {
  id: number
  name: string
  img1v1Url: string
}

interface RoomUser {
  userId: number
  nickname: string
  avatarUrl: string
}

export default function ListenTogetherPage() {
  const [message, setMessage] = useState('请先选择账号')
  const [accounts, setAccounts] = useState<StoredAccount[]>([])
  const [accountId, setAccountId] = useState('')
  const [account, setAccount] = useState<{ userId: number; nickname: string } | null>(null)
  const [roomId, setRoomId] = useState('')
  const [inviterId, setInviterId] = useState('')
  const [roomUsers, setRoomUsers] = useState<RoomUser[]>([])
  const [playlistId, setPlaylistId] = useState('')
  const [playlistName, setPlaylistName] = useState('')
  const [tracks, setTracks] = useState<Track[]>([])
  const [playingTrackId, setPlayingTrackId] = useState(0)
  const [showJoin, setShowJoin] = useState(false)
  const [loading, setLoading] = useState(false)
  const [playlistLoading, setPlaylistLoading] = useState(false)
  const [trackLoading, setTrackLoading] = useState(false)
  const [cookie, setCookie] = useState('')
  const audioRef = useRef<HTMLAudioElement>(null)
  const clientSeqRef = useRef(1)
  const playingRef = useRef(false)
  const [artistKeyword, setArtistKeyword] = useState('')
  const [artists, setArtists] = useState<Artist[]>([])
  const [artistLoading, setArtistLoading] = useState(false)
  const [selectedArtist, setSelectedArtist] = useState<Artist | null>(null)
  const [artistSongs, setArtistSongs] = useState<Track[]>([])
  const [artistSongCount, setArtistSongCount] = useState(10)
  const [artistSongLoading, setArtistSongLoading] = useState(false)
  const [cookieInput, setCookieInput] = useState('')
  const [cookieLoginName, setCookieLoginName] = useState('')

  const getCookie = useCallback(async (id: string) => {
    if (cookieInput) return cookieInput
    if (!id) return ''
    try {
      const c = await getAccountCookie(id)
      setCookie(c)
      return c
    } catch {
      setMessage('获取 cookie 失败')
      return ''
    }
  }, [cookieInput])

  useEffect(() => {
    (async () => {
      try {
        const accs = await fetchAccounts()
        setAccounts(accs)
        if (accs.length > 0) setAccountId(accs[0].id)
      } catch { /* offline */ }
    })()
  }, [])

  const withCookie = useCallback(async (fn: (cookie: string) => Promise<void>) => {
    const c = cookie || cookieInput
    if (!c) { setMessage('请先选择账号或输入 cookie'); return }
    setLoading(true)
    try {
      await fn(c)
    } catch (e: any) { setMessage(e.message || '请求失败') }
    finally { setLoading(false) }
  }, [cookie, cookieInput])

  const login = async () => {
    await withCookie(async (c) => {
      const res = await callApi('/login/status', { cookie: c, timestamp: String(Date.now()) }, 'GET')
      const profile = res.data?.data?.profile
      if (!profile) {
        setMessage('未登录，请先在账号页面登录')
        return
      }
      setAccount({ userId: profile.userId, nickname: profile.nickname })
      setInviterId(String(profile.userId))
      setMessage('已登录，可以创建或加入房间')
    })
  }

  const loginByCookie = async () => {
    if (!cookieInput.trim()) { setMessage('请输入 cookie'); return }
    setLoading(true)
    try {
      const res = await callApi('/login/status', { cookie: cookieInput, timestamp: String(Date.now()) }, 'GET')
      const profile = res.data?.data?.profile
      if (!profile) {
        setMessage('cookie 无效或已过期，请重新获取')
        return
      }
      setCookie(cookieInput)
      setCookieLoginName(profile.nickname)
      setAccount({ userId: profile.userId, nickname: profile.nickname })
      setInviterId(String(profile.userId))
      setMessage('cookie 登录成功: ' + profile.nickname)
    } catch {
      setMessage('cookie 登录失败')
    } finally {
      setLoading(false)
    }
  }

  const createRoom = async () => {
    await withCookie(async (c) => {
      const res = await callApi('/listentogether/room/create', { cookie: c }, 'GET')
      if (res.data?.code !== 200) {
        setMessage('创建房间失败: ' + (res.data?.message || '未知错误'))
        return
      }
      const info = res.data.data?.roomInfo
      if (!info) { setMessage('创建房间失败: 未获取到房间信息'); return }
      setRoomId(info.roomId)
      setInviterId(String(account?.userId || info.inviterId || ''))
      setMessage('房间创建成功: ' + info.roomId)
      await callApi('/listentogether/room/check', { roomId: info.roomId, cookie: c })
    })
  }

  const joinRoom = async () => {
    if (!roomId || !inviterId) { setMessage('请填写房间ID和邀请者ID'); return }
    await withCookie(async (c) => {
      const res = await callApi('/listentogether/accept', { roomId, inviterId, cookie: c })
      if (res.data?.code !== 200) {
        setMessage('加入房间失败: ' + (res.data?.message || '未知错误'))
        return
      }
      setMessage('加入房间成功: ' + roomId)
      await callApi('/listentogether/room/check', { roomId, cookie: c })
      const res2 = await callApi('/listentogether/sync/playlist/get', { roomId, cookie: c })
      const ids = res2.data?.data?.playlist?.displayList?.result?.join(',')
      if (ids) {
        setPlaylistName('同步歌单')
        const res3 = await callApi('/song/detail', { ids, cookie: c })
        setTracks(res3.data?.songs || [])
      }
    })
  }

  const refreshRoom = async () => {
    if (!roomId) return
    await withCookie(async (c) => {
      const res = await callApi('/listentogether/status', { cookie: c }, 'GET')
      if (res.data?.code !== 200) {
        setMessage('房间状态获取失败')
        return
      }
      const data = res.data.data
      if (data?.roomInfo?.roomUsers) {
        setRoomUsers(data.roomInfo.roomUsers.map((u: any) => ({
          userId: u.userId, nickname: u.nickname, avatarUrl: u.avatarUrl,
        })))
        setMessage(`当前 ${data.roomInfo.roomUsers.length} 人在线`)
      }
    })
  }

  const closeRoom = async () => {
    if (!roomId) return
    await withCookie(async (c) => {
      const res = await callApi('/listentogether/end', { roomId, cookie: c })
      if (res.data?.code !== 200 || !res.data?.data?.success) {
        setMessage('关闭房间失败')
      } else {
        setMessage('房间已关闭')
        setRoomId('')
        setRoomUsers([])
      }
    })
  }

  const sendCommand = useCallback(async (action: string, c: string) => {
    const audio = audioRef.current
    await callApi('/listentogether/play/command', {
      roomId, progress: Math.floor((audio?.currentTime || 0) * 1000),
      commandType: action, formerSongId: '-1', targetSongId: playingTrackId,
      clientSeq: clientSeqRef.current++, playStatus: action === 'PAUSE' ? 'PAUSE' : 'PLAY',
      cookie: c,
    })
  }, [roomId, playingTrackId])

  const loadPlaylist = async () => {
    if (!playlistId) { setMessage('请输入歌单ID'); return }
    setPlaylistLoading(true)
    try {
      const c = cookie || await getCookie(accountId)
      const res = await callApi('/playlist/detail', { id: playlistId, cookie: c })
      const pl = res.data?.playlist
      setPlaylistName(pl?.name || '')
      const ids = pl?.trackIds?.map((t: any) => t.id).join(',')
      if (!ids) return
      const res2 = await callApi('/song/detail', { ids, cookie: c })
      setTracks(res2.data?.songs || [])
      if (roomId) {
        await callApi('/listentogether/sync/list/command', {
          roomId, commandType: 'REPLACE', userId: account?.userId,
          version: clientSeqRef.current++, playMode: 'ORDER_LOOP',
          displayList: ids, randomList: ids, cookie: c,
        })
      }
    } catch (e: any) {
      setMessage(e.message || '加载歌单失败')
    } finally {
      setPlaylistLoading(false)
    }
  }

  const gotoTrack = async (trackId: number) => {
    setPlayingTrackId(trackId)
    setTrackLoading(true)
    try {
      const c = cookie || await getCookie(accountId)
      if (roomId) await sendCommand('GOTO', c)
      const res = await callApi('/song/url/v1', { id: String(trackId), level: 'exhigh', cookie: c })
      const url = res.data?.data?.[0]?.url
      if (url && audioRef.current) {
        audioRef.current.src = url
        audioRef.current.load()
        setMessage(`已加载歌曲，点击「播放」开始播放`)
      } else {
        setMessage('该歌曲暂无播放地址')
      }
    } catch {
      setMessage('获取播放地址失败')
    } finally {
      setTrackLoading(false)
    }
  }

  const play = async () => {
    const audio = audioRef.current
    if (!audio) return
    if (!audio.src || audio.src === window.location.href || audio.src === 'about:blank') {
      setMessage('请先选择一首歌曲')
      return
    }
    try {
      audio.load()
      await audio.play()
      playingRef.current = true
      setMessage('播放中')
      if (roomId) {
        const c = cookie || cookieInput
        await sendCommand('RESUME', c)
      }
    } catch (e: any) {
      if (e.name === 'NotAllowedError') {
        setMessage('浏览器阻止了自动播放，请点击播放按钮')
      } else {
        setMessage('播放失败: ' + (e.message || '请检查浏览器音频设置'))
      }
    }
  }

  const pause = async () => {
    audioRef.current?.pause()
    playingRef.current = false
    setMessage('已暂停')
    if (roomId) {
      const c = cookie || await getCookie(accountId)
      await sendCommand('PAUSE', c)
    }
  }

  const seekSync = async () => {
    if (!roomId) return
    const c = cookie || await getCookie(accountId)
    await sendCommand('seek', c)
  }

  const searchArtists = async () => {
    if (!artistKeyword.trim()) return
    setArtistLoading(true)
    try {
      const c = cookie || await getCookie(accountId)
      const res = await callApi('/search', { keywords: artistKeyword, type: 100, limit: 20, cookie: c })
      setArtists(res.data?.result?.artists || [])
    } catch {
      setMessage('搜索歌手失败')
    } finally {
      setArtistLoading(false)
    }
  }

  const loadArtistSongs = async (artist: Artist) => {
    setSelectedArtist(artist)
    setArtistSongLoading(true)
    try {
      const c = cookie || await getCookie(accountId)
      const res = await callApi('/artist/songs', { id: artist.id, limit: 500, order: 'hot', cookie: c })
      const songs = (res.data?.songs || []).map((s: any) => ({
        id: s.id, name: s.name, al: s.al || { picUrl: '' }, ar: s.ar || [],
      }))
      setArtistSongs(songs)
      setMessage(`${artist.name} - ${songs.length} 首`)
    } catch {
      setMessage('加载歌手歌曲失败')
    } finally {
      setArtistSongLoading(false)
    }
  }

  const addArtistSongsToPlaylist = async () => {
    if (!selectedArtist || artistSongs.length === 0) return
    setPlaylistLoading(true)
    const shuffled = [...artistSongs].sort(() => Math.random() - 0.5)
    const selected = shuffled.slice(0, Math.min(artistSongCount, artistSongs.length))
    setTracks(selected)
    setPlaylistName(`${selectedArtist.name} (${selected.length} 首)`)
    if (roomId) {
      const c = cookie || await getCookie(accountId)
      const ids = selected.map(t => t.id).join(',')
      await callApi('/listentogether/sync/list/command', {
        roomId, commandType: 'REPLACE', userId: account?.userId,
        version: clientSeqRef.current++, playMode: 'ORDER_LOOP',
        displayList: ids, randomList: ids, cookie: c,
      })
    }
    setMessage(`已加载 ${selectedArtist.name} 的 ${selected.length} 首歌`)
    setPlaylistLoading(false)
  }

  return (
    <div style={{ padding: 20, maxWidth: 880, margin: '0 auto' }}>
      <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 4px' }}>一起听</h2>
      <p style={{ color: '#666', fontSize: 13, margin: '0 0 20px' }}>创建或加入一起听房间，同步播放音乐</p>

      {/* Message */}
      <div style={{
        padding: '10px 14px', background: '#fff', borderRadius: 6,
        marginBottom: 16, fontSize: 13, color: '#666', border: '1px solid #e5e5e5',
      }}>{message}</div>

      {/* Audio Player */}
      <audio ref={audioRef} controls preload="auto" style={{ width: '100%', marginBottom: 20, borderRadius: 8 }} />

      {/* Account selection */}
      <div style={{
        background: '#fff', borderRadius: 8, padding: 16, marginBottom: 14,
        border: '1px solid #e5e5e5',
      }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>账号</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <select
            value={accountId}
            onChange={e => { setAccountId(e.target.value); setAccount(null); setCookie('') }}
            style={{
              flex: 1, padding: '8px 12px', background: '#f8f9fa', border: '1px solid #e5e5e5',
              borderRadius: 6, color: '#333', fontSize: 13, outline: 'none',
            }}
          >
            {accounts.length === 0 && <option value="">无可用账号</option>}
            {accounts.map(a => (
              <option key={a.id} value={a.id}>{a.name} ({a.nickname || '未命名'})</option>
            ))}
          </select>
          <button onClick={login} disabled={loading || !accountId} className="btn-primary">
            {account ? account.nickname : '获取登录状态'}
          </button>
        </div>
      </div>

      {/* Cookie login */}
      <div style={{
        background: '#fff', borderRadius: 8, padding: 16, marginBottom: 14,
        border: '1px solid #e5e5e5',
      }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>Cookie 登录</h3>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            placeholder="粘贴完整 cookie 字符串..." value={cookieInput}
            onChange={e => { setCookieInput(e.target.value); setCookieLoginName('') }}
            className="input" style={{ flex: 1, fontSize: 12 }}
          />
          <button onClick={loginByCookie} disabled={loading || !cookieInput.trim()} className="btn-primary">
            {loading ? '...' : '登录'}
          </button>
          {cookieLoginName && <span style={{ fontSize: 12, color: '#3fb950' }}>✓ {cookieLoginName}</span>}
          {cookieLoginName && <button onClick={() => { setCookieInput(''); setCookie(''); setCookieLoginName(''); setAccount(null) }} className="btn" style={{ fontSize: 11, padding: '4px 10px' }}>清除</button>}
        </div>
      </div>

      {/* Room management */}
      <div style={{
        background: '#fff', borderRadius: 8, padding: 16, marginBottom: 14,
        border: '1px solid #e5e5e5',
      }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>房间管理</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <button onClick={createRoom} disabled={loading || !account} className="btn">
            {loading ? '...' : '创建房间'}
          </button>
          <button onClick={() => setShowJoin(!showJoin)} className="btn">
            加入房间 {showJoin ? '▲' : '▼'}
          </button>
          {roomId && <>
            <button onClick={refreshRoom} disabled={loading} className="btn">刷新状态</button>
            <button onClick={closeRoom} disabled={loading} className="btn-danger">关闭房间</button>
          </>}
        </div>
        {showJoin && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <input
              placeholder="房间ID" value={roomId}
              onChange={e => setRoomId(e.target.value)}
              className="input"
            />
            <input
              placeholder="邀请者ID" value={inviterId}
              onChange={e => setInviterId(e.target.value)}
              className="input"
            />
            <button onClick={joinRoom} disabled={loading} className="btn-primary">加入</button>
          </div>
        )}
        {roomId && (
          <div style={{ fontSize: 12, color: '#666', padding: '8px 12px', background: '#f8f9fa', borderRadius: 6, wordBreak: 'break-all', marginBottom: 8 }}>
            分享: https://st.music.163.com/listen-together/share/?roomId={roomId}&inviterId={inviterId}
          </div>
        )}
        {roomUsers.length > 0 && (
          <div>
            <h4 style={{ fontSize: 13, margin: '10px 0 6px' }}>在线用户 ({roomUsers.length})</h4>
            {roomUsers.map(u => (
              <div key={u.userId} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0', borderBottom: '1px solid #e5e5e5' }}>
                <img src={u.avatarUrl} alt="" style={{ width: 32, height: 32, borderRadius: '50%' }} />
                <span style={{ fontSize: 13 }}>{u.nickname}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Playlist */}
      <div style={{
        background: '#fff', borderRadius: 8, padding: 16, marginBottom: 14,
        border: '1px solid #e5e5e5',
      }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>
          播放列表 {playlistName && <span style={{ fontWeight: 400, color: '#666' }}>- {playlistName}</span>}
        </h3>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <input
            placeholder="歌单ID" value={playlistId}
            onChange={e => setPlaylistId(e.target.value)}
            className="input"
          />
          <button onClick={loadPlaylist} disabled={playlistLoading} className="btn">
            {playlistLoading ? '加载中...' : '加载歌单'}
          </button>
        </div>
        <div style={{ maxHeight: 320, overflowY: 'auto' }}>
          {tracks.map(t => (
            <div
              key={t.id}
              onClick={() => gotoTrack(t.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 10, padding: '10px 8px',
                borderBottom: '1px solid #e5e5e5', cursor: 'pointer',
                background: playingTrackId === t.id ? '#e8f0fe' : 'transparent',
                opacity: trackLoading && playingTrackId === t.id ? 0.5 : 1,
              }}
            >
              <img src={t.al?.picUrl} alt="" style={{ width: 36, height: 36, borderRadius: 4, flexShrink: 0 }} />
              <span style={{ fontSize: 13, flex: 1 }}>{t.name}</span>
              <span style={{ fontSize: 11, color: '#666' }}>{t.ar?.[0]?.name}</span>
              {trackLoading && playingTrackId === t.id && (
                <span style={{ fontSize: 11, color: '#d29922' }}>加载中</span>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Artist selection */}
      <div style={{
        background: '#fff', borderRadius: 8, padding: 16, marginBottom: 14,
        border: '1px solid #e5e5e5',
      }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>指定歌手</h3>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <input
            placeholder="搜索歌手..." value={artistKeyword}
            onChange={e => setArtistKeyword(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') searchArtists() }}
            className="input" style={{ flex: 1 }}
          />
          <button onClick={searchArtists} disabled={artistLoading} className="btn">
            {artistLoading ? '...' : '搜索'}
          </button>
        </div>
        {artists.length > 0 && !selectedArtist && (
          <div style={{ maxHeight: 160, overflow: 'auto', border: '1px solid #e5e5e5', borderRadius: 6, padding: 4 }}>
            {artists.map(a => (
              <div key={a.id} onClick={() => loadArtistSongs(a)} style={{
                padding: '8px 10px', borderRadius: 4, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, fontSize: 13,
                borderBottom: '1px solid #f0f0f0',
              }}>
                <img src={a.img1v1Url} alt="" style={{ width: 32, height: 32, borderRadius: '50%' }} />
                <span style={{ flex: 1 }}>{a.name}</span>
                <span style={{ fontSize: 11, color: '#1890ff' }}>加载</span>
              </div>
            ))}
          </div>
        )}
        {selectedArtist && (
          <div style={{ padding: '12px 14px', background: '#f8f9fa', borderRadius: 6 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{selectedArtist.name}</span>
              <span style={{ fontSize: 11, color: '#666' }}>{artistSongs.length} 首</span>
              {artistSongLoading && <span style={{ fontSize: 11, color: '#d29922' }}>加载中...</span>}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: '#666' }}>添加</span>
              <select value={artistSongCount} onChange={e => setArtistSongCount(Number(e.target.value))} className="input" style={{ width: 80, fontSize: 12, padding: '4px 8px' }}>
                {[5, 10, 15, 20, 30, 50].map(n => <option key={n} value={n}>{n}</option>)}
                <option value={artistSongs.length}>全部</option>
              </select>
              <span style={{ fontSize: 12, color: '#666' }}>首</span>
              <button onClick={addArtistSongsToPlaylist} disabled={playlistLoading || artistSongs.length === 0} className="btn-primary" style={{ padding: '6px 14px', fontSize: 12 }}>
                {playlistLoading ? '加载中...' : '添加到播放列表'}
              </button>
              <button onClick={() => { setSelectedArtist(null); setArtists([]); setArtistSongs([]) }} className="btn" style={{ fontSize: 12, padding: '6px 12px' }}>取消</button>
            </div>
          </div>
        )}
      </div>

      {/* Playback controls */}
      <div style={{
        background: '#fff', borderRadius: 8, padding: 16,
        border: '1px solid #e5e5e5',
      }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>播放控制</h3>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button onClick={play} className="btn">播放</button>
          <button onClick={pause} className="btn">暂停</button>
          <button onClick={seekSync} disabled={!roomId} className="btn">同步进度</button>
        </div>
      </div>

      <style>{`
        .btn { padding: 8px 16px; border-radius: 6px; border: 1px solid #e5e5e5; font-size: 13px; cursor: pointer; background: #f8f9fa; color: #333; }
        .btn:hover { background: #e5e5e5; }
        .btn:disabled { opacity: .4; cursor: not-allowed; }
        .btn-primary { padding: 8px 16px; border-radius: 6px; border: 1px solid rgba(240,246,252,0.1); font-size: 13px; cursor: pointer; background: #238636; color: #fff; }
        .btn-primary:hover { opacity: .85; }
        .btn-primary:disabled { opacity: .4; cursor: not-allowed; }
        .btn-danger { padding: 8px 16px; border-radius: 6px; border: 1px solid #f85149; font-size: 13px; cursor: pointer; background: transparent; color: #f85149; }
        .btn-danger:hover { background: #f851491a; }
        .btn-danger:disabled { opacity: .4; cursor: not-allowed; }
        .input { padding: 8px 12px; background: #f8f9fa; border: 1px solid #e5e5e5; border-radius: 6px; color: #333; font-size: 13px; outline: none; min-width: 140px; }
        .input:focus { border-color: #58a6ff; }
      `}</style>
    </div>
  )
}
