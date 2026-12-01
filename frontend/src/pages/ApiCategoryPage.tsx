import { useCallback } from 'react'
import type { ApiCategory, ApiEntry } from '../api/categories'
import ApiForm from '../components/ApiForm'
import ResponseViewer from '../components/ResponseViewer'

interface ApiCategoryPageProps {
  category: ApiCategory
  selectedApi: ApiEntry | null
  onApiSelect: (api: ApiEntry) => void
  onCallApi: (api: ApiEntry, params: Record<string, any>) => void
  response: any
  loading: boolean
}

interface ApiSelectItemProps {
  api: ApiEntry
  isSelected: boolean
  onSelect: (api: ApiEntry) => void
}

function ApiSelectItem({ api, isSelected, onSelect }: ApiSelectItemProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(api)
    }
  }

  return (
    <div
      className={`api-select-item ${isSelected ? 'selected' : ''}`}
      onClick={() => onSelect(api)}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={0}
      aria-pressed={isSelected}
      aria-label={`${api.name}: ${api.comment}`}
    >
      <div className="item-name">{api.name}</div>
      <div className="item-desc">{api.comment}</div>
    </div>
  )
}

export default function ApiCategoryPage({
  category,
  selectedApi,
  onApiSelect,
  onCallApi,
  response,
  loading,
}: ApiCategoryPageProps) {
  const isApiSelected = useCallback((api: ApiEntry) => {
    return selectedApi?.name === api.name && selectedApi?.path === api.path
  }, [selectedApi])

  return (
    <div className="category-layout">
      <nav className="api-select-list" aria-label={`${category.name} 接口列表`}>
        {category.apis.map((api, idx) => (
          <div key={`${api.name}-${idx}`}>
            <ApiSelectItem
              api={api}
              isSelected={isApiSelected(api)}
              onSelect={onApiSelect}
            />
          </div>
        ))}
      </nav>

      <div className="api-detail-section">
        {selectedApi ? (
          <article aria-label={`接口详情: ${selectedApi.name}`}>
            <div className="api-detail-card">
              <div className="api-detail-header">
            <span className="method-badge" aria-hidden="true">{selectedApi.method || 'POST'}</span>
                <h1 className="api-detail-name" style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>{selectedApi.name}</h1>
              </div>
              <p className="api-detail-desc">{selectedApi.comment}</p>
              <code className="api-detail-path">{selectedApi.path}</code>
            </div>

            <ApiForm
              api={selectedApi}
              onCallApi={onCallApi}
              loading={loading}
            />

            <ResponseViewer response={response} loading={loading} />
          </article>
        ) : (
          <div className="empty-state" role="status" aria-live="polite">
            <div className="empty-icon" aria-hidden="true">👆</div>
            <p>从左侧选择一个接口进行调用</p>
          </div>
        )}
      </div>
    </div>
  )
}
