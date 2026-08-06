import { useState, useEffect, useRef, type ReactNode, type KeyboardEvent } from 'react'
import { apiCategories, type ApiEntry } from '../api/categories'

interface LayoutProps {
  children: ReactNode
  categories: typeof apiCategories
  currentPage: string
  selectedCategory: string | null
  selectedApi: ApiEntry | null
  cookie: string
  setCookie: (v: string) => void
  onCategorySelect: (id: string) => void
  onBreadcrumb: (page: string) => void
}

export default function Layout({
  children,
  categories,
  currentPage,
  selectedCategory,
  selectedApi,
  cookie,
  setCookie,
  onCategorySelect,
  onBreadcrumb,
}: LayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const sidebarRef = useRef<HTMLElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && sidebarOpen) {
        setSidebarOpen(false)
        toggleRef.current?.focus()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [sidebarOpen])

  useEffect(() => {
    if (sidebarOpen && sidebarRef.current) {
      const focusable = sidebarRef.current.querySelectorAll<HTMLElement>(
        'button, [tabindex]:not([tabindex="-1"])'
      )
      if (focusable.length > 0) focusable[0].focus()
    }
  }, [sidebarOpen])

  const handleSidebarKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      setSidebarOpen(false)
      toggleRef.current?.focus()
    }
  }

  const closeSidebar = () => setSidebarOpen(false)

  const handleNav = (action: () => void) => {
    action()
    setSidebarOpen(false)
  }

  return (
    <div className="app-wrapper">
      <a href="#main-content" className="skip-link">跳转到主要内容</a>

      <header className="app-header">
        <button
          ref={toggleRef}
          className="sidebar-toggle"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label={sidebarOpen ? '关闭菜单' : '打开菜单'}
          aria-expanded={sidebarOpen}
          aria-controls="main-sidebar"
        >
          <span className="navbar-toggler-icon" aria-hidden="true"></span>
        </button>

        <span
          className="header-title"
          onClick={() => onBreadcrumb('home')}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onBreadcrumb('home') }}
          role="button"
          tabIndex={0}
          aria-label="返回首页"
        >
          🎵 网易云音乐 API
        </span>

        <button
          className="btn btn-sm btn-outline-warning all-apis-btn"
          onClick={() => onBreadcrumb('playground')}
          aria-label="播放与签到"
        >
          ▶ 播放
        </button>

        <button
          className="btn btn-sm btn-outline-light all-apis-btn"
          onClick={() => onBreadcrumb('all')}
          aria-label="查看全部接口"
        >
          全部
        </button>

        <button
          className="btn btn-sm btn-outline-info all-apis-btn"
          onClick={() => onBreadcrumb('login')}
          aria-label="账号管理"
        >
          🔐 账号
        </button>
      </header>

      {sidebarOpen && (
        <div className="sidebar-overlay" onClick={closeSidebar} aria-hidden="true" />
      )}

      <aside
        ref={sidebarRef}
        id="main-sidebar"
        className={`app-sidebar ${sidebarOpen ? 'open' : ''}`}
        role="navigation"
        aria-label="主导航"
        onKeyDown={handleSidebarKeyDown}
      >
        <div className="sidebar-content">
          <div
            className={`sidebar-item ${currentPage === 'home' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('home'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('home')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'home' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">🏠</span>
            <span>首页</span>
          </div>

          <div
            className={`sidebar-item ${currentPage === 'playground' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('playground'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('playground')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'playground' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">🎛️</span>
            <span>播放与签到</span>
          </div>

          <div
            className={`sidebar-item ${currentPage === 'listentogether' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('listentogether'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('listentogether')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'listentogether' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">🎧</span>
            <span>一起听</span>
          </div>

          <div
            className={`sidebar-item ${currentPage === 'all' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('all'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('all')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'all' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">📚</span>
            <span>全部接口</span>
            <span className="badge bg-secondary ms-auto badge-count" aria-label={`共 431 个接口`}>431</span>
          </div>

          <div
            className={`sidebar-item ${currentPage === 'login' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('login'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('login')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'login' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">🔐</span>
            <span>账号管理</span>
          </div>

          <hr className="sidebar-divider" aria-hidden="true" />

          <div
            className={`sidebar-item sidebar-item-highlight ${currentPage === 'tasks' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('tasks'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('tasks')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'tasks' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">⚡</span>
            <span>自动化任务</span>
          </div>

          <div
            className={`sidebar-item ${currentPage === 'dual' ? 'active' : ''}`}
            onClick={() => handleNav(() => onBreadcrumb('dual'))}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onBreadcrumb('dual')) }}
            role="button"
            tabIndex={0}
            aria-current={currentPage === 'dual' ? 'page' : undefined}
          >
            <span className="sidebar-icon" aria-hidden="true">👀</span>
            <span>双账号检测</span>
          </div>

          {categories.map(cat => (
            <div
              key={cat.id}
              className={`sidebar-item ${selectedCategory === cat.id ? 'active' : ''}`}
              onClick={() => handleNav(() => onCategorySelect(cat.id))}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') handleNav(() => onCategorySelect(cat.id)) }}
              role="button"
              tabIndex={0}
              aria-current={selectedCategory === cat.id ? 'page' : undefined}
            >
              <span className="sidebar-icon" aria-hidden="true">{cat.icon}</span>
              <span className="sidebar-name">{cat.name}</span>
              <span className="badge bg-light text-secondary ms-auto badge-count" aria-label={`共 ${cat.apis.length} 个接口`}>{cat.apis.length}</span>
            </div>
          ))}
        </div>
      </aside>

      <main id="main-content" className="app-main" role="main">
        <nav className="breadcrumb-bar" aria-label="面包屑导航">
          <span
            className="breadcrumb-item"
            onClick={() => onBreadcrumb('home')}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') onBreadcrumb('home') }}
            role="button"
            tabIndex={0}
          >
            首页
          </span>
          {currentPage === 'playground' && <><span className="breadcrumb-sep" aria-hidden="true">/</span><span>播放与签到</span></>}
          {currentPage === 'listentogether' && <><span className="breadcrumb-sep" aria-hidden="true">/</span><span>一起听</span></>}
          {currentPage === 'tasks' && <><span className="breadcrumb-sep" aria-hidden="true">/</span><span>自动化任务</span></>}
          {currentPage === 'dual' && <><span className="breadcrumb-sep" aria-hidden="true">/</span><span>双账号检测</span></>}
          {currentPage === 'all' && <><span className="breadcrumb-sep" aria-hidden="true">/</span><span>全部接口</span></>}
          {currentPage === 'login' && <><span className="breadcrumb-sep" aria-hidden="true">/</span><span>账号管理</span></>}
          {currentPage === 'category' && selectedCategory && (
            <>
              <span className="breadcrumb-sep" aria-hidden="true">/</span>
              <span>
                <span aria-hidden="true">{categories.find(c => c.id === selectedCategory)?.icon}{' '}</span>
                {categories.find(c => c.id === selectedCategory)?.name}
              </span>
            </>
          )}
          {selectedApi && (
            <>
              <span className="breadcrumb-sep" aria-hidden="true">/</span>
              <span className="breadcrumb-current" aria-current="page">{selectedApi.name}</span>
            </>
          )}
        </nav>

        <div className="cookie-bar" style={{ display: currentPage === 'playground' ? 'none' : 'block' }}>
          <div className="cookie-input-wrap">
            <span className="cookie-icon" aria-hidden="true">🍪</span>
            <label htmlFor="cookie-input" className="visually-hidden">Cookie 设置</label>
            <input
              id="cookie-input"
              type="text"
              className="form-control cookie-input"
              placeholder="Cookie (选填, 用于需要登录的接口)"
              value={cookie}
              onChange={(e) => setCookie(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>

        <div className="page-content">
          {children}
        </div>
      </main>
    </div>
  )
}
