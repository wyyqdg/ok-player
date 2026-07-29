import { useState, useCallback, useId } from 'react'
import type { ApiEntry } from '../api/categories'

interface ApiFormProps {
  api: ApiEntry
  onCallApi: (api: ApiEntry, params: Record<string, any>) => void
  loading: boolean
}

export default function ApiForm({ api, onCallApi, loading }: ApiFormProps) {
  const [params, setParams] = useState<Record<string, any>>({})
  const formId = useId()

  const handleChange = useCallback((name: string, value: string) => {
    setParams(prev => ({ ...prev, [name]: value }))
  }, [])

  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault()
    onCallApi(api, params)
  }, [api, params, onCallApi])

  const renderInput = (param: { name: string; type: string; default?: string; comment: string }, idx: number) => {
    const value = params[param.name] ?? param.default ?? ''
    const inputId = `${formId}-param-${idx}`
    const hintId = `${formId}-hint-${idx}`

    let input: React.ReactNode

    if (param.type === 'boolean' || param.name === 'like' || param.name === 't') {
      input = (
        <select
          id={inputId}
          className="form-select param-input"
          value={value}
          onChange={(e) => handleChange(param.name, e.target.value)}
          aria-describedby={param.comment ? hintId : undefined}
        >
          <option value="">-- 选择 --</option>
          <option value="true">true</option>
          <option value="false">false</option>
          <option value="1">1</option>
          <option value="0">0</option>
        </select>
      )
    } else if (param.type === 'number' || param.name === 'limit' || param.name === 'offset' || param.name === 'pageNo' || param.name === 'pageSize') {
      input = (
        <input
          id={inputId}
          type="number"
          className="form-control param-input"
          placeholder={param.comment || param.name}
          value={value}
          onChange={(e) => handleChange(param.name, e.target.value)}
          aria-describedby={param.comment ? hintId : undefined}
        />
      )
    } else if (param.type === 'textarea' || param.name === 'content' || param.name === 'msg' || param.name === 'forwards') {
      input = (
        <textarea
          id={inputId}
          className="form-control param-input"
          rows={3}
          placeholder={param.comment || param.name}
          value={value}
          onChange={(e) => handleChange(param.name, e.target.value)}
          aria-describedby={param.comment ? hintId : undefined}
        />
      )
    } else {
      input = (
        <input
          id={inputId}
          type="text"
          className="form-control param-input"
          placeholder={param.comment || param.name}
          value={value}
          onChange={(e) => handleChange(param.name, e.target.value)}
          aria-describedby={param.comment ? hintId : undefined}
        />
      )
    }

    return (
      <div key={`${param.name}-${idx}`} className="param-group">
        <label htmlFor={inputId} className="param-label">
          {param.name}
          {param.default && <span className="param-hint">(默认: {param.default})</span>}
        </label>
        {input}
        {param.comment && (
          <small id={hintId} className="text-muted d-block mt-1" style={{ fontSize: 11 }}>
            {param.comment}
          </small>
        )}
      </div>
    )
  }

  return (
    <form className="param-form" onSubmit={handleSubmit} aria-label={`调用 ${api.name}`}>
      <div className="param-form-title">
        <span id={`${formId}-title`}>📝 请求参数</span>
        <button
          type="submit"
          className="btn-call"
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? '请求中...' : '调用接口'}
        </button>
      </div>

      {api.params && api.params.length > 0 ? (
        <fieldset style={{ border: 'none', padding: 0, margin: 0 }}>
          <legend className="visually-hidden">{api.name} 参数列表</legend>
          {api.params.map((param, idx) => renderInput(param, idx))}
        </fieldset>
      ) : (
        <p className="text-muted mb-3" style={{ fontSize: 13 }}>
          此接口没有预定义参数，可直接点击上方按钮调用。
        </p>
      )}
    </form>
  )
}
