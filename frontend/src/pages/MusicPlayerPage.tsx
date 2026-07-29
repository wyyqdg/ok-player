import { useState, useRef, useEffect, useCallback } from 'react'
import { callApi } from '../api/client'

interface Song {
  id: number
  name: string
  artists: { id: number; name: string }[]
  album: { id: number; name: string; picUrl?: string }
  duration: number
  url?: string
}

interface Artist {
  id: number
  name: string
  picUrl?: string
}

type PlayMode = 'minutes' | 'count' | 'both' | 'random'

export default function MusicPlayerPage() {
  const [searchKeyword, setSearchKeyword] = useState('')
  const [artists, setArtists] = useState<Artist[]>([])
  const [selectedArtist, setSelectedArtist] = useState<Artist | null>(null)
  const [songs, setSongs] = useState<Song[]>([])
  const [currentSong, setCurrentSong] = useState<Song | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [playMode, setPlayMode] = useState<PlayMode>('random')
  const [minutes, setMinutes] = useState(10)
  const [songCount, setSongCount] = useState(10)
  const [playedCount, setPlayedCount] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [remaining, setRemaining] = useState(0)
  const [loading, setLoading] = useState(false)
  const [searching, setSearching] = useState(false)
  const [queue, setQueue] = useState<Song[]>([])
  const [showLyrics, setShowLyrics] = useState(false)
  const [lyricText, setLyricText] = useState('')
  const [randomSeed, setRandomSeed] = useState(Date.now())
  const audioRef = useRef<HTMLAudioElement>(null)
  const timerRef = useRef<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const searchArtists = async () => {
    if (!searchKeyword.trim()) return
    setSearching(true)
    try {
      const res = await callApi('/search', { keywords: searchKeyword, type: 100, limit: 20 })
      if (res.data?.result?.artists) {
        setArtists(res.data.result.artists)
      }
    } finally {
      setSearching(false)
    }
  }

  // Get ALL songs from artist (with pagination)
  const selectArtist = async (artist: Artist) => {
    setSelectedArtist(artist)
    setLoading(true)
    setSongs([])
    try {
      // Get all songs with high limit
      const res = await callApi('/artist/songs', { id: artist.id, limit: 500, order: 'hot' })
      if (res.data?.songs) {
        const songList = res.data.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: s.ar || [],
          album: s.al || {},
          duration: s.dt || 0,
        }))
        setSongs(songList)
      }
    } finally {
      setLoading(false)
    }
  }

  // Shuffle array using seed
  function shuffleArray<T>(array: T[], seed: number): T[] {
    const shuffled = [...array]
    let s = seed
    for (let i = shuffled.length - 1; i > 0; i--) {
      s = (s * 1103515245 + 12345) & 0x7fffffff
      const j = s % (i + 1)
      ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
    }
    return shuffled
  }

  const getSongUrl = async (songId: number): Promise<string> => {
    const res = await callApi('/song/url/v1', { id: songId, level: 'exhigh' })
    if (res.data?.data?.[0]?.url) {
      return res.data.data[0].url
    }
    const res2 = await callApi('/song/url', { id: songId, br: 320000 })
    return res2.data?.data?.[0]?.url || ''
  }

  const getLyrics = async (songId: number) => {
    const res = await callApi('/lyric', { id: songId })
    setLyricText(res.data?.lrc?.lyric || '暂无歌词')
    setShowLyrics(true)
  }

  const startPlayback = async () => {
    if (!songs.length) return
    setLoading(true)

    let playSongs: Song[]

    if (playMode === 'random') {
      // Shuffle all artist songs
      const shuffled = shuffleArray(songs, randomSeed)
      // Pick random count (default 10) or all if less
      const count = Math.min(songCount, shuffled.length)
      playSongs = shuffled.slice(0, count)
    } else {
      const count = playMode === 'minutes' ? 50 : Math.min(songCount, songs.length)
      playSongs = songs.slice(0, count)
    }

    const songsWithUrls: Song[] = []
    for (let i = 0; i < playSongs.length; i++) {
      try {
        const url = await getSongUrl(playSongs[i].id)
        if (url) {
          songsWithUrls.push({ ...playSongs[i], url })
        }
      } catch (e) {
        // skip songs without URL
      }
      // Small delay between URL fetches to avoid rate limiting
      if (i < playSongs.length - 1) {
        await new Promise(r => setTimeout(r, 200))
      }
    }

    if (songsWithUrls.length === 0) {
      setLoading(false)
      alert('无法获取歌曲播放链接，可能是版权限制')
      return
    }

    setQueue(songsWithUrls)
    setCurrentSong(songsWithUrls[0])
    setPlayedCount(0)
    setElapsed(0)
    setLoading(false)

    setTimeout(() => {
      if (audioRef.current) {
        audioRef.current.src = songsWithUrls[0].url!
        audioRef.current.play()
        setIsPlaying(true)
      }
    }, 300)
  }

  useEffect(() => {
    if (isPlaying) {
      timerRef.current = window.setInterval(() => {
        setElapsed(prev => {
          const next = prev + 1
          if ((playMode === 'minutes' || playMode === 'both') && next >= minutes * 60) {
            stopPlayback()
          }
          return next
        })
      }, 1000)
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current)
      }
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [isPlaying, playMode, minutes])

  useEffect(() => {
    if (playMode === 'minutes' || playMode === 'both') {
      setRemaining(Math.max(0, minutes * 60 - elapsed))
    }
  }, [elapsed, playMode, minutes])

  const stopPlayback = useCallback(() => {
    setIsPlaying(false)
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.src = ''
    }
  }, [])

  const handleSongEnd = useCallback(() => {
    const currentIdx = queue.findIndex(s => s.id === currentSong?.id)
    const nextIdx = currentIdx + 1
    const newPlayedCount = playedCount + 1
    setPlayedCount(newPlayedCount)

    if ((playMode === 'count' || playMode === 'both' || playMode === 'random') && newPlayedCount >= Math.min(songCount, queue.length)) {
      stopPlayback()
      return
    }

    if (nextIdx < queue.length) {
      setCurrentSong(queue[nextIdx])
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.src = queue[nextIdx].url!
          audioRef.current.play()
        }
      }, 300)
    } else {
      stopPlayback()
    }
  }, [queue, currentSong, playedCount, playMode, songCount, stopPlayback])

  const togglePlay = () => {
    if (audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause()
        setIsPlaying(false)
      } else {
        audioRef.current.play()
        setIsPlaying(true)
      }
    }
  }

  const shuffleNow = () => {
    setRandomSeed(Date.now())
    if (songs.length > 0) {
      const shuffled = shuffleArray(songs, Date.now())
      setSongs([...shuffled])
    }
  }

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') searchArtists()
  }

  const displaySongs = playMode === 'random' ? shuffleArray(songs, randomSeed).slice(0, songCount) : songs.slice(0, playMode === 'minutes' ? 50 : songCount)

  return (
    <div className="player-page">
      <audio
        ref={audioRef}
        onEnded={handleSongEnd}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        crossOrigin="anonymous"
        aria-label="音乐播放器"
      />

      <header className="player-header">
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>🎵 智能播放器</h1>
        <p className="text-muted mb-0" style={{ fontSize: 12 }}>搜索歌手 → 随机/顺序播放 → 支持全部歌曲</p>
      </header>

      <section className="player-card" aria-label="搜索歌手">
        <label htmlFor="artist-search" className="param-label">第一步：搜索歌手</label>
        <div className="d-flex gap-2">
          <input
            ref={searchInputRef}
            id="artist-search"
            type="search"
            className="form-control param-input"
            placeholder="输入歌手名字，如：周杰伦"
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
          <button
            className="btn-call"
            onClick={searchArtists}
            disabled={searching}
            style={{ whiteSpace: 'nowrap', padding: '8px 16px' }}
            aria-busy={searching}
          >
            {searching ? '...' : '搜索'}
          </button>
        </div>

        {artists.length > 0 && (
          <div className="artist-list mt-2" role="listbox" aria-label="歌手列表" aria-multiselectable="false">
            {artists.map(artist => (
              <div
                key={artist.id}
                className={`artist-item ${selectedArtist?.id === artist.id ? 'selected' : ''}`}
                onClick={() => selectArtist(artist)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') selectArtist(artist) }}
                role="option"
                aria-selected={selectedArtist?.id === artist.id}
                tabIndex={0}
              >
                <span className="artist-avatar" aria-hidden="true">🎤</span>
                <span className="artist-name">{artist.name}</span>
                {selectedArtist?.id === artist.id && <span style={{ fontSize: 11, color: '#1890ff' }}>✓ 已选</span>}
              </div>
            ))}
          </div>
        )}
      </section>

      {selectedArtist && (
        <section className="player-card" aria-label="播放模式选择">
          <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
            <legend className="param-label">第二步：选择播放模式</legend>
            <div className="mode-grid" role="radiogroup" aria-label="播放模式">
              {([
                { key: 'random' as PlayMode, icon: '🔀', name: '随机播放', desc: '从全部歌曲中随机选取' },
                { key: 'minutes' as PlayMode, icon: '⏱️', name: '按分钟播放', desc: '播放指定时长后自动停止' },
                { key: 'count' as PlayMode, icon: '🔢', name: '按数量播放', desc: '播放指定首数后自动停止' },
                { key: 'both' as PlayMode, icon: '⚡', name: '双重限制', desc: '时间和数量先到先停' },
              ]).map(mode => (
                <div
                  key={mode.key}
                  className={`mode-card ${playMode === mode.key ? 'active' : ''}`}
                  onClick={() => setPlayMode(mode.key)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setPlayMode(mode.key) }}
                  role="radio"
                  aria-checked={playMode === mode.key}
                  tabIndex={playMode === mode.key ? 0 : -1}
                >
                  <div className="mode-icon" aria-hidden="true">{mode.icon}</div>
                  <div className="mode-name">{mode.name}</div>
                  <div className="mode-desc">{mode.desc}</div>
                </div>
              ))}
            </div>
          </fieldset>

          {(playMode === 'minutes' || playMode === 'both') && (
            <div className="mt-2">
              <label className="param-label" id="minutes-label">播放时长（分钟）</label>
              <div className="d-flex gap-2 flex-wrap" role="group" aria-labelledby="minutes-label">
                {[5, 10, 15, 30, 60].map(m => (
                  <button
                    key={m}
                    className={`btn btn-sm ${minutes === m ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => setMinutes(m)}
                    aria-pressed={minutes === m}
                  >
                    {m} 分钟
                  </button>
                ))}
              </div>
            </div>
          )}

          {(playMode === 'count' || playMode === 'both' || playMode === 'random') && (
            <div className="mt-2">
              <label className="param-label" id="count-label">
                {playMode === 'random' ? '随机播放首数' : '播放首数'}
              </label>
              <div className="d-flex gap-2 flex-wrap" role="group" aria-labelledby="count-label">
                {[5, 10, 15, 20, 30, 50].map(c => (
                  <button
                    key={c}
                    className={`btn btn-sm ${songCount === c ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => setSongCount(c)}
                    aria-pressed={songCount === c}
                  >
                    {c} 首
                  </button>
                ))}
              </div>
            </div>
          )}

          {playMode === 'random' && (
            <div className="mt-2">
              <button className="btn btn-sm btn-outline-info" onClick={shuffleNow}>
                🔀 重新随机排序
              </button>
              <small className="text-muted ms-2">从 {songs.length} 首歌曲中随机选取 {Math.min(songCount, songs.length)} 首</small>
            </div>
          )}
        </section>
      )}

      {selectedArtist && songs.length > 0 && (
        <section className="player-card" aria-label="歌曲列表">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
              {selectedArtist.name} 的全部歌曲（{songs.length} 首）
              {playMode === 'random' && ` · 随机播放 ${Math.min(songCount, songs.length)} 首`}
            </h2>
            <button
              className="btn-call"
              onClick={startPlayback}
              disabled={loading}
              style={{ padding: '8px 20px' }}
              aria-busy={loading}
            >
              {loading ? '加载中...' : '▶ 开始播放'}
            </button>
          </div>
          <div className="song-preview-list" role="list" aria-label="歌曲预览">
            {displaySongs.slice(0, 15).map((song, idx) => (
              <div key={`${song.id}-${idx}`} className="song-preview-item" role="listitem">
                <span className="song-index">{idx + 1}</span>
                <span className="song-name">{song.name}</span>
                <span className="song-artists">{song.artists.map(a => a.name).join(', ')}</span>
                <span className="song-duration">{formatTime(Math.floor(song.duration / 1000))}</span>
              </div>
            ))}
          </div>
          {displaySongs.length > 15 && (
            <div className="text-center text-muted" style={{ fontSize: 12, padding: 8 }}>
              还有 {displaySongs.length - 15} 首歌曲...
            </div>
          )}
        </section>
      )}

      {currentSong && (
        <section className="player-card now-playing-card" aria-label="正在播放" aria-live="polite">
          <div className="now-playing-info">
            <div className="now-playing-icon" aria-hidden="true">{isPlaying ? '🎵' : '⏸️'}</div>
            <div className="now-playing-text">
              <div className="now-playing-name">{currentSong.name}</div>
              <div className="now-playing-artist">
                {currentSong.artists.map(a => a.name).join(', ')}
              </div>
            </div>
          </div>

          <div className="player-controls" role="group" aria-label="播放控制">
            <button className="ctrl-btn" onClick={togglePlay} aria-label={isPlaying ? '暂停' : '播放'}>
              {isPlaying ? '⏸' : '▶'}
            </button>
            <button className="ctrl-btn" onClick={stopPlayback} aria-label="停止">
              ⏹
            </button>
            <button className="ctrl-btn" onClick={() => getLyrics(currentSong.id)} aria-label="查看歌词">
              📝
            </button>
          </div>

          <div className="player-stats" role="status" aria-label="播放统计">
            <div className="stat-item">
              <span className="stat-label">已播放</span>
              <span className="stat-value">{playedCount} 首</span>
            </div>
            {(playMode === 'minutes' || playMode === 'both') && (
              <div className="stat-item">
                <span className="stat-label">剩余时间</span>
                <span className="stat-value">{formatTime(remaining)}</span>
              </div>
            )}
            <div className="stat-item">
              <span className="stat-label">队列</span>
              <span className="stat-value">{queue.length} 首</span>
            </div>
          </div>
        </section>
      )}

      {showLyrics && (
        <section className="player-card" aria-label="歌词">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <h2 className="param-label mb-0" style={{ fontSize: 14 }}>歌词</h2>
            <button
              className="btn btn-sm btn-link"
              onClick={() => setShowLyrics(false)}
              aria-label="关闭歌词"
            >
              关闭
            </button>
          </div>
          <div className="lyrics-box" role="region" aria-label="歌词内容" tabIndex={0}>
            <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, margin: 0, lineHeight: 1.8 }}>
              {lyricText}
            </pre>
          </div>
        </section>
      )}
    </div>
  )
}
