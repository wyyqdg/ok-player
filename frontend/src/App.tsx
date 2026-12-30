import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, KeyRound, LoaderCircle, ShieldCheck } from 'lucide-react';
import { api, failure } from './api';
import { AppFrame, Brand, Notice } from './components/Frame';
import { links } from './display';
import { Home } from './pages/Home';
import { SchedulePage } from './pages/Schedule';
import { Accounts } from './pages/Accounts';
import { Runs } from './pages/Runs';
import { Routes } from './pages/Routes';
import { Musicians } from './pages/Musicians';
import { Signin } from './pages/Signin';
import { Settings } from './pages/Settings';
import { Playback } from './pages/Playback';
import type { Overview } from './types';

function Login({ refresh, issue }: { refresh: () => Promise<void>; issue: string }) {
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!secret || busy) return;
    setBusy(true);
    setError('');
    try {
      await api.login(secret);
      setSecret('');
      await refresh();
    } catch (reason) {
      setError(failure(reason).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <div className="login-box card">
        <Brand />
        <div className="login-title">
          <h1>管理员登录</h1>
          <p className="muted">使用部署时配置的管理密钥进入面板。</p>
        </div>
        <form className="stack" onSubmit={submit}>
          <label className="field">
            管理密钥
            <span className="input-wrap">
              <KeyRound size={18} />
              <input
                type="password"
                required
                maxLength={512}
                autoComplete="current-password"
                placeholder="请输入管理密钥"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
              />
            </span>
          </label>
          {(error || issue) && <Notice kind="error">{error || issue}</Notice>}
          <button className="button primary" disabled={busy || !secret}>
            {busy ? <LoaderCircle className="spin" size={18} /> : null}
            {busy ? '正在验证' : '登录面板'}
            {!busy && <ArrowRight size={17} />}
          </button>
        </form>
        <p className="login-note">
          <ShieldCheck size={16} />
          进入面板后，可通过扫码、手机验证码或本人 CK 绑定网易云账号。
        </p>
      </div>
    </main>
  );
}
function locationState() {
  const [key, part] = window.location.hash.slice(1).split('/');
  const page = links.some((link) => link.key === key) ? key : 'home';
  const id = Number(part);
  return {
    page,
    runId: page === 'runs' && Number.isSafeInteger(id) && id > 0 ? id : null,
    artistId: page === 'playback' && Number.isSafeInteger(id) && id > 0 ? id : null,
    background: page === 'playback' && part === 'background',
  };
}
export default function App() {
  const [route, setRoute] = useState(locationState);
  const [data, setData] = useState<Overview | null | undefined>(undefined);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const loggedIn = Boolean(data);
  const running =
    data?.latest?.status === 'running' || data?.workers.some((worker) => worker.running);
  const clearSession = useCallback(() => {
    request.current?.abort();
    setData(null);
    setError('');
  }, []);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const snapshot = await api.overview(controller.signal);
      if (!controller.signal.aborted) {
        setData(snapshot);
        setError('');
      }
    } catch (reason) {
      if (controller.signal.aborted) return;
      const problem = failure(reason);
      if (problem.status === 401) clearSession();
      else setError(problem.message);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [clearSession]);
  useEffect(() => {
    const navigate = () => {
      setRoute(locationState());
      document.documentElement.scrollTop = 0;
    };
    window.addEventListener('hashchange', navigate);
    window.addEventListener('panel:expired', clearSession);
    void refresh();
    return () => {
      request.current?.abort();
      window.removeEventListener('hashchange', navigate);
      window.removeEventListener('panel:expired', clearSession);
    };
  }, [refresh, clearSession]);
  useEffect(() => {
    if (!loggedIn) return;
    const sync = () => {
      if (!document.hidden && !request.current) void refresh();
    };
    const timer = window.setInterval(sync, running ? 4000 : 20000);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [loggedIn, refresh, running]);
  async function logout() {
    try {
      await api.logout();
      clearSession();
      window.location.hash = 'home';
    } catch (reason) {
      if (failure(reason).status !== 401) setError('退出失败，请检查网络并重试');
    }
  }
  if (data === undefined)
    return (
      <main className="login-page">
        <div className="stack center">
          <Brand />
          {error ? (
            <>
              <Notice kind="error">{error}</Notice>
              <button className="button" onClick={refresh}>
                重新连接
              </button>
            </>
          ) : (
            <p role="status" className="row muted">
              <LoaderCircle className="spin" size={17} />
              正在连接管理服务…
            </p>
          )}
        </div>
      </main>
    );
  if (!data) return <Login issue={error} refresh={refresh} />;
  if (!Array.isArray(data.schedules))
    return (
      <main className="login-page">
        <div className="login-box card stack">
          <Brand />
          <Notice>当前服务端不支持多账号，请先更新并重启服务，再刷新页面。</Notice>
          <button className="button" onClick={refresh}>
            重新连接
          </button>
          <button className="link-button" onClick={logout}>
            退出管理
          </button>
        </div>
      </main>
    );
  const props = { data, refresh };
  return (
    <AppFrame
      page={route.page}
      now={data.now}
      offline={Boolean(error)}
      onRefresh={refresh}
      onLogout={logout}
    >
      {error && <Notice kind="error">{error}。当前显示上次同步的状态，请刷新确认。</Notice>}
      {data.schedule.error && <Notice kind="error">定时调度：{data.schedule.error}</Notice>}
      {route.page === 'home' && <Home {...props} />}
      {route.page === 'signin' && <Signin {...props} />}
      {route.page === 'musicians' && <Musicians {...props} />}
      {route.page === 'playback' && (
        <Playback
          {...props}
          key={route.background ? 'background' : route.artistId}
          initialArtist={route.artistId}
          initialBackground={route.background}
        />
      )}
      {route.page === 'schedule' && <SchedulePage {...props} />}
      {route.page === 'accounts' && <Accounts {...props} />}
      {route.page === 'runs' && <Runs {...props} runId={route.runId} />}
      {route.page === 'routes' && <Routes data={data} />}
      {route.page === 'settings' && <Settings {...props} />}
    </AppFrame>
  );
}
