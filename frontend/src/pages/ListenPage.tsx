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

interface Playlist {
  id: number
  name: string
  coverImgUrl?: string
  trackCount?: number
  playCount?: number
  creator?: { nickname?: string }
}

interface SearchSuggestion {
  keyword: string
  type: string
}

type TabType = 'discover' | 'search' | 'playlist' | 'player'

export default function ListenPage() {
  const [activeTab, setActiveTab] = useState<TabType>('discover')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [searchResults, setSearchResults] = useState<Song[]>([])
  const [searching, setSearching] = useState(false)
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)

  // Player state
  const [queue, setQueue] = useState<Song[]>([])
  const [currentIndex, setCurrentIndex] = useState(-1)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [playMode, setPlayMode] = useState<'sequence' | 'loop' | 'shuffle'>('sequence')
  const audioRef = useRef<HTMLAudioElement>(null)

  // Discover state
  const [recommendPlaylists, setRecommendPlaylists] = useState<Playlist[]>([])
  const [topPlaylists, setTopPlaylists] = useState<Playlist[]>([])
  const [loadingDiscover, setLoadingDiscover] = useState(false)

  // Playlist detail state
  const [currentPlaylist, setCurrentPlaylist] = useState<Playlist | null>(null)
  const [playlistSongs, setPlaylistSongs] = useState<Song[]>([])
  const [loadingPlaylist, setLoadingPlaylist] = useState(false)

  // Load discover data
  useEffect(() => {
    if (activeTab === 'discover') {
      loadDiscover()
    }
  }, [activeTab])

  const loadDiscover = async () => {
    setLoadingDiscover(true)
    try {
      const [recommendRes, topRes] = await Promise.all([
        callApi('/personalized', { limit: 12 }),
        callApi('/top/playlist/highquality', { limit: 12 }),
      ])
      if (recommendRes.data?.result) {
        setRecommendPlaylists(recommendRes.data.result)
      }
      if (topRes.data?.playlists) {
        setTopPlaylists(topRes.data.playlists)
      }
    } finally {
      setLoadingDiscover(false)
    }
  }

  // Search
  const doSearch = async (keyword?: string) => {
    const kw = keyword || searchKeyword
    if (!kw.trim()) return
    setSearching(true)
    setShowSuggestions(false)
    try {
      const res = await callApi('/search', { keywords: kw, type: 1, limit: 30 })
      if (res.data?.result?.songs) {
        const songs: Song[] = res.data.result.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          album: s.album || s.al || {},
          duration: s.duration || s.dt || 0,
        }))
        setSearchResults(songs)
      }
    } finally {
      setSearching(false)
    }
  }

  // Search suggestions
  const fetchSuggestions = async (kw: string) => {
    if (!kw.trim()) {
      setSuggestions([])
      return
    }
    try {
      const res = await callApi('/search/suggest', { keywords: kw, type: 'mobile' })
      if (res.data?.result?.allMatch) {
        setSuggestions(res.data.result.allMatch.slice(0, 8))
      }
    } catch {
      setSuggestions([])
    }
  }

  // Load playlist detail
  const loadPlaylist = async (playlist: Playlist) => {
    setLoadingPlaylist(true)
    setCurrentPlaylist(playlist)
    setActiveTab('playlist')
    try {
      const res = await callApi('/playlist/track/all', { id: playlist.id, limit: 500 })
      if (res.data?.songs) {
        const songs: Song[] = res.data.songs.map((s: any) => ({
          id: s.id,
          name: s.name,
          artists: (s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          album: s.al || {},
          duration: s.dt || 0,
        }))
        setPlaylistSongs(songs)
      }
    } finally {
      setLoadingPlaylist(false)
    }
  }

  // Get song URL and play
  const getSongUrl = async (songId: number): Promise<string> => {
    const res = await callApi('/song/url/v1', { id: songId, level: 'exhigh' })
    if (res.data?.data?.[0]?.url) {
      return res.data.data[0].url
    }
    return ''
  }

  const playSong = async (song: Song, songList?: Song[], index?: number) => {
    if (songList) setQueue(songList)
    if (index !== undefined) setCurrentIndex(index)

    try {
      const url = await getSongUrl(song.id)
      if (url && audioRef.current) {
        audioRef.current.src = url
        audioRef.current.volume = volume
        await audioRef.current.play()
        setIsPlaying(true)
        setActiveTab('player')
      }
    } catch {
      // URL fetch failed
    }
  }

  const playAll = async (songs: Song[]) => {
    if (songs.length === 0) return
    setQueue(songs)
    setCurrentIndex(0)
    await playSong(songs[0], songs, 0)
  }

  const togglePlay = async () => {
    if (!audioRef.current) return
    if (isPlaying) {
      audioRef.current.pause()
      setIsPlaying(false)
    } else {
      try {
        await audioRef.current.play()
        setIsPlaying(true)
      } catch {
        setIsPlaying(false)
      }
    }
  }

  const playNext = useCallback(() => {
    if (queue.length === 0) return
    let nextIndex: number
    if (playMode === 'shuffle') {
      nextIndex = Math.floor(Math.random() * queue.length)
    } else if (playMode === 'loop') {
      nextIndex = currentIndex
    } else {
      nextIndex = (currentIndex + 1) % queue.length
    }
    setCurrentIndex(nextIndex)
    playSong(queue[nextIndex], queue, nextIndex)
  }, [queue, currentIndex, playMode, playSong])

  const playPrev = () => {
    if (queue.length === 0) return
    const prevIndex = currentIndex > 0 ? currentIndex - 1 : queue.length - 1
    setCurrentIndex(prevIndex)
    playSong(queue[prevIndex], queue, prevIndex)
  }

  // Audio events
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return

    const onTimeUpdate = () => setCurrentTime(audio.currentTime)
    const onDurationChange = () => setDuration(audio.duration)
    const onEnded = () => {
      if (playMode === 'loop') {
        audio.currentTime = 0
        audio.play()
      } else {
        playNext()
      }
    }

    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('durationchange', onDurationChange)
    audio.addEventListener('ended', onEnded)

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('durationchange', onDurationChange)
      audio.removeEventListener('ended', onEnded)
    }
  }, [playMode, playNext])

  const seekTo = (time: number) => {
    if (audioRef.current) {
      audioRef.current.currentTime = time
    }
  }

  const changeVolume = (v: number) => {
    setVolume(v)
    if (audioRef.current) {
      audioRef.current.volume = v
    }
  }

  const formatTime = (seconds: number) => {
    if (!seconds || isNaN(seconds)) return '0:00'
    const m = Math.floor(seconds / 60)
    const s = Math.floor(seconds % 60)
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  const formatCount = (count: number) => {
    if (count >= 100000000) return (count / 100000000).toFixed(1) + '亿'
    if (count >= 10000) return (count / 10000).toFixed(1) + '万'
    return count.toString()
  }

  const currentSong = currentIndex >= 0 ? queue[currentIndex] : null

  return (
    <div className="listen-page">
      <audio ref={audioRef} preload="auto" />

      {/* Tab Navigation */}
      <div className="listen-tabs" role="tablist">
        <button
          className={`listen-tab ${activeTab === 'discover' ? 'active' : ''}`}
          onClick={() => setActiveTab('discover')}
          role="tab"
          aria-selected={activeTab === 'discover'}
        >
          <span aria-hidden="true">🏠</span> 发现
        </button>
        <button
          className={`listen-tab ${activeTab === 'search' ? 'active' : ''}`}
          onClick={() => setActiveTab('search')}
          role="tab"
          aria-selected={activeTab === 'search'}
        >
          <span aria-hidden="true">🔍</span> 搜索
        </button>
        <button
          className={`listen-tab ${activeTab === 'playlist' ? 'active' : ''}`}
          onClick={() => setActiveTab('playlist')}
          role="tab"
          aria-selected={activeTab === 'playlist'}
          disabled={!currentPlaylist}
        >
          <span aria-hidden="true">📋</span> 歌单
        </button>
        <button
          className={`listen-tab ${activeTab === 'player' ? 'active' : ''}`}
          onClick={() => setActiveTab('player')}
          role="tab"
          aria-selected={activeTab === 'player'}
          disabled={!currentSong}
        >
          <span aria-hidden="true">🎵</span> 播放
        </button>
      </div>

      {/* Discover Tab */}
      {activeTab === 'discover' && (
        <div className="tab-content discover-content">
          <h4 className="section-title">
            <span aria-hidden="true">✨</span> 推荐歌单
          </h4>
          {loadingDiscover ? (
            <div className="loading-spinner">加载中...</div>
          ) : (
            <div className="playlist-grid">
              {recommendPlaylists.map(pl => (
                <div
                  key={pl.id}
                  className="playlist-card"
                  onClick={() => loadPlaylist(pl)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => { if (e.key === 'Enter') loadPlaylist(pl) }}
                  aria-label={`歌单: ${pl.name}`}
                >
                  <div className="playlist-cover">
                    {pl.coverImgUrl && (
                      <img src={pl.coverImgUrl} alt="" loading="lazy" />
                    )}
                    <div className="playlist-play-count">
                      ▶ {formatCount(pl.playCount || 0)}
                    </div>
                  </div>
                  <div className="playlist-name">{pl.name}</div>
                </div>
              ))}
            </div>
          )}

          <h4 className="section-title mt-4">
            <span aria-hidden="true">🏆</span> 精品歌单
          </h4>
          <div className="playlist-grid">
            {topPlaylists.map(pl => (
              <div
                key={pl.id}
                className="playlist-card"
                onClick={() => loadPlaylist(pl)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') loadPlaylist(pl) }}
                aria-label={`歌单: ${pl.name}`}
              >
                <div className="playlist-cover">
                  {pl.coverImgUrl && (
                    <img src={pl.coverImgUrl} alt="" loading="lazy" />
                  )}
                  <div className="playlist-track-count">
                    {pl.trackCount || 0}首
                  </div>
                </div>
                <div className="playlist-name">{pl.name}</div>
                <div className="playlist-creator text-muted">
                  by {pl.creator?.nickname || '未知'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search Tab */}
      {activeTab === 'search' && (
        <div className="tab-content search-content">
          <div className="search-box">
            <div className="input-group">
              <input
                type="text"
                className="form-control search-input"
                placeholder="搜索歌曲、歌手、专辑..."
                value={searchKeyword}
                onChange={(e) => {
                  setSearchKeyword(e.target.value)
                  fetchSuggestions(e.target.value)
                  setShowSuggestions(true)
                }}
                onKeyDown={(e) => { if (e.key === 'Enter') doSearch() }}
                onFocus={() => setShowSuggestions(true)}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 200)}
                aria-label="搜索音乐"
              />
              <button
                className="btn btn-primary"
                onClick={() => doSearch()}
                disabled={searching}
              >
                {searching ? '搜索中...' : '搜索'}
              </button>
            </div>
            {showSuggestions && suggestions.length > 0 && (
              <div className="suggestions-dropdown" role="listbox">
                {suggestions.map((s, idx) => (
                  <div
                    key={idx}
                    className="suggestion-item"
                    onClick={() => {
                      setSearchKeyword(s.keyword)
                      doSearch(s.keyword)
                    }}
                    role="option"
                  >
                    <span className="suggestion-keyword">{s.keyword}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {searchResults.length > 0 && (
            <div className="search-results">
              <div className="results-header">
                <h5>搜索结果 ({searchResults.length})</h5>
                <button
                  className="btn btn-sm btn-success"
                  onClick={() => playAll(searchResults)}
                >
                  ▶ 播放全部
                </button>
              </div>
              <div className="song-list">
                {searchResults.map((song, idx) => (
                  <div
                    key={song.id}
                    className={`song-item ${currentSong?.id === song.id ? 'active' : ''}`}
                    onClick={() => playSong(song, searchResults, idx)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') playSong(song, searchResults, idx) }}
                  >
                    <span className="song-index">{idx + 1}</span>
                    <div className="song-info">
                      <span className="song-name">{song.name}</span>
                      <span className="song-meta text-muted">
                        {song.artists.map(a => a.name).join('/')} - {song.album?.name || '未知专辑'}
                      </span>
                    </div>
                    <span className="song-duration text-muted">
                      {formatTime(song.duration / 1000)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Playlist Tab */}
      {activeTab === 'playlist' && (
        <div className="tab-content playlist-content">
          {loadingPlaylist ? (
            <div className="loading-spinner">加载中...</div>
          ) : currentPlaylist ? (
            <>
              <div className="playlist-header">
              {currentPlaylist.coverImgUrl && (
                <img
                  src={currentPlaylist.coverImgUrl}
                  alt=""
                  className="playlist-header-cover"
                />
              )}
                <div className="playlist-header-info">
                  <h4>{currentPlaylist.name}</h4>
                  <p className="text-muted">
                    {playlistSongs.length} 首音乐
                    {currentPlaylist.creator?.nickname && ` · by ${currentPlaylist.creator.nickname}`}
                  </p>
                  <button
                    className="btn btn-success"
                    onClick={() => playAll(playlistSongs)}
                    disabled={playlistSongs.length === 0}
                  >
                    ▶ 播放全部
                  </button>
                </div>
              </div>
              <div className="song-list">
                {playlistSongs.map((song, idx) => (
                  <div
                    key={`${song.id}-${idx}`}
                    className={`song-item ${currentSong?.id === song.id ? 'active' : ''}`}
                    onClick={() => playSong(song, playlistSongs, idx)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') playSong(song, playlistSongs, idx) }}
                  >
                    <span className="song-index">{idx + 1}</span>
                    <div className="song-info">
                      <span className="song-name">{song.name}</span>
                      <span className="song-meta text-muted">
                        {song.artists.map(a => a.name).join('/')} - {song.album?.name || '未知专辑'}
                      </span>
                    </div>
                    <span className="song-duration text-muted">
                      {formatTime(song.duration / 1000)}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="empty-state">请先从发现页面选择一个歌单</div>
          )}
        </div>
      )}

      {/* Player Tab */}
      {activeTab === 'player' && (
        <div className="tab-content player-content">
          {currentSong ? (
            <div className="player-view">
              <div className="player-cover">
                {currentSong.album?.picUrl && (
                  <img
                    src={currentSong.album.picUrl}
                    alt={currentSong.name}
                    className={`player-cover-img ${isPlaying ? 'spinning' : ''}`}
                  />
                )}
              </div>
              <div className="player-info">
                <h4 className="player-song-name">{currentSong.name}</h4>
                <p className="player-artist text-muted">
                  {currentSong.artists.map(a => a.name).join('/')}
                </p>
                <p className="player-album text-muted">
                  {currentSong.album?.name || '未知专辑'}
                </p>
              </div>

              {/* Progress Bar */}
              <div className="player-progress">
                <span className="time-current">{formatTime(currentTime)}</span>
                <input
                  type="range"
                  className="progress-slider"
                  min={0}
                  max={duration || 0}
                  step={0.1}
                  value={currentTime}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="播放进度"
                />
                <span className="time-total">{formatTime(duration)}</span>
              </div>

              {/* Controls */}
              <div className="player-controls">
                <button
                  className="btn btn-control"
                  onClick={() => setPlayMode(m => m === 'sequence' ? 'loop' : m === 'loop' ? 'shuffle' : 'sequence')}
                  aria-label={`播放模式: ${playMode === 'sequence' ? '顺序' : playMode === 'loop' ? '单曲循环' : '随机'}`}
                  title={playMode === 'sequence' ? '顺序播放' : playMode === 'loop' ? '单曲循环' : '随机播放'}
                >
                  {playMode === 'sequence' && '🔁'}
                  {playMode === 'loop' && '🔂'}
                  {playMode === 'shuffle' && '🔀'}
                </button>
                <button className="btn btn-control btn-prev" onClick={playPrev} aria-label="上一首">
                  ⏮
                </button>
                <button
                  className="btn btn-control btn-play"
                  onClick={togglePlay}
                  aria-label={isPlaying ? '暂停' : '播放'}
                >
                  {isPlaying ? '⏸' : '▶'}
                </button>
                <button className="btn btn-control btn-next" onClick={playNext} aria-label="下一首">
                  ⏭
                </button>
                <div className="volume-control">
                  <span aria-hidden="true">🔊</span>
                  <input
                    type="range"
                    className="volume-slider"
                    min={0}
                    max={1}
                    step={0.05}
                    value={volume}
                    onChange={(e) => changeVolume(Number(e.target.value))}
                    aria-label="音量"
                  />
                </div>
              </div>

              {/* Queue */}
              <div className="player-queue">
                <h6>播放队列 ({queue.length})</h6>
                <div className="queue-list">
                  {queue.map((song, idx) => (
                    <div
                      key={`${song.id}-${idx}`}
                      className={`queue-item ${idx === currentIndex ? 'active' : ''}`}
                      onClick={() => playSong(song, queue, idx)}
                    >
                      <span className="queue-num">{idx + 1}</span>
                      <span className="queue-name">{song.name}</span>
                      <span className="queue-artist text-muted">
                        {song.artists.map(a => a.name).join('/')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="empty-state">
              <p>暂无播放歌曲</p>
              <button className="btn btn-primary" onClick={() => setActiveTab('discover')}>
                去发现音乐
              </button>
            </div>
          )}
        </div>
      )}

      {/* Mini Player (always visible when playing) */}
      {currentSong && activeTab !== 'player' && (
        <div className="mini-player" onClick={() => setActiveTab('player')}>
          {currentSong.album?.picUrl && (
            <img src={currentSong.album.picUrl} alt="" className="mini-cover" />
          )}
          <div className="mini-info">
            <span className="mini-name">{currentSong.name}</span>
            <span className="mini-artist text-muted">
              {currentSong.artists.map(a => a.name).join('/')}
            </span>
          </div>
          <button
            className="btn btn-sm btn-mini-play"
            onClick={(e) => { e.stopPropagation(); togglePlay() }}
            aria-label={isPlaying ? '暂停' : '播放'}
          >
            {isPlaying ? '⏸' : '▶'}
          </button>
          <button
            className="btn btn-sm btn-mini-next"
            onClick={(e) => { e.stopPropagation(); playNext() }}
            aria-label="下一首"
          >
            ⏭
          </button>
        </div>
      )}

      <style>{`
        .listen-page { padding: 0; height: 100%; display: flex; flex-direction: column; }
        .listen-tabs {
          display: flex; border-bottom: 1px solid #e0e0e0; background: #fff;
          position: sticky; top: 0; z-index: 10;
        }
        .listen-tab {
          flex: 1; padding: 12px 8px; border: none; background: none;
          font-size: 14px; cursor: pointer; color: #666;
          border-bottom: 2px solid transparent; transition: all 0.2s;
        }
        .listen-tab.active { color: #ec4141; border-bottom-color: #ec4141; font-weight: 600; }
        .listen-tab:disabled { opacity: 0.4; cursor: not-allowed; }
        .tab-content { flex: 1; overflow-y: auto; padding: 16px; padding-bottom: 80px; }
        .section-title { font-size: 16px; font-weight: 600; margin-bottom: 12px; }
        .playlist-grid {
          display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
          gap: 12px;
        }
        .playlist-card { cursor: pointer; transition: transform 0.2s; }
        .playlist-card:hover { transform: scale(1.03); }
        .playlist-cover { position: relative; border-radius: 8px; overflow: hidden; aspect-ratio: 1; }
        .playlist-cover img { width: 100%; height: 100%; object-fit: cover; }
        .playlist-play-count {
          position: absolute; top: 4px; right: 4px; background: rgba(0,0,0,0.6);
          color: #fff; font-size: 11px; padding: 2px 6px; border-radius: 10px;
        }
        .playlist-track-count {
          position: absolute; bottom: 4px; right: 4px; background: rgba(0,0,0,0.6);
          color: #fff; font-size: 11px; padding: 2px 6px; border-radius: 10px;
        }
        .playlist-name {
          font-size: 13px; margin-top: 6px; overflow: hidden;
          text-overflow: ellipsis; white-space: nowrap;
        }
        .playlist-creator { font-size: 11px; }
        .search-box { position: relative; margin-bottom: 16px; }
        .search-input { border-radius: 20px 0 0 20px !important; }
        .search-box .btn { border-radius: 0 20px 20px 0 !important; }
        .suggestions-dropdown {
          position: absolute; top: 100%; left: 0; right: 0; background: #fff;
          border: 1px solid #e0e0e0; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.1);
          z-index: 100; max-height: 250px; overflow-y: auto;
        }
        .suggestion-item { padding: 10px 16px; cursor: pointer; font-size: 14px; }
        .suggestion-item:hover { background: #f5f5f5; }
        .results-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
        .song-list { display: flex; flex-direction: column; gap: 2px; }
        .song-item {
          display: flex; align-items: center; gap: 12px; padding: 10px 12px;
          border-radius: 8px; cursor: pointer; transition: background 0.15s;
        }
        .song-item:hover { background: #f5f5f5; }
        .song-item.active { background: #fce4e4; }
        .song-item.active .song-name { color: #ec4141; }
        .song-index { width: 28px; text-align: center; color: #999; font-size: 13px; }
        .song-info { flex: 1; min-width: 0; }
        .song-name { display: block; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .song-meta { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: block; }
        .song-duration { font-size: 12px; }
        .playlist-header { display: flex; gap: 16px; margin-bottom: 20px; align-items: center; }
        .playlist-header-cover { width: 120px; height: 120px; border-radius: 8px; object-fit: cover; }
        .playlist-header-info h4 { font-size: 18px; margin-bottom: 4px; }
        .player-view { display: flex; flex-direction: column; align-items: center; padding: 20px 0; }
        .player-cover { width: 240px; height: 240px; border-radius: 50%; overflow: hidden; margin-bottom: 24px; box-shadow: 0 8px 32px rgba(0,0,0,0.2); }
        .player-cover-img { width: 100%; height: 100%; object-fit: cover; }
        .player-cover-img.spinning { animation: spin 10s linear infinite; }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        .player-info { text-align: center; margin-bottom: 20px; }
        .player-song-name { font-size: 20px; font-weight: 600; margin-bottom: 4px; }
        .player-artist { font-size: 14px; }
        .player-album { font-size: 12px; }
        .player-progress { display: flex; align-items: center; gap: 12px; width: 100%; max-width: 400px; margin-bottom: 20px; }
        .progress-slider { flex: 1; }
        .time-current, .time-total { font-size: 12px; color: #666; min-width: 40px; }
        .player-controls { display: flex; align-items: center; gap: 16px; margin-bottom: 24px; }
        .btn-control {
          width: 44px; height: 44px; border-radius: 50%; border: none;
          background: #f5f5f5; font-size: 18px; cursor: pointer;
          display: flex; align-items: center; justify-content: center;
        }
        .btn-control:hover { background: #e0e0e0; }
        .btn-play { width: 56px; height: 56px; background: #ec4141; color: #fff; font-size: 22px; }
        .btn-play:hover { background: #d43535; }
        .volume-control { display: flex; align-items: center; gap: 6px; margin-left: 12px; }
        .volume-slider { width: 80px; }
        .player-queue { width: 100%; max-width: 500px; }
        .player-queue h6 { margin-bottom: 8px; }
        .queue-list { max-height: 200px; overflow-y: auto; }
        .queue-item {
          display: flex; align-items: center; gap: 10px; padding: 8px 12px;
          border-radius: 6px; cursor: pointer; font-size: 13px;
        }
        .queue-item:hover { background: #f5f5f5; }
        .queue-item.active { background: #fce4e4; color: #ec4141; }
        .queue-num { width: 24px; text-align: center; color: #999; }
        .queue-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .queue-artist { font-size: 11px; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .mini-player {
          position: fixed; bottom: 0; left: 0; right: 0; height: 60px;
          background: #fff; border-top: 1px solid #e0e0e0;
          display: flex; align-items: center; gap: 12px; padding: 0 16px;
          z-index: 100; cursor: pointer;
        }
        .mini-cover { width: 44px; height: 44px; border-radius: 6px; object-fit: cover; }
        .mini-info { flex: 1; min-width: 0; }
        .mini-name { display: block; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .mini-artist { font-size: 12px; }
        .btn-mini-play, .btn-mini-next {
          width: 36px; height: 36px; border-radius: 50%; border: none;
          background: #f5f5f5; font-size: 14px; cursor: pointer;
        }
        .empty-state { text-align: center; padding: 60px 20px; color: #999; }
        .loading-spinner { text-align: center; padding: 40px; color: #999; }
        @media (max-width: 480px) {
          .playlist-grid { grid-template-columns: repeat(3, 1fr); gap: 8px; }
          .player-cover { width: 180px; height: 180px; }
          .playlist-header-cover { width: 80px; height: 80px; }
        }
      `}</style>
    </div>
  )
}
