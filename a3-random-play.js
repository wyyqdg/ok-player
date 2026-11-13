// a3 随机播放音乐（持续运行）
// 串行要求：必须在 a3 其他任务（签到/广告/私人漫游）全部完成后启动
// 只播放 a3 从未听过的歌曲（等级计数需求）
// 已播放记录来源：API(user/record + record/recent/song) + 本地持久化文件
const http = require('http')
const fs = require('fs')
const path = require('path')
const { accounts } = require('/workspace/accounts.js')

const a3 = accounts.find(a => a.id === 'account3')
const CK = encodeURIComponent(a3.cookie)
const API = 'http://localhost:3000'
const PLAYED_FILE = path.join(__dirname, '.monkeycode', 'a3-played-songs.json')
const sleep = ms => new Promise(r => setTimeout(r, ms))

function apiGet(path) {
  return new Promise((resolve) => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => { ctrl.abort(); resolve({}) }, 15000)
    http.get(`${API}${path}`, { signal: ctrl.signal }, res => {
      let d = ''
      res.on('data', c => d += c)
      res.on('end', () => { clearTimeout(timer); try { resolve(JSON.parse(d)) } catch { resolve({}) } })
    }).on('error', () => { clearTimeout(timer); resolve({}) })
  })
}

function apiPost(path, params) {
  const qs = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
  return new Promise((resolve) => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => { ctrl.abort(); resolve({}) }, 15000)
    http.get(`${API}${path}?${qs}`, { signal: ctrl.signal }, res => {
      let d = ''
      res.on('data', c => d += c)
      res.on('end', () => { clearTimeout(timer); try { resolve(JSON.parse(d)) } catch { resolve({}) } })
    }).on('error', () => { clearTimeout(timer); resolve({}) })
  })
}

function fmtTime() {
  return new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

// ---- 已播放歌曲集合（持久化） ----

function loadPlayedIds() {
  try {
    if (fs.existsSync(PLAYED_FILE)) {
      return new Set(JSON.parse(fs.readFileSync(PLAYED_FILE, 'utf8')))
    }
  } catch {}
  return new Set()
}

function savePlayedIds(set) {
  try {
    fs.mkdirSync(path.dirname(PLAYED_FILE), { recursive: true })
    fs.writeFileSync(PLAYED_FILE, JSON.stringify([...set]))
  } catch (e) { console.error('保存播放记录失败:', e.message) }
}

// ---- 今日播放计数（持久化，防止重启后突破每日上限） ----

const DAILY_COUNT_FILE = path.join(__dirname, '.monkeycode', 'a3-daily-count.json')

function loadDailyCount() {
  try {
    if (fs.existsSync(DAILY_COUNT_FILE)) {
      return JSON.parse(fs.readFileSync(DAILY_COUNT_FILE, 'utf8'))
    }
  } catch {}
  return { date: '', count: 0 }
}

function saveDailyCount(date, count) {
  try {
    fs.mkdirSync(path.dirname(DAILY_COUNT_FILE), { recursive: true })
    fs.writeFileSync(DAILY_COUNT_FILE, JSON.stringify({ date, count }))
  } catch (e) { console.error('保存今日计数失败:', e.message) }
}

async function fetchApiPlayedIds(playedIds) {
  // user/record type=0 (全部) + type=1 (最近一周)
  for (const type of [0, 1]) {
    const res = await apiGet(`/user/record?uid=1468692004&type=${type}&cookie=${CK}`)
    const list = res.allData || res.weekData || []
    for (const item of list) {
      const id = item.song?.id || item.resourceId
      if (id) playedIds.add(Number(id))
    }
  }
  // record/recent/song 最近播放
  const recent = await apiGet(`/record/recent/song?limit=100&cookie=${CK}`)
  const recentList = recent.data?.list || recent.result || []
  for (const item of recentList) {
    const id = item.data?.id || item.resourceId
    if (id) playedIds.add(Number(id))
  }
  return playedIds
}

// ---- FM 歌曲 ----

async function getFmSongs() {
  const res = await apiGet(`/personal_fm?cookie=${CK}`)
  const list = res.data || res.result || []
  return list.filter(s => s.id).map(s => ({
    id: s.id,
    name: s.name || '',
    artist: (s.artists || s.ar || []).map(a => a.name).join(','),
    duration: Math.ceil((s.duration || s.dt || 200000) / 1000),
  }))
}

// ---- 主流程 ----

async function main() {
  console.log(`[${fmtTime()}] a3 随机播放启动（仅新歌）`)

  const loginRes = await apiGet(`/login/status?cookie=${CK}&timestamp=${Date.now()}`)
  const profile = loginRes.data?.profile || loginRes.profile
  if (!profile) {
    console.log('a3 会话异常，退出')
    process.exit(1)
  }
  console.log(`账号: ${profile.nickname} (uid=${profile.userId})`)

  // 加载已播放记录
  const playedIds = loadPlayedIds()
  const beforeCount = playedIds.size
  await fetchApiPlayedIds(playedIds)
  console.log(`已加载播放记录: ${beforeCount} → ${playedIds.size} 首`)

  let totalPlayed = 0
  let skipped = 0
  let consecutiveErrors = 0
  let saveCounter = 0
  const MAX_DAILY = 200 // 每日上限，防过量
  let todayPlayed = 0
  let todayDate = fmtTime().split(' ')[0]

  // 恢复今日计数（同一天内重启不重置）
  const saved = loadDailyCount()
  if (saved.date === todayDate && saved.count > 0) {
    todayPlayed = saved.count
    console.log(`[${fmtTime()}] 恢复今日计数: ${todayPlayed}/${MAX_DAILY}`)
  }

  while (true) {
    if (consecutiveErrors >= 10) {
      console.log(`连续错误 ${consecutiveErrors} 次，退出`)
      break
    }

    // 跨天重置计数
    const nowDate = fmtTime().split(' ')[0]
    if (nowDate !== todayDate) {
      todayDate = nowDate
      todayPlayed = 0
      saveDailyCount(todayDate, todayPlayed)
      console.log(`[${fmtTime()}] 新的一天，重置计数`)
    }

    if (todayPlayed >= MAX_DAILY) {
      console.log(`[${fmtTime()}] 今日已达上限 ${MAX_DAILY} 首，暂停1小时`)
      await sleep(3600000)
      continue
    }

    const songs = await getFmSongs()
    if (!songs.length) {
      consecutiveErrors++
      console.log(`[${fmtTime()}] 获取FM歌曲失败(${consecutiveErrors}/10)，30s后重试`)
      await sleep(30000)
      continue
    }

    for (const song of songs) {
      // 跳过已播放的
      if (playedIds.has(song.id)) {
        skipped++
        continue
      }

      totalPlayed++
      todayPlayed++
      saveDailyCount(todayDate, todayPlayed)

      // 安全：播放时长为歌曲时长的 80%-100%，非每次都完整
      const playRatio = 0.80 + Math.random() * 0.20
      const playSecs = Math.floor(song.duration * playRatio)
      console.log(`[${fmtTime()}] #${totalPlayed} ${song.name} - ${song.artist} (${playSecs}s/${song.duration}s)`)

      await sleep(playSecs * 1000)

      const res = await apiPost('/scrobble/v1', {
        id: song.id,
        sourceid: song.id,
        time: playSecs,
        total: song.duration,
        source: 'personal_fm',
        cookie: a3.cookie,
      })

      const ok = res && (res.code === 200 || (res.data && res.data.code === 200))
      if (ok) {
        consecutiveErrors = 0
        playedIds.add(song.id)
        saveCounter++
        console.log(`  ↪ 打卡成功 (新歌)`)
      } else {
        consecutiveErrors++
        console.log(`  ↪ 打卡失败(${consecutiveErrors}/10)`)
      }

      // 每10首持久化一次 + 报进度
      if (saveCounter >= 10) {
        savePlayedIds(playedIds)
        saveCounter = 0
      }
      if (totalPlayed % 10 === 0) {
        console.log(`[${fmtTime()}] === 新歌 ${totalPlayed} 首(今日${todayPlayed}) | 跳过 ${skipped} | 已记录 ${playedIds.size} ===`)
      }

      // 安全：每 10-20 首休息 3-8 分钟，模拟真人停歇
      if (totalPlayed % (10 + Math.floor(Math.random() * 10)) === 0) {
        const restMs = (3 + Math.random() * 5) * 60000
        console.log(`[${fmtTime()}] 休息 ${Math.round(restMs/60000)} 分钟...`)
        await sleep(restMs)
      }

      // 安全：歌曲间随机间隔 3-15s
      await sleep(3000 + Math.floor(Math.random() * 12000))
    }
  }

  savePlayedIds(playedIds)
  console.log(`[${fmtTime()}] a3 随机播放结束，新歌 ${totalPlayed} 首，跳过 ${skipped} 首`)
}

main().catch(e => { console.error(e); process.exit(1) })
