const { chromium } = require('playwright')

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage()
    await page.goto('http://localhost:5173', { waitUntil: 'networkidle', timeout: 30000 })
    const accounts = await page.evaluate(() => {
      const raw = localStorage.getItem('ncm_accounts')
      return raw ? JSON.parse(raw) : []
    })
    if (!Array.isArray(accounts) || accounts.length === 0) {
      console.log('未找到已保存的账号。')
      return
    }
    for (const acc of accounts) {
      const cookiePresent = typeof acc.cookie === 'string' && acc.cookie.length > 0
      console.log(`${acc.nickname || acc.name || '未命名账号'} (${acc.phone || acc.email || '游客'})`)
      console.log(`UID: ${acc.uid || '未知'}`)
      console.log(`Cookie: ${cookiePresent ? '已保存（内容已隐藏）' : '未保存'}`)
    }
  } finally {
    await browser.close()
  }
}

main().catch(e => { console.error(e); process.exit(1) })
