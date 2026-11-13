const http = require('http')

const COOKIE1 = 'MUSIC_U=REDACTED'
const COOKIE2 = 'MUSIC_U=REDACTED'
const API_BASE = 'http://localhost:3000'
const MAX_PLAY = 300
const PLAYLIST_ID = 18215437692

const ARTIST_ID = 98481840
let SONG_IDS = []

let roomId = ''
let clientSeq = 1
let totalPlayed = 0
let consecutiveErrors = 0
const status = {
  running: true,
  currentSongId: 0,
  currentSongName: '',
  currentIndex: 0,
  totalSongs: SONG_IDS.length,
  totalPlayed: 0,
  maxPlay: MAX_PLAY,
  lastPlayed: '',
  errors: 0,
  account1Ok: true,
  account2Ok: true,
  roomAlive: false,
  roomUsers: [],
}

function fmtTime() {
  return new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}

function jitter(base, percent) {
  const range = base * percent / 100
  return base + (Math.random() * range * 2 - range)
}

function shuffle(arr) {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function apiGet(path) {
  return new Promise((resolve, reject) => {
    const ac = new AbortController()
    const timer = setTimeout(() => { ac.abort(); reject(new Error('timeout')) }, 15000)
    http.get(`${API_BASE}${path}`, { signal: ac.signal }, res => {
      let data = ''
      res.on('data', c => data += c)
      res.on('end', () => {
        clearTimeout(timer)
        try { resolve(JSON.parse(data)) }
        catch { reject(new Error('parse failed')) }
      })
    })
    .on('error', e => { clearTimeout(timer); reject(e) })
  })
}

function apiPost(path, params) {
  return new Promise((resolve, reject) => {
    const ac = new AbortController()
    const timer = setTimeout(() => { ac.abort(); reject(new Error('timeout')) }, 15000)
    const qs = Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    http.get(`${API_BASE}${path}?${qs}`, { signal: ac.signal }, res => {
      let data = ''
      res.on('data', c => data += c)
      res.on('end', () => {
        clearTimeout(timer)
        try { resolve(JSON.parse(data)) }
        catch { reject(new Error('parse failed')) }
      })
    })
    .on('error', e => { clearTimeout(timer); reject(e) })
  })
}

function genSessionId() {
  let s = ''
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  for (let i = 0; i < 12; i++) s += chars[Math.floor(Math.random() * chars.length)]
  return s
}

async function scrobbleSong(songId, cookie, seconds) {
  try {
    const res = await apiPost('/scrobble/v1', {
      id: songId,
      sourceid: songId,
      time: seconds,
      cookie: cookie,
    })
    if (res && res.code === 200) {
      return true
    }
    if (res && res.data && res.data.code === 200) {
      return true
    }
    return false
  } catch {
    return false
  }
}

async function submitPlayState(songId, sessionId, progress, cookie) {
  try {
    const res = await apiPost('/relay/play/state/submit', {
      id: songId,
      sessionId: sessionId,
      progress: progress,
      playMode: 'list_loop',
      type: 'song',
      cookie: cookie,
    })
    return res && res.code === 200
  } catch {
    return false
  }
}

async function sendHeartbeat(songId, progress, cookie) {
  try {
    const res = await apiPost('/listentogether/heatbeat', {
      roomId: roomId,
      songId: songId,
      playStatus: 'PLAY',
      progress: progress,
      cookie: cookie || COOKIE1,
    })
    return res && res.code === 200
  } catch {
    return false
  }
}

async function checkSession(cookie) {
  try {
    const res = await apiGet(`/login/status?cookie=${encodeURIComponent(cookie)}&timestamp=${Date.now()}`)
    const p = res.data?.profile || res.profile
    return !!p
  } catch {
    return false
  }
}

async function getSongDuration(songId) {
  try {
    const res = await apiGet(`/song/detail?ids=${songId}`)
    const song = res.songs?.[0]
    return song ? Math.ceil(song.dt / 1000) : 180
  } catch {
    return 180
  }
}

async function getSongName(songId) {
  try {
    const res = await apiGet(`/song/detail?ids=${songId}`)
    const song = res.songs?.[0]
    return song ? `${song.name} - ${song.ar?.map(a => a.name).join(',') || ''}` : String(songId)
  } catch {
    return String(songId)
  }
}

async function createRoom() {
  let res = await apiGet(`/listentogether/room/create?refer=search_music&cookie=${encodeURIComponent(COOKIE1)}`)
  if (res.data?.type === 'ALREADY_IN_ROOM') {
    const oldRoomId = res.data.roomInfo?.roomId
    if (oldRoomId) {
      // 每次运行都新开房间：先检查旧房间状态，无论是否有效都关闭后重建
      const check = await apiGet(`/listentogether/room/check?roomId=${oldRoomId}&cookie=${encodeURIComponent(COOKIE1)}`)
      console.log('旧房间状态:', check.data?.status || '未知', oldRoomId)
      console.log('关闭旧房间:', oldRoomId)
      await apiGet(`/listentogether/end?roomId=${oldRoomId}&cookie=${encodeURIComponent(COOKIE1)}`)
      console.log('等待服务端清理旧房间(30s)...')
      await new Promise(r => setTimeout(r, 30000))
      // 服务端记忆清理有延迟，若返回同一房间ID则循环等待重建
      for (let attempt = 1; attempt <= 5; attempt++) {
        res = await apiGet(`/listentogether/room/create?refer=search_music&cookie=${encodeURIComponent(COOKIE1)}`)
        const newId = res.data?.roomInfo?.roomId
        console.log(`重新建房(第${attempt}次):`, newId || res.data?.message || JSON.stringify(res.data).slice(0, 120))
        if (newId && newId !== oldRoomId) break
        if (attempt < 5) {
          console.log('服务端未清理完毕，等待60s后重试...')
          await new Promise(r => setTimeout(r, 60000))
        } else {
          throw new Error('旧房间记忆未清理，无法创建新房间')
        }
      }
    }
  }
  if (res.data?.roomInfo?.roomId) {
    roomId = res.data.roomInfo.roomId
    await apiGet(`/listentogether/room/check?roomId=${roomId}&cookie=${encodeURIComponent(COOKIE1)}`)
    return roomId
  }
  throw new Error(res.data?.message || 'create room failed')
}

async function joinRoom() {
  const res = await apiGet(`/listentogether/accept?roomId=${roomId}&inviterId=9439891228&cookie=${encodeURIComponent(COOKIE2)}`)
  if (res.code !== 200) {
    throw new Error(res.message || 'join room failed')
  }
  await apiGet(`/listentogether/room/check?roomId=${roomId}&cookie=${encodeURIComponent(COOKIE2)}`)
  console.log('账号2加入房间成功')
}

let rebuilding = false
async function rebuildRoom() {
  if (rebuilding) return
  rebuilding = true
  try {
    console.log(`[${fmtTime()}] 检测到房间已失效，按规则关闭旧房间并新建...`)
    for (let attempt = 1; attempt <= 5; attempt++) {
      try { await apiGet(`/listentogether/end?roomId=${roomId}&cookie=${encodeURIComponent(COOKIE1)}`) } catch {}
      const waitSec = 30 * attempt
      console.log(`等待服务端清理旧房间(${waitSec}s，第${attempt}次)...`)
      await new Promise(r => setTimeout(r, waitSec * 1000))
      await createRoom()
      // 校验房间真伪：end 后 create 可能返回同一已死房间ID（服务端记忆），用 room/check 判定
      let valid = false
      try {
        const ck = await apiGet(`/listentogether/room/check?roomId=${roomId}&cookie=${encodeURIComponent(COOKIE1)}`)
        const st = ck.data?.status
        valid = ck.code === 200 && st && st !== 'EXPIRED'
      } catch {}
      if (valid) {
        console.log('新房间校验通过:', roomId)
        await new Promise(r => setTimeout(r, 3000 + Math.floor(Math.random() * 5000)))
        await joinRoom()
        await new Promise(r => setTimeout(r, 2000 + Math.floor(Math.random() * 3000)))
        await syncPlaylistToRoom()
        status.roomAlive = true
        return
      }
      console.log(`第${attempt}次重建返回的房间无效(${roomId})，继续重试...`)
    }
    throw new Error('重建5次均未拿到有效房间')
  } catch (e) {
    console.log('房间重建失败:', e.message)
  } finally {
    rebuilding = false
  }
}

let roomMissingCount = 0
async function checkRoomStatus() {
  try {
    const res = await apiGet(`/listentogether/status?cookie=${encodeURIComponent(COOKIE1)}`)
    if (res.code === 200) {
      const ri = res.data?.roomInfo
      if (ri?.roomUsers) {
        status.roomUsers = ri.roomUsers.map(function(u) { return { userId: u.userId, nickname: u.nickname } })
        status.roomAlive = true
        roomMissingCount = 0
      } else {
        roomMissingCount++
        if (roomMissingCount === 1) console.log(`[${fmtTime()}] 服务端未查到房间(第1次，可能是传播延迟)`)
        if (roomMissingCount === 1) status.roomAlive = false
        // 连续两次(60s)确认失效才重建，防止单次误判
        if (roomMissingCount >= 2 && !rebuilding) {
          console.log(`[${fmtTime()}] 连续${roomMissingCount}次确认房间失效，触发重建`)
          roomMissingCount = 0
          await rebuildRoom()
        }
      }
    }
  } catch {
    status.roomAlive = false
  }
}

async function likeSong(songId, cookie) {
  try {
    const res = await apiGet(`/like?id=${songId}&like=true&cookie=${encodeURIComponent(cookie)}`)
    return res.code === 200
  } catch {
    return false
  }
}

async function addComment(songId, cookie) {
  try {
    const comments = ['好听', '不错', '喜欢这首', '有感觉', '旋律很棒', '单曲循环中', '']
    const text = comments[Math.floor(Math.random() * comments.length)]
    if (!text) return false
    const res = await apiGet(`/comment/add?t=1&type=0&id=${songId}&content=${encodeURIComponent(text)}&cookie=${encodeURIComponent(cookie)}`)
    return res.code === 200
  } catch {
    return false
  }
}

async function playSong(songId, cookie) {
  const name = await getSongName(songId)
  status.currentSongId = songId
  status.currentSongName = name
  status.currentIndex = SONG_IDS.indexOf(songId)

  const progressJitter = Math.floor(Math.random() * 3000) + 500
  await apiPost('/listentogether/play/command', {
    roomId: roomId,
    commandType: 'GOTO',
    formerSongId: '-1',
    targetSongId: songId,
    clientSeq: clientSeq++,
    playStatus: 'PLAY',
    progress: progressJitter,
    cookie: cookie,
  })

  const duration = await getSongDuration(songId)
  const humanReaction = 1 + Math.floor(Math.random() * 2)
  const waitMs = Math.floor(Math.max(duration + humanReaction, 10) * 1000)

  return waitMs
}

async function syncPlaylistToRoom() {
  const userId = 9439891228
  const version = Date.now()
  const songIds = SONG_IDS.join(',')
  const params = {
    roomId: roomId,
    commandType: 'SET_LIST',
    userId: userId,
    version: version,
    randomList: songIds,
    displayList: songIds,
    cookie: COOKIE1,
  }
  const r = await apiPost('/listentogether/sync/list/command', params)
  if (r && r.code === 200) {
    console.log('歌单同步到房间成功 (Playlist ID:', PLAYLIST_ID + ')')
  } else {
    console.log('歌单同步到房间失败:', r ? r.message : '无响应')
  }
}

async function fetchArtistSongs(artistId) {
  const ids = []
  let offset = 0
  const limit = 100
  while (true) {
    try {
      const res = await apiGet(`/artist/songs?id=${artistId}&limit=${limit}&offset=${offset}`)
      const songs = res.songs || []
      for (const s of songs) ids.push(s.id)
      if (songs.length < limit) break
      offset += limit
    } catch { break }
  }
  return ids
}

async function run() {
  console.log('一起听 - 安全模式启动')
  console.log('安全策略: 会话检测 | 错误退避 | 人类行为模拟')
  console.log('---')

  const ok1 = await checkSession(COOKIE1)
  const ok2 = await checkSession(COOKIE2)
  status.account1Ok = ok1
  status.account2Ok = ok2
  if (!ok1 || !ok2) {
    console.log('账号会话异常，停止')
    status.running = false
    return
  }
  console.log('账号1: 正常')
  console.log('账号2: 正常')

  console.log('获取大好人(artist=' + ARTIST_ID + ')全部歌曲...')
  SONG_IDS = await fetchArtistSongs(ARTIST_ID)
  console.log('共 ' + SONG_IDS.length + ' 首')
  if (SONG_IDS.length === 0) {
    console.log('获取歌曲失败，停止')
    status.running = false
    return
  }

  try {
    const rid = await createRoom()
    console.log('房间创建成功:', rid)
    await new Promise(r => setTimeout(r, 3000 + Math.floor(Math.random() * 5000)))
    await joinRoom()
    console.log('账号2加入房间成功')
    await new Promise(r => setTimeout(r, 2000 + Math.floor(Math.random() * 3000)))
    await syncPlaylistToRoom()
  } catch (e) {
    console.log('房间操作失败:', e.message)
    status.running = false
    return
  }

  setInterval(function() {
    checkRoomStatus().catch(function(e) { console.error('checkRoomStatus error:', e.message) })
  }, 30000)

  // 10分钟账号状态检测
  setInterval(async function() {
    try {
      const ok1 = await checkSession(COOKIE1)
      const ok2 = await checkSession(COOKIE2)
      status.account1Ok = ok1
      status.account2Ok = ok2
      console.log(`[${fmtTime()}] 账号检测: 账号1=${ok1?'正常':'异常'} 账号2=${ok2?'正常':'异常'}`)
      if (!ok1 || !ok2) {
        console.log(`[${fmtTime()}] 账号异常，停止播放`)
        status.running = false
      }
    } catch (e) {
      console.error('账号检测错误:', e.message)
    }
  }, 600000)

  const totalSongs = SONG_IDS.length
  status.totalSongs = totalSongs

  while (status.running) {
    if (consecutiveErrors >= 5) {
      console.log(`连续错误 ${consecutiveErrors} 次，停止`)
      status.running = false
      break
    }

    status.account1Ok = await checkSession(COOKIE1)
    status.account2Ok = await checkSession(COOKIE2)
    if (!status.account1Ok || !status.account2Ok) {
      console.log('账号会话过期，停止')
      status.running = false
      break
    }

    const songId = SONG_IDS[Math.floor(Math.random() * SONG_IDS.length)]
    try {
      const waitMs = await playSong(songId, COOKIE1)
      totalPlayed++
      status.totalPlayed = totalPlayed
      status.lastPlayed = fmtTime()
      status.currentIndex = SONG_IDS.indexOf(songId)
      consecutiveErrors = 0

      console.log(`[${fmtTime()}] #${totalPlayed}/${MAX_PLAY} ${status.currentSongName} (${Math.round(waitMs/1000)}s)`)

      const sessionId = genSessionId()
      const playStart = Date.now()
      let lastHeartbeat = 0

      // 安全：5% 概率提前跳过（听到 30%-70% 就切歌）
      const skipEarly = Math.random() < 0.05
      const skipAtMs = skipEarly ? Math.floor(waitMs * (0.3 + Math.random() * 0.4)) : waitMs

      while (Date.now() - playStart < skipAtMs) {
        if (consecutiveErrors >= 5) break
        const elapsed = Date.now() - playStart
        const remaining = skipAtMs - elapsed
        const nextInterval = lastHeartbeat === 0 ? 3000 : 15000
        if (Date.now() - lastHeartbeat >= nextInterval) {
          const hb1 = await sendHeartbeat(songId, elapsed, COOKIE1)
          await new Promise(r => setTimeout(r, 500 + Math.floor(Math.random() * 1500)))
          const hb2 = await sendHeartbeat(songId, elapsed, COOKIE2)
          if (hb1 || hb2) {
            lastHeartbeat = Date.now()
            if (process.env.HB_LOG) console.log(`  ↪ 心跳 a1=${hb1?'OK':'FAIL'} a2=${hb2?'OK':'FAIL'} @ ${Math.round(elapsed/1000)}s`)
          }
        }
        await new Promise(r => setTimeout(r, Math.min(5000, Math.max(2000, remaining))))
      }

      const actualPlayMs = Date.now() - playStart
      const totalMs = Math.floor(actualPlayMs)
      await submitPlayState(songId, sessionId, totalMs, COOKIE1)
      await submitPlayState(songId, sessionId, totalMs, COOKIE2)

      // 安全：scrobble 时长为实际播放时长的 85%-100%，非每次都完整
      const playRatio = 0.85 + Math.random() * 0.15
      let playedSec = Math.floor((actualPlayMs / 1000) * playRatio)
      // 安全：时长封顶为歌曲实际时长（环境休眠会导致墙钟差值爆炸）
      const durSec = await getSongDuration(songId)
      if (durSec && playedSec > durSec) {
        console.log(`  ↪ 时长异常(${playedSec}s > 歌曲时长${durSec}s，疑似休眠)，按歌曲时长修正`)
        playedSec = Math.floor(durSec * playRatio)
      }
      const s1 = await scrobbleSong(songId, COOKIE1, playedSec)
      await new Promise(r => setTimeout(r, 1500 + Math.floor(Math.random() * 2500)))
      const s2 = await scrobbleSong(songId, COOKIE2, playedSec + Math.floor(Math.random() * 4))
      if (s1 && s2) console.log(`  ↪ 双账号打卡成功 (${playedSec}s)`)
      else console.log(`  ↪ 打卡: 账号1=${s1?'OK':'FAIL'} 账号2=${s2?'OK':'FAIL'}`)

      if (skipEarly) console.log(`  ↪ 提前切歌 (听了 ${Math.round(actualPlayMs/1000)}s)`)

      // 安全：每 15-25 首休息 2-5 分钟，模拟真人停歇
      if (totalPlayed % (15 + Math.floor(Math.random() * 10)) === 0) {
        const restMs = (2 + Math.random() * 3) * 60000
        console.log(`[${fmtTime()}] 休息 ${Math.round(restMs/60000)} 分钟...`)
        await new Promise(r => setTimeout(r, restMs))
      }

      // 达到单轮上限：结束房间并退出，等待下次启动新建房间
      if (totalPlayed >= MAX_PLAY) {
        console.log(`[${fmtTime()}] 已达单轮上限 ${MAX_PLAY} 首，结束房间退出`)
        try { await apiGet(`/listentogether/end?roomId=${roomId}&cookie=${encodeURIComponent(COOKIE1)}`); console.log('房间已结束') } catch (e) { console.log('结束房间失败(忽略):', e.message) }
        break
      }

      // 安全：歌曲间随机间隔 2-8s
      await new Promise(r => setTimeout(r, 2000 + Math.floor(Math.random() * 6000)))

      if (totalPlayed % 4 === 0) {
        console.log(`[${fmtTime()}] === 进度: ${totalPlayed}/${MAX_PLAY} 首 | 当前: ${status.currentSongName} ===`)
      }
    } catch (e) {
      status.errors++
      consecutiveErrors++
      console.error(`[${fmtTime()}] 播放失败: ${songId}`, e.message)
      const backoff = Math.min(consecutiveErrors * 10000, 60000)
      await new Promise(r => setTimeout(r, backoff))
    }
  }

  console.log(`播放结束，共播放 ${totalPlayed} 首`)
}

function renamePage(cookie, msg, accounts) {
  const accs = accounts || []
  const accountOptions = accs.map(function(a) { return `<option value="${a.cookie.replace(/"/g, '&quot;')}">${a.nickname || a.name} (${a.phone || a.email || '游客'})</option>` }).join('')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cookie 管理 - 8001</title>
<style>
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #f5f5f5; color: #333; padding: 20px; }
.container { max-width: 600px; margin: 0 auto; }
.card { background: #fff; border-radius: 12px; padding: 24px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
.title { font-size: 20px; font-weight: 700; margin-bottom: 4px; }
.label { font-size: 12px; color: #999; margin-bottom: 4px; }
.input { width: 100%; padding: 10px 14px; border: 1px solid #e5e5e5; border-radius: 8px; font-size: 13px; outline: none; margin-bottom: 12px; }
.input:focus { border-color: #58a6ff; }
select.input { appearance: auto; }
.btn { padding: 10px 20px; border-radius: 8px; border: none; font-size: 14px; cursor: pointer; }
.btn-primary { background: #238636; color: #fff; }
.btn-primary:hover { opacity: .85; }
.msg { padding: 10px 14px; border-radius: 8px; margin-bottom: 12px; font-size: 13px; }
.msg-success { background: #f6ffed; color: #52c41a; border: 1px solid #b7eb8f; }
.msg-error { background: #fff1f0; color: #f5222d; border: 1px solid #ffa39e; }
.nav { display: flex; gap: 8px; margin-bottom: 16px; }
.nav a { padding: 6px 14px; border-radius: 6px; background: #fff; color: #333; text-decoration: none; font-size: 13px; border: 1px solid #e5e5e5; }
.nav a:hover { background: #e5e5e5; }
</style>
</head>
<body>
<div class="container">
  <div class="nav">
    <a href="/">房间状态</a>
    <a href="/cookie">Cookie 管理</a>
  </div>
  <div class="card">
    <div class="title">修改昵称</div>
    <div class="label" style="margin-top:16px">新昵称: 天空</div>
    ${msg ? `<div class="msg msg-${msg.type}">${msg.text}</div>` : ''}
    ${accountOptions ? `<div class="label">选择账号</div><select class="input" onchange="document.getElementById('ck').value=this.value">${accountOptions}</select>` : ''}
    <form method="POST" action="/rename">
      <div class="label">Cookie</div>
      <textarea name="cookie" id="ck" class="input" rows="4" placeholder="粘贴完整 cookie 字符串..." style="resize:vertical">${cookie || ''}</textarea>
      <button type="submit" class="btn btn-primary">修改昵称为「天空」</button>
    </form>
  </div>
</div>
</body>
</html>`
}

const httpServer = http.createServer(function(req, res) {
  try {
    handleRequest(req, res)
  } catch (e) {
    console.error('HTTP server error:', e.message)
    if (!res.headersSent) {
      res.writeHead(500)
      res.end('Internal error')
    }
  }
})

function handleRequest(req, res) {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'))

  if (url.pathname === '/api/accounts') {
    if (req.method === 'POST') {
      let body = ''
      req.on('data', function(c) { body += c })
      req.on('end', function() {
        try { storedAccounts = JSON.parse(body) } catch {}
        res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
        res.end(JSON.stringify({ ok: true, count: storedAccounts.length }))
      })
      return
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' })
    res.end(JSON.stringify(storedAccounts))
    return
  }

  if (url.pathname === '/cookie' || url.pathname === '/rename') {
    if (req.method === 'POST' && url.pathname === '/rename') {
      let body = ''
      req.on('data', function(c) { body += c })
      req.on('end', async function() {
        const params = new URLSearchParams(body)
        const ck = params.get('cookie') || ''
        if (!ck) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(renamePage('', { type: 'error', text: '请粘贴 cookie' }, storedAccounts))
          return
        }
        try {
          const apiRes = await fetch(API_BASE + '/user/update?nickname=' + encodeURIComponent('天空') + '&cookie=' + encodeURIComponent(ck))
          const data = await apiRes.json()
          if (data.code === 200) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            res.end(renamePage(ck, { type: 'success', text: '昵称已成功修改为「天空」' }, storedAccounts))
          } else {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
            res.end(renamePage(ck, { type: 'error', text: '修改失败: ' + (data.message || data.msg || '未知错误') }, storedAccounts))
          }
        } catch (e) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(renamePage(ck, { type: 'error', text: '请求失败: ' + e.message }, storedAccounts))
        }
      })
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(renamePage('', null, storedAccounts))
    return
  }

  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Refresh': '5',
  })

  const s = status
  const pct = Math.min(100, (s.totalPlayed / s.maxPlay * 100)).toFixed(1)

  res.end('<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>一起听 - 房间状态</title>\n<style>\n* { margin: 0; padding: 0; box-sizing: border-box; }\nbody { font-family: -apple-system, BlinkMacSystemFont, sans-serif; background: #f5f5f5; color: #333; padding: 20px; }\n.container { max-width: 600px; margin: 0 auto; }\n.card { background: #fff; border-radius: 12px; padding: 24px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }\n.title { font-size: 20px; font-weight: 700; margin-bottom: 4px; }\n.subtitle { color: #666; font-size: 13px; margin-bottom: 16px; }\n.label { font-size: 12px; color: #999; margin-bottom: 4px; }\n.value { font-size: 14px; margin-bottom: 12px; }\n.song-name { font-size: 16px; font-weight: 600; color: #1890ff; margin-bottom: 4px; }\n.progress { height: 6px; background: #e8e8e8; border-radius: 3px; margin: 12px 0; overflow: hidden; }\n.progress-bar { height: 100%; background: linear-gradient(90deg, #1890ff, #40a9ff); border-radius: 3px; transition: width 0.5s; }\n.info-row { display: flex; justify-content: space-between; font-size: 13px; color: #666; margin-bottom: 6px; }\n.tag { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; background: #e6f7ff; color: #1890ff; }\n.tag-green { background: #f6ffed; color: #52c41a; }\n.tag-orange { background: #fff7e6; color: #fa8c16; }\n.tag-red { background: #fff1f0; color: #f5222d; }\n.status-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }\n.status-dot.green { background: #52c41a; animation: pulse 2s infinite; }\n.status-dot.red { background: #f5222d; }\n.nav { display: flex; gap: 8px; margin-bottom: 16px; }\n.nav a { padding: 6px 14px; border-radius: 6px; background: #fff; color: #333; text-decoration: none; font-size: 13px; border: 1px solid #e5e5e5; }\n.nav a:hover { background: #e5e5e5; }\n@keyframes pulse { 0% { opacity: 1; } 50% { opacity: 0.4; } 100% { opacity: 1; } }\n</style>\n</head>\n<body>\n<div class="container">\n  <div class="nav">\n    <a href="/">房间状态</a>\n    <a href="/cookie">Cookie 管理</a>\n  </div>\n  <div class="card">\n    <div class="title">一起听房间</div>\n    <div class="subtitle"><span class="status-dot ' + (s.account1Ok && s.account2Ok ? 'green' : 'red') + '"></span>' + (s.running ? '播放中' : '已停止') + ' · 5 秒自动刷新</div>\n    <div class="info-row"><span>房间 ID</span><span style="font-size:11px;color:#999;word-break:break-all;text-align:right;max-width:300px">' + roomId + '</span></div>\n  </div>\n  <div class="card">\n    <div class="label">正在播放</div>\n    <div class="song-name">' + (s.currentSongName || '等待中...') + '</div>\n    <div class="progress"><div class="progress-bar" style="width:' + pct + '%"></div></div>\n    <div class="info-row"><span>已播放</span><span class="big">' + s.totalPlayed + '<span> / ' + s.maxPlay + ' 首</span></span></div>\n    <div class="info-row"><span>大好人歌曲</span><span>' + s.totalSongs + ' 首（随机播放）</span></div>\n    <div class="info-row"><span>上次播放</span><span>' + (s.lastPlayed || '-') + '</span></div>\n  </div>\n  <div class="card">\n    <div class="label">安全状态</div>\n    <div style="display:flex;gap:8px;flex-wrap:wrap">\n      <span class="tag ' + (s.account1Ok ? 'tag-green' : 'tag-red') + '">账号1 ' + (s.account1Ok ? '正常' : '异常') + '</span>\n      <span class="tag ' + (s.account2Ok ? 'tag-green' : 'tag-red') + '">账号2 ' + (s.account2Ok ? '正常' : '异常') + '</span>\n            <span class="tag ' + (s.errors > 0 ? 'tag-orange' : 'tag-green') + '">错误 ' + s.errors + '</span>\n      <span class="tag tag-green">安全模式</span>\n    </div>\n  </div>\n  <div class="card">\n    <div class="label">房间用户 (' + s.roomUsers.length + ')</div>\n' + s.roomUsers.map(function(u) { return '<div class="info-row"><span>' + u.nickname + '</span><span style="font-size:11px;color:#999">ID: ' + u.userId + '</span></div>' }).join('') + '\n' + (s.roomUsers.length === 0 ? '<div class="info-row" style="color:#999">暂无用户</div>' : '') + '\n  </div>\n</div>\n</body>\n</html>')
}

process.on('unhandledRejection', function(err) { console.error('unhandledRejection:', err.message || err) })
process.on('uncaughtException', function(err) { console.error('uncaughtException:', err.message || err) })

let storedAccounts = []
run().catch(console.error)
httpServer.listen(8001, function() {
  console.log('状态页面: http://localhost:8001')
})