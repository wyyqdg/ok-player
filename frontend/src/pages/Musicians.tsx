import { useState, type FormEvent } from 'react';
import { ArrowRight, MicVocal, Music2, RefreshCw } from 'lucide-react';
import { api, failure } from '../api';
import { AccountPicker } from '../components/AccountPicker';
import { AccountTasks } from '../components/AccountTasks';
import { Dialog, Notice } from '../components/Frame';
import { SectionTabs } from '../components/Tabs';
import { artistFeedback, localTime } from '../display';
import { accountLabel, symbolFor, type PanelProps, type Schedule, type TaskGroup } from '../types';

type MusicianView = 'list' | 'tasks' | 'rewards' | 'works';
const views = [
  { key: 'list', label: '音乐人列表' },
  { key: 'tasks', label: '任务' },
  { key: 'rewards', label: '云豆奖励' },
  { key: 'works', label: '作品' },
];

function MusicianSchedule({ plan, data, refresh }: PanelProps & { plan: Schedule }) {
  const [edit, setEdit] = useState<{
    enabled: boolean;
    time: string;
    revision: number;
    accountsRevision: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const draft = edit ?? {
    enabled: plan.enabled,
    time: plan.time,
    revision: plan.revision,
    accountsRevision: data.accountsRevision,
  };
  const changed = draft.enabled !== plan.enabled || draft.time !== plan.time;
  const conflict =
    draft.revision !== plan.revision || draft.accountsRevision !== data.accountsRevision;

  function update(change: Partial<Pick<Schedule, 'enabled' | 'time'>>) {
    setIssue('');
    setEdit({ ...draft, ...change });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft.time || busy || !changed || conflict) return;
    setBusy(true);
    setIssue('');
    try {
      await api.saveSchedule({
        ...draft,
        accountId: plan.accountId,
        profile: 'musician',
        pair: [],
      });
      await refresh();
      setEdit(null);
    } catch (error) {
      const problem = failure(error);
      setIssue(problem.message);
      if (problem.status === 409) await refresh();
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="task-entry stack"
      onSubmit={save}
      aria-label={symbolFor(plan.accountId) + ' 音乐人定时'}
    >
      <fieldset disabled={busy || conflict} className="row actions">
        <legend>音乐人定时 · 北京时间</legend>
        <label className="row">
          <input
            type="checkbox"
            checked={draft.enabled}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
          每日运行
        </label>
        <input
          type="time"
          aria-label="音乐人定时时间"
          value={draft.time}
          required
          onChange={(event) => update({ time: event.target.value })}
        />
        <button className="button small" disabled={!changed}>
          保存音乐人计划
        </button>
      </fieldset>
      {conflict && !busy && (
        <Notice>
          账号或定时计划已变化，旧草稿不会保存。
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setEdit(null);
              setIssue('');
            }}
          >
            使用最新音乐人计划
          </button>
        </Notice>
      )}
      {issue && <Notice kind="error">{issue}</Notice>}
      <small className="muted">
        {plan.enabled ? '下次运行：' + localTime(plan.nextAt) : '音乐人计划未启用'}
      </small>
    </form>
  );
}

function AccountHeading({
  entry,
  lookup,
}: {
  entry: PanelProps['data']['accounts'][number];
  lookup: PanelProps;
}) {
  const [checking, setChecking] = useState(false);
  const [candidate, setCandidate] = useState<string | null>(null);
  const [error, setError] = useState('');
  const unavailable =
    lookup.data.latest?.status === 'running' ||
    lookup.data.workers.some((worker) => worker.running && worker.slots?.includes(entry.id));
  async function update(artist?: string) {
    if (checking || unavailable) return;
    setChecking(true);
    setError('');
    try {
      await api.verify(entry.id, lookup.data.accountsRevision, artist);
      if (artist) setCandidate(null);
    } catch (reason) {
      setError(failure(reason).message);
    } finally {
      await lookup.refresh();
      setChecking(false);
    }
  }
  const counts = entry.artistCounts;
  const totals = [
    counts?.musicSize != null && '歌曲 ' + counts.musicSize,
    counts?.albumSize != null && '专辑 ' + counts.albumSize,
    counts?.mvSize != null && 'MV ' + counts.mvSize,
  ]
    .filter(Boolean)
    .join(' · ');
  const feedback = artistFeedback(entry);
  return (
    <div className="artist-summary">
      <h2>{accountLabel(entry)}</h2>
      <div role="status">
        {entry.artistId && (
          <p>
            {entry.artistStatus === 'cached' ? '上次关联 · ' : '平台关联歌手 · '}
            <a
              href={'https://music.163.com/#/artist?id=' + entry.artistId}
              target="_blank"
              rel="noreferrer"
            >
              {entry.artistName || '歌手 ' + entry.artistId}
            </a>
          </p>
        )}
        {totals && <p className="hint">{totals}</p>}
        {feedback && <p className="hint">{feedback}</p>}
        {!feedback && !entry.artistId && <p className="hint">尚未查询关联歌手，请刷新资料。</p>}
        {entry.artistSource && (
          <p className="hint">
            {entry.artistStatus === 'cached' ? '上次来源' : '资料来源'} ·{' '}
            <code>{entry.artistSource}</code>
          </p>
        )}
      </div>
      <div className="actions">
        <button className="link-button" disabled={checking || unavailable} onClick={() => update()}>
          <RefreshCw size={15} className={checking ? 'spin' : ''} />
          {checking ? '正在核验…' : '刷新音乐人资料'}
        </button>
        <button
          type="button"
          className="link-button"
          aria-expanded={candidate !== null}
          disabled={checking || unavailable}
          onClick={() => {
            setCandidate(candidate === null ? '' : null);
            setError('');
          }}
        >
          {candidate === null ? '用歌手主页核对' : '收起核对'}
        </button>
      </div>
      {candidate !== null && (
        <form
          className="artist-check"
          aria-label={symbolFor(entry.id) + ' 歌手归属核对'}
          onSubmit={(event) => {
            event.preventDefault();
            if (candidate.trim()) void update(candidate.trim());
          }}
        >
          <label className="field">
            歌手主页链接或歌手 ID
            <input
              type="text"
              maxLength={300}
              placeholder="请勿填写用户 UID"
              autoComplete="off"
              required
              disabled={checking || unavailable}
              value={candidate}
              onChange={(event) => setCandidate(event.target.value)}
            />
          </label>
          <p className="hint">
            仅在网易云返回的主页归属与此账号一致时更新。不会改动任务或播放计划。
          </p>
          <button
            type="submit"
            className="button small"
            disabled={checking || unavailable || !candidate.trim()}
          >
            核对归属
          </button>
        </form>
      )}
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

export function Musicians(props: PanelProps) {
  const { data, refresh } = props;
  const [view, setView] = useState<MusicianView>('list');
  const [ids, setIds] = useState<string[]>([]);
  const [revision, setRevision] = useState(data.accountsRevision);
  const [task, setTask] = useState<{ id: string; group: TaskGroup; revision: string } | null>(null);
  const inspect = (id: string, group: TaskGroup) =>
    setTask({ id, group, revision: data.accountsRevision });
  const [runId, setRunId] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const accounts = data.accounts.filter((entry) => entry.bound);
  const blocked = busy || data.latest?.status === 'running';
  const stale = ids.length > 0 && revision !== data.accountsRevision;
  const unavailable = blocked || stale || !ids.length;

  async function submit(mode: 'run' | 'check') {
    if (unavailable) return;
    setConfirm(false);
    setBusy(true);
    setIssue('');
    setRunId(0);
    try {
      const result = await api.run('musician', mode, ids, [], revision);
      setRunId(result.id);
      await refresh();
    } catch (error) {
      setIssue(failure(error).message);
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card pad stack">
        <div className="row between wrap">
          <div>
            <span className="eyebrow">独立于播放</span>
            <h2 className="row">
              <MicVocal size={21} />
              音乐人管理
            </h2>
          </div>
          <a className="button small" href="#playback">
            去播放管理
            <ArrowRight size={15} />
          </a>
        </div>
        <p className="muted">
          做任务的音乐人账号与播放账号完全独立。这里可以选择一个或多个音乐人执行签到、周期任务和奖励核验，不会启动播放。
        </p>
        <SectionTabs
          label="音乐人管理视图"
          value={view}
          items={views}
          onChange={(value) => setView(value as MusicianView)}
        />
      </section>

      {!accounts.length && (
        <Notice>
          请先在<a href="#accounts">账号管理</a>绑定自己的音乐人账号。
        </Notice>
      )}

      {view === 'list' && accounts.length > 0 && (
        <div className="accounts-grid">
          {accounts.map((entry) => {
            const plan = data.musicianSchedules?.find((item) => item.accountId === entry.id);
            return (
              <section className="card pad stack" key={entry.id}>
                <AccountHeading key={data.accountsRevision} entry={entry} lookup={props} />
                <div className="actions">
                  <button
                    className="button small"
                    disabled={blocked}
                    onClick={() => inspect(entry.id, 'musician')}
                  >
                    查看音乐人任务
                  </button>
                  {entry.artistId && (
                    <a className="button small" href={'#playback/' + entry.artistId}>
                      查看作品
                    </a>
                  )}
                </div>
                {plan && <MusicianSchedule {...props} plan={plan} />}
              </section>
            );
          })}
        </div>
      )}

      {view === 'tasks' && (
        <>
          <section className="card pad stack">
            <h2>批量执行音乐人任务</h2>
            <p className="muted">
              勾选一个或多个账号后先只读核验；确认执行时会签到并领取符合条件的奖励。播放账号和听众不需要在这里选择。
            </p>
            <AccountPicker
              data={data}
              ids={ids}
              onChange={(value) => {
                setIds(value);
                setRevision(data.accountsRevision);
                setIssue('');
              }}
              disabled={blocked || confirm || stale}
              single={false}
              label="音乐人任务账号"
              name="musician-account"
            />
            {ids.length > 1 && <p className="hint">执行顺序：{ids.map(symbolFor).join(' → ')}</p>}
            {stale && (
              <Notice>
                账号列表已变化，请重新选择本批音乐人账号。
                <button
                  className="link-button"
                  onClick={() => {
                    setIds([]);
                    setRevision(data.accountsRevision);
                    setConfirm(false);
                    setIssue('');
                  }}
                >
                  清空并重新选择
                </button>
              </Notice>
            )}
            <div className="actions">
              <button
                className="button primary"
                disabled={unavailable}
                onClick={() => setConfirm(true)}
              >
                执行音乐人任务
              </button>
              <button
                className="button"
                disabled={unavailable}
                onClick={() => void submit('check')}
              >
                <RefreshCw size={16} />
                只读核验
              </button>
            </div>
            {issue && <Notice kind="error">{issue}</Notice>}
            {runId > 0 && (
              <Notice kind="success">
                批次已提交，<a href={'#runs/' + runId}>查看运行记录</a>。每个账号分别记录结果。
              </Notice>
            )}
          </section>
          <div className="accounts-grid">
            {accounts.map((entry) => (
              <section className="card pad stack" key={entry.id}>
                <AccountHeading key={data.accountsRevision} entry={entry} lookup={props} />
                <button
                  className="button small"
                  disabled={blocked}
                  onClick={() => inspect(entry.id, 'musician')}
                >
                  查看任务清单
                </button>
              </section>
            ))}
          </div>
        </>
      )}

      {view === 'rewards' && (
        <>
          <section className="card pad stack">
            <h2>云豆奖励与云贝任务</h2>
            <p className="muted">
              音乐人周期和阶段任务与云贝任务分开核验。打开清单只查询，有符合条件的奖励时，可单独确认“只领云豆”或“只领云贝”，不会顺带签到。
            </p>
            <div className="actions">
              <a className="button" href="#signin">
                去签到管理领奖
              </a>
              <button className="button" onClick={() => setView('tasks')}>
                执行音乐人任务
              </button>
            </div>
          </section>
          <div className="accounts-grid">
            {accounts.map((entry) => (
              <section className="card pad stack" key={entry.id}>
                <AccountHeading key={data.accountsRevision} entry={entry} lookup={props} />
                <div className="actions">
                  <button className="button small" onClick={() => inspect(entry.id, 'yunbei')}>
                    查看云贝任务
                  </button>
                  <button className="button small" onClick={() => inspect(entry.id, 'musician')}>
                    查看奖励任务
                  </button>
                </div>
              </section>
            ))}
          </div>
        </>
      )}

      {view === 'works' && (
        <>
          <section className="card pad stack">
            <h2 className="row">
              <Music2 size={20} />
              音乐人作品
            </h2>
            <p className="muted">
              作品入口只读取平台公开资料。播放时在播放管理里另选歌手、歌曲和听众，不需要与任务账号绑定。
            </p>
          </section>
          <div className="accounts-grid">
            {accounts.map((entry) => (
              <section className="card pad stack" key={entry.id}>
                <AccountHeading key={data.accountsRevision} entry={entry} lookup={props} />
                {entry.artistId ? (
                  <a className="button" href={'#playback/' + entry.artistId}>
                    打开歌手作品
                    <ArrowRight size={16} />
                  </a>
                ) : (
                  <a className="button" href="#playback">
                    按名字或歌手 ID 搜索
                  </a>
                )}
              </section>
            ))}
          </div>
        </>
      )}

      {task && task.revision === data.accountsRevision && (
        <AccountTasks
          {...props}
          key={task.id + task.group}
          id={task.id}
          initialGroup={task.group}
          close={() => setTask(null)}
        />
      )}
      {confirm && (
        <Dialog title="确认执行音乐人任务" close={() => setConfirm(false)}>
          <p>
            执行账号：{ids.map(symbolFor).join('、')}。将提交签到并领取符合条件的奖励，不播放歌曲。
          </p>
          <div className="actions">
            <button
              className="button primary"
              disabled={unavailable}
              onClick={() => void submit('run')}
            >
              确认执行
            </button>
            <button className="button" onClick={() => setConfirm(false)}>
              取消
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
