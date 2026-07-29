import { useState, useEffect } from 'react'
import { callApi } from '../api/client'
import type { ApiCategory } from '../api/categories'

interface HomePageProps {
  categories: ApiCategory[]
  onCategorySelect: (id: string) => void
}

interface ServerInfo {
  version: string
  baseUrl: string
}

export default function HomePage({ categories, onCategorySelect }: HomePageProps) {
  const totalApis = categories.reduce((sum, cat) => sum + cat.apis.length, 0)
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null)

  useEffect(() => {
    callApi('/inner/version', {})
      .then(res => {
        if (res.data?.version) {
          setServerInfo({
            version: res.data.version,
            baseUrl: window.location.origin,
          })
        }
      })
      .catch(() => {})
  }, [])

  const handleCategoryKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onCategorySelect(id)
    }
  }

  return (
    <div>
      <div className="stats-row" role="group" aria-label="统计信息">
        <div className="stat-card" style={{ background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)' }}>
          <h3>{totalApis}</h3>
          <p>API 接口</p>
        </div>
        <div className="stat-card" style={{ background: 'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)' }}>
          <h3>{categories.length}</h3>
          <p>功能分类</p>
        </div>
        <div className="stat-card" style={{ background: 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)' }}>
          <h3>{serverInfo?.version || '—'}</h3>
          <p>后端版本</p>
        </div>
        <div className="stat-card" style={{ background: 'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)' }}>
          <h3>免费</h3>
          <p>开源使用</p>
        </div>
      </div>

      <section className="info-card" aria-label="服务状态">
        <h2 className="info-card-title">📊 服务状态</h2>
        <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '8px 12px', fontSize: 13, margin: 0 }}>
          <dt style={{ color: '#888' }}>前端地址</dt>
          <dd style={{ margin: 0, wordBreak: 'break-all' }}>{serverInfo?.baseUrl || window.location.origin}</dd>
          <dt style={{ color: '#888' }}>后端版本</dt>
          <dd style={{ margin: 0 }}>{serverInfo?.version ? `v${serverInfo.version}` : '获取中...'}</dd>
          <dt style={{ color: '#888' }}>后端服务</dt>
          <dd style={{ margin: 0, color: '#52c41a' }}>● 运行中</dd>
        </dl>
      </section>

      <section className="info-card" aria-label="项目说明">
        <h2 className="info-card-title">📖 项目说明</h2>
        <p>
          本项目整合了 <strong>NeteaseCloudMusicApi</strong> 和 <strong>api-enhanced</strong> 的全部功能，
          提供完整的 API 调试界面。自原版 v4.28.0 后开始自行维护。
        </p>
        <div className="alert alert-info mb-1" role="note">
          💡 <strong>使用方式：</strong>选择分类 → 选择接口 → 填写参数 → 点击调用
        </div>
        <div className="alert alert-warning mb-0" role="note">
          ⚠️ <strong>注意：</strong>仅供学习交流，请遵守相关法律法规，不要用于商业用途。
        </div>
      </section>

      <section className="info-card" aria-label="常用接口">
        <h2 className="info-card-title">🔗 常用接口</h2>
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, fontSize: 13 }}>
          <li style={{ padding: '6px 0', borderBottom: '1px solid #f5f5f5' }}>
            <code style={{ color: '#1890ff' }}>GET /search</code>
            <span style={{ color: '#888', marginLeft: 8 }}>搜索音乐</span>
          </li>
          <li style={{ padding: '6px 0', borderBottom: '1px solid #f5f5f5' }}>
            <code style={{ color: '#1890ff' }}>GET /song/detail</code>
            <span style={{ color: '#888', marginLeft: 8 }}>获取音乐详情</span>
          </li>
          <li style={{ padding: '6px 0', borderBottom: '1px solid #f5f5f5' }}>
            <code style={{ color: '#1890ff' }}>GET /song/url/v1</code>
            <span style={{ color: '#888', marginLeft: 8 }}>获取音乐播放链接</span>
          </li>
          <li style={{ padding: '6px 0', borderBottom: '1px solid #f5f5f5' }}>
            <code style={{ color: '#1890ff' }}>GET /comment/music</code>
            <span style={{ color: '#888', marginLeft: 8 }}>获取音乐评论</span>
          </li>
          <li style={{ padding: '6px 0' }}>
            <code style={{ color: '#1890ff' }}>GET /lyric</code>
            <span style={{ color: '#888', marginLeft: 8 }}>获取歌词</span>
          </li>
        </ul>
      </section>

      <section className="info-card" aria-label="调试工具">
        <h2 className="info-card-title">🛠️ 调试工具</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {[
            { href: '/api.html', label: '交互式调试' },
            { href: '/qrlogin.html', label: '二维码登录' },
            { href: '/unblock_test.html', label: '解灰测试' },
            { href: '/audio_match_demo/index.html', label: '听歌识曲' },
            { href: '/cloud.html', label: '云盘上传' },
            { href: '/playlist_import.html', label: '歌单导入' },
            { href: '/api_decrypt.html', label: 'API 解密' },
            { href: '/listen_together_host.html', label: '一起听' },
            { href: '/playlist_cover_update.html', label: '歌单封面' },
            { href: '/avatar_update.html', label: '头像更新' },
            { href: '/scrobble.html', label: '听歌打卡' },
            { href: '/yidun.html', label: 'CheckToken' },
            { href: '/free_listen.html', label: '免费听权益' },
            { href: '/ugc.html', label: '云小编任务' },
            { href: '/ugc_lottery.html', label: '每日抽奖' },
          ].map(tool => (
            <a
              key={tool.href}
              href={tool.href}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm btn-outline-secondary"
              style={{ fontSize: 12 }}
            >
              {tool.label}
            </a>
          ))}
        </div>
      </section>

      <section aria-label="功能分类">
        <h2 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>功能分类</h2>
        <div className="category-grid">
          {categories.map(cat => (
            <div
              key={cat.id}
              className="category-card"
              onClick={() => onCategorySelect(cat.id)}
              onKeyDown={(e) => handleCategoryKeyDown(e, cat.id)}
              role="button"
              tabIndex={0}
              aria-label={`${cat.name}, ${cat.apis.length} 个接口`}
            >
              <div className="category-card-icon" aria-hidden="true">{cat.icon}</div>
              <div className="category-card-title">{cat.name}</div>
              <div className="category-card-count">{cat.apis.length} 个接口</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
