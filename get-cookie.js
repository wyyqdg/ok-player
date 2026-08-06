const { chromium } = require('playwright')

async function main() {
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage()
  await page.goto('http://localhost:5173', { waitUntil: 'networkidle', timeout: 30000 })
  await page.waitForTimeout(2000)
  const accounts = await page.evaluate(() => {
    const raw = localStorage.getItem('ncm_accounts')
    return raw ? JSON.parse(raw) : []
  })
  for (const acc of accounts) {
    console.log(`=== ${acc.nickname || acc.name} (${acc.phone || acc.email || '游客'}) ===`)
    console.log(`UID: ${acc.uid}`)
    console.log(`Cookie: ${acc.cookie}`)
    console.log()
  }
  await browser.close()
}

main().catch(e => { console.error(e); process.exit(1) })