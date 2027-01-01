import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AudioWaveform,
  Check,
  ChevronRight,
  CircleAlert,
  CircleHelp,
  CircleMinus,
  Clock3,
  LoaderCircle,
  LogOut,
  Menu,
  OctagonAlert,
  RotateCw,
  X,
} from 'lucide-react';
import { localTime, navigation as navigationGroups, pageTitle } from '../display';
import { stageLabels, stateLabels, type Stage, type State } from '../types';

const icons = {
  completed: Check,
  running: LoaderCircle,
  pending: Clock3,
  skipped: CircleMinus,
  failed: OctagonAlert,
  interrupted: CircleAlert,
  cancelled: CircleMinus,
};
export function StateIcon({ state, size = 14 }: { state: State; size?: number }) {
  const Glyph = icons[state] ?? CircleHelp;
  return <Glyph size={size} aria-hidden="true" className={state === 'running' ? 'spin' : ''} />;
}
export function StateTag({ state }: { state: State }) {
  return (
    <span className={'tag ' + state}>
      <StateIcon state={state} />
      {stateLabels[state] ?? state}
    </span>
  );
}
export function Notice({
  kind = 'info',
  children,
}: {
  kind?: 'info' | 'error' | 'success';
  children: ReactNode;
}) {
  return (
    <div className={'notice ' + kind} role={kind === 'error' ? 'alert' : 'status'}>
      {kind === 'error' ? (
        <CircleAlert size={18} />
      ) : kind === 'success' ? (
        <Check size={18} />
      ) : (
        <CircleHelp size={18} />
      )}
      <div>{children}</div>
    </div>
  );
}
const counterLabels: Record<string, string> = {
  songs: '清单作品',
  accounts: '已核验账号',
  balanceBefore: '起始余额',
  balanceAfter: '当前余额',
  settlementPolls: '结算复核次数',
  settlementErrors: '复核异常',
  unsettled: '未结清回执',
  uncertain: '其中受理结果未知',
  omitted: '超出展示上限的条目',
  confirmedCount: '已确认数量',
};

function TaskRows({ items }: { items: Stage['items'] }) {
  return (
    <ul className="task-items">
      {items.map((item, index) => (
        <li key={item.label + index}>
          <span data-state={item.status}>
            <StateIcon state={item.status} />
          </span>
          <span>{item.label}</span>
          <small>
            {item.reason || stateLabels[item.status]}
            {item.code !== undefined ? ' · 返回码 ' + item.code : ''}
          </small>
        </li>
      ))}
    </ul>
  );
}

export function StageList({ stages }: { stages: Record<string, Stage> }) {
  return (
    <div className="stages">
      {Object.entries(stages).map(([key, stage]) => {
        const counters = stage.counters ?? {};
        const client = stage.items.filter((item) => item.clientTask);
        const clientCount = counters.clientTasks ?? client.length;
        const automatic = stage.items.filter((item) => !item.clientTask);
        const description = (
          <>
            <span className="stage-dot" data-state={stage.status}>
              <StateIcon state={stage.status} size={16} />
            </span>
            <div>
              <b>{stageLabels[key] ?? key}</b>
              <p className="stage-note">{stage.message}</p>
            </div>
            <StateTag state={stage.status} />
          </>
        );
        if (!stage.items.length && !Object.keys(counters).length)
          return (
            <div key={key} className="stage">
              <div className="stage-head">{description}</div>
            </div>
          );
        return (
          <details
            key={key}
            className="stage"
            open={stage.status === 'failed' || stage.status === 'pending' || key === 'signin'}
          >
            <summary className="stage-head">
              {description}
              <ChevronRight size={15} />
            </summary>
            <div className="stage-body">
              {automatic.length > 0 && <TaskRows items={automatic} />}
              {client.length > 0 && (
                <details className="client-tasks">
                  <summary>
                    <ChevronRight size={15} aria-hidden="true" />
                    <span>
                      App 任务 · {clientCount} 项未达标，不影响本次结果
                      {clientCount > client.length && '（仅展示 ' + client.length + ' 项）'}
                    </span>
                  </summary>
                  <TaskRows items={client} />
                </details>
              )}
              {clientCount > 0 && !client.length && (
                <p className="stage-note">另有 {clientCount} 项 App 任务未达标，不影响本次结果。</p>
              )}
              <div className="counter-row">
                {Object.entries(counterLabels).map(
                  ([name, label]) =>
                    counters[name] !== undefined && (
                      <span key={name}>
                        {label} {counters[name]}
                      </span>
                    ),
                )}
                {counters.target !== undefined && (
                  <span>
                    广告进度 {counters.times ?? '—'} / {counters.target}
                  </span>
                )}
              </div>
              {key === 'musician-rewards' &&
                counters.balanceBefore !== undefined &&
                counters.balanceAfter !== undefined && (
                  <p className="stage-note">
                    {counters.balanceBefore === counters.balanceAfter ? '云豆余额无净变化。' : ''}
                    余额变化不能单独证明某笔奖励已到账。
                  </p>
                )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
export function Brand() {
  return (
    <div className="brand">
      <span className="brand-tile">
        <AudioWaveform size={23} aria-hidden="true" />
      </span>
      <strong>网易云自动管理面板</strong>
    </div>
  );
}
export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog
      className="dialog"
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="pad stack">
        <div className="row between">
          <h2>{title}</h2>
          <button className="icon-button" onClick={close} aria-label="关闭对话框">
            <X size={19} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
interface FrameProps {
  children: ReactNode;
  page: string;
  now: string;
  offline: boolean;
  onLogout: () => void;
  onRefresh: () => Promise<void>;
}
export function AppFrame({ children, page, now, offline, onLogout, onRefresh }: FrameProps) {
  const [menu, setMenu] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menu) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(false);
        menuButton.current?.focus();
      }
    };
    const close = () => setMenu(false);
    const resize = () => {
      if (window.innerWidth > 980) close();
    };
    navigation.current?.querySelector<HTMLElement>('[aria-current]')?.focus();
    window.addEventListener('keydown', escape);
    window.addEventListener('hashchange', close);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('hashchange', close);
      window.removeEventListener('resize', resize);
    };
  }, [menu]);
  return (
    <div className="shell">
      <aside className={'sidebar ' + (menu ? 'open' : '')} id="navigation" ref={navigation}>
        <div className="row between">
          <Brand />
          <button
            className="icon-button mobile-only"
            aria-label="收起导航"
            onClick={() => setMenu(false)}
          >
            <X size={20} />
          </button>
        </div>
        <nav aria-label="主导航" className="side-nav">
          {navigationGroups.map((group) => (
            <div className="nav-group" key={group.title}>
              <div className="side-caption">{group.title}</div>
              {group.links.map(({ key, label, icon: Glyph }) => (
                <a
                  key={key}
                  href={'#' + key}
                  className="nav-link"
                  aria-current={page === key ? 'page' : undefined}
                  onClick={() => setMenu(false)}
                >
                  <Glyph size={19} aria-hidden="true" />
                  {label}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <div className="side-message">
            <span className={'signal-dot ' + (offline ? 'offline' : '')} />
            {offline ? '服务连接中断' : '服务已连接'}
          </div>
          <button
            className="nav-link"
            onClick={() => {
              setMenu(false);
              onLogout();
            }}
          >
            <LogOut size={18} />
            退出管理
          </button>
        </div>
      </aside>
      {menu && <button aria-label="关闭导航" className="scrim" onClick={() => setMenu(false)} />}
      <main className="main" inert={menu}>
        <div className="mobile-head">
          <button
            ref={menuButton}
            aria-label="打开导航"
            className="icon-button"
            aria-controls="navigation"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Menu size={22} />
          </button>
          <Brand />
        </div>
        <div className="workspace">
          <header className="page-head row between">
            <h1>{pageTitle(page)}</h1>
            <div className="time-info row">
              <time dateTime={now}>北京时间 {localTime(now)}</time>
              <button
                className="icon-button"
                title="刷新状态"
                aria-label="刷新状态"
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await onRefresh();
                  } finally {
                    setRefreshing(false);
                  }
                }}
              >
                <RotateCw size={17} className={refreshing ? 'spin' : ''} />
              </button>
            </div>
          </header>
          {children}
        </div>
      </main>
    </div>
  );
}
