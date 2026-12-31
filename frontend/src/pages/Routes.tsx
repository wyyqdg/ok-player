import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, Search } from 'lucide-react';
import { api, failure } from '../api';
import { Notice } from '../components/Frame';
import type { Overview, Route } from '../types';

const size = 20;
export function Routes({ data }: { data: Overview }) {
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [issue, setIssue] = useState('');
  const [retry, setRetry] = useState(0);
  const [page, setPage] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api
      .routes(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRoutes(result);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setIssue(failure(reason).message);
      });
    return () => controller.abort();
  }, [retry]);
  const keyword = query.trim().toLowerCase();
  const rows = (routes ?? []).filter(
    (route) =>
      (!filter || (filter === 'local' ? route.local : !route.local)) &&
      [route.title, route.path, route.name].some((value) => value.toLowerCase().includes(keyword)),
  );
  const pages = Math.ceil(rows.length / size);
  const pager = (
    <div className="row pager">
      <span className="muted">
        {rows.length} 项 · {page + 1} / {pages} 页
      </span>
      <button
        className="icon-button"
        aria-label="上一页"
        disabled={!page}
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft size={18} />
      </button>
      <button
        className="icon-button"
        aria-label="下一页"
        disabled={page + 1 >= pages}
        onClick={() => {
          setPage(page + 1);
          document.documentElement.scrollTop = 0;
        }}
      >
        <ChevronRight size={18} />
      </button>
    </div>
  );
  return (
    <section className="card list-card">
      <div className="pad stack">
        <div className="row between intro">
          <h2>
            NeteaseCloudMusicApi <span className="tag running">v{data.apiVersion}</span>
          </h2>
          <span className="muted">
            上游 {data.upstreamCount} · 本地兼容 {data.routeCount - data.upstreamCount}
          </span>
        </div>
        <p className="hint">
          此处列出内置模块，不是连通性测试结果。可在<a href="#settings">系统设置</a>
          查看当前调用方式。面板不开放原始接口调用。
        </p>
        <div className="filters route-filters">
          <label className="input-wrap">
            <Search size={18} />
            <input
              aria-label="搜索接口"
              type="search"
              placeholder="搜索名称、路径或模块名"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(0);
              }}
            />
          </label>
          <select
            aria-label="接口来源"
            value={filter}
            onChange={(event) => {
              setFilter(event.target.value);
              setPage(0);
            }}
          >
            <option value="">所有来源</option>
            <option value="upstream">上游接口</option>
            <option value="local">本地兼容</option>
          </select>
        </div>
        {issue && (
          <Notice kind="error">
            {issue}{' '}
            <button
              className="link-button"
              onClick={() => {
                setIssue('');
                setRetry((current) => current + 1);
              }}
            >
              重新加载
            </button>
          </Notice>
        )}
      </div>
      {rows.length ? (
        <>
          <div className="route-row list-label">
            <span>接口名称</span>
            <span>路径</span>
            <span>来源</span>
          </div>
          {rows.slice(page * size, page * size + size).map((item) => (
            <div className="route-row" key={item.path}>
              <b>{item.title}</b>
              <code className="mono">{item.path}</code>
              <span className={'tag ' + (item.local ? 'running' : 'cancelled')}>
                {item.local ? '本地兼容' : '上游'}
              </span>
            </div>
          ))}
          {pager}
        </>
      ) : (
        !issue && (
          <div className="empty" role="status">
            {routes ? (
              '未找到匹配的接口'
            ) : (
              <>
                <LoaderCircle className="spin" size={20} />
                正在载入目录…
              </>
            )}
          </div>
        )
      )}
    </section>
  );
}
