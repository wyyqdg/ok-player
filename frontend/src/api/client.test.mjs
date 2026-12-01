import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { callApi } from './client.ts'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

test('GET serializes parameters and returns successful JSON', async () => {
  let captured
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options }
    return new Response(JSON.stringify({ code: 200 }), { status: 200 })
  }

  const result = await callApi('/login/status', { cookie: 'secret', skip: '', omit: null }, 'GET')

  assert.equal(result.status, 200)
  assert.deepEqual(result.data, { code: 200 })
  assert.match(captured.url, /^\/api\/login\/status\?cookie=secret$/)
  assert.equal(captured.options.method, undefined)
})

test('POST sends parameters in a JSON body', async () => {
  let captured
  globalThis.fetch = async (url, options) => {
    captured = { url: String(url), options }
    return new Response(JSON.stringify({ code: 200 }), { status: 200 })
  }

  const params = { id: 42, cookie: 'secret' }
  const result = await callApi('/song/detail', params)

  assert.equal(result.status, 200)
  assert.equal(captured.url, '/api/song/detail')
  assert.equal(captured.options.method, 'POST')
  assert.deepEqual(JSON.parse(captured.options.body), params)
})

test('non-2xx JSON responses preserve status and message as an error', async () => {
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ msg: 'upstream rejected request' }), { status: 502 })

  const result = await callApi('/song/url')

  assert.equal(result.status, 502)
  assert.equal(result.error, 'upstream rejected request')
  assert.equal(result.data.msg, 'upstream rejected request')
})

test('non-JSON and network failures are returned as structured errors', async (t) => {
  await t.test('non-JSON response', async () => {
    globalThis.fetch = async () => new Response('bad gateway', { status: 502 })
    const result = await callApi('/song/url')
    assert.equal(result.status, 502)
    assert.match(result.error, /有效 JSON/)
  })

  await t.test('network failure', async () => {
    globalThis.fetch = async () => {
      throw new Error('offline')
    }
    const result = await callApi('/song/url')
    assert.equal(result.status, 0)
    assert.equal(result.error, 'offline')
  })
})

test('invalid endpoint paths are rejected without a request', async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return new Response('{}')
  }

  const result = await callApi('//example.invalid')

  assert.equal(result.status, 0)
  assert.equal(result.error, '接口路径格式错误')
  assert.equal(calls, 0)
})
