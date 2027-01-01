import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronRight, ClipboardList, LoaderCircle } from 'lucide-react';
import { api, failure } from '../api';
import {
  profiles,
  stateLabels,
  symbolFor,
  accountLabel,
  type Overview,
  type PanelProps,
  type Run,
} from '../types';
import { Notice, StageList, StateTag } from '../components/Frame';
import { duration, fullTime } from '../display';
import { StopButton } from '../components/RunActions';

function sourceLabel(run: Pick<Run, 'mode' | 'source'>) {
  return run.mode === 'check' ? '只读核验' : run.source === 'manual' ? '手动执行' : '定时执行';
}
function Details({ data, refresh, runId }: PanelProps & { runId: number }) {
  const latest = data.latest?.id === runId ? data.latest : null;
  const [record, setRecord] = useState<Run | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const isLatest = Boolean(latest);
  useEffect(() => {
    if (isLatest) return;
    const controller = new AbortController();
    api
      .getRun(runId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRecord(result);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(failure(reason).message);
      });
    return () => controller.abort();
  }, [runId, isLatest, retry]);
  const run = latest ?? record;
  return (
    <div className="stack">
      <a className="row more" href="#runs">
        <ArrowLeft size={16} />
        返回全部记录
      </a>
      {error && !run ? (
        <Notice kind="error">
          {error}{' '}
          <button
            className="link-button"
            onClick={() => {
              setError('');
              setRetry((current) => current + 1);
            }}
          >
            重试
          </button>
        </Notice>
      ) : !run ? (
        <p className="row muted" role="status">
          <LoaderCircle className="spin" size={17} />
          正在读取记录…
        </p>
      ) : (
        <>
          <section className="card pad stack">
            <div className="row between intro">
              <h2 className="row">
                #{run.id} · {profiles[run.profile].label}
                <StateTag state={run.status} />
              </h2>
              {run.status === 'running' && <StopButton runId={run.id} refresh={refresh} />}
            </div>
            <dl className="facts">
              {[
                ['触发方式', sourceLabel(run)],
                ['开始时间', fullTime(run.startedAt)],
                ['结束时间', fullTime(run.endedAt)],
                ['运行时长', duration(run.startedAt, run.endedAt)],
              ].map(([key, value]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            <p>
              执行账号：{symbolFor(run.accountId)}
              {run.pair.length > 0 &&
                ' · 一起听（房主 → 成员）：' + run.pair.map(symbolFor).join(' → ')}
            </p>
            {run.target?.artistId && <p>目标歌手 ID：{run.target.artistId}</p>}
            {run.target?.songIds && <p>作品清单快照：{run.target.songIds.length} 首</p>}
            <p>{run.message}</p>
            {run.mode === 'check' && <Notice>本次仅核验，不发起签到、领奖或播放。</Notice>}
            {run.status === 'pending' && (
              <Notice>
                待确认不等于签到失败。请查看标为待确认的阶段，稍后可只读核验，无需重复提交。
              </Notice>
            )}
          </section>
          <section className="card pad stack">
            <h2>阶段明细</h2>
            {Object.keys(run.stages).length ? (
              <StageList stages={run.stages} />
            ) : (
              <p className="muted">还没有可展示的阶段记录。</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
export function Runs({ data, refresh, runId }: PanelProps & { runId: number | null }) {
  const [type, setType] = useState('');
  const [profile, setProfile] = useState('');
  const [status, setStatus] = useState('');
  const [accountId, setAccountId] = useState('');
  const [history, setHistory] = useState<Overview['history'] | null>(null);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    if (!accountId || runId) return;
    const controller = new AbortController();
    api
      .history(accountId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setHistory(rows);
          setIssue('');
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setIssue(failure(error).message);
      });
    return () => controller.abort();
  }, [accountId, runId, data.now, data.latest?.id, data.latest?.status]);
  if (runId) return <Details key={runId} data={data} refresh={refresh} runId={runId} />;
  const available = [
    ...new Set([
      ...data.accounts.filter((entry) => entry.bound).map((entry) => entry.id),
      ...data.historyAccountIds,
    ]),
  ];
  const rows = (accountId ? (history ?? []) : data.history).filter(
    (run) =>
      (!type || sourceLabel(run) === type) &&
      (!profile || profile === run.profile) &&
      (!status || status === run.status),
  );
  return (
    <section className="card list-card">
      <div className="pad stack">
        <div className="row between">
          <h2>最近 60 次运行</h2>
          <small className="muted">{rows.length} 条记录</small>
        </div>
        <div className="filters">
          <select
            aria-label="执行账号"
            value={accountId}
            onChange={(event) => {
              setHistory(null);
              setIssue('');
              setAccountId(event.target.value);
            }}
          >
            <option value="">全部账号</option>
            {available.map((id) => {
              const entry = data.accounts.find((item) => item.id === id);
              return (
                <option key={id} value={id}>
                  {entry?.bound ? accountLabel(entry) : symbolFor(id) + ' · 已解绑'}
                </option>
              );
            })}
          </select>
          <select
            aria-label="触发方式"
            value={type}
            onChange={(event) => setType(event.target.value)}
          >
            <option value="">全部方式</option>
            {['手动执行', '定时执行', '只读核验'].map((label) => (
              <option key={label}>{label}</option>
            ))}
          </select>
          <select
            aria-label="执行范围"
            value={profile}
            onChange={(event) => setProfile(event.target.value)}
          >
            <option value="">全部范围</option>
            {Object.entries(profiles).map(([key, item]) => (
              <option key={key} value={key}>
                {item.label}
              </option>
            ))}
          </select>
          <select
            aria-label="任务状态"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">全部状态</option>
            {Object.entries(stateLabels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {issue ? (
        <Notice kind="error">{issue}</Notice>
      ) : accountId && !history ? (
        <p className="pad" role="status">
          正在读取记录…
        </p>
      ) : rows.length ? (
        <div className="run-list">
          <div className="run-row list-label" aria-hidden="true">
            <span>编号</span>
            <span>开始时间 · 北京</span>
            <span>触发方式</span>
            <span>账号 · 范围</span>
            <span>用时</span>
            <span>状态</span>
          </div>
          {rows.map((run) => (
            <a className="run-row" key={run.id} href={'#runs/' + run.id}>
              <span className="mono muted">#{run.id}</span>
              <time dateTime={run.startedAt}>{fullTime(run.startedAt)}</time>
              <span>{sourceLabel(run)}</span>
              <b>
                {symbolFor(run.accountId)} · {profiles[run.profile].label}
              </b>
              <span className="muted">{duration(run.startedAt, run.endedAt)}</span>
              <StateTag state={run.status} />
              <ChevronRight size={16} />
            </a>
          ))}
        </div>
      ) : (
        <div className="empty">
          <ClipboardList size={28} />
          <p>
            {data.history.length ? '没有符合条件的记录' : '暂无记录，可前往签到或音乐人管理核验。'}
          </p>
        </div>
      )}
    </section>
  );
}
