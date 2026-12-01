const http = require('http')

const API_BASE = 'http://localhost:3000'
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

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms))
}

async function checkBalance() {
  try {
    const res = await apiGet('/yunbei/info')
    const balance = Number(res.data?.userPoint?.balance)
    if (res.code !== 200 || !Number.isFinite(balance) || balance < 0) throw new Error('云贝余额响应无效')
    return balance
  } catch {
    return null
  }
}

async function getTasks() {
  try {
    const res = await apiGet('/yunbei/tasks/todo')
    if (res.code === 200 && Array.isArray(res.data)) {
      return res.data.filter(t => t.userTaskId > 0)
    }
    return []
  } catch {
    return []
  }
}

async function completeTasks() {
  const tasks = await getTasks()
  let done = 0
  for (const t of tasks) {
    try {
      const res = await apiGet(`/yunbei/task/finish?userTaskId=${encodeURIComponent(t.userTaskId)}`)
      if (res.code === 200) {
        done++
        console.log(`[任务] 完成: ${t.taskName} (+${t.taskPoint}云贝)`)
      }
      await sleep(2000)
    } catch (e) {
      console.log(`[任务] ${t.taskName} 完成失败: ${e.message}`)
    }
  }
  return done
}

async function redHeart(songId) {
  try {
    const res = await apiGet(`/like?id=${encodeURIComponent(songId)}&like=true`)
    if (res.code === 200) {
      console.log(`[红心] ${songId} 成功`)
      return true
    }
    return false
  } catch (e) {
    console.log(`[红心] ${songId} 失败: ${e.message}`)
    return false
  }
}

async function recommendSong(songId) {
  try {
    const res = await apiGet(`/yunbei/rcmd/song?id=${encodeURIComponent(songId)}&reason=${encodeURIComponent('好歌献给你')}&yunbeiNum=10`)
    if (res.code === 200 && res.data?.recommendOrder) {
      return true
    }
    return false
  } catch {
    return false
  }
}

async function run() {
  console.log('=== 账号2 任务执行 ===')

  // Step 1: 每日签到
  try {
    const res = await apiGet('/daily_signin?type=1')
    console.log('[签到] daily_signin:', JSON.stringify(res).substring(0, 80))
  } catch (e) { console.log('[签到] 失败:', e.message) }
  await sleep(3000)

  // Step 2: 云贝签到
  try {
    const res = await apiGet('/yunbei/sign')
    console.log('[云贝] 签到:', JSON.stringify(res).substring(0, 80))
  } catch (e) { console.log('[云贝] 签到失败:', e.message) }
  await sleep(3000)

  // Step 3: 红心一首大好人歌 (完成"红心歌曲"任务)
  const rhSong = SONG_IDS[Math.floor(Math.random() * SONG_IDS.length)]
  await redHeart(rhSong)
  await sleep(3000)

  // Step 4: 完成已触发的云贝任务
  const done = await completeTasks()
  console.log(`[任务] 共完成 ${done} 个任务`)
  await sleep(2000)

  // Step 5: 查询云贝余额
  const balance = await checkBalance()
  if (balance === null) throw new Error('无法确认云贝余额，停止推歌以避免超额扣费')
  console.log(`[云贝] 当前余额: ${balance}`)
  await sleep(2000)

  // Step 6: 云贝推歌 - 随机推大好人的歌
  const shuffled = [...SONG_IDS].sort(() => Math.random() - 0.5)
  let idx = 0
  let success = 0
  let failed = 0
  while (idx < shuffled.length && success + failed <= Math.floor(balance / 10) + 3) {
    const songId = shuffled[idx]
    idx++
    try {
      const ok = await recommendSong(songId)
      if (ok) {
        success++
        console.log(`[推歌] #${success} ${songId} 成功`)
      } else {
        failed++
        console.log(`[推歌] #? ${songId} 失败`)
      }
    } catch (e) {
      failed++
      console.log(`[推歌] #? ${songId} 异常: ${e.message}`)
    }
    if (failed > 3) break
    await sleep(5000 + Math.floor(Math.random() * 10000))
  }

  console.log(`[完成] 推歌成功 ${success} 首, 失败 ${failed} 首`)
  process.exit(0)
}

run()
