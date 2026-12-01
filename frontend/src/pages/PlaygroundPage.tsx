import { useState, useRef, useEffect, useCallback } from 'react';
import { callApi } from '../api/client';
import { fetchAccounts, getAccountCookie, type StoredAccount } from '../api/accounts';
import { claimMusicianRewards, claimYunbeiTodos } from '../api/task-claims';

interface Song {
  id: number;
  name: string;
  artists: { id: number; name: string }[];
  album: { id: number; name: string; picUrl?: string };
  duration: number;
  url?: string;
}

interface Artist {
  id: number;
  name: string;
  picUrl?: string;
}

type Account = StoredAccount;

interface TaskResult {
  accountId: string;
  accountName: string;
  taskType: string;
  taskName: string;
  status: 'success' | 'error' | 'skip' | 'info';
  message: string;
  timestamp: number;
}

interface TaskDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: 'basic' | 'musician' | 'vip' | 'yunbei' | 'scrobble' | 'ugc';
  enabled: boolean;
  risk: 'low' | 'medium' | 'high';
  songIds?: number[];
  playTime?: number;
}

type PlayMode = 'minutes' | 'count' | 'both' | 'random';
type TabType = 'player' | 'signin' | 'multi';

interface ThreadTask {
  accountId: string;
  songs: Song[];
  currentIndex: number;
  status: 'running' | 'paused' | 'done' | 'error';
  logs: ThreadLog[];
  totalPlayed: number;
}

interface ThreadLog {
  accountId: string;
  index: number;
  song: Song;
  status: 'playing' | 'done' | 'error';
  message: string;
  timestamp: number;
}

const DEFAULT_TASKS: TaskDef[] = [
  {
    id: 'daily_signin',
    name: '每日签到',
    description: '每日签到获取经验值',
    icon: '📅',
    category: 'basic',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'musician_sign',
    name: '音乐人签到',
    description: '音乐人专属每日签到',
    icon: '🎸',
    category: 'musician',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'musician_cloudbean',
    name: '领取云豆',
    description: '领取音乐人云豆奖励',
    icon: '🫘',
    category: 'musician',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'musician_tasks',
    name: '音乐人任务',
    description: '完成音乐人每日任务',
    icon: '📋',
    category: 'musician',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'musician_vip_tasks',
    name: '音乐人VIP任务',
    description: '完成音乐人VIP专属任务',
    icon: '👑',
    category: 'musician',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'musician_tasks_new',
    name: '音乐人新任务',
    description: '完成音乐人最新发布的任务',
    icon: '🆕',
    category: 'musician',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'musician_data_overview',
    name: '数据概览',
    description: '获取音乐人数据统计',
    icon: '📊',
    category: 'musician',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'vip_sign',
    name: 'VIP签到',
    description: 'VIP每日签到获取成长值',
    icon: '💎',
    category: 'vip',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'vip_tasks',
    name: 'VIP任务查询',
    description: '查询VIP任务进度',
    icon: '🎯',
    category: 'vip',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'vip_growthpoint',
    name: '获取成长值',
    description: '领取VIP成长值奖励',
    icon: '📈',
    category: 'vip',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'vip_sign_info',
    name: '签到信息',
    description: '查看VIP签到状态与连续天数',
    icon: '📊',
    category: 'vip',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'yunbei_sign',
    name: '云贝签到',
    description: '云贝每日签到',
    icon: '💰',
    category: 'yunbei',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'yunbei_tasks',
    name: '云贝任务',
    description: '领取已完成且待领取的云贝任务奖励',
    icon: '📋',
    category: 'yunbei',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'yunbei_rcmd_song',
    name: '云贝推歌',
    description: '推荐歌曲获取云贝',
    icon: '🎵',
    category: 'yunbei',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'scrobble',
    name: '听歌打卡',
    description: '模拟听歌并打卡记录',
    icon: '🎧',
    category: 'scrobble',
    enabled: true,
    risk: 'medium',
    songIds: [],
    playTime: 180,
  },
  {
    id: 'ugc_user_get',
    name: '云小编-用户详情',
    description: '获取云小编用户详情',
    icon: '👤',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_user_sign',
    name: '云小编-每日签到',
    description: '云小编每日签到',
    icon: '📅',
    category: 'ugc',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'ugc_user_vip',
    name: '云小编-会员任务状态',
    description: '查询云小编会员任务状态',
    icon: '👑',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_activity_get',
    name: '云小编-活动信息',
    description: '获取云小编活动信息',
    icon: '🎯',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_activity_collect',
    name: '云小编-领取积分',
    description: '领取云小编任务积分',
    icon: '🎁',
    category: 'ugc',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'ugc_collect_vip',
    name: '云小编-一日会员',
    description: '领取云小编一日会员',
    icon: '💎',
    category: 'ugc',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'ugc_lottery_remain',
    name: '云小编-抽奖次数',
    description: '查询剩余抽奖次数',
    icon: '🎰',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_lottery_do',
    name: '云小编-每日抽奖',
    description: '执行每日抽奖',
    icon: '🎲',
    category: 'ugc',
    enabled: true,
    risk: 'medium',
  },
];

const CATEGORY_NAMES: Record<string, string> = {
  basic: '基础任务',
  musician: '音乐人任务',
  vip: 'VIP任务',
  yunbei: '云贝任务',
  scrobble: '听歌打卡',
  ugc: '云小编任务',
};

const CATEGORY_COLORS: Record<string, string> = {
  basic: '#52c41a',
  musician: '#722ed1',
  vip: '#eb2f96',
  yunbei: '#fa8c16',
  scrobble: '#13c2c2',
  ugc: '#2f54eb',
};

const SecurityUtils = {
  jitter: (baseMs: number, percent: number = 30): number => {
    const jitterAmount = baseMs * (percent / 100);
    return baseMs + (Math.random() * 2 - 1) * jitterAmount;
  },
  backoff: (attempt: number, baseMs: number = 1000): number => {
    return Math.min(baseMs * Math.pow(2, attempt) + Math.random() * 500, 30000);
  },
  validateSession: async (cookie: string): Promise<boolean> => {
    try {
      const res = await callApi('/login/status', { cookie });
      return res.data?.data?.code === 200 && res.data?.data?.profile;
    } catch {
      return false;
    }
  },
  humanDelay: async (minMs: number = 800, maxMs: number = 3000): Promise<void> => {
    const delay = minMs + Math.random() * (maxMs - minMs);
    return new Promise((r) => setTimeout(r, delay));
  },
  randomPause: async (taskIndex: number): Promise<void> => {
    if (taskIndex > 0 && taskIndex % 5 === 0) {
      const pause = 8000 + Math.random() * 25000;
      return new Promise((r) => setTimeout(r, pause));
    }
    if (taskIndex > 0 && taskIndex % 3 === 0) {
      const pause = 3000 + Math.random() * 8000;
      return new Promise((r) => setTimeout(r, pause));
    }
  },
  shuffleArray: function <T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },
  riskCooldown: async (risk: string): Promise<void> => {
    if (risk === 'high') {
      const cooldown = 5000 + Math.random() * 15000;
      return new Promise((r) => setTimeout(r, cooldown));
    }
    if (risk === 'medium') {
      const cooldown = 2000 + Math.random() * 5000;
      return new Promise((r) => setTimeout(r, cooldown));
    }
  },
  varyPlayTime: (baseTime: number): number => {
    const variation = baseTime * 0.2;
    return Math.floor(baseTime + (Math.random() * 2 - 1) * variation);
  },
  sessionHealthCheck: async (cookie: string): Promise<boolean> => {
    try {
      const res = await callApi('/login/status', { cookie });
      return res.data?.data?.code === 200 && res.data?.data?.profile;
    } catch {
      return false;
    }
  },
  consecutiveFailureCooldown: (failureCount: number): number => {
    if (failureCount <= 0) return 0;
    if (failureCount <= 2) return 5000 + Math.random() * 5000;
    if (failureCount <= 5) return 30000 + Math.random() * 30000;
    return 120000 + Math.random() * 60000;
  },
  accountRotation: <T,>(
    items: T[],
    failCounts: Map<number, number>,
    maxFailures: number = 5,
  ): T[] => {
    return items.filter((_, i) => (failCounts.get(i) || 0) < maxFailures);
  },
};

type ToastType = 'success' | 'error' | 'info';
interface Toast {
  id: number;
  message: string;
  type: ToastType;
}

let toastId = 0;
const toastListeners: Set<(toasts: Toast[]) => void> = new Set();
const toasts: Toast[] = [];

function showToast(message: string, type: ToastType = 'info') {
  const t = { id: ++toastId, message, type };
  toasts.push(t);
  toastListeners.forEach((fn) => fn([...toasts]));
  setTimeout(() => {
    const idx = toasts.findIndex((x) => x.id === t.id);
    if (idx >= 0) toasts.splice(idx, 1);
    toastListeners.forEach((fn) => fn([...toasts]));
  }, 3000);
}

function useToasts() {
  const [toastList, setToastList] = useState<Toast[]>([]);
  useEffect(() => {
    toastListeners.add(setToastList);
    return () => {
      toastListeners.delete(setToastList);
    };
  }, []);
  return toastList;
}

export default function PlaygroundPage() {
  const [tab, setTab] = useState<TabType>('player');

  // === Player State ===
  const [searchKeyword, setSearchKeyword] = useState('');
  const [artists, setArtists] = useState<Artist[]>([]);
  const [selectedArtist, setSelectedArtist] = useState<Artist | null>(null);
  const [songs, setSongs] = useState<Song[]>([]);
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playMode, setPlayMode] = useState<PlayMode>('random');
  const [minutes, setMinutes] = useState(10);
  const [songCount, setSongCount] = useState(10);
  const [customCount, setCustomCount] = useState('');
  const [playedCount, setPlayedCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [remaining, setRemaining] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [queue, setQueue] = useState<Song[]>([]);
  const [showLyrics, setShowLyrics] = useState(false);
  const [lyricText, setLyricText] = useState('');
  const [randomSeed, setRandomSeed] = useState(Date.now());
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playerAccountId, setPlayerAccountId] = useState<string>('');
  const audioRef = useRef<HTMLAudioElement>(null);
  const timerRef = useRef<number | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const playedCountRef = useRef(0);
  const queueRef = useRef<Song[]>([]);
  const playModeRef = useRef<PlayMode>('random');
  const songCountRef = useRef(10);
  const scrobblePlayingRef = useRef(false);

  // === Sign-in State ===
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    (async () => {
      try {
        const accs = await fetchAccounts();
        setAccounts(accs.map((a) => ({ ...a, cookie: '' })));
      } catch {
        /* ignore */
      }
    })();
  }, []);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [taskDefs, setTaskDefs] = useState<TaskDef[]>(DEFAULT_TASKS);
  const [results, setResults] = useState<TaskResult[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [delayMs, setDelayMs] = useState(1500);
  const [safeMode, setSafeMode] = useState(true);
  const [scrobbleSongs, setScrobbleSongs] = useState<Song[]>([]);
  const [scrobbleSearch, setScrobbleSearch] = useState('');
  const [scrobbleResults, setScrobbleResults] = useState<Song[]>([]);
  const [scrobbleSearching, setScrobbleSearching] = useState(false);
  const [scrobblePlayTime, setScrobblePlayTime] = useState(180);
  const [scrobbleFullPlay, setScrobbleFullPlay] = useState(false);
  const [scrobbleArtistSearch, setScrobbleArtistSearch] = useState('');
  const [scrobbleArtistResults, setScrobbleArtistResults] = useState<any[]>([]);
  const [scrobbleArtistSearching, setScrobbleArtistSearching] = useState(false);
  const [scrobbleArtistLoadingSongs, setScrobbleArtistLoadingSongs] = useState(false);
  const [showScrobblePanel, setShowScrobblePanel] = useState(false);
  const stopRef = useRef(false);
  const consecutiveErrors = useRef(0);
  const [startTime, setStartTime] = useState<number | null>(null);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [resultFilter, setResultFilter] = useState<'all' | 'success' | 'error' | 'skip' | 'info'>(
    'all',
  );

  // === Multi-play State ===
  const [multiSongs, setMultiSongs] = useState<Song[]>([]);
  const [multiSearchResults, setMultiSearchResults] = useState<Song[]>([]);
  const [multiDelayMs, setMultiDelayMs] = useState(2000);
  const [multiFullPlay, setMultiFullPlay] = useState(false);
  const [multiStartTime, setMultiStartTime] = useState<number | null>(null);
  const [multiElapsed, setMultiElapsed] = useState(0);
  const [threadsPerAccount, setThreadsPerAccount] = useState(1);
  const [isMultiRunning, setIsMultiRunning] = useState(false);
  const [threads, setThreads] = useState<ThreadTask[]>([]);
  const [totalPlayed, setTotalPlayed] = useState(0);
  const [totalErrors, setTotalErrors] = useState(0);
  const multiStopRef = useRef(false);
  const [multiSearchKeyword, setMultiSearchKeyword] = useState('');
  const [multiSearching, setMultiSearching] = useState(false);
  const [multiArtistKeyword, setMultiArtistKeyword] = useState('');
  const [multiArtistResults, setMultiArtistResults] = useState<any[]>([]);
  const [multiSelectedArtist, setMultiSelectedArtist] = useState<any | null>(null);
  const [multiArtistSongs, setMultiArtistSongs] = useState<Song[]>([]);
  const [multiShuffleArtist, setMultiShuffleArtist] = useState(false);
  const [multiRandomCount, setMultiRandomCount] = useState(10);
  const [multiSearchType, setMultiSearchType] = useState<'song' | 'artist'>('song');

  // === Player Logic ===
  useEffect(() => {
    if (playMode === 'minutes' || playMode === 'both') {
      setRemaining(Math.max(0, minutes * 60 - elapsed));
    }
  }, [elapsed, playMode, minutes]);

  useEffect(() => {
    playModeRef.current = playMode;
  }, [playMode]);
  useEffect(() => {
    songCountRef.current = parseEffectiveSongCount(songCount, customCount);
  }, [songCount, customCount]);

  const stopPlayback = useCallback(() => {
    setIsPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.src = '';
    }
  }, []);

  const handleSongEnd = useCallback(() => {
    if (scrobblePlayingRef.current) return;
    const q = queueRef.current;
    const idx = q.findIndex((s) => s.id === currentSong?.id);
    const nextIdx = idx + 1;
    const newPlayed = playedCountRef.current + 1;
    playedCountRef.current = newPlayed;
    setPlayedCount(newPlayed);
    setCurrentTime(0);
    setDuration(0);
    const limit =
      playModeRef.current === 'minutes'
        ? Infinity
        : playModeRef.current === 'both'
          ? Math.min(playModeRef.current === 'both' ? songCountRef.current : 999, q.length)
          : Math.min(songCountRef.current, q.length);
    if (
      (playModeRef.current === 'count' ||
        playModeRef.current === 'both' ||
        playModeRef.current === 'random') &&
      newPlayed >= limit
    ) {
      stopPlayback();
      return;
    }
    if (nextIdx < q.length) {
      setCurrentSong(q[nextIdx]);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.src = q[nextIdx].url!;
          audioRef.current.play();
        }
      }, 300);
    } else {
      stopPlayback();
    }
  }, [currentSong, stopPlayback]);

  const getEffectiveSongCount = () => parseEffectiveSongCount(songCount, customCount);

  function parseEffectiveSongCount(count: number, customValue: string): number {
    const custom = parseInt(customValue);
    return Number.isFinite(custom) && custom > 0 ? custom : count;
  }

  useEffect(() => {
    if (isPlaying) {
      timerRef.current = window.setInterval(() => {
        setElapsed((prev) => {
          const next = prev + 1;
          if ((playMode === 'minutes' || playMode === 'both') && next >= minutes * 60)
            stopPlayback();
          return next;
        });
      }, 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isPlaying, playMode, minutes, stopPlayback]);

  function shuffleArray<T>(array: T[], seed: number): T[] {
    const shuffled = [...array];
    let s = seed;
    for (let i = shuffled.length - 1; i > 0; i--) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const j = s % (i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  }

  const playFullSong = async (songId: number, stopped: boolean): Promise<number> => {
    if (!audioRef.current) return 0;
    scrobblePlayingRef.current = true;
    try {
      const url = await getSongUrl(songId);
      if (!url) {
        scrobblePlayingRef.current = false;
        return 0;
      }
      const audio = audioRef.current;
      return new Promise<number>((resolve) => {
        const startTime = Date.now();
        const cleanup = () => {
          scrobblePlayingRef.current = false;
          audio.removeEventListener('ended', onEnded);
          audio.removeEventListener('error', onError);
        };
        const onEnded = () => {
          cleanup();
          const elapsed = Math.floor((Date.now() - startTime) / 1000);
          resolve(elapsed);
        };
        const onError = () => {
          cleanup();
          resolve(0);
        };
        audio.addEventListener('ended', onEnded);
        audio.addEventListener('error', onError);
        audio.src = url;
        audio.play().catch(() => {
          cleanup();
          resolve(0);
        });
        const checkStop = setInterval(() => {
          if (stopped) {
            clearInterval(checkStop);
            clearTimeout(timeout);
            cleanup();
            const elapsed = Math.floor((Date.now() - startTime) / 1000);
            resolve(elapsed);
          }
        }, 500);
        const timeout = setTimeout(() => {
          clearInterval(checkStop);
          cleanup();
          const elapsed = Math.floor((Date.now() - startTime) / 1000);
          resolve(elapsed);
        }, 600000);
      });
    } catch {
      scrobblePlayingRef.current = false;
      return 0;
    }
  };

  const getSongUrl = async (songId: number): Promise<string> => {
    let cookie = '';
    if (playerAccountId) {
      try {
        cookie = await getAccountCookie(playerAccountId);
      } catch {
        /* */
      }
    }
    const params: Record<string, any> = { id: songId, level: 'exhigh' };
    if (cookie) params.cookie = cookie;
    const res = await callApi('/song/url/v1', params);
    if (res.data?.data?.[0]?.url) return res.data.data[0].url;
    const params2: Record<string, any> = { id: songId, br: 320000 };
    if (cookie) params2.cookie = cookie;
    const res2 = await callApi('/song/url', params2);
    return res2.data?.data?.[0]?.url || '';
  };

  const getLyrics = async (songId: number) => {
    const res = await callApi('/lyric', { id: songId });
    setLyricText(res.data?.lrc?.lyric || '暂无歌词');
    setShowLyrics(true);
  };

  const searchArtists = async () => {
    if (!searchKeyword.trim()) return;
    setSearching(true);
    try {
      const res = await callApi('/search', { keywords: searchKeyword, type: 100, limit: 20 });
      if (res.data?.result?.artists) setArtists(res.data.result.artists);
    } finally {
      setSearching(false);
    }
  };

  const selectArtist = async (artist: Artist) => {
    setSelectedArtist(artist);
    setLoading(true);
    setSongs([]);
    try {
      const res = await callApi('/artist/songs', { id: artist.id, limit: 500, order: 'hot' });
      if (res.data?.songs) {
        setSongs(
          res.data.songs.map((s: any) => ({
            id: s.id,
            name: s.name,
            artists: s.ar || [],
            album: s.al || {},
            duration: s.dt || 0,
          })),
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const startPlayback = async () => {
    if (!songs.length) return;
    setLoading(true);
    const count = getEffectiveSongCount();
    let playSongs: Song[];
    if (playMode === 'random') {
      const shuffled = shuffleArray(songs, randomSeed);
      playSongs = shuffled.slice(0, Math.min(count, shuffled.length));
    } else {
      playSongs = songs.slice(0, playMode === 'minutes' ? 50 : Math.min(count, songs.length));
    }
    const songsWithUrls: Song[] = [];
    for (let i = 0; i < playSongs.length; i++) {
      try {
        const url = await getSongUrl(playSongs[i].id);
        if (url) songsWithUrls.push({ ...playSongs[i], url });
      } catch {
        /* skip */
      }
      if (i < playSongs.length - 1) {
        const fetchDelay = 200 + Math.random() * 800;
        await new Promise((r) => setTimeout(r, fetchDelay));
      }
    }
    if (songsWithUrls.length === 0) {
      setLoading(false);
      alert('无法获取歌曲播放链接');
      return;
    }
    setQueue(songsWithUrls);
    queueRef.current = songsWithUrls;
    setCurrentSong(songsWithUrls[0]);
    setPlayedCount(0);
    playedCountRef.current = 0;
    setElapsed(0);
    setLoading(false);
    setTimeout(() => {
      if (audioRef.current) {
        audioRef.current.src = songsWithUrls[0].url!;
        audioRef.current.play();
        setIsPlaying(true);
      }
    }, 300);
  };

  const togglePlay = () => {
    if (audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        audioRef.current.play();
        setIsPlaying(true);
      }
    }
  };

  const playPrev = useCallback(() => {
    if (!queue.length || !currentSong) return;
    const currentIdx = queue.findIndex((s) => s.id === currentSong.id);
    if (currentIdx > 0) {
      const prev = queue[currentIdx - 1];
      setCurrentSong(prev);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.src = prev.url!;
          if (isPlaying) audioRef.current.play();
        }
      }, 200);
    }
  }, [queue, currentSong, isPlaying]);

  const playNext = useCallback(() => {
    if (!queue.length || !currentSong) return;
    const currentIdx = queue.findIndex((s) => s.id === currentSong.id);
    if (currentIdx < queue.length - 1) {
      const next = queue[currentIdx + 1];
      setCurrentSong(next);
      setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.src = next.url!;
          if (isPlaying) audioRef.current.play();
        }
      }, 200);
    }
  }, [queue, currentSong, isPlaying]);

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!audioRef.current || !progressRef.current) return;
    const rect = progressRef.current.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const newTime = pct * duration;
    audioRef.current.currentTime = newTime;
    setCurrentTime(newTime);
  };

  const toggleMute = () => {
    if (audioRef.current) {
      audioRef.current.muted = !isMuted;
      setIsMuted(!isMuted);
    }
  };

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onLoadedMetadata = () => setDuration(audio.duration || 0);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
    };
  }, [currentSong]);

  const displaySongs =
    playMode === 'random'
      ? shuffleArray(songs, randomSeed).slice(0, getEffectiveSongCount())
      : songs.slice(0, playMode === 'minutes' ? 50 : getEffectiveSongCount());

  // === Sign-in Logic ===
  const toggleAccountSelection = (id: string) => {
    setSelectedAccounts((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  const updateTaskDef = (id: string, updates: Partial<TaskDef>) => {
    setTaskDefs((prev) => prev.map((t) => (t.id === id ? { ...t, ...updates } : t)));
  };

  const searchScrobbleSongs = async () => {
    if (!scrobbleSearch.trim()) return;
    setScrobbleSearching(true);
    setScrobbleResults([]);
    try {
      const res = await callApi('/search', { keywords: scrobbleSearch, type: 1, limit: 20 });
      if (res.data?.result?.songs) {
        setScrobbleResults(
          res.data.result.songs.map((s: any) => ({
            id: s.id,
            name: s.name,
            artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
            duration: s.duration || s.dt || 240000,
            album: { id: 0, name: '' },
          })),
        );
      }
    } finally {
      setScrobbleSearching(false);
    }
  };

  const addScrobbleSong = (song: Song) => {
    setScrobbleSongs((prev) => (prev.some((s) => s.id === song.id) ? prev : [...prev, song]));
    setScrobbleResults([]);
    setScrobbleSearch('');
  };

  const removeScrobbleSong = (id: number) => {
    setScrobbleSongs((prev) => prev.filter((s) => s.id !== id));
  };

  const searchScrobbleArtist = async () => {
    if (!scrobbleArtistSearch.trim()) return;
    setScrobbleArtistSearching(true);
    setScrobbleArtistResults([]);
    try {
      const res = await callApi('/search', {
        keywords: scrobbleArtistSearch,
        type: 100,
        limit: 10,
      });
      if (res.data?.result?.artists) {
        setScrobbleArtistResults(res.data.result.artists);
      }
    } finally {
      setScrobbleArtistSearching(false);
    }
  };

  const loadSongsByArtist = async (artistId: number) => {
    setScrobbleArtistLoadingSongs(true);
    try {
      const allSongs: Song[] = [];
      let offset = 0;
      const limit = 50;
      for (let page = 0; page < 5; page++) {
        const res = await callApi('/artist/songs', { id: artistId, offset, limit });
        if (res.data?.songs) {
          const songs = res.data.songs.map((s: any) => ({
            id: s.id,
            name: s.name,
            artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
            duration: s.duration || s.dt || 240000,
            album: { id: 0, name: '' },
          }));
          allSongs.push(...songs);
          if (songs.length < limit) break;
          offset += limit;
        } else break;
        await sleep(500);
      }
      setScrobbleSongs((prev) => {
        const ids = new Set(prev.map((s) => s.id));
        return [...prev, ...allSongs.filter((s) => !ids.has(s.id))];
      });
      setScrobbleArtistResults([]);
      setScrobbleArtistSearch('');
      showToast(`已加载歌手 ${allSongs.length} 首歌曲`, 'success');
    } catch {
      showToast('加载歌手歌曲失败', 'error');
    } finally {
      setScrobbleArtistLoadingSongs(false);
    }
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const secureCallApi = async (
    path: string,
    params: Record<string, any>,
    cookie: string,
    attempt: number = 0,
  ): Promise<any> => {
    try {
      const result = await callApi(path, { ...params, cookie });
      if (result.error || result.status < 200 || result.status >= 300) {
        throw new Error(result.error || `HTTP ${result.status || '请求失败'}`);
      }
      consecutiveErrors.current = 0;
      return result;
    } catch (error: any) {
      if (attempt < 2) {
        const retryDelay = SecurityUtils.backoff(attempt);
        await sleep(retryDelay + Math.random() * 1000);
        return secureCallApi(path, params, cookie, attempt + 1);
      }
      consecutiveErrors.current++;
      throw error;
    }
  };

  const getCookieForAccount = async (accountId: string): Promise<string> => {
    try {
      return await getAccountCookie(accountId);
    } catch {
      return '';
    }
  };

  const executeTask = async (account: Account, taskDef: TaskDef): Promise<TaskResult> => {
    const name = account.nickname || account.phone || account.email || '未知';
    const base = {
      accountId: account.id,
      accountName: name,
      taskType: taskDef.id,
      taskName: taskDef.name,
      timestamp: Date.now(),
    };
    try {
      let res: any;
      switch (taskDef.id) {
        case 'daily_signin':
          res = await secureCallApi('/daily_signin', { type: 1 }, account.cookie);
          if (res.data?.code === 200)
            return {
              ...base,
              status: 'success',
              message: `签到成功，+${res.data?.point || 0}经验`,
            };
          if (res.data?.code === -2) return { ...base, status: 'skip', message: '今日已签到' };
          throw new Error(res.data?.msg || '签到失败');
        case 'musician_sign':
          res = await secureCallApi('/musician/sign', {}, account.cookie);
          if (res.data?.code === 200)
            return { ...base, status: 'success', message: '音乐人签到成功' };
          if (res.data?.code === -2 || res.data?.msg?.includes('已签到'))
            return { ...base, status: 'skip', message: '今日已签到' };
          throw new Error(res.data?.msg || '签到失败');
        case 'musician_cloudbean':
          res = await secureCallApi('/musician/tasks', {}, account.cookie);
          if (res.data?.code !== 200) throw new Error(res.data?.msg || '获取音乐人任务失败');
          const cycleGroups = res.data?.data?.list ?? res.data?.data;
          if (!Array.isArray(cycleGroups)) throw new Error('音乐人周期任务列表格式错误');
          const newTaskResponse = await secureCallApi('/musician/tasks/new', {}, account.cookie);
          if (newTaskResponse.data?.code !== 200)
            throw new Error(newTaskResponse.data?.msg || '获取音乐人阶段任务失败');
          const stageGroups = newTaskResponse.data?.data?.list ?? newTaskResponse.data?.data;
          if (!Array.isArray(stageGroups)) throw new Error('音乐人阶段任务列表格式错误');
          const musicianResult = await claimMusicianRewards({
            cycleList: cycleGroups,
            stageList: stageGroups,
            claim: async (id, period) =>
              (await secureCallApi('/musician/cloudbean/obtain', { id, period }, account.cookie))
                .data,
            isStopped: () => stopRef.current,
          });
          return { ...base, ...musicianResult };
        case 'musician_tasks':
          res = await secureCallApi('/musician/tasks', {}, account.cookie);
          if (res.data?.code === 200) {
            const tasks = res.data?.data?.tasks || res.data?.data || [];
            if (!Array.isArray(tasks)) throw new Error('任务列表格式错误');
            const claimable = tasks.filter(
              (task: any) =>
                [20, '20'].includes(task.status) &&
                task.hasSendWorth !== true &&
                task.hasSendWorth !== 1,
            );
            return {
              ...base,
              status: 'info',
              message: `查询到 ${tasks.length} 个音乐人任务，其中 ${claimable.length} 项可领取；执行“领取云豆”处理奖励`,
            };
          }
          throw new Error(res.data?.msg || '获取任务失败');
        case 'musician_vip_tasks':
          res = await secureCallApi('/musician/vip/tasks', {}, account.cookie);
          if (res.data?.code === 200) {
            const tasks = res.data?.data?.tasks || res.data?.data || [];
            if (!Array.isArray(tasks)) throw new Error('任务列表格式错误');
            return {
              ...base,
              status: 'info',
              message: `查询到 ${tasks.length} 个音乐人VIP权益项；需按权益页面动作完成`,
            };
          }
          throw new Error(res.data?.msg || '获取VIP任务失败');
        case 'musician_tasks_new':
          res = await secureCallApi('/musician/tasks/new', {}, account.cookie);
          if (res.data?.code === 200) {
            const tasks = res.data?.data?.tasks || res.data?.data || [];
            if (!Array.isArray(tasks)) throw new Error('任务列表格式错误');
            const claimable = tasks.filter(
              (task: any) =>
                [100, '100'].includes(task.status) &&
                task.rewardType &&
                task.hasSendWorth !== true &&
                task.hasSendWorth !== 1,
            );
            return {
              ...base,
              status: 'info',
              message: `查询到 ${tasks.length} 个音乐人阶段任务，其中 ${claimable.length} 项可领取；执行“领取云豆”处理奖励`,
            };
          }
          throw new Error(res.data?.msg || '获取新任务失败');
        case 'musician_data_overview':
          res = await secureCallApi('/musician/data/overview', {}, account.cookie);
          if (res.data?.code === 200) {
            const data = res.data?.data || {};
            const listeners = data.totalListeners || data.listeners || 0;
            const plays = data.totalPlays || data.plays || 0;
            return { ...base, status: 'success', message: `听众${listeners}人，播放${plays}次` };
          }
          throw new Error(res.data?.msg || '获取数据概览失败');
        case 'vip_sign':
          res = await secureCallApi('/vip/sign', {}, account.cookie);
          if (res.data?.code === 200)
            return {
              ...base,
              status: 'success',
              message: `VIP签到+${res.data?.data?.growthValue || 0}成长值`,
            };
          if (res.data?.code === -2 || res.data?.msg?.includes('已签到'))
            return { ...base, status: 'skip', message: '今日已签到' };
          throw new Error(res.data?.msg || 'VIP签到失败');
        case 'vip_tasks':
          res = await secureCallApi('/vip/tasks', {}, account.cookie);
          if (res.data?.code === 200) {
            const tasks = res.data?.data?.tasks || res.data?.data || [];
            if (!Array.isArray(tasks)) throw new Error('任务列表格式错误');
            return {
              ...base,
              status: 'info',
              message: `查询到 ${tasks.length} 个VIP任务；进度查询与成长值奖励领取为独立接口`,
            };
          }
          throw new Error(res.data?.msg || '获取VIP任务失败');
        case 'vip_growthpoint':
          res = await secureCallApi('/vip/growthpoint/getall', {}, account.cookie);
          if (res.data?.code === 200) {
            const points = res.data?.data?.growthValue || res.data?.data || 0;
            return { ...base, status: 'success', message: `获取成长值+${points}` };
          }
          if (res.data?.code === -2 || res.data?.msg?.includes('已领取'))
            return { ...base, status: 'skip', message: '今日已领取成长值' };
          throw new Error(res.data?.msg || '获取成长值失败');
        case 'vip_sign_info':
          res = await secureCallApi('/vip/sign/info', {}, account.cookie);
          if (res.data?.code === 200) {
            const info = res.data?.data || {};
            const days = info.signDays || info.continuousDays || 0;
            const growth = info.growthValue || 0;
            return { ...base, status: 'success', message: `连续签到${days}天，成长值+${growth}` };
          }
          throw new Error(res.data?.msg || '获取签到信息失败');
        case 'yunbei_sign':
          res = await secureCallApi('/yunbei/sign', {}, account.cookie);
          if (res.data?.code === 200)
            return { ...base, status: 'success', message: `云贝签到+${res.data?.point || 0}云贝` };
          if (res.data?.code === -2 || res.data?.msg?.includes('已签到'))
            return { ...base, status: 'skip', message: '今日已签到' };
          throw new Error(res.data?.msg || '云贝签到失败');
        case 'yunbei_tasks':
          res = await secureCallApi('/yunbei/tasks/todo', {}, account.cookie);
          if (res.data?.code === 200) {
            const result = await claimYunbeiTodos({
              list: res.data?.data,
              claim: async (userTaskId) =>
                (await secureCallApi('/yunbei/task/finish', { userTaskId }, account.cookie)).data,
              isStopped: () => stopRef.current,
              pause: () => SecurityUtils.humanDelay(500, 700),
            });
            return { ...base, ...result };
          }
          throw new Error(res.data?.msg || '获取云贝任务失败');
        case 'yunbei_rcmd_song':
          const rcmdSongId =
            taskDef.songIds && taskDef.songIds.length > 0
              ? taskDef.songIds[Math.floor(Math.random() * taskDef.songIds.length)]
              : scrobbleSongs.length > 0
                ? scrobbleSongs[Math.floor(Math.random() * scrobbleSongs.length)].id
                : 0;
          if (!rcmdSongId) return { ...base, status: 'skip', message: '请先选择推歌歌曲' };
          res = await secureCallApi(
            '/yunbei/rcmd/song',
            { id: rcmdSongId, reason: '好歌献给你', yunbeiNum: 10 },
            account.cookie,
          );
          if (res.data?.code === 200 && res.data?.data?.songId) {
            const taskId = Number(res.data.data.userTaskId);
            if (!Number.isSafeInteger(taskId) || taskId <= 0)
              throw new Error('推歌待办缺少有效 userTaskId');
            const finish = await secureCallApi(
              '/yunbei/task/finish',
              { userTaskId: taskId },
              account.cookie,
            );
            if (finish.data?.code !== 200)
              throw new Error(finish.data?.msg || '推歌任务领取未确认');
            return {
              ...base,
              status: 'success',
              message: `推歌成功: ${res.data.data.songName || res.data.data.songId}`,
            };
          }
          if (res.data?.code === -2) return { ...base, status: 'skip', message: '今日已推歌' };
          throw new Error(res.data?.msg || '获取推歌任务失败');
        case 'scrobble':
          const songIds = taskDef.songIds || [];
          const playTime = taskDef.playTime || 180;
          if (songIds.length === 0) return { ...base, status: 'skip', message: '未选择歌曲' };
          let scrobbled = 0;
          const shuffledSongIds = SecurityUtils.shuffleArray(songIds);
          for (let i = 0; i < shuffledSongIds.length; i++) {
            if (stopRef.current) break;
            try {
              const songId = shuffledSongIds[i];
              let actualPlayTime: number;
              if (scrobbleFullPlay) {
                actualPlayTime = await playFullSong(songId, stopRef.current);
                if (actualPlayTime === 0) {
                  const variedTime = SecurityUtils.varyPlayTime(playTime);
                  const r = await secureCallApi(
                    '/scrobble/v1',
                    { id: songId, sourceid: songId, time: variedTime },
                    account.cookie,
                  );
                  if (r.data?.code === 200) scrobbled++;
                } else {
                  const r = await secureCallApi(
                    '/scrobble/v1',
                    { id: songId, sourceid: songId, time: actualPlayTime },
                    account.cookie,
                  );
                  if (r.data?.code === 200) scrobbled++;
                }
              } else {
                actualPlayTime = SecurityUtils.varyPlayTime(playTime);
                const r = await secureCallApi(
                  '/scrobble/v1',
                  { id: songId, sourceid: songId, time: actualPlayTime },
                  account.cookie,
                );
                if (r.data?.code === 200) scrobbled++;
              }
              if (i > 0 && i % 8 === 0) {
                const longPause = 5000 + Math.random() * 12000;
                await sleep(longPause);
              } else if (!scrobbleFullPlay) {
                await sleep(SecurityUtils.jitter(1200, 50));
              }
            } catch {
              /* */
            }
          }
          if (scrobbled > 0)
            return {
              ...base,
              status: 'success',
              message: `打卡 ${scrobbled}/${songIds.length} 首${scrobbleFullPlay ? '（完整播放）' : ''}`,
            };
          throw new Error('所有歌曲打卡失败');
        case 'ugc_user_get':
          res = await secureCallApi('/rep/ugc/user/get', {}, account.cookie);
          if (res.data?.code === 200)
            return {
              ...base,
              status: 'success',
              message: `云小编用户: ${JSON.stringify(res.data.data).slice(0, 80)}`,
            };
          throw new Error(res.data?.msg || '失败');
        case 'ugc_user_sign':
          res = await secureCallApi('/rep/ugc/user/sign', {}, account.cookie);
          if (res.data?.code === 200) return { ...base, status: 'success', message: '签到成功' };
          if (res.data?.code === -2) return { ...base, status: 'skip', message: '今日已签到' };
          throw new Error(res.data?.msg || '签到失败');
        case 'ugc_user_vip':
          res = await secureCallApi('/rep/ugc/user/vip', {}, account.cookie);
          if (res.data?.code === 200)
            return {
              ...base,
              status: 'success',
              message: `会员任务: ${JSON.stringify(res.data.data).slice(0, 80)}`,
            };
          throw new Error(res.data?.msg || '失败');
        case 'ugc_activity_get':
          res = await secureCallApi('/rep/ugc/activity/get', {}, account.cookie);
          if (res.data?.code === 200)
            return {
              ...base,
              status: 'success',
              message: `活动: ${JSON.stringify(res.data.data).slice(0, 80)}`,
            };
          throw new Error(res.data?.msg || '失败');
        case 'ugc_activity_collect':
          res = await secureCallApi('/rep/ugc/activity/collect', {}, account.cookie);
          if (res.data?.code === 200)
            return {
              ...base,
              status: 'success',
              message: `领取积分: ${res.data.data?.point || '成功'}`,
            };
          throw new Error(res.data?.msg || '领取失败');
        case 'ugc_collect_vip':
          res = await secureCallApi('/rep/ugc/user/collect-vip', {}, account.cookie);
          if (res.data?.code === 200)
            return { ...base, status: 'success', message: '领取一日会员成功' };
          throw new Error(res.data?.msg || '领取失败');
        case 'ugc_lottery_remain':
          res = await secureCallApi('/middle/play/lottery/remain/chance', {}, account.cookie);
          return {
            ...base,
            status: 'success',
            message: `剩余: ${res.data?.data?.remainChance || 0} 次`,
          };
        case 'ugc_lottery_do':
          res = await secureCallApi('/middle/play/do/lottery', {}, account.cookie);
          if (res.data?.code === 200) return { ...base, status: 'success', message: '抽奖成功' };
          if (res.data?.code === -2) return { ...base, status: 'skip', message: '今日已抽奖' };
          throw new Error(res.data?.msg || '抽奖失败');
        default:
          throw new Error('未知任务');
      }
    } catch (error: any) {
      return { ...base, status: 'error', message: error.message || '请求失败' };
    }
  };

  const runAllTasks = useCallback(async () => {
    const enabledTasks = taskDefs.filter((t) => t.enabled);
    const selectedAccs = accounts.filter((a) => selectedAccounts.includes(a.id));
    if (enabledTasks.length === 0 || selectedAccs.length === 0) return;
    stopRef.current = false;
    consecutiveErrors.current = 0;
    setRunning(true);
    setResults([]);
    setStartTime(Date.now());
    setElapsedTime(0);
    const total = enabledTasks.length * selectedAccs.length;
    let current = 0;
    const allResults: TaskResult[] = [];
    const accountFailures = new Map<string, number>();
    const accountCooldowns = new Map<string, number>();
    const queue: { task: TaskDef; account: Account }[] = [];
    for (const task of enabledTasks) {
      for (const account of selectedAccs) {
        queue.push({ task, account });
      }
    }
    const shuffledQueue = SecurityUtils.shuffleArray(queue);
    while (shuffledQueue.length > 0 && !stopRef.current) {
      const item = shuffledQueue.shift()!;
      const accKey = getAccountKey(item.account);
      const failCount = accountFailures.get(accKey) || 0;
      const cooldownUntil = accountCooldowns.get(accKey) || 0;
      if (cooldownUntil > Date.now()) {
        allResults.push({
          accountName: item.account.nickname || item.account.name,
          accountId: item.account.id,
          taskType: item.task.id,
          taskName: item.task.name,
          status: 'skip',
          message: '账号冷却中',
          timestamp: Date.now(),
        });
        setResults([...allResults]);
        continue;
      }
      if (safeMode) {
        if (failCount > 0) {
          const cooldown = SecurityUtils.consecutiveFailureCooldown(failCount);
          await sleep(cooldown);
        }
        await SecurityUtils.humanDelay(500, 2000);
        await SecurityUtils.randomPause(current);
        await SecurityUtils.riskCooldown(item.task.risk);
      }
      if (consecutiveErrors.current >= 3) {
        const cooldown = SecurityUtils.backoff(Math.min(consecutiveErrors.current, 5), 2000);
        await sleep(cooldown);
      }
      current++;
      setProgress({ current, total });
      const cookie = await getCookieForAccount(item.account.id);
      if (safeMode && cookie) {
        if (current % 3 === 0 && !(await SecurityUtils.sessionHealthCheck(cookie))) {
          allResults.push({
            accountName: item.account.nickname || item.account.name,
            accountId: item.account.id,
            taskType: item.task.id,
            taskName: item.task.name,
            status: 'skip',
            message: '会话失效，跳过',
            timestamp: Date.now(),
          });
          setResults([...allResults]);
          continue;
        }
      }
      const result = await executeTask(
        { ...item.account, cookie },
        {
          ...item.task,
          songIds: item.task.id === 'scrobble' ? scrobbleSongs.map((s) => s.id) : item.task.songIds,
          playTime: item.task.id === 'scrobble' ? scrobblePlayTime : item.task.playTime,
        },
      );
      if (result.status === 'error') {
        accountFailures.set(accKey, failCount + 1);
        if (failCount + 1 >= 5) {
          accountCooldowns.set(accKey, Date.now() + 120000 + Math.random() * 60000);
        }
      } else if (result.status === 'success') {
        accountFailures.set(accKey, 0);
      }
      allResults.push(result);
      setResults([...allResults]);
      if (!stopRef.current && shuffledQueue.length > 0) {
        const baseDelay = result.status === 'error' ? delayMs * 1.5 : delayMs;
        await sleep(SecurityUtils.jitter(baseDelay, 40));
      }
    }
    setRunning(false);
    setProgress({ current: 0, total: 0 });
    const elapsed = startTime ? Math.floor((Date.now() - startTime) / 1000) : 0;
    setElapsedTime(elapsed);
    const successCount = allResults.filter((r) => r.status === 'success').length;
    const errorCount = allResults.filter((r) => r.status === 'error').length;
    showToast(
      `签到完成: ${successCount}成功/${errorCount}失败, 耗时${formatTime(elapsed)}`,
      errorCount > 0 ? 'error' : 'success',
    );
  }, [
    taskDefs,
    accounts,
    selectedAccounts,
    delayMs,
    safeMode,
    scrobbleSongs,
    scrobblePlayTime,
    startTime,
    executeTask,
  ]);

  const stopAll = () => {
    stopRef.current = true;
    setRunning(false);
  };

  const enabledTaskCount = taskDefs.filter((t) => t.enabled).length;
  const successCount = results.filter((r) => r.status === 'success').length;
  const errorCount = results.filter((r) => r.status === 'error').length;
  const skipCount = results.filter((r) => r.status === 'skip').length;
  const taskCategories = taskDefs.reduce(
    (acc, t) => {
      if (!acc[t.category]) acc[t.category] = [];
      acc[t.category].push(t);
      return acc;
    },
    {} as Record<string, TaskDef[]>,
  );

  const toastList = useToasts();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (tab !== 'player') return;
      switch (e.code) {
        case 'Space':
          e.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          if (audioRef.current) {
            audioRef.current.currentTime = Math.max(0, audioRef.current.currentTime - 5);
          }
          break;
        case 'ArrowRight':
          e.preventDefault();
          if (audioRef.current) {
            audioRef.current.currentTime = Math.min(duration, audioRef.current.currentTime + 5);
          }
          break;
        case 'ArrowUp':
          e.preventDefault();
          setVolume((v) => Math.min(1, v + 0.1));
          break;
        case 'ArrowDown':
          e.preventDefault();
          setVolume((v) => Math.max(0, v - 0.1));
          break;
        case 'KeyM':
          e.preventDefault();
          toggleMute();
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [tab, togglePlay, toggleMute, duration]);

  const [liveElapsed, setLiveElapsed] = useState(0);
  useEffect(() => {
    if (!running || !startTime) {
      setLiveElapsed(0);
      return;
    }
    const timer = setInterval(
      () => setLiveElapsed(Math.floor((Date.now() - startTime) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [running, startTime]);

  const filteredResults =
    resultFilter === 'all' ? results : results.filter((r) => r.status === resultFilter);
  const progressPercent =
    progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;
  const estimatedRemaining =
    running && progress.current > 0
      ? Math.ceil((liveElapsed / progress.current) * (progress.total - progress.current))
      : 0;

  // === Multi-play Logic ===
  const getAccountKey = (acc: Account) => acc.id;

  const multiSearchSongs = async () => {
    if (!multiSearchKeyword.trim()) return;
    setMultiSearching(true);
    setMultiSearchResults([]);
    try {
      const res = await callApi('/search', { keywords: multiSearchKeyword, type: 1, limit: 30 });
      if (res.data?.result?.songs) {
        setMultiSearchResults(
          res.data.result.songs.map((s: any) => ({
            id: s.id,
            name: s.name,
            artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
            duration: s.duration || s.dt || 0,
            album: { id: 0, name: '' },
          })),
        );
      }
    } finally {
      setMultiSearching(false);
    }
  };

  const multiSearchArtists = async () => {
    if (!multiArtistKeyword.trim()) return;
    setMultiSearching(true);
    setMultiArtistResults([]);
    try {
      const res = await callApi('/search', { keywords: multiArtistKeyword, type: 100, limit: 20 });
      if (res.data?.result?.artists) setMultiArtistResults(res.data.result.artists);
    } finally {
      setMultiSearching(false);
    }
  };

  const multiLoadArtistSongs = async (artist: Artist) => {
    setMultiSelectedArtist(artist);
    setMultiArtistSongs([]);
    setMultiSearching(true);
    try {
      const res = await callApi('/artist/songs', { id: artist.id, limit: 500, order: 'hot' });
      if (res.data?.songs) {
        setMultiArtistSongs(
          res.data.songs.map((s: any) => ({
            id: s.id,
            name: s.name,
            artists: (s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
            duration: s.dt || 0,
            album: { id: 0, name: '' },
          })),
        );
      }
    } finally {
      setMultiSearching(false);
    }
  };

  const multiAddArtistSongs = () => {
    let toAdd = [...multiArtistSongs];
    if (multiShuffleArtist) {
      for (let i = toAdd.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [toAdd[i], toAdd[j]] = [toAdd[j], toAdd[i]];
      }
    }
    const final = toAdd.slice(0, multiRandomCount);
    setMultiSongs((prev) => {
      const ids = new Set(prev.map((s) => s.id));
      return [...prev, ...final.filter((s) => !ids.has(s.id))];
    });
    setMultiArtistSongs([]);
    setMultiArtistResults([]);
    setMultiSelectedArtist(null);
  };

  const multiAddSearchResults = () => {
    setMultiSongs((prev) => {
      const ids = new Set(prev.map((s) => s.id));
      return [...prev, ...multiSearchResults.filter((s) => !ids.has(s.id))];
    });
    setMultiSearchResults([]);
  };

  const multiRemoveSong = (id: number) => {
    setMultiSongs((prev) => prev.filter((s) => s.id !== id));
  };

  const startMultiPlay = useCallback(async () => {
    if (selectedAccounts.length === 0 || multiSongs.length === 0) return;
    multiStopRef.current = false;
    setIsMultiRunning(true);
    setTotalPlayed(0);
    setTotalErrors(0);
    setMultiStartTime(Date.now());
    setMultiElapsed(0);
    const selectedAccsRaw = accounts.filter((acc) => selectedAccounts.includes(getAccountKey(acc)));
    const selectedAccs: Account[] = [];
    for (const acc of selectedAccsRaw) {
      const cookie = await getCookieForAccount(acc.id);
      selectedAccs.push({ ...acc, cookie });
    }
    const actualThreads = Math.min(threadsPerAccount, 5);
    const threadTasks: ThreadTask[] = [];
    const shuffledSongs = SecurityUtils.shuffleArray(multiSongs);
    selectedAccs.forEach((acc, accIdx) => {
      for (let t = 0; t < actualThreads; t++) {
        const songsPerThread = Math.floor(
          shuffledSongs.length / (selectedAccs.length * actualThreads),
        );
        const startIdx = (accIdx * actualThreads + t) * songsPerThread;
        const threadSongs = shuffledSongs.slice(startIdx, startIdx + songsPerThread);
        if (threadSongs.length === 0) return;
        threadTasks.push({
          accountId: getAccountKey(acc),
          songs: threadSongs,
          currentIndex: 0,
          status: 'running',
          logs: [],
          totalPlayed: 0,
        });
      }
    });
    setThreads(threadTasks);
    let played = 0,
      errors = 0;
    const runThread = async (task: ThreadTask, acc: Account, threadIdx: number) => {
      const staggerDelay = threadIdx * (1000 + Math.random() * 3000);
      await sleep(staggerDelay);
      const threadAudio = multiFullPlay ? document.createElement('audio') : null;
      for (let i = 0; i < task.songs.length; i++) {
        if (multiStopRef.current) {
          task.status = 'paused';
          break;
        }
        task.currentIndex = i;
        const song = task.songs[i];
        const log: ThreadLog = {
          accountId: task.accountId,
          index: i,
          song,
          status: 'playing',
          message: '播放中',
          timestamp: Date.now(),
        };
        task.logs.unshift(log);
        setThreads((prev) => [...prev]);
        try {
          if (multiFullPlay && threadAudio) {
            const url = await getSongUrl(song.id);
            if (!url) {
              log.status = 'error';
              log.message = '无播放链接';
              errors++;
              setTotalErrors(errors);
              continue;
            }
            threadAudio.src = url;
            await threadAudio.play();
            await new Promise<void>((resolve) => {
              const onEnd = () => {
                threadAudio.removeEventListener('ended', onEnd);
                resolve();
              };
              threadAudio.addEventListener('ended', onEnd);
              threadAudio.addEventListener('error', onEnd);
              setTimeout(onEnd, 600000);
            });
          }
          const variedTime = SecurityUtils.varyPlayTime(
            Math.floor((song.duration || 240000) / 1000),
          );
          const res = await callApi('/scrobble/v1', {
            id: song.id,
            sourceid: song.id,
            time: variedTime,
            cookie: acc.cookie,
          });
          if (res.data?.code === 200) {
            log.status = 'done';
            log.message = '成功';
            played++;
            task.totalPlayed++;
            setTotalPlayed(played);
          } else {
            log.status = 'error';
            log.message = res.data?.message || '失败';
            errors++;
            setTotalErrors(errors);
          }
        } catch (e: any) {
          log.status = 'error';
          log.message = e.message;
          errors++;
          setTotalErrors(errors);
        }
        setThreads((prev) => [...prev]);
        if (!multiStopRef.current && i < task.songs.length - 1) {
          if (i > 0 && i % 10 === 0) {
            const longPause = 8000 + Math.random() * 20000;
            await sleep(longPause);
          } else {
            await sleep(SecurityUtils.jitter(multiDelayMs, 40));
          }
        }
      }
      if (threadAudio) {
        threadAudio.pause();
        threadAudio.src = '';
      }
      if (!multiStopRef.current) task.status = 'done';
      setThreads((prev) => [...prev]);
    };
    await Promise.all(
      threadTasks.map((task, idx) => {
        const acc = selectedAccs.find((a) => getAccountKey(a) === task.accountId)!;
        return runThread(task, acc, idx);
      }),
    );
    if (!multiStopRef.current) {
      setIsMultiRunning(false);
      const elapsed = multiStartTime ? Math.floor((Date.now() - multiStartTime) / 1000) : 0;
      setMultiElapsed(elapsed);
      const finalPlayed = threadTasks.reduce((s, t) => s + t.totalPlayed, 0);
      showToast(
        `多线程完成: ${finalPlayed}首打卡成功, 耗时${formatTime(elapsed)}`,
        finalPlayed > 0 ? 'success' : 'error',
      );
    }
  }, [
    selectedAccounts,
    multiSongs,
    accounts,
    threadsPerAccount,
    multiDelayMs,
    multiStartTime,
    multiFullPlay,
  ]);

  const stopMulti = () => {
    multiStopRef.current = true;
    setIsMultiRunning(false);
    setMultiElapsed(multiStartTime ? Math.floor((Date.now() - multiStartTime) / 1000) : 0);
  };

  const [multiLiveElapsed, setMultiLiveElapsed] = useState(0);
  useEffect(() => {
    if (!isMultiRunning || !multiStartTime) {
      setMultiLiveElapsed(0);
      return;
    }
    const timer = setInterval(
      () => setMultiLiveElapsed(Math.floor((Date.now() - multiStartTime) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, [isMultiRunning, multiStartTime]);

  const multiTotalSongs = threads.reduce((sum, t) => sum + t.songs.length, 0);
  const multiProgress = multiTotalSongs > 0 ? Math.round((totalPlayed / multiTotalSongs) * 100) : 0;
  const multiEstimatedRemaining =
    isMultiRunning && totalPlayed > 0
      ? Math.ceil((multiLiveElapsed / totalPlayed) * (multiTotalSongs - totalPlayed))
      : 0;

  const formatDuration = (ms: number) =>
    `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  const formatTs = (ts: number) => new Date(ts).toLocaleTimeString();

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

      {/* Toast Notifications */}
      {toastList.length > 0 && (
        <div
          style={{
            position: 'fixed',
            top: 16,
            right: 16,
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          {toastList.map((t) => (
            <div
              key={t.id}
              style={{
                padding: '8px 16px',
                borderRadius: 6,
                color: '#fff',
                fontSize: 13,
                background:
                  t.type === 'success' ? '#52c41a' : t.type === 'error' ? '#ff4d4f' : '#1890ff',
                boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                animation: 'slideIn 0.2s ease',
              }}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}

      <header className="player-header">
        <h1 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>🎛️ 播放与签到</h1>
        <p className="text-muted mb-0" style={{ fontSize: 12 }}>
          智能播放 + 自动签到 + 听歌打卡
        </p>
      </header>

      {/* Tab Switcher */}
      <div className="d-flex gap-2 mb-3" role="tablist" aria-label="功能切换">
        <button
          className={`btn btn-sm flex-fill ${tab === 'player' ? 'btn-primary' : 'btn-outline-secondary'}`}
          onClick={() => setTab('player')}
          role="tab"
          aria-selected={tab === 'player'}
        >
          🎵 播放器
        </button>
        <button
          className={`btn btn-sm flex-fill ${tab === 'multi' ? 'btn-primary' : 'btn-outline-secondary'}`}
          onClick={() => setTab('multi')}
          role="tab"
          aria-selected={tab === 'multi'}
        >
          🔥 多线程
        </button>
        <button
          className={`btn btn-sm flex-fill ${tab === 'signin' ? 'btn-primary' : 'btn-outline-secondary'}`}
          onClick={() => setTab('signin')}
          role="tab"
          aria-selected={tab === 'signin'}
        >
          🎯 签到
        </button>
      </div>

      {/* Shared account selector for multi/signin tabs */}
      {(tab === 'multi' || tab === 'signin') && (
        <section className="player-card" aria-label="选择账号">
          <div className="d-flex align-items-center justify-content-between mb-2">
            <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
              👥 选择账号 ({selectedAccounts.length}/{accounts.length})
            </h2>
            <button
              className="btn btn-sm btn-outline-secondary"
              onClick={() =>
                setSelectedAccounts((prev) =>
                  prev.length === accounts.length ? [] : accounts.map((a) => a.id),
                )
              }
              style={{ fontSize: 11 }}
            >
              {selectedAccounts.length === accounts.length ? '取消' : '全选'}
            </button>
          </div>
          {accounts.length === 0 ? (
            <div className="alert alert-warning" style={{ fontSize: 12, marginBottom: 0 }}>
              请先到「账号管理」添加账号
            </div>
          ) : (
            <div
              className="artist-list"
              role="listbox"
              aria-label="账号列表"
              aria-multiselectable="true"
              style={{ maxHeight: 180 }}
            >
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className={`artist-item ${selectedAccounts.includes(acc.id) ? 'selected' : ''}`}
                  onClick={() => toggleAccountSelection(acc.id)}
                  role="option"
                  aria-selected={selectedAccounts.includes(acc.id)}
                  tabIndex={0}
                >
                  <div className="artist-avatar" aria-hidden="true">
                    {acc.avatar ? (
                      <img
                        src={acc.avatar}
                        alt=""
                        style={{ width: 28, height: 28, borderRadius: '50%' }}
                      />
                    ) : (
                      '🎵'
                    )}
                  </div>
                  <span className="artist-name" style={{ fontSize: 12 }}>
                    {acc.nickname || acc.name}
                  </span>
                  {acc.vipType > 0 && (
                    <span
                      style={{
                        fontSize: 9,
                        padding: '1px 3px',
                        background: '#ff4d4f',
                        color: '#fff',
                        borderRadius: 3,
                      }}
                    >
                      VIP
                    </span>
                  )}
                  {acc.status === 'expired' && (
                    <span
                      style={{
                        fontSize: 9,
                        padding: '1px 3px',
                        background: '#d9d9d9',
                        color: '#666',
                        borderRadius: 3,
                      }}
                    >
                      失效
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ==================== PLAYER TAB ==================== */}
      {tab === 'player' && (
        <>
          <section className="player-card" aria-label="搜索歌手">
            <label htmlFor="artist-search" className="param-label">
              搜索歌手
            </label>
            <div className="d-flex gap-2">
              <input
                id="artist-search"
                type="search"
                className="form-control param-input"
                placeholder="输入歌手名字，如：周杰伦"
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') searchArtists();
                }}
              />
              <button
                className="btn-call"
                onClick={searchArtists}
                disabled={searching}
                style={{ whiteSpace: 'nowrap', padding: '8px 16px' }}
              >
                {searching ? '...' : '搜索'}
              </button>
            </div>
            {artists.length > 0 && (
              <div className="artist-list mt-2" role="listbox" aria-label="歌手列表">
                {artists.map((artist) => (
                  <div
                    key={artist.id}
                    className={`artist-item ${selectedArtist?.id === artist.id ? 'selected' : ''}`}
                    onClick={() => selectArtist(artist)}
                    role="option"
                    aria-selected={selectedArtist?.id === artist.id}
                    tabIndex={0}
                  >
                    <span className="artist-avatar" aria-hidden="true">
                      🎤
                    </span>
                    <span className="artist-name">{artist.name}</span>
                    {selectedArtist?.id === artist.id && (
                      <span style={{ fontSize: 11, color: '#1890ff' }}>✓ 已选</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {selectedArtist && accounts.length > 0 && (
            <section className="player-card" aria-label="播放账号">
              <label className="param-label">播放账号</label>
              <select
                className="form-select form-select-sm"
                value={playerAccountId}
                onChange={(e) => setPlayerAccountId(e.target.value)}
              >
                <option value="">选择账号...</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.nickname || acc.name}
                    {acc.vipType > 0 ? ' [VIP]' : ''}
                  </option>
                ))}
              </select>
            </section>
          )}

          {selectedArtist && (
            <section className="player-card" aria-label="播放设置">
              <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
                <legend className="param-label">播放模式</legend>
                <div className="mode-grid" role="radiogroup" aria-label="播放模式">
                  {[
                    {
                      key: 'random' as PlayMode,
                      icon: '🔀',
                      name: '随机播放',
                      desc: '从全部歌曲中随机选取',
                    },
                    {
                      key: 'minutes' as PlayMode,
                      icon: '⏱️',
                      name: '按分钟',
                      desc: '播放指定时长后停止',
                    },
                    {
                      key: 'count' as PlayMode,
                      icon: '🔢',
                      name: '按数量',
                      desc: '播放指定首数后停止',
                    },
                    {
                      key: 'both' as PlayMode,
                      icon: '⚡',
                      name: '双重限制',
                      desc: '时间和数量先到先停',
                    },
                  ].map((mode) => (
                    <div
                      key={mode.key}
                      className={`mode-card ${playMode === mode.key ? 'active' : ''}`}
                      onClick={() => setPlayMode(mode.key)}
                      role="radio"
                      aria-checked={playMode === mode.key}
                    >
                      <div className="mode-icon" aria-hidden="true">
                        {mode.icon}
                      </div>
                      <div className="mode-name">{mode.name}</div>
                      <div className="mode-desc">{mode.desc}</div>
                    </div>
                  ))}
                </div>
              </fieldset>

              {(playMode === 'minutes' || playMode === 'both') && (
                <div className="mt-2">
                  <label className="param-label">播放时长（分钟）</label>
                  <div className="d-flex gap-2 flex-wrap">
                    {[5, 10, 15, 30, 60].map((m) => (
                      <button
                        key={m}
                        className={`btn btn-sm ${minutes === m ? 'btn-primary' : 'btn-outline-secondary'}`}
                        onClick={() => setMinutes(m)}
                      >
                        {m}分
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(playMode === 'count' || playMode === 'both' || playMode === 'random') && (
                <div className="mt-2">
                  <label className="param-label">播放首数</label>
                  <div className="d-flex gap-2 flex-wrap align-items-center">
                    {[5, 10, 15, 20, 30, 50].map((c) => (
                      <button
                        key={c}
                        className={`btn btn-sm ${getEffectiveSongCount() === c && !customCount ? 'btn-primary' : 'btn-outline-secondary'}`}
                        onClick={() => {
                          setSongCount(c);
                          setCustomCount('');
                        }}
                      >
                        {c}
                      </button>
                    ))}
                    <div className="d-flex align-items-center gap-1">
                      <input
                        type="number"
                        className="form-control form-control-sm"
                        style={{ width: 70, fontSize: 12 }}
                        placeholder="自定义"
                        min={1}
                        max={500}
                        value={customCount}
                        onChange={(e) => setCustomCount(e.target.value)}
                      />
                      <span style={{ fontSize: 11, color: '#666' }}>首</span>
                    </div>
                  </div>
                  {customCount && parseInt(customCount) > 0 && (
                    <small className="text-muted" style={{ fontSize: 11 }}>
                      将播放 {customCount} 首（自定义）
                    </small>
                  )}
                </div>
              )}

              {playMode === 'random' && (
                <div className="mt-2">
                  <button
                    className="btn btn-sm btn-outline-info"
                    onClick={() => setRandomSeed(Date.now())}
                  >
                    🔀 重新随机
                  </button>
                  <small className="text-muted ms-2">
                    从 {songs.length} 首中随机选取 {Math.min(getEffectiveSongCount(), songs.length)}{' '}
                    首
                  </small>
                </div>
              )}
            </section>
          )}

          {selectedArtist && songs.length > 0 && (
            <section className="player-card" aria-label="歌曲列表">
              <div className="d-flex align-items-center justify-content-between mb-2">
                <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
                  {selectedArtist.name} 的歌曲（{songs.length} 首）
                </h2>
                <button
                  className="btn-call"
                  onClick={startPlayback}
                  disabled={loading}
                  style={{ padding: '8px 20px' }}
                >
                  {loading ? '加载中...' : '▶ 开始播放'}
                </button>
              </div>
              <div className="song-preview-list" role="list">
                {displaySongs.slice(0, 15).map((song, idx) => (
                  <div key={`${song.id}-${idx}`} className="song-preview-item" role="listitem">
                    <span className="song-index">{idx + 1}</span>
                    <span className="song-name">{song.name}</span>
                    <span className="song-artists">
                      {song.artists.map((a) => a.name).join(', ')}
                    </span>
                    <span className="song-duration">
                      {formatTime(Math.floor(song.duration / 1000))}
                    </span>
                  </div>
                ))}
              </div>
              {displaySongs.length > 15 && (
                <div className="text-center text-muted" style={{ fontSize: 12, padding: 8 }}>
                  还有 {displaySongs.length - 15} 首...
                </div>
              )}
            </section>
          )}

          {!accounts.length && (
            <section className="player-card" aria-label="账号提示">
              <div className="alert alert-warning" style={{ fontSize: 12, marginBottom: 0 }}>
                请先到「账号管理」添加账号才能播放
              </div>
            </section>
          )}

          {currentSong && (
            <section
              className="player-card now-playing-card"
              aria-label="正在播放"
              aria-live="polite"
            >
              <div className="now-playing-info">
                <div className="now-playing-icon" aria-hidden="true">
                  {isPlaying ? '🎵' : '⏸️'}
                </div>
                <div className="now-playing-text">
                  <div className="now-playing-name">{currentSong.name}</div>
                  <div className="now-playing-artist">
                    {currentSong.artists.map((a) => a.name).join(', ')}
                  </div>
                </div>
              </div>
              {/* Progress Bar */}
              <div
                className="progress-container"
                ref={progressRef}
                onClick={handleSeek}
                style={{
                  width: '100%',
                  height: 6,
                  background: '#e8e8e8',
                  borderRadius: 3,
                  cursor: 'pointer',
                  margin: '8px 0',
                }}
              >
                <div
                  style={{
                    width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%`,
                    height: '100%',
                    background: 'linear-gradient(90deg, #1890ff, #40a9ff)',
                    borderRadius: 3,
                    transition: 'width 0.1s linear',
                  }}
                />
              </div>
              <div
                className="d-flex justify-content-between align-items-center"
                style={{ fontSize: 10, color: '#999', marginBottom: 8 }}
              >
                <span>{formatTime(currentTime)}</span>
                <span>{formatTime(duration)}</span>
              </div>
              {/* Main Controls */}
              <div className="player-controls" role="group" aria-label="播放控制">
                <button className="ctrl-btn" onClick={playPrev} aria-label="上一首" title="上一首">
                  ⏮
                </button>
                <button
                  className="ctrl-btn ctrl-btn-main"
                  onClick={togglePlay}
                  aria-label={isPlaying ? '暂停' : '播放'}
                  title={isPlaying ? '暂停' : '播放'}
                >
                  {isPlaying ? '⏸' : '▶'}
                </button>
                <button className="ctrl-btn" onClick={playNext} aria-label="下一首" title="下一首">
                  ⏭
                </button>
                <button className="ctrl-btn" onClick={stopPlayback} aria-label="停止" title="停止">
                  ⏹
                </button>
                <button
                  className="ctrl-btn"
                  onClick={() => getLyrics(currentSong.id)}
                  aria-label="歌词"
                  title="歌词"
                >
                  📝
                </button>
              </div>
              {/* Volume Control */}
              <div
                className="d-flex align-items-center gap-2"
                style={{ marginTop: 8, padding: '0 4px' }}
              >
                <button
                  className="ctrl-btn ctrl-btn-sm"
                  onClick={toggleMute}
                  aria-label={isMuted ? '取消静音' : '静音'}
                  style={{ fontSize: 12 }}
                >
                  {isMuted ? '🔇' : volume > 0.5 ? '🔊' : volume > 0 ? '🔉' : '🔈'}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    setVolume(parseFloat(e.target.value));
                    setIsMuted(false);
                  }}
                  style={{ flex: 1, height: 4 }}
                  aria-label="音量"
                />
                <span style={{ fontSize: 10, color: '#999', width: 28, textAlign: 'right' }}>
                  {Math.round((isMuted ? 0 : volume) * 100)}%
                </span>
              </div>
              {/* Stats */}
              <div className="player-stats" role="status">
                <div className="stat-item">
                  <span className="stat-label">已播放</span>
                  <span className="stat-value">{playedCount} 首</span>
                </div>
                {(playMode === 'minutes' || playMode === 'both') && (
                  <div className="stat-item">
                    <span className="stat-label">剩余</span>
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
                <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
                  歌词
                </h2>
                <button className="btn btn-sm btn-link" onClick={() => setShowLyrics(false)}>
                  关闭
                </button>
              </div>
              <div className="lyrics-box" role="region" tabIndex={0}>
                <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, margin: 0, lineHeight: 1.8 }}>
                  {lyricText}
                </pre>
              </div>
            </section>
          )}
        </>
      )}

      {/* ==================== MULTI-THREAD TAB ==================== */}
      {tab === 'multi' && (
        <>
          {/* Song Selection */}
          <section className="player-card" aria-label="选择歌曲">
            <h2 className="param-label mb-2" style={{ fontSize: 14 }}>
              🎵 歌曲列表 ({multiSongs.length} 首)
            </h2>
            <div className="d-flex gap-2 mb-2" role="radiogroup" aria-label="搜索类型">
              <button
                className={`btn btn-sm ${multiSearchType === 'song' ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={() => setMultiSearchType('song')}
              >
                单曲搜索
              </button>
              <button
                className={`btn btn-sm ${multiSearchType === 'artist' ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={() => setMultiSearchType('artist')}
              >
                歌手随机
              </button>
            </div>

            {multiSearchType === 'song' ? (
              <div className="d-flex gap-2 mb-2">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="搜索歌曲名..."
                  value={multiSearchKeyword}
                  onChange={(e) => setMultiSearchKeyword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') multiSearchSongs();
                  }}
                />
                <button
                  className="btn btn-sm btn-primary"
                  onClick={multiSearchSongs}
                  disabled={multiSearching}
                >
                  {multiSearching ? '...' : '搜索'}
                </button>
              </div>
            ) : (
              <>
                <div className="d-flex gap-2 mb-2">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="搜索歌手..."
                    value={multiArtistKeyword}
                    onChange={(e) => setMultiArtistKeyword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') multiSearchArtists();
                    }}
                  />
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={multiSearchArtists}
                    disabled={multiSearching}
                  >
                    {multiSearching ? '...' : '搜索'}
                  </button>
                </div>
                {multiArtistResults.length > 0 && !multiSelectedArtist && (
                  <div
                    style={{
                      maxHeight: 120,
                      overflow: 'auto',
                      border: '1px solid #eee',
                      borderRadius: 4,
                      padding: 4,
                      marginBottom: 8,
                    }}
                  >
                    {multiArtistResults.map((a) => (
                      <div
                        key={a.id}
                        style={{
                          padding: '3px 6px',
                          borderRadius: 3,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 11,
                        }}
                        onClick={() => multiLoadArtistSongs(a)}
                      >
                        <span style={{ flex: 1 }}>🎤 {a.name}</span>
                        <button
                          className="btn btn-sm btn-outline-primary"
                          style={{ padding: '0 4px', fontSize: 10 }}
                        >
                          加载
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {multiSelectedArtist && multiArtistSongs.length > 0 && (
                  <div
                    style={{
                      border: '1px solid #eee',
                      borderRadius: 4,
                      padding: 8,
                      marginBottom: 8,
                    }}
                  >
                    <div className="d-flex align-items-center gap-2 mb-2">
                      <small className="text-muted">
                        {multiSelectedArtist.name} - {multiArtistSongs.length} 首
                      </small>
                      <select
                        className="form-select form-select-sm"
                        style={{ width: 'auto', fontSize: 11 }}
                        value={multiRandomCount}
                        onChange={(e) => setMultiRandomCount(Number(e.target.value))}
                      >
                        {[5, 10, 15, 20, 30, 50, 100].map((n) => (
                          <option key={n} value={n}>
                            {n} 首
                          </option>
                        ))}
                        <option value={multiArtistSongs.length}>全部</option>
                      </select>
                      <div className="form-check form-check-inline mb-0">
                        <input
                          className="form-check-input"
                          type="checkbox"
                          id="multi-shuffle"
                          checked={multiShuffleArtist}
                          onChange={(e) => setMultiShuffleArtist(e.target.checked)}
                        />
                        <label
                          className="form-check-label"
                          htmlFor="multi-shuffle"
                          style={{ fontSize: 11 }}
                        >
                          随机
                        </label>
                      </div>
                    </div>
                    <button className="btn btn-sm btn-success" onClick={multiAddArtistSongs}>
                      添加 {Math.min(multiRandomCount, multiArtistSongs.length)} 首
                    </button>
                  </div>
                )}
              </>
            )}

            {multiSearchResults.length > 0 && (
              <div
                style={{
                  maxHeight: 150,
                  overflow: 'auto',
                  border: '1px solid #eee',
                  borderRadius: 4,
                  padding: 4,
                  marginBottom: 8,
                }}
              >
                <div className="d-flex justify-content-between mb-1">
                  <small className="text-muted">{multiSearchResults.length} 首</small>
                  <button
                    className="btn btn-sm btn-success"
                    style={{ fontSize: 10, padding: '0 6px' }}
                    onClick={multiAddSearchResults}
                  >
                    全部添加
                  </button>
                </div>
                {multiSearchResults.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      padding: '3px 6px',
                      borderRadius: 3,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 11,
                    }}
                  >
                    <span
                      style={{
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {s.name}
                    </span>
                    <span style={{ color: '#999', fontSize: 10 }}>
                      {s.artists.map((a) => a.name).join('/')}
                    </span>
                    <button
                      className="btn btn-sm btn-outline-primary"
                      style={{ padding: '0 4px', fontSize: 10 }}
                      onClick={() => setMultiSongs((prev) => [...prev, s])}
                    >
                      +
                    </button>
                  </div>
                ))}
              </div>
            )}

            {multiSongs.length > 0 && (
              <div
                style={{
                  maxHeight: 150,
                  overflow: 'auto',
                  border: '1px solid #eee',
                  borderRadius: 4,
                  padding: 4,
                }}
              >
                {multiSongs.map((s, i) => (
                  <div
                    key={`${s.id}-${i}`}
                    style={{
                      padding: '3px 6px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 11,
                      borderBottom: '1px solid #f0f0f0',
                    }}
                  >
                    <span style={{ width: 20, textAlign: 'center', color: '#999' }}>{i + 1}</span>
                    <span
                      style={{
                        flex: 1,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {s.name}
                    </span>
                    <span style={{ color: '#999', fontSize: 10 }}>
                      {formatDuration(s.duration)}
                    </span>
                    <button
                      className="btn btn-sm btn-outline-danger"
                      style={{ padding: '0 4px', fontSize: 10 }}
                      onClick={() => multiRemoveSong(s.id)}
                    >
                      x
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Thread Settings */}
          <section className="player-card" aria-label="线程设置">
            <h2 className="param-label mb-2" style={{ fontSize: 14 }}>
              ⚙️ 线程设置
            </h2>
            <div className="d-flex gap-3 flex-wrap">
              <div style={{ flex: 1, minWidth: 120 }}>
                <label style={{ fontSize: 11 }}>每账号线程数: {threadsPerAccount}</label>
                <input
                  type="range"
                  className="form-range"
                  style={{ height: 4 }}
                  min={1}
                  max={5}
                  value={threadsPerAccount}
                  onChange={(e) => setThreadsPerAccount(Number(e.target.value))}
                />
              </div>
              <div style={{ flex: 1, minWidth: 120 }}>
                <label style={{ fontSize: 11 }}>打卡间隔: {multiDelayMs / 1000}s</label>
                <input
                  type="range"
                  className="form-range"
                  style={{ height: 4 }}
                  min={500}
                  max={10000}
                  step={500}
                  value={multiDelayMs}
                  onChange={(e) => setMultiDelayMs(Number(e.target.value))}
                />
              </div>
            </div>
            <div className="d-flex gap-3 mt-2" style={{ fontSize: 12 }}>
              <label
                className="d-flex align-items-center gap-1"
                style={{ cursor: 'pointer', fontSize: 12 }}
              >
                <input
                  type="checkbox"
                  checked={multiFullPlay}
                  onChange={(e) => setMultiFullPlay(e.target.checked)}
                />
                完整播放音乐（每线程独立播放，耗时较长）
              </label>
            </div>
            <div className="d-flex gap-3 mt-2" style={{ fontSize: 12 }}>
              <span>
                线程总数: <strong>{selectedAccounts.length * threadsPerAccount}</strong>
              </span>
              <span>
                每线程:{' '}
                <strong>
                  {selectedAccounts.length * threadsPerAccount > 0
                    ? Math.ceil(multiSongs.length / (selectedAccounts.length * threadsPerAccount))
                    : 0}
                </strong>{' '}
                首
              </span>
              <span>
                预计: <strong>~{Math.ceil((multiSongs.length * multiDelayMs) / 1000 / 60)}</strong>{' '}
                分钟
              </span>
            </div>
          </section>

          {/* Run Control */}
          <section className="player-card" aria-label="运行控制">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
                🚀 运行
              </h2>
              {!isMultiRunning ? (
                <button
                  className="btn btn-sm btn-success"
                  onClick={startMultiPlay}
                  disabled={selectedAccounts.length === 0 || multiSongs.length === 0}
                >
                  开始多线程
                </button>
              ) : (
                <button className="btn btn-sm btn-danger" onClick={stopMulti}>
                  停止
                </button>
              )}
            </div>

            {(isMultiRunning || threads.length > 0) && (
              <div style={{ marginBottom: 8 }}>
                <div className="d-flex justify-content-between mb-1">
                  <small style={{ fontSize: 11 }}>
                    总进度 <strong>{multiProgress}%</strong>
                  </small>
                  <small style={{ fontSize: 11 }}>
                    {totalPlayed}/{multiTotalSongs} · 已用 {formatTime(multiLiveElapsed)}
                    {multiEstimatedRemaining > 0
                      ? ` · 预计剩余 ${formatTime(multiEstimatedRemaining)}`
                      : ''}
                  </small>
                </div>
                <div className="progress" style={{ height: 8 }}>
                  <div
                    className="progress-bar progress-bar-striped progress-bar-animated"
                    style={{ width: `${multiProgress}%` }}
                  />
                </div>
                <div className="d-flex gap-2 mt-1">
                  <span className="badge bg-success py-0" style={{ fontSize: 10 }}>
                    成功:{totalPlayed}
                  </span>
                  <span className="badge bg-danger py-0" style={{ fontSize: 10 }}>
                    失败:{totalErrors}
                  </span>
                  <span className="badge bg-info py-0" style={{ fontSize: 10 }}>
                    线程:{threads.length}
                  </span>
                </div>
              </div>
            )}

            {threads.length > 0 && (
              <div style={{ maxHeight: 300, overflow: 'auto' }}>
                {threads.map((thread, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: 8,
                      border: '1px solid #eee',
                      borderRadius: 6,
                      marginBottom: 6,
                      borderLeft: `3px solid ${thread.status === 'running' ? '#2196f3' : thread.status === 'done' ? '#4caf50' : thread.status === 'error' ? '#f44336' : '#ff9800'}`,
                    }}
                  >
                    <div
                      className="d-flex justify-content-between"
                      style={{ fontSize: 12, marginBottom: 4 }}
                    >
                      <span style={{ fontWeight: 600 }}>{thread.accountId}</span>
                      <span>
                        {thread.status === 'running'
                          ? '🔄'
                          : thread.status === 'done'
                            ? '✅'
                            : thread.status === 'error'
                              ? '❌'
                              : '⏸️'}{' '}
                        {thread.totalPlayed}/{thread.songs.length}
                      </span>
                    </div>
                    <div className="progress" style={{ height: 4, marginBottom: 4 }}>
                      <div
                        className={`progress-bar ${thread.status === 'done' ? 'bg-success' : thread.status === 'error' ? 'bg-danger' : ''}`}
                        style={{
                          width: `${thread.songs.length > 0 ? (thread.totalPlayed / thread.songs.length) * 100 : 0}%`,
                        }}
                      />
                    </div>
                    {thread.logs.length > 0 && (
                      <div style={{ fontSize: 10 }}>
                        {thread.logs.slice(0, 3).map((log, li) => (
                          <div key={li} style={{ display: 'flex', gap: 6, padding: '1px 0' }}>
                            <span style={{ color: '#999' }}>{formatTs(log.timestamp)}</span>
                            <span
                              style={{
                                flex: 1,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {log.song.name}
                            </span>
                            <span style={{ color: log.status === 'done' ? '#4caf50' : '#f44336' }}>
                              {log.message}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {threads.length > 0 && !isMultiRunning && (
              <div className="text-center text-muted py-2" style={{ fontSize: 12 }}>
                已完成 · 耗时 {formatTime(multiElapsed)} · 成功 {totalPlayed} 首
              </div>
            )}
            {threads.length === 0 && !isMultiRunning && (
              <div className="text-center text-muted py-2" style={{ fontSize: 12 }}>
                选择账号和歌曲后点击开始
              </div>
            )}
          </section>
        </>
      )}

      {/* ==================== SIGN-IN TAB ==================== */}
      {tab === 'signin' && (
        <>
          {/* Scrobble Song Selection */}
          <section className="player-card" aria-label="听歌打卡歌曲">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
                🎧 打卡歌曲 ({scrobbleSongs.length} 首)
              </h2>
              <button
                className="btn btn-sm btn-outline-info"
                onClick={() => setShowScrobblePanel(!showScrobblePanel)}
                style={{ fontSize: 11 }}
              >
                {showScrobblePanel ? '收起' : '展开'}
              </button>
            </div>
            {showScrobblePanel && (
              <div className="mt-2">
                {/* Song Search */}
                <div className="d-flex gap-2 mb-2">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="搜索歌曲名..."
                    value={scrobbleSearch}
                    onChange={(e) => setScrobbleSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') searchScrobbleSongs();
                    }}
                  />
                  <button
                    className="btn btn-sm btn-primary"
                    onClick={searchScrobbleSongs}
                    disabled={scrobbleSearching}
                  >
                    {scrobbleSearching ? '...' : '搜索'}
                  </button>
                  <select
                    className="form-select form-select-sm"
                    style={{ width: 'auto', fontSize: 11 }}
                    value={scrobblePlayTime}
                    onChange={(e) => setScrobblePlayTime(Number(e.target.value))}
                  >
                    <option value={60}>60s</option>
                    <option value={120}>120s</option>
                    <option value={180}>180s</option>
                    <option value={240}>240s</option>
                    <option value={300}>300s</option>
                  </select>
                  <label
                    className="d-flex align-items-center gap-1"
                    style={{ fontSize: 11, whiteSpace: 'nowrap', cursor: 'pointer' }}
                  >
                    <input
                      type="checkbox"
                      checked={scrobbleFullPlay}
                      onChange={(e) => setScrobbleFullPlay(e.target.checked)}
                      style={{ margin: 0 }}
                    />
                    完整播放
                  </label>
                </div>
                {/* Artist Search */}
                <div className="d-flex gap-2 mb-2">
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="搜索歌手，加载全部歌曲..."
                    value={scrobbleArtistSearch}
                    onChange={(e) => setScrobbleArtistSearch(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') searchScrobbleArtist();
                    }}
                  />
                  <button
                    className="btn btn-sm btn-info"
                    onClick={searchScrobbleArtist}
                    disabled={scrobbleArtistSearching}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {scrobbleArtistSearching ? '...' : '搜索歌手'}
                  </button>
                </div>
                {scrobbleArtistResults.length > 0 && (
                  <div
                    style={{
                      maxHeight: 120,
                      overflow: 'auto',
                      border: '1px solid #e6f7ff',
                      borderRadius: 4,
                      padding: 4,
                      marginBottom: 8,
                      background: '#e6f7ff',
                    }}
                  >
                    {scrobbleArtistResults.map((artist) => (
                      <div
                        key={artist.id}
                        style={{
                          padding: '3px 6px',
                          borderRadius: 3,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 11,
                        }}
                        onClick={() => loadSongsByArtist(artist.id)}
                      >
                        <span>🎤</span>
                        <span style={{ flex: 1 }}>{artist.name}</span>
                        <span style={{ color: '#999', fontSize: 10 }}>
                          {artist.musicSize || 0} 首
                        </span>
                        <button
                          className="btn btn-sm btn-outline-info"
                          style={{ padding: '0 4px', fontSize: 10 }}
                          disabled={scrobbleArtistLoadingSongs}
                        >
                          加载
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {scrobbleResults.length > 0 && (
                  <div
                    style={{
                      maxHeight: 120,
                      overflow: 'auto',
                      border: '1px solid #eee',
                      borderRadius: 4,
                      padding: 4,
                      marginBottom: 8,
                    }}
                  >
                    {scrobbleResults.map((song) => (
                      <div
                        key={song.id}
                        style={{
                          padding: '3px 6px',
                          borderRadius: 3,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 11,
                        }}
                        onClick={() => addScrobbleSong(song)}
                      >
                        <span
                          style={{
                            flex: 1,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {song.name}
                        </span>
                        <span style={{ color: '#999', fontSize: 10 }}>
                          {song.artists.map((a) => a.name).join('/')}
                        </span>
                        <button
                          className="btn btn-sm btn-outline-success"
                          style={{ padding: '0 4px', fontSize: 10 }}
                        >
                          +
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {scrobbleSongs.length > 0 && (
                  <div
                    style={{
                      maxHeight: 100,
                      overflow: 'auto',
                      border: '1px solid #eee',
                      borderRadius: 4,
                      padding: 4,
                    }}
                  >
                    {scrobbleSongs.map((song) => (
                      <div
                        key={song.id}
                        style={{
                          padding: '3px 6px',
                          borderRadius: 3,
                          display: 'flex',
                          alignItems: 'center',
                          gap: 6,
                          fontSize: 11,
                          background: '#f6ffed',
                          marginBottom: 2,
                        }}
                      >
                        <span
                          style={{
                            flex: 1,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {song.name}
                        </span>
                        <button
                          className="btn btn-sm btn-outline-danger"
                          style={{ padding: '0 4px', fontSize: 10 }}
                          onClick={() => removeScrobbleSong(song.id)}
                        >
                          x
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Task Configuration */}
          <section className="player-card" aria-label="任务配置">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
                ⚙️ 任务 ({enabledTaskCount}/{taskDefs.length})
              </h2>
              <div className="d-flex gap-1">
                <button
                  className="btn btn-sm btn-outline-success"
                  style={{ fontSize: 10, padding: '2px 6px' }}
                  onClick={() => setTaskDefs((prev) => prev.map((t) => ({ ...t, enabled: true })))}
                >
                  全选
                </button>
                <button
                  className="btn btn-sm btn-outline-secondary"
                  style={{ fontSize: 10, padding: '2px 6px' }}
                  onClick={() => setTaskDefs((prev) => prev.map((t) => ({ ...t, enabled: false })))}
                >
                  清空
                </button>
              </div>
            </div>
            {Object.entries(taskCategories).map(([catId, tasks]) => (
              <div
                key={catId}
                style={{
                  border: '1px solid #f0f0f0',
                  borderRadius: 6,
                  padding: 8,
                  marginBottom: 8,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    marginBottom: 4,
                    paddingBottom: 4,
                    borderBottom: '1px solid #f0f0f0',
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: CATEGORY_COLORS[catId],
                    }}
                  />
                  <span style={{ fontSize: 12, fontWeight: 600, flex: 1 }}>
                    {CATEGORY_NAMES[catId]}
                  </span>
                  <button
                    className="btn btn-sm btn-link"
                    style={{ fontSize: 10, padding: 0 }}
                    onClick={() =>
                      setTaskDefs((prev) =>
                        prev.map((t) => (t.category === catId ? { ...t, enabled: true } : t)),
                      )
                    }
                  >
                    全选
                  </button>
                  <button
                    className="btn btn-sm btn-link"
                    style={{ fontSize: 10, padding: 0 }}
                    onClick={() =>
                      setTaskDefs((prev) =>
                        prev.map((t) => (t.category === catId ? { ...t, enabled: false } : t)),
                      )
                    }
                  >
                    清空
                  </button>
                </div>
                {tasks.map((task) => (
                  <div key={task.id} style={{ padding: '2px 0' }}>
                    <div className="form-check form-check-inline mb-0">
                      <input
                        className="form-check-input"
                        type="checkbox"
                        id={`task-${task.id}`}
                        checked={task.enabled}
                        onChange={(e) => updateTaskDef(task.id, { enabled: e.target.checked })}
                      />
                      <label
                        className="form-check-label d-flex align-items-center"
                        htmlFor={`task-${task.id}`}
                      >
                        <span style={{ fontSize: 13, marginRight: 4 }}>{task.icon}</span>
                        <span style={{ fontSize: 12 }}>{task.name}</span>
                        {task.risk !== 'low' && (
                          <span
                            className="badge bg-warning text-dark ms-1 py-0"
                            style={{ fontSize: 8 }}
                          >
                            风险
                          </span>
                        )}
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </section>

          {/* Security & Control */}
          <section className="player-card" aria-label="执行控制">
            <div className="d-flex align-items-center justify-content-between mb-2">
              <h2 className="param-label mb-0" style={{ fontSize: 14 }}>
                🚀 执行
              </h2>
              {!running ? (
                <button
                  className="btn btn-sm btn-success"
                  onClick={runAllTasks}
                  disabled={selectedAccounts.length === 0 || enabledTaskCount === 0}
                >
                  开始执行
                </button>
              ) : (
                <button className="btn btn-sm btn-danger" onClick={stopAll}>
                  停止
                </button>
              )}
            </div>

            <div className="d-flex gap-2 flex-wrap mb-2">
              <div className="form-check form-check-inline mb-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="safe-mode"
                  checked={safeMode}
                  onChange={(e) => setSafeMode(e.target.checked)}
                />
                <label className="form-check-label" htmlFor="safe-mode" style={{ fontSize: 11 }}>
                  安全模式
                </label>
              </div>
              <div className="form-check form-check-inline mb-0">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="use-jitter"
                  checked={true}
                  disabled
                />
                <label className="form-check-label" htmlFor="use-jitter" style={{ fontSize: 11 }}>
                  随机抖动
                </label>
              </div>
            </div>

            <div style={{ marginBottom: 8 }}>
              <label style={{ fontSize: 11 }}>请求间隔: {delayMs}ms</label>
              <input
                type="range"
                className="form-range"
                style={{ height: 4 }}
                min={800}
                max={5000}
                step={100}
                value={delayMs}
                onChange={(e) => setDelayMs(Number(e.target.value))}
              />
            </div>

            {running && (
              <div style={{ marginBottom: 8 }}>
                <div className="d-flex justify-content-between mb-1">
                  <small style={{ fontSize: 11 }}>
                    进度 <strong>{progressPercent}%</strong>
                  </small>
                  <small style={{ fontSize: 11 }}>
                    {progress.current}/{progress.total} · 已用 {formatTime(liveElapsed)}
                    {estimatedRemaining > 0 ? ` · 预计剩余 ${formatTime(estimatedRemaining)}` : ''}
                  </small>
                </div>
                <div className="progress" style={{ height: 8 }}>
                  <div
                    className="progress-bar progress-bar-striped progress-bar-animated"
                    role="progressbar"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <div className="d-flex gap-2 mt-1">
                  <span className="badge bg-success py-0" style={{ fontSize: 10 }}>
                    成功:{successCount}
                  </span>
                  <span className="badge bg-warning text-dark py-0" style={{ fontSize: 10 }}>
                    跳过:{skipCount}
                  </span>
                  <span className="badge bg-danger py-0" style={{ fontSize: 10 }}>
                    失败:{errorCount}
                  </span>
                </div>
              </div>
            )}

            {results.length > 0 && (
              <>
                <div className="d-flex gap-1 mb-2 align-items-center flex-wrap">
                  <span className="badge bg-success py-0" style={{ fontSize: 10 }}>
                    成功:{successCount}
                  </span>
                  <span className="badge bg-warning text-dark py-0" style={{ fontSize: 10 }}>
                    跳过:{skipCount}
                  </span>
                  <span className="badge bg-danger py-0" style={{ fontSize: 10 }}>
                    失败:{errorCount}
                  </span>
                  <span className="ms-auto" style={{ fontSize: 10, color: '#999' }}>
                    耗时: {formatTime(elapsedTime || liveElapsed)}
                  </span>
                </div>
                <div className="d-flex gap-1 mb-2">
                  {(['all', 'success', 'error', 'skip', 'info'] as const).map((f) => (
                    <button
                      key={f}
                      className={`btn btn-sm py-0 ${resultFilter === f ? 'btn-primary' : 'btn-outline-secondary'}`}
                      style={{ fontSize: 10, padding: '2px 8px' }}
                      onClick={() => setResultFilter(f)}
                    >
                      {f === 'all'
                        ? `全部(${results.length})`
                        : f === 'success'
                          ? `成功(${successCount})`
                          : f === 'error'
                            ? `失败(${errorCount})`
                            : f === 'skip'
                              ? `跳过(${skipCount})`
                              : `查询(${results.filter((r) => r.status === 'info').length})`}
                    </button>
                  ))}
                  <button
                    className="btn btn-sm btn-link ms-auto"
                    style={{ fontSize: 10, padding: 0 }}
                    onClick={() => setResults([])}
                  >
                    清空
                  </button>
                </div>
                <div style={{ maxHeight: 250, overflow: 'auto', fontSize: 11 }}>
                  {filteredResults.map((r, i) => (
                    <div
                      key={i}
                      style={{
                        padding: '4px 8px',
                        borderRadius: 4,
                        marginBottom: 3,
                        borderLeft: `3px solid ${r.status === 'success' ? '#52c41a' : r.status === 'error' ? '#ff4d4f' : '#faad14'}`,
                        background:
                          r.status === 'success'
                            ? '#f6ffed'
                            : r.status === 'error'
                              ? '#fff2f0'
                              : '#fffbe6',
                      }}
                    >
                      <div className="d-flex justify-content-between">
                        <span style={{ fontWeight: 600 }}>{r.accountName}</span>
                        <span style={{ color: '#666', fontSize: 10 }}>{r.taskName}</span>
                      </div>
                      <div>{r.message}</div>
                    </div>
                  ))}
                  {filteredResults.length === 0 && (
                    <div className="text-center text-muted py-2" style={{ fontSize: 11 }}>
                      无匹配结果
                    </div>
                  )}
                </div>
              </>
            )}

            {results.length === 0 && !running && (
              <div className="text-center text-muted py-2" style={{ fontSize: 12 }}>
                选择账号和任务后点击开始
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
