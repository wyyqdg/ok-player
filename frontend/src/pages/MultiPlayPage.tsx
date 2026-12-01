import { useState, useRef, useCallback } from 'react'
import { callApi } from '../api/client'

interface Account {
  id: string
  phone?: string
  email?: string
  cookie: string
  nickname?: string
  avatar?: string
  uid: number
}

interface Song {
  id: number
  name: string
  artists: { id: number; name: string }[]
  duration: number
}

interface Artist {
  id: number
  name: string
  picUrl?: string
}

interface ThreadLog {
  accountId: string
  index: number
  song: Song
  status: 'pending' | 'playing' | 'done' | 'error'
  message: string
  timestamp: number
}

interface ThreadTask {
  accountId: string
  songs: Song[]
  currentIndex: number
  status: 'running' | 'paused' | 'done' | 'error'
  logs: ThreadLog[]
  totalPlayed: number
}

export default function MultiPlayPage() {
  const [accounts] = useState<Account[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('ncm_accounts') || '[]')
    } catch { return [] }
  })
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([])
  const [songs, setSongs] = useState<Song[]>([])
  const [searchKeyword, setSearchKeyword] = useState('')
  const [searchResults, setSearchResults] = useState<Song[]>([])
  const [searching, setSearching] = useState(false)
  const [threads, setThreads] = useState<ThreadTask[]>([])
  const [isRunning, setIsRunning] = useState(false)
  const [threadsPerAccount, setThreadsPerAccount] = useState(1)
  const [delayMs, setDelayMs] = useState(2000)
  const [totalPlayed, setTotalPlayed] = useState(0)
  const [totalErrors, setTotalErrors] = useState(0)
  const [searchType, setSearchType] = useState<'song' | 'playlist' | 'artist'>('song')
  const [playlistId, setPlaylistId] = useState('')
  const [artistKeyword, setArtistKeyword] = useState('')
  const [artistResults, setArtistResults] = useState<Artist[]>([])
  const [selectedArtist, setSelectedArtist] = useState<Artist | null>(null)
  const [artistSongs, setArtistSongs] = useState<Song[]>([])
  const [randomCount, setRandomCount] = useState(10)
  const [shuffleArtistSongs, setShuffleArtistSongs] = useState(true)
  const stopRef = useRef(false)

  const getAccountKey = (acc: Account) => acc.id

  const toggleAccount = (key: string) => {
    setSelectedAccounts(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    )
  }

  const searchSongs = async () => {
    if (!searchKeyword.trim()) return
    setSearching(true)
    setSearchResults([])
    try {
      const res = await callApi('/search', {
        keywords: searchKeyword,
        type: 1,
        limit: 30
      })
      if (res.data?.result?.songs) {
        const results: Song[] = res.data.result.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          duration: s.duration || s.dt || 0,
        }))
        setSearchResults(results)
      }
    } finally {
      setSearching(false)
    }
  }

  const loadPlaylistSongs = async () => {
    if (!playlistId.trim()) return
    setSearching(true)
    setSearchResults([])
    try {
      const res = await callApi('/playlist/track/all', { id: playlistId, limit: 500 })
      if (res.data?.songs) {
        const results: Song[] = res.data.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: (s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          duration: s.dt || 0,
        }))
        setSearchResults(results)
      }
    } finally {
      setSearching(false)
    }
  }

  const searchArtists = async () => {
    if (!artistKeyword.trim()) return
    setSearching(true)
    setArtistResults([])
    setSelectedArtist(null)
    setArtistSongs([])
    try {
      const res = await callApi('/search', {
        keywords: artistKeyword,
        type: 100,
        limit: 20
      })
      if (res.data?.result?.artists) {
        setArtistResults(res.data.result.artists)
      }
    } finally {
      setSearching(false)
    }
  }

  const loadArtistSongs = async (artist: Artist) => {
    setSelectedArtist(artist)
    setArtistSongs([])
    setSearching(true)
    try {
      const res = await callApi('/artist/songs', { id: artist.id, limit: 500, order: 'hot' })
      if (res.data?.songs) {
        const songList: Song[] = res.data.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: (s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          duration: s.dt || 0,
        }))
        setArtistSongs(songList)
      }
    } finally {
      setSearching(false)
    }
  }

  const addArtistSongsToQueue = () => {
    let songsToAdd = [...artistSongs]
    if (shuffleArtistSongs) {
      // Fisher-Yates shuffle
      for (let i = songsToAdd.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[songsToAdd[i], songsToAdd[j]] = [songsToAdd[j], songsToAdd[i]]
      }
    }
    const final = songsToAdd.slice(0, randomCount)
    setSongs(prev => {
      const existingIds = new Set(prev.map(s => s.id))
      const newSongs = final.filter(s => !existingIds.has(s.id))
      return [...prev, ...newSongs]
    })
    setArtistSongs([])
    setArtistResults([])
    setSelectedArtist(null)
  }

  const addSongsToQueue = () => {
    setSongs(prev => {
      const existingIds = new Set(prev.map(s => s.id))
      const newSongs = searchResults.filter(s => !existingIds.has(s.id))
      return [...prev, ...newSongs]
    })
    setSearchResults([])
  }

  const removeSong = (id: number) => {
    setSongs(prev => prev.filter(s => s.id !== id))
  }

  const startMultiPlay = useCallback(async () => {
    if (selectedAccounts.length === 0 || songs.length === 0) return

    stopRef.current = false
    setIsRunning(true)
    setTotalPlayed(0)
    setTotalErrors(0)

    const selectedAccs = accounts.filter(acc => selectedAccounts.includes(getAccountKey(acc)))
    const actualThreadsPerAccount = Math.min(threadsPerAccount, 5)

    const threadTasks: ThreadTask[] = []
    selectedAccs.forEach(acc => {
      for (let t = 0; t < actualThreadsPerAccount; t++) {
        const threadIndex = selectedAccs.indexOf(acc) * actualThreadsPerAccount + t
        const totalThreads = selectedAccs.length * actualThreadsPerAccount
        const startIdx = Math.floor((threadIndex * songs.length) / totalThreads)
        const endIdx = Math.floor(((threadIndex + 1) * songs.length) / totalThreads)
        const threadSongs = songs.slice(startIdx, endIdx)
        if (threadSongs.length === 0) return

        threadTasks.push({
          accountId: getAccountKey(acc),
          songs: threadSongs,
          currentIndex: 0,
          status: 'running',
          logs: [],
          totalPlayed: 0,
        })
      }
    })

    setThreads(threadTasks)

    let played = 0
    let errors = 0

    const runThread = async (task: ThreadTask, acc: Account) => {
      for (let i = 0; i < task.songs.length; i++) {
        if (stopRef.current) {
          task.status = 'paused'
          break
        }

        task.currentIndex = i
        const song = task.songs[i]

        const logEntry: ThreadLog = {
          accountId: task.accountId,
          index: i,
          song,
          status: 'playing',
          message: `开始打卡`,
          timestamp: Date.now(),
        }
        task.logs.unshift(logEntry)

        try {
          const cookieWithAcc = acc.cookie
          const res = await callApi('/scrobble/v1', {
            id: song.id,
            sourceid: song.id,
            time: Math.floor((song.duration || 240000) / 1000),
            cookie: cookieWithAcc,
          })

          if (res.data?.code === 200) {
            logEntry.status = 'done'
            logEntry.message = '打卡成功'
            played++
            task.totalPlayed++
            setTotalPlayed(played)
          } else {
            logEntry.status = 'error'
            logEntry.message = `打卡失败: ${res.data?.message || '未知错误'}`
            errors++
            setTotalErrors(errors)
          }
        } catch (e: any) {
          logEntry.status = 'error'
          logEntry.message = `请求异常: ${e.message}`
          errors++
          setTotalErrors(errors)
        }

        setThreads(prev => [...prev])

        if (!stopRef.current && i < task.songs.length - 1) {
          await new Promise(resolve => setTimeout(resolve, delayMs))
        }
      }

      if (!stopRef.current) {
        task.status = 'done'
      }
      setThreads(prev => [...prev])
    }

    const promises = threadTasks.map(task => {
      const acc = selectedAccs.find(a => getAccountKey(a) === task.accountId)!
      return runThread(task, acc)
    })

    await Promise.all(promises)

    if (!stopRef.current) {
      setIsRunning(false)
    }
  }, [selectedAccounts, songs, accounts, threadsPerAccount, delayMs])

  const stopAll = () => {
    stopRef.current = true
    setIsRunning(false)
  }

  const clearAll = () => {
    setSongs([])
    setSearchResults([])
    setThreads([])
    setTotalPlayed(0)
    setTotalErrors(0)
  }

  const formatDuration = (ms: number) => {
    const minutes = Math.floor(ms / 60000)
    const seconds = Math.floor((ms % 60000) / 1000)
    return `${minutes}:${seconds.toString().padStart(2, '0')}`
  }

  const formatTime = (ts: number) => {
    const d = new Date(ts)
    return d.toLocaleTimeString()
  }

  const selectedAccCount = selectedAccounts.length
  const totalSongs = songs.length
  const estimatedDuration = totalSongs * delayMs / 1000

  return (
    <div className="multiplay-page">
      <h2 className="mb-3">
        <span aria-hidden="true">🔥</span> 多线程播放模拟器
      </h2>
      <p className="text-muted mb-4">
        使用多个账号同时模拟播放歌曲，每个线程独立运行，自动打卡记录播放数据。
      </p>

      <div className="row g-3">
        {/* Account Selection */}
        <div className="col-12 col-lg-6">
          <div className="card">
            <div className="card-header">
              <h5 className="mb-0">
                <span aria-hidden="true">👥</span> 选择账号 ({selectedAccCount}/{accounts.length})
              </h5>
            </div>
            <div className="card-body">
              {accounts.length === 0 ? (
                <div className="alert alert-warning">
                  暂无账号，请先到「账号管理」页面添加账号。
                </div>
              ) : (
                <div className="account-list">
                  {accounts.map(acc => {
                    const key = getAccountKey(acc)
                    const isSelected = selectedAccounts.includes(key)
                    return (
                      <div
                        key={key}
                        className={`account-item ${isSelected ? 'selected' : ''}`}
                        onClick={() => toggleAccount(key)}
                        role="checkbox"
                        aria-checked={isSelected}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') toggleAccount(key) }}
                      >
                        <div className="form-check">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleAccount(key)}
                            aria-label={`选择账号 ${acc.nickname || key}`}
                          />
                          <label className="form-check-label">
                            {acc.avatar && (
                              <img src={acc.avatar} alt="" className="account-avatar me-2" />
                            )}
                            <span className="account-name">{acc.nickname || key}</span>
                            <span className="account-id text-muted ms-1">({key})</span>
                          </label>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Search & Song Selection */}
        <div className="col-12 col-lg-6">
          <div className="card">
            <div className="card-header">
              <h5 className="mb-0">
                <span aria-hidden="true">🎵</span> 选择歌曲 ({totalSongs} 首)
              </h5>
            </div>
            <div className="card-body">
              <div className="btn-group btn-group-sm mb-3" role="group" aria-label="搜索类型">
                <button
                  className={`btn ${searchType === 'song' ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => setSearchType('song')}
                >
                  单曲搜索
                </button>
                <button
                  className={`btn ${searchType === 'playlist' ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => setSearchType('playlist')}
                >
                  歌单导入
                </button>
                <button
                  className={`btn ${searchType === 'artist' ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => setSearchType('artist')}
                >
                  歌手随机
                </button>
              </div>

              {searchType === 'artist' && (
                <>
                  <div className="input-group mb-3">
                    <input
                      type="text"
                      className="form-control"
                      placeholder="输入歌手名字..."
                      value={artistKeyword}
                      onChange={(e) => setArtistKeyword(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') searchArtists() }}
                      aria-label="歌手搜索关键词"
                    />
                    <button
                      className="btn btn-primary"
                      onClick={searchArtists}
                      disabled={searching}
                    >
                      {searching ? '搜索中...' : '搜索歌手'}
                    </button>
                  </div>

                  {artistResults.length > 0 && !selectedArtist && (
                    <div className="search-results mb-3">
                      <small className="text-muted mb-2 d-block">选择一位歌手：</small>
                      <div className="search-result-list">
                        {artistResults.map(artist => (
                          <div
                            key={artist.id}
                            className="search-result-item"
                            onClick={() => loadArtistSongs(artist)}
                            style={{ cursor: 'pointer' }}
                          >
                            <span className="song-name">🎤 {artist.name}</span>
                            <button className="btn btn-sm btn-outline-primary ms-2">
                              加载歌曲
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedArtist && artistSongs.length > 0 && (
                    <div className="search-results mb-3">
                      <div className="d-flex justify-content-between align-items-center mb-2">
                        <small className="text-muted">
                          🎤 {selectedArtist.name} - 共 {artistSongs.length} 首歌曲
                        </small>
                      </div>
                      <div className="d-flex gap-2 align-items-center mb-2">
                        <label className="form-label mb-0" style={{ fontSize: 12 }}>随机选取：</label>
                        <select
                          className="form-select form-select-sm"
                          style={{ width: 'auto' }}
                          value={randomCount}
                          onChange={(e) => setRandomCount(Number(e.target.value))}
                          aria-label="随机歌曲数量"
                        >
                          {[5, 10, 15, 20, 30, 50, 100].map(n => (
                            <option key={n} value={n}>{n} 首</option>
                          ))}
                          <option value={artistSongs.length}>全部 ({artistSongs.length} 首)</option>
                        </select>
                        <div className="form-check form-check-inline ms-2">
                          <input
                            className="form-check-input"
                            type="checkbox"
                            id="shuffle-check"
                            checked={shuffleArtistSongs}
                            onChange={(e) => setShuffleArtistSongs(e.target.checked)}
                          />
                          <label className="form-check-label" htmlFor="shuffle-check" style={{ fontSize: 12 }}>
                            随机排序
                          </label>
                        </div>
                      </div>
                      <button className="btn btn-sm btn-success mb-2" onClick={addArtistSongsToQueue}>
                        添加 {Math.min(randomCount, artistSongs.length)} 首歌曲到列表
                      </button>
                      <div className="search-result-list" style={{ maxHeight: 200 }}>
                        {artistSongs.slice(0, 10).map(song => (
                          <div key={song.id} className="search-result-item">
                            <span className="song-name">{song.name}</span>
                            <span className="song-artist text-muted ms-1">
                              - {song.artists.map(a => a.name).join('/')}
                            </span>
                          </div>
                        ))}
                        {artistSongs.length > 10 && (
                          <div className="text-muted text-center py-1" style={{ fontSize: 12 }}>
                            ...还有 {artistSongs.length - 10} 首
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}

              {searchType === 'song' ? (
                <div className="input-group mb-3">
                  <input
                    type="text"
                    className="form-control"
                    placeholder="输入歌曲名、歌手名..."
                    value={searchKeyword}
                    onChange={(e) => setSearchKeyword(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') searchSongs() }}
                    aria-label="搜索关键词"
                  />
                  <button
                    className="btn btn-primary"
                    onClick={searchSongs}
                    disabled={searching}
                  >
                    {searching ? '搜索中...' : '搜索'}
                  </button>
                </div>
              ) : (
                <div className="input-group mb-3">
                  <input
                    type="text"
                    className="form-control"
                    placeholder="输入歌单ID..."
                    value={playlistId}
                    onChange={(e) => setPlaylistId(e.target.value)}
                    aria-label="歌单ID"
                  />
                  <button
                    className="btn btn-primary"
                    onClick={loadPlaylistSongs}
                    disabled={searching}
                  >
                    {searching ? '加载中...' : '加载'}
                  </button>
                </div>
              )}

              {searchResults.length > 0 && (
                <div className="search-results mb-3">
                  <div className="d-flex justify-content-between align-items-center mb-2">
                    <small className="text-muted">找到 {searchResults.length} 首歌曲</small>
                    <button className="btn btn-sm btn-success" onClick={addSongsToQueue}>
                      全部添加
                    </button>
                  </div>
                  <div className="search-result-list">
                    {searchResults.map(song => (
                      <div key={song.id} className="search-result-item">
                        <span className="song-name">{song.name}</span>
                        <span className="song-artist text-muted ms-1">
                          - {song.artists.map(a => a.name).join('/')}
                        </span>
                        <button
                          className="btn btn-sm btn-outline-primary ms-2"
                          onClick={() => setSongs(prev => [...prev, song])}
                        >
                          +
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {songs.length > 0 && (
                <div className="song-queue">
                  <h6>已添加歌曲 ({songs.length})</h6>
                  <div className="queue-list">
                    {songs.map((song, idx) => (
                      <div key={`${song.id}-${idx}`} className="queue-item">
                        <span className="queue-index">{idx + 1}</span>
                        <span className="queue-name">{song.name}</span>
                        <span className="queue-duration text-muted ms-1">
                          {formatDuration(song.duration)}
                        </span>
                        <button
                          className="btn btn-sm btn-outline-danger ms-2"
                          onClick={() => removeSong(song.id)}
                          aria-label={`移除 ${song.name}`}
                        >
                          x
                        </button>
                      </div>
                    ))}
                  </div>
                  <button className="btn btn-sm btn-outline-danger mt-2" onClick={clearAll}>
                    清空列表
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Thread Settings */}
        <div className="col-12">
          <div className="card">
            <div className="card-header">
              <h5 className="mb-0">
                <span aria-hidden="true">⚙️</span> 线程设置
              </h5>
            </div>
            <div className="card-body">
              <div className="row g-3">
                <div className="col-6 col-md-3">
                  <label htmlFor="threads-per-account" className="form-label">
                    每账号线程数: {threadsPerAccount}
                  </label>
                  <input
                    type="range"
                    className="form-range"
                    id="threads-per-account"
                    min={1}
                    max={5}
                    value={threadsPerAccount}
                    onChange={(e) => setThreadsPerAccount(Number(e.target.value))}
                  />
                </div>
                <div className="col-6 col-md-3">
                  <label htmlFor="delay-ms" className="form-label">
                    打卡间隔: {delayMs / 1000}s
                  </label>
                  <input
                    type="range"
                    className="form-range"
                    id="delay-ms"
                    min={500}
                    max={10000}
                    step={500}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Number(e.target.value))}
                  />
                </div>
                <div className="col-12 col-md-6">
                  <div className="thread-stats">
                    <div className="stat-item">
                      <span className="stat-label">预计线程总数</span>
                      <span className="stat-value">{selectedAccCount * threadsPerAccount}</span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-label">每线程歌曲数</span>
                      <span className="stat-value">
                        {selectedAccCount * threadsPerAccount > 0
                          ? Math.ceil(totalSongs / (selectedAccCount * threadsPerAccount))
                          : 0}
                      </span>
                    </div>
                    <div className="stat-item">
                      <span className="stat-label">预计耗时</span>
                      <span className="stat-value">~{Math.ceil(estimatedDuration / 60)}分钟</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Control & Status */}
        <div className="col-12">
          <div className="card">
            <div className="card-header d-flex justify-content-between align-items-center">
              <h5 className="mb-0">
                <span aria-hidden="true">🚀</span> 运行控制
              </h5>
              <div className="control-buttons">
                {!isRunning ? (
                  <button
                    className="btn btn-success"
                    onClick={startMultiPlay}
                    disabled={selectedAccCount === 0 || songs.length === 0}
                  >
                    <span aria-hidden="true">▶️</span> 开始多线程播放
                  </button>
                ) : (
                  <button className="btn btn-danger" onClick={stopAll}>
                    <span aria-hidden="true">⏹️</span> 停止全部
                  </button>
                )}
              </div>
            </div>
            <div className="card-body">
              <div className="status-bar mb-3">
                <div className="status-item">
                  <span className="status-label">总进度</span>
                  <div className="progress" style={{ flex: 1, minWidth: 200 }}>
                    <div
                      className="progress-bar"
                      role="progressbar"
                      style={{ width: `${totalSongs > 0 ? (totalPlayed / totalSongs) * 100 : 0}%` }}
                      aria-valuenow={totalPlayed}
                      aria-valuemin={0}
                      aria-valuemax={totalSongs}
                    >
                      {totalPlayed}/{totalSongs}
                    </div>
                  </div>
                </div>
                <div className="status-counters">
                  <span className="badge bg-success me-2">成功: {totalPlayed}</span>
                  <span className="badge bg-danger">失败: {totalErrors}</span>
                </div>
              </div>

              {threads.length > 0 && (
                <div className="threads-monitor">
                  <h6>线程监控 ({threads.length} 个线程)</h6>
                  <div className="threads-list">
                    {threads.map((thread, idx) => (
                      <div key={idx} className={`thread-item status-${thread.status}`}>
                        <div className="thread-header">
                          <span className="thread-account">
                            {thread.accountId}
                          </span>
                          <span className="thread-status">
                            {thread.status === 'running' && '🔄 运行中'}
                            {thread.status === 'paused' && '⏸️ 已暂停'}
                            {thread.status === 'done' && '✅ 已完成'}
                            {thread.status === 'error' && '❌ 异常'}
                          </span>
                          <span className="thread-progress">
                            {thread.totalPlayed}/{thread.songs.length}
                          </span>
                        </div>
                        <div className="progress thread-progress-bar">
                          <div
                            className={`progress-bar ${thread.status === 'done' ? 'bg-success' : thread.status === 'error' ? 'bg-danger' : ''}`}
                            style={{
                              width: `${thread.songs.length > 0 ? (thread.totalPlayed / thread.songs.length) * 100 : 0}%`
                            }}
                          />
                        </div>
                        {thread.logs.length > 0 && (
                          <div className="thread-logs">
                            {thread.logs.slice(0, 3).map((log, logIdx) => (
                              <div key={logIdx} className={`log-entry log-${log.status}`}>
                                <span className="log-time">{formatTime(log.timestamp)}</span>
                                <span className="log-song">{log.song.name}</span>
                                <span className="log-msg">{log.message}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        .multiplay-page { padding: 1rem; }
        .account-list { max-height: 250px; overflow-y: auto; }
        .account-item {
          padding: 8px 12px; border-radius: 6px; cursor: pointer;
          transition: background 0.15s; margin-bottom: 4px;
        }
        .account-item:hover { background: #f0f0f0; }
        .account-item.selected { background: #e3f2fd; border: 1px solid #90caf9; }
        .account-avatar { width: 28px; height: 28px; border-radius: 50%; object-fit: cover; }
        .account-name { font-weight: 500; }
        .account-id { font-size: 12px; }
        .search-result-list {
          max-height: 200px; overflow-y: auto; border: 1px solid #eee;
          border-radius: 6px; padding: 8px;
        }
        .search-result-item {
          padding: 4px 8px; border-radius: 4px; display: flex; align-items: center;
        }
        .search-result-item:hover { background: #f5f5f5; }
        .song-name { flex: 1; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .queue-list { max-height: 150px; overflow-y: auto; }
        .queue-item {
          padding: 4px 8px; display: flex; align-items: center; gap: 8px;
          border-bottom: 1px solid #f0f0f0;
        }
        .queue-index { width: 24px; text-align: center; color: #999; font-size: 12px; }
        .queue-name { flex: 1; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .queue-duration { font-size: 11px; }
        .thread-stats { display: flex; gap: 16px; flex-wrap: wrap; }
        .stat-item { display: flex; flex-direction: column; }
        .stat-label { font-size: 12px; color: #666; }
        .stat-value { font-size: 18px; font-weight: 600; }
        .status-bar { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
        .status-item { display: flex; align-items: center; gap: 8px; flex: 1; }
        .status-label { font-size: 13px; white-space: nowrap; }
        .threads-list { max-height: 300px; overflow-y: auto; }
        .thread-item {
          padding: 10px; border: 1px solid #eee; border-radius: 6px; margin-bottom: 8px;
        }
        .thread-item.status-running { border-left: 3px solid #2196f3; }
        .thread-item.status-done { border-left: 3px solid #4caf50; }
        .thread-item.status-paused { border-left: 3px solid #ff9800; }
        .thread-item.status-error { border-left: 3px solid #f44336; }
        .thread-header { display: flex; justify-content: space-between; align-items: center; font-size: 13px; margin-bottom: 4px; }
        .thread-account { font-weight: 600; }
        .thread-progress { color: #666; }
        .thread-progress-bar { height: 4px; margin-bottom: 6px; }
        .thread-logs { font-size: 11px; }
        .log-entry { display: flex; gap: 8px; padding: 2px 0; }
        .log-time { color: #999; white-space: nowrap; }
        .log-song { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .log-msg { white-space: nowrap; }
        .log-done .log-msg { color: #4caf50; }
        .log-error .log-msg { color: #f44336; }
      `}</style>
    </div>
  )
}
