export const BASE_URL = '/api'
const TIMEOUT_MS = 30000

const RATE_LIMIT = { maxTokens: 10, refillMs: 500, refillAmount: 1 }
let tokens = RATE_LIMIT.maxTokens
let lastRefill = Date.now()

function refillTokens() {
  const now = Date.now()
  const elapsed = now - lastRefill
  const refillCount = Math.floor(elapsed / RATE_LIMIT.refillMs) * RATE_LIMIT.refillAmount
  tokens = Math.min(RATE_LIMIT.maxTokens, tokens + refillCount)
  lastRefill = now
}

async function acquireToken(): Promise<void> {
  while (true) {
    refillTokens()
    if (tokens > 0) {
      tokens--
      return
    }
    const waitMs = RATE_LIMIT.refillMs - (Date.now() - lastRefill) + 50
    await new Promise(r => setTimeout(r, Math.max(0, waitMs)))
  }
}

export interface ApiParam {
  name: string
  type: string
  default?: string
  required?: boolean
  comment: string
}

export interface ApiEndpoint {
  path: string
  method: 'GET' | 'POST'
  params: ApiParam[]
  comment: string
  category: string
}

async function callApi(
  endpoint: string,
  params: Record<string, any> = {},
  method: 'GET' | 'POST' = 'POST',
): Promise<any> {
  await acquireToken()
  if (!endpoint.startsWith('/') || endpoint.startsWith('//')) {
    return { status: 0, error: '接口路径格式错误' }
  }
  const url = `${BASE_URL}${endpoint}`
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    let response: Response
    if (method === 'GET') {
      const searchParams = new URLSearchParams()
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          searchParams.append(key, String(value))
        }
      })
      const queryString = searchParams.toString()
      response = await fetch(`${url}${queryString ? `?${queryString}` : ''}`, {
        signal: controller.signal,
      })
    } else {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
        signal: controller.signal,
      })
    }

    let data: any
    try {
      data = await response.json()
    } catch {
      return {
        status: response.status,
        error: `响应不是有效 JSON (HTTP ${response.status})`,
      }
    }

    if (!response.ok) {
      return {
        status: response.status,
        data,
        error: data?.message || data?.msg || `HTTP ${response.status}`,
      }
    }
    return { status: response.status, data }
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { status: 0, error: '请求超时' }
    }
    return { status: 0, error: error instanceof Error ? error.message : '网络请求失败' }
  } finally {
    clearTimeout(timeoutId)
  }
}

export { callApi }
