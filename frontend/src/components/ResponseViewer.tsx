interface ResponseViewerProps {
  response: any
  loading: boolean
}

function highlightJson(json: string): string {
  return json
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/("(?:\\"|[^"])*")\s*:/g, '<span class="json-k">$1</span>:')
    .replace(/:\s*("(?:\\"|[^"])*")/g, ': <span class="json-s">$1</span>')
    .replace(/:\s*(\d+\.?\d*)/g, ': <span class="json-n">$1</span>')
    .replace(/:\s*(true|false)/g, ': <span class="json-b">$1</span>')
    .replace(/:\s*(null)/g, ': <span class="json-null">$1</span>')
}

export default function ResponseViewer({ response, loading }: ResponseViewerProps) {
  if (loading) {
    return (
      <div className="response-card" role="status" aria-live="polite" aria-label="正在加载响应">
        <div className="loading-spinner">
          <div className="spinner" aria-hidden="true"></div>
          <span>正在请求中...</span>
        </div>
      </div>
    )
  }

  if (!response) return null

  const isSuccess = response.status >= 200 && response.status < 300
  const statusClass = isSuccess ? 'status-ok' : 'status-err'
  const statusText = isSuccess ? '成功' : '失败'
  const jsonString = JSON.stringify(response.data || response, null, 2)

  return (
    <div className="response-card" role="region" aria-label="API 响应结果">
      <div className="response-header">
        <span className="response-title">📋 响应结果</span>
        <span
          className={`response-status ${statusClass}`}
          role="status"
          aria-live="polite"
        >
          Status: {response.status || 'Error'} ({statusText})
        </span>
      </div>

      {response.error && !response.data && (
        <div className="alert alert-danger" role="alert" style={{ fontSize: 12, borderRadius: '8px' }}>
          请求错误: {response.error}
        </div>
      )}

      <pre
        className="response-body"
        aria-label="JSON 响应数据"
        tabIndex={0}
        dangerouslySetInnerHTML={{ __html: highlightJson(jsonString) }}
      />
    </div>
  )
}
