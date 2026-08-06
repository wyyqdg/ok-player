const http = require('http')
const { URL } = require('url')
const fs = require('fs')
const path = require('path')

const API_BASE = 'http://localhost:3000'
const PORT = 8002

const PAGE = fs.readFileSync(path.join(__dirname, 'musician-page.html'), 'utf-8')

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'))

    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

    if (req.method === 'OPTIONS') {
      res.writeHead(200)
      res.end()
      return
    }

    if (url.pathname === '/api/qr/unikey') {
      const r = await fetch(API_BASE + '/login/qr/key')
      const data = await r.json()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ code: data.code, unikey: data.data?.unikey || '' }))
      return
    }

    if (url.pathname === '/api/qr/create') {
      const key = url.searchParams.get('key') || ''
      const r = await fetch(API_BASE + '/login/qr/create?key=' + encodeURIComponent(key) + '&qrimg=true')
      const data = await r.json()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(data))
      return
    }

    if (url.pathname === '/api/qr/check') {
      const key = url.searchParams.get('key') || ''
      const r = await fetch(API_BASE + '/login/qr/check?key=' + encodeURIComponent(key))
      const data = await r.json()
      const result = { code: data.code }
      if (data.code === 200) {
        const m = data.body?.cookie?.match(/MUSIC_U=([^;]+)/)
        if (m) result.cookie = 'MUSIC_U=' + m[1]
      }
      result.message = data.body?.message || data.message || ''
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
      return
    }

    if (url.pathname === '/proxy/fetch-url') {
      const targetUrl = url.searchParams.get('url') || ''
      const ck = url.searchParams.get('cookie') || ''
      try {
        const r = await fetch(targetUrl, { headers: { 'Cookie': ck, 'User-Agent': 'Mozilla/5.0' } })
        const body = await r.text()
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: r.status, status: r.status, body: body.substring(0, 200) }))
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ code: 500, message: e.message }))
      }
      return
    }

    if (url.pathname.startsWith('/proxy/')) {
      const targetPath = url.pathname.slice(6) + (url.search || '')
      const targetUrl = API_BASE + targetPath
      const r = await fetch(targetUrl, {
        method: req.method,
        headers: { 'Content-Type': 'application/json' },
        ...(req.method === 'POST' ? { body: JSON.stringify(req.body) } : {}),
      })
      const body = await r.text()
      res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(body)
      return
    }

    if (url.pathname === '/proxy-post') {
      let body = ''
      await new Promise(function(resolve) {
        req.on('data', function(c) { body += c })
        req.on('end', resolve)
      })
      const params = JSON.parse(body)
      const targetUrl = API_BASE + params.url + '?' + new URLSearchParams(params.query || {})
      const r = await fetch(targetUrl, { method: 'POST' })
      const data = await r.text()
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(data)
      return
    }

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(PAGE)
  } catch (e) {
    console.error('Server error:', e.message)
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ code: 500, message: e.message }))
    }
  }
})

server.listen(PORT, function() {
  console.log('音乐人任务页面: http://localhost:' + PORT)
})