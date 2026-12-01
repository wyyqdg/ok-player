const http = require('http')

const API_BASE = 'http://localhost:3000'
const ROOM_ID = 'a874e29a6ca8abcf6c5aa2783afe6302_1785400247'
const COOKIE2 = require('./accounts.js').accounts.find(account => account.id === 'account2')?.cookie
if (!COOKIE2) throw new Error('账号2 Cookie 未配置，请在被忽略的 accounts.js 中配置')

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

let clientSeq = 1
let totalPlayed = 0
const MAX_PLAY = 300
function apiGet(path) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, API_BASE)
    url.searchParams.set('cookie', COOKIE2)
    const req = http.get(url, res => {
      let data = ''
      res.on('data', c => data += c)
      res.on('end', () => {
        clearTimeout(timer)
        try {
          const parsed = JSON.parse(data)
          if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`HTTP ${res.statusCode}`)
          resolve(parsed)
        }
        catch (error) { reject(error) }
      })
    })
    const timer = setTimeout(() => req.destroy(new Error('timeout')), 15000)
    req.on('error', e => { clearTimeout(timer); reject(e) })
  })
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }
async function getSongDuration(songId) {
  try {
    const res = await apiGet(`/song/detail?ids=${encodeURIComponent(songId)}`)
    return res.songs?.[0] ? Math.ceil(res.songs[0].dt / 1000) : 180
  } catch { return 180 }
}

async function checkBalance() {
  try {
    const res = await apiGet('/yunbei/info')
    const balance = Number(res.data?.userPoint?.balance)
    if (res.code !== 200 || !Number.isFinite(balance) || balance < 0) return null
    return balance
  } catch { return null }
}

async function playSong(songId) {
  const progressJitter = Math.floor(Math.random() * 3000) + 500
  try {
    const res = await apiGet(`/listentogether/play/command?roomId=${encodeURIComponent(ROOM_ID)}&commandType=GOTO&formerSongId=-1&targetSongId=${encodeURIComponent(songId)}&clientSeq=${clientSeq++}&playStatus=PLAY&progress=${progressJitter}`)
    if (res.code === 200) {
      const duration = await getSongDuration(songId)
      const humanReaction = 1 + Math.floor(Math.random() * 2)
      const skipEnd = Math.random() < 0.15 ? Math.floor(Math.random() * 10) : 0
      const waitMs = Math.max(duration - skipEnd + humanReaction, 10)
      return waitMs * 1000
    }
    throw new Error('play failed')
  } catch (e) {
    throw e
  }
}

async function doYunbeiTasks() {
  // 1. 云贝签到
  try {
    const res = await apiGet('/yunbei/sign')
    console.log(`[云贝] 签到: ${JSON.stringify(res).substring(0, 80)}`)
  } catch (e) { console.log(`[云贝] 签到失败: ${e.message}`) }
  await sleep(2000)

  // 2. 红心一首
  const rhSong = SONG_IDS[Math.floor(Math.random() * SONG_IDS.length)]
  try {
    const res = await apiGet(`/like?id=${encodeURIComponent(rhSong)}&like=true`)
    console.log(`[红心] ${rhSong}: ${JSON.stringify(res).substring(0, 60)}`)
  } catch (e) { console.log(`[红心] 失败: ${e.message}`) }
  await sleep(2000)

  // 3. 完成触发的任务
  try {
    const tasks = await apiGet('/yunbei/tasks/todo')
    if (tasks.code === 200 && Array.isArray(tasks.data)) {
      const doneTasks = tasks.data.filter(t => t.userTaskId > 0)
      let done = 0
      for (const t of doneTasks) {
        try {
          const fr = await apiGet(`/yunbei/task/finish?userTaskId=${t.userTaskId}`)
          if (fr.code === 200) { done++; console.log(`[任务] 完成: ${t.taskName} (+${t.taskPoint})`) }
          await sleep(2000)
        } catch { /* skip */ }
      }
    }
  } catch (e) { console.log(`[任务] 查询失败: ${e.message}`) }
  await sleep(2000)

  // 4. 云贝推歌
  const balance = await checkBalance()
  if (balance === null) throw new Error('无法确认云贝余额，停止推歌以避免超额扣费')
  console.log(`[云贝] 余额: ${balance}`)
  await sleep(1000)

  const shuffled = [...SONG_IDS].sort(() => Math.random() - 0.5)
  let idx = 0, success = 0, failed = 0
  while (idx < shuffled.length && success + failed <= Math.floor(balance / 10) + 3) {
    const songId = shuffled[idx]
    idx++
    try {
      const res = await apiGet(`/yunbei/rcmd/song?id=${encodeURIComponent(songId)}&reason=${encodeURIComponent('好歌献给你')}&yunbeiNum=10`)
      if (res.code === 200 && res.data?.recommendOrder) {
        success++
        console.log(`[推歌] #${success} ${songId} 成功`)
      } else {
        failed++
        console.log(`[推歌] #? ${songId} 失败: ${JSON.stringify(res).substring(0, 60)}`)
      }
    } catch (e) {
      failed++
      console.log(`[推歌] #? ${songId} 异常: ${e.message}`)
    }
    if (failed > 3) break
    await sleep(5000 + Math.floor(Math.random() * 10000))
  }
  console.log(`[推歌] 完成: 成功${success} 失败${failed}`)
}

async function run() {
  console.log('=== 账号2 房间里播放+云贝任务 ===')
  console.log(`房间: ${ROOM_ID}`)

  // 同时启动播放和云贝任务
  doYunbeiTasks().catch(e => console.log('云贝任务异常:', e.message))

  const shuffled = [...SONG_IDS].sort(() => Math.random() - 0.5)
  while (totalPlayed < MAX_PLAY) {
    try {
      const songId = shuffled[totalPlayed % shuffled.length]
      const waitMs = await playSong(songId)
      totalPlayed++
      const songName = await new Promise((resolve) => {
        const ac = new AbortController()
        const timer = setTimeout(() => { ac.abort(); resolve(songId) }, 10000)
        const url = new URL(`/song/detail?ids=${encodeURIComponent(songId)}`, API_BASE)
        url.searchParams.set('cookie', COOKIE2)
        http.get(url, { signal: ac.signal }, res => {
          let d = ''
          res.on('data', c => d += c)
          res.on('end', () => {
            clearTimeout(timer)
            try { const j = JSON.parse(d); resolve(j.songs?.[0]?.name || songId) }
            catch { resolve(songId) }
          })
        }).on('error', () => { clearTimeout(timer); resolve(songId) })
      })
      console.log(`[${new Date().toLocaleString('zh-CN')}] #${totalPlayed}/${MAX_PLAY} ${songName} (${Math.round(waitMs/1000)}s)`)
      await sleep(waitMs)
    } catch (e) {
      console.error(`[播放] #${totalPlayed} 失败: ${e.message}`)
      await sleep(10000)
    }
    if (totalPlayed % 4 === 0) {
      console.log(`=== 进度: ${totalPlayed}/${MAX_PLAY} 首 ===`)
    }
  }

  console.log(`播放结束，共播放 ${totalPlayed} 首`)
}

run().catch(e => { console.log('run error:', e.message); process.exit(1) })
