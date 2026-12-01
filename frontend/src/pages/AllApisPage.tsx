import { useState, useMemo, useCallback } from 'react'
import type { ApiCategory, ApiEntry } from '../api/categories'

interface AllApisPageProps {
  categories: ApiCategory[]
  onApiSelect: (api: ApiEntry) => void
}

interface ApiItemProps {
  api: ApiEntry & { categoryName: string; categoryIcon: string }
  onSelect: (api: ApiEntry) => void
}

function ApiListItem({ api, onSelect }: ApiItemProps) {
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onSelect(api)
    }
  }

  return (
    <div
      className="api-list-item"
      onClick={() => onSelect(api)}
      onKeyDown={handleKeyDown}
      role="button"
      tabIndex={0}
      aria-label={`${api.name}, ${api.comment}, ${api.categoryName}`}
    >
      <span className="method-badge" aria-hidden="true">{api.method || 'POST'}</span>
      <div className="api-name">{api.name}</div>
      <div className="api-desc">{api.comment}</div>
      <code className="api-path">{api.path}</code>
      <span className="api-category-tag">{api.categoryIcon} {api.categoryName}</span>
    </div>
  )
}

const FAVORITES_KEY = 'netease_api_favorites'

export default function AllApisPage({ categories, onApiSelect }: AllApisPageProps) {
  const [search, setSearch] = useState('')
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem(FAVORITES_KEY)
      return stored ? JSON.parse(stored) : []
    } catch {
      return []
    }
  })

  const allApis = useMemo(() =>
    categories.flatMap(cat =>
      cat.apis.map(api => ({ ...api, categoryName: cat.name, categoryIcon: cat.icon }))
    ),
    [categories]
  )

  const toggleFavorite = useCallback((e: React.MouseEvent | React.KeyboardEvent, apiKey: string) => {
    e.stopPropagation()
    setFavorites(prev => {
      const next = prev.includes(apiKey) ? prev.filter(k => k !== apiKey) : [...prev, apiKey]
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next))
      return next
    })
  }, [])

  const apiKey = (api: ApiEntry) => `${api.name}|${api.path}`

  const filteredApis = useMemo(() => {
    let result = allApis
    if (activeCategory !== 'all') {
      if (activeCategory === 'favorites') {
        result = result.filter(api => favorites.includes(apiKey(api)))
      } else {
        const cat = categories.find(c => c.id === activeCategory)
        if (cat) result = result.filter(api => api.categoryName === cat.name)
      }
    }
    if (search) {
      const q = search.toLowerCase()
      result = result.filter(api =>
        api.name.toLowerCase().includes(q) ||
        api.comment.toLowerCase().includes(q) ||
        api.path.toLowerCase().includes(q) ||
        api.categoryName.toLowerCase().includes(q)
      )
    }
    return result
  }, [search, allApis, activeCategory, categories, favorites])

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value)
  }, [])

  return (
    <div>
      <div className="search-box">
        <label htmlFor="api-search-input" className="visually-hidden">搜索接口</label>
        <input
          id="api-search-input"
          type="search"
          className="form-control search-input"
          placeholder="🔍 搜索接口名称、描述、路径或分类..."
          value={search}
          onChange={handleSearchChange}
          aria-describedby="api-search-count"
        />
        <small id="api-search-count" className="text-muted mt-1 d-block">
          共 {filteredApis.length} / {allApis.length} 个接口
        </small>
      </div>

      <div className="category-chips" role="tablist" aria-label="按分类筛选">
        <button
          className={`chip ${activeCategory === 'all' ? 'active' : ''}`}
          onClick={() => setActiveCategory('all')}
          role="tab"
          aria-selected={activeCategory === 'all'}
        >
          全部 ({allApis.length})
        </button>
        <button
          className={`chip ${activeCategory === 'favorites' ? 'active' : ''}`}
          onClick={() => setActiveCategory('favorites')}
          role="tab"
          aria-selected={activeCategory === 'favorites'}
        >
          ⭐ 收藏 ({favorites.length})
        </button>
        {categories.map(cat => (
          <button
            key={cat.id}
            className={`chip ${activeCategory === cat.id ? 'active' : ''}`}
            onClick={() => setActiveCategory(cat.id)}
            role="tab"
            aria-selected={activeCategory === cat.id}
          >
            {cat.icon} {cat.name} ({cat.apis.length})
          </button>
        ))}
      </div>

      <div className="api-list" role="list" aria-label="接口列表">
        {filteredApis.map((api, idx) => {
          const key = apiKey(api)
          const isFav = favorites.includes(key)
          return (
            <div key={`${api.name}-${api.path}-${idx}`} role="listitem" style={{ position: 'relative' }}>
              <ApiListItem api={api} onSelect={onApiSelect} />
              <button
                className="fav-btn"
                onClick={(e) => toggleFavorite(e, key)}
                aria-label={isFav ? '取消收藏' : '收藏'}
                style={{
                  position: 'absolute', top: 8, right: 8,
                  background: 'transparent', border: 'none',
                  fontSize: 16, cursor: 'pointer', padding: 4,
                }}
              >
                {isFav ? '⭐' : '☆'}
              </button>
            </div>
          )
        })}
        {filteredApis.length === 0 && (
          <div className="empty-state" role="status" aria-live="polite">
            <div className="empty-icon" aria-hidden="true">🔍</div>
            <p>没有找到匹配的接口</p>
          </div>
        )}
      </div>
    </div>
  )
}
