import { useState } from 'react'
import { callApi } from './api/client'
import { apiCategories, type ApiEntry } from './api/categories'
import Layout from './components/Layout'
import ApiCategoryPage from './pages/ApiCategoryPage'
import HomePage from './pages/HomePage'
import AllApisPage from './pages/AllApisPage'
import PlaygroundPage from './pages/PlaygroundPage'
import LoginPage from './pages/LoginPage'
import ListenTogetherPage from './pages/ListenTogetherPage'
import TasksPage from './pages/TasksPage'
import DualMonitorPage from './pages/DualMonitorPage'

function App() {
  const [currentPage, setCurrentPage] = useState<string>('playground')
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [selectedApi, setSelectedApi] = useState<ApiEntry | null>(null)
  const [response, setResponse] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [cookie, setCookie] = useState('')

  const handleCallApi = async (api: ApiEntry, params: Record<string, string>) => {
    setLoading(true)
    setResponse(null)
    const fullParams = { ...params }
    if (cookie) fullParams.cookie = cookie
    try {
      const result = await callApi(api.path, fullParams, api.method || 'POST')
      setResponse(result)
    } finally {
      setLoading(false)
    }
  }

  const handleCategorySelect = (categoryId: string) => {
    setSelectedCategory(categoryId)
    setSelectedApi(null)
    setResponse(null)
    setCurrentPage('category')
  }

  const handleApiSelect = (api: ApiEntry) => {
    setSelectedApi(api)
    setResponse(null)
  }

  const handleBreadcrumb = (page: string) => {
    setCurrentPage(page)
    if (page !== 'category') {
      setSelectedCategory(null)
      setSelectedApi(null)
    }
  }

  return (
    <Layout
      categories={apiCategories}
      currentPage={currentPage}
      selectedCategory={selectedCategory}
      selectedApi={selectedApi}
      cookie={cookie}
      setCookie={setCookie}
      onCategorySelect={handleCategorySelect}
      onBreadcrumb={handleBreadcrumb}
    >
        {currentPage === 'home' && (
          <HomePage
            categories={apiCategories}
            onCategorySelect={handleCategorySelect}
          />
        )}
        {currentPage === 'all' && (
          <AllApisPage
            categories={apiCategories}
            onApiSelect={(api) => {
              setSelectedApi(api)
              setResponse(null)
              const cat = apiCategories.find(c => c.apis.some(a => a.path === api.path && a.name === api.name))
              if (cat) setSelectedCategory(cat.id)
              setCurrentPage('category')
            }}
          />
        )}
        {currentPage === 'category' && selectedCategory && (
          <ApiCategoryPage
            category={apiCategories.find(c => c.id === selectedCategory)!}
            selectedApi={selectedApi}
            onApiSelect={handleApiSelect}
            onCallApi={handleCallApi}
            response={response}
            loading={loading}
          />
        )}
        {currentPage === 'playground' && <PlaygroundPage />}
        {currentPage === 'listentogether' && <ListenTogetherPage />}
        {currentPage === 'tasks' && <TasksPage />}
        {currentPage === 'dual' && <DualMonitorPage />}
        {currentPage === 'login' && (
          <LoginPage cookie={cookie} setCookie={setCookie} />
        )}
      </Layout>
  )
}

export default App
