const http = require('http')
const { URL } = require('url')
const fs = require('fs')
const path = require('path')

const API_BASE = 'http://localhost:3000'
const PORT = 8002

const PAGE = fs.readFileSync(path.join(__dirname, 'musician-page.html'), 'utf-8')
const MAX_BODY_BYTES = 16 * 1024

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(payload))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    let settled = false
    req.on('data', chunk => {
      if (settled) return
      body += chunk
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        settled = true
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }))
        req.resume()
      }
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try { resolve(JSON.parse(body)) }
      catch { reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 })) }
    })
    req.on('error', error => {
      if (!settled) reject(error)
    })
  })
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'))

    const allowedOrigin = process.env.MUSICIAN_ALLOWED_ORIGIN
    const origin = req.headers.origin
    if (origin && (!allowedOrigin || origin !== allowedOrigin)) {
      sendJson(res, 403, { code: 403, message: 'origin not allowed' })
      return
    }
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')

    if (req.method === 'OPTIONS') {
      res.writeHead(204)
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
      sendJson(res, 410, { code: 410, message: 'arbitrary URL proxy is disabled' })
      return
    }

    if (url.pathname.startsWith('/proxy/')) {
      if (req.method !== 'GET' && req.method !== 'POST') {
        sendJson(res, 405, { code: 405, message: 'method not allowed' })
        return
      }
      const route = url.pathname.slice(7)
      if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(route)) {
        sendJson(res, 400, { code: 400, message: 'invalid API path' })
        return
      }
      const targetUrl = new URL(`/${route}`, API_BASE)
      for (const [key, value] of url.searchParams) {
        targetUrl.searchParams.append(key, value)
      }
      const requestBody = req.method === 'POST' ? await readJsonBody(req) : undefined
      const r = await fetch(targetUrl, {
        method: req.method,
        headers: { 'Content-Type': 'application/json' },
        ...(req.method === 'POST' ? { body: JSON.stringify(requestBody) } : {}),
      })
      const responseBody = await r.text()
      res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(responseBody)
      return
    }

    if (url.pathname === '/proxy-post') {
      if (req.method !== 'POST') {
        sendJson(res, 405, { code: 405, message: 'method not allowed' })
        return
      }
      const params = await readJsonBody(req)
      if (typeof params.url !== 'string' || !/^\/(?!\/)[a-zA-Z0-9_/-]+$/.test(params.url)) {
        sendJson(res, 400, { code: 400, message: 'invalid API path' })
        return
      }
      if (params.query !== undefined && (!params.query || typeof params.query !== 'object' || Array.isArray(params.query))) {
        sendJson(res, 400, { code: 400, message: 'invalid API query' })
        return
      }
      const targetUrl = new URL(params.url, API_BASE)
      for (const [key, value] of Object.entries(params.query || {})) {
        if (value !== undefined && value !== null) targetUrl.searchParams.set(key, String(value))
      }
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
    if (!res.headersSent && !res.destroyed) {
      sendJson(res, e.statusCode || 500, { code: e.statusCode || 500, message: e.statusCode ? e.message : 'internal server error' })
    }
  }
})

server.listen(PORT, '127.0.0.1', function() {
  console.log('音乐人任务页面: http://localhost:' + PORT)
})
