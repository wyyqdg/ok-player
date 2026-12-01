const fs = require('fs')
const http = require('http')

const LOG_FILE = '/tmp/terminal_term_1785381984124_75.log'
const API_BASE = 'http://localhost:3000'
const COOKIE = require('./accounts.js').accounts.find(account => account.id === 'account1')?.cookie
if (!COOKIE) throw new Error('账号1 Cookie 未配置，请在被忽略的 accounts.js 中配置')
const ROOM_ID = '0a2d032a419782125879fe7621027729_1785375567'

let lastSize = 0
let errorCount = 0
let fixCount = 0

function apiGet(path) {
  return new Promise((resolve, reject) => {
    http.get(`${API_BASE}${path}`, res => {
      let data = ''
      res.on('data', c => data += c)
      res.on('end', () => {
        try { resolve(JSON.parse(data)) }
        catch { reject(new Error('parse failed')) }
      })
    }).on('error', reject)
  })
}

async function checkAndFix() {
  try {
    const stats = fs.statSync(LOG_FILE)
    if (stats.size > lastSize) {
      const content = fs.readFileSync(LOG_FILE, 'utf-8')
      const newContent = content.slice(lastSize)
      lastSize = stats.size

      if (newContent.includes('播放失败') || newContent.includes('Error') || newContent.includes('error')) {
        errorCount++
        console.log(`[${new Date().toLocaleTimeString()}] 检测到错误，尝试修复...`)

        try {
          const res = await apiGet(`/listentogether/status?cookie=${encodeURIComponent(COOKIE)}`)
          if (res.code !== 200 || !res.data?.inRoom) {
            console.log('房间已断开，重新创建...')
            const createRes = await apiGet(`/listentogether/room/create?cookie=${encodeURIComponent(COOKIE)}`)
            if (createRes.code === 200) {
              console.log('房间重新创建成功')
            }
          }
          fixCount++
          console.log(`[${new Date().toLocaleTimeString()}] 修复完成 (累计修复: ${fixCount})`)
        } catch (e) {
          console.log(`[${new Date().toLocaleTimeString()}] 修复失败: ${e.message}`)
        }
      }
    }
  } catch (e) {
    console.log(`[${new Date().toLocaleTimeString()}] 监控检查失败: ${e.message}`)
  }
}

console.log('监控启动，每 10 秒检查一次日志错误')
setInterval(checkAndFix, 10000)
checkAndFix()
