import { apiCategories } from '../api/categories'

interface SidebarProps {
  categories: typeof apiCategories
  currentPage: string
  selectedCategory: string | null
  onCategorySelect: (id: string) => void
  onBreadcrumb: (page: string) => void
}

export default function Sidebar({ categories, currentPage, selectedCategory, onCategorySelect, onBreadcrumb }: SidebarProps) {
  return (
    <div className="sidebar">
      <div className="p-2">
        <div
          className={`d-flex align-items-center gap-2 p-2 rounded ${currentPage === 'home' ? 'bg-light' : ''}`}
          style={{ cursor: 'pointer', fontSize: 13, fontWeight: currentPage === 'home' ? 600 : 400 }}
          onClick={() => onBreadcrumb('home')}
        >
          <span>🏠</span>
          <span>首页</span>
        </div>
        <div
          className={`d-flex align-items-center gap-2 p-2 rounded mt-1 ${currentPage === 'all' ? 'bg-light' : ''}`}
          style={{ cursor: 'pointer', fontSize: 13, fontWeight: currentPage === 'all' ? 600 : 400 }}
          onClick={() => onBreadcrumb('all')}
        >
          <span>📚</span>
          <span>全部接口</span>
          <span className="badge bg-secondary ms-auto" style={{ fontSize: 10 }}>431</span>
        </div>
        <hr className="my-2" />
        {categories.map(cat => (
          <div
            key={cat.id}
            className={`d-flex align-items-center gap-2 p-2 rounded ${selectedCategory === cat.id ? 'bg-primary bg-opacity-10' : ''}`}
            style={{ cursor: 'pointer', fontSize: 13 }}
            onClick={() => onCategorySelect(cat.id)}
          >
            <span>{cat.icon}</span>
            <span style={{ fontWeight: selectedCategory === cat.id ? 600 : 400 }}>{cat.name}</span>
            <span className="badge bg-light text-secondary ms-auto" style={{ fontSize: 10 }}>{cat.apis.length}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
