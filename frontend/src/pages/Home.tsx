import { useState } from 'react';
import {
  ArrowRight,
  ChevronRight,
  ClipboardCheck,
  History,
  LoaderCircle,
  Play,
  ScanLine,
  UsersRound,
} from 'lucide-react';
import { api, failure } from '../api';
import {
  defaultAccount,
  defaultPair,
  playback,
  symbolFor,
  profiles,
  requirements,
  stateLabels,
  type PanelProps,
  type Profile,
} from '../types';
import { Notice, StageList, StateTag } from '../components/Frame';
import { localTime } from '../display';
import { StopButton, Workers } from '../components/RunActions';
import { ScheduleForm } from './Schedule';
import { AccountPicker, PairPicker } from '../components/AccountPicker';

function Waveform() {
  const heights = [
    8, 14, 10, 18, 26, 12, 24, 40, 18, 30, 60, 82, 52, 20, 41, 26, 16, 50, 72, 108, 84, 44, 24, 38,
    28, 20, 12, 26, 40, 30, 16, 10, 6,
  ];
  return (
    <svg className="wave" viewBox="0 0 264 116" fill="currentColor" aria-hidden="true">
      {heights.map((height, index) => (
        <rect key={index} x={index * 8} y={(116 - height) / 2} width="4" height={height} rx="2" />
      ))}
    </svg>
  );
}
function RunCard({ data, refresh }: PanelProps) {
  const initialId = defaultAccount(data);
  const initialPlan = data.schedules.find((plan) => plan.accountId === initialId && plan.enabled);
  const [profile, setProfile] = useState<Profile>(initialPlan?.profile ?? 'signin');
  const [ids, setIds] = useState([initialId]);
  const [accountsRevision, setAccountsRevision] = useState(data.accountsRevision);
  const [pair, setPair] = useState<string[]>(initialPlan?.pair ?? []);
  const [pending, setPending] = useState<'check' | 'run' | null>(null);
  const [issue, setIssue] = useState('');
  const { latest } = data;
  const running = latest?.status === 'running';
  const today = data.history.find((item) => item.id === data.executed);
  const missing = requirements(data, profile, ids, pair);
  const stale = accountsRevision !== data.accountsRevision;
  const blocked = Boolean(pending || running || missing || stale);
  async function start(mode: 'check' | 'run') {
    if (blocked) return;
    setIssue('');
    setPending(mode);
    try {
      await api.run(profile, mode, ids, pair, accountsRevision);
      await refresh();
    } catch (reason) {
      setIssue(failure(reason).message);
      await refresh();
    } finally {
      setPending(null);
    }
  }
  return (
    <section className="hero card">
      <div className="hero-top">
        <Waveform />
        <div className="hero-day">{data.day} &nbsp; / &nbsp; 每日总控</div>
        <h2>
          {running
            ? latest.mode === 'check'
              ? '只读核验中'
              : '正在执行总控'
            : today
              ? '今日运行 · ' + stateLabels[today.status]
              : '今日尚未运行'}
        </h2>
        <p>
          {running
            ? symbolFor(latest.accountId) +
              ' · ' +
              profiles[latest.profile].label +
              (data.queued.length ? ' · 另有 ' + data.queued.length + ' 个账号排队' : '')
            : today
              ? symbolFor(today.accountId) +
                ' · ' +
                localTime(today.startedAt) +
                ' · ' +
                profiles[today.profile].label
              : '先核验账号，再执行所选任务。'}
        </p>
      </div>
      <div className="pad stack">
        <fieldset disabled={!!pending || running}>
          <legend>手动执行范围</legend>
          <div className="profile-select">
            {Object.entries(profiles).map(([key, item]) => (
              <label key={key} className={profile === key ? 'chosen' : ''}>
                <input
                  type="radio"
                  name="manual-profile"
                  value={key}
                  checked={profile === key}
                  onChange={() => {
                    setIssue('');
                    const next = key as Profile;
                    const primary = ids[0] ?? defaultAccount(data);
                    if (playback(next)) setIds([primary]);
                    setPair(defaultPair(data, next, primary));
                    setProfile(next);
                  }}
                />
                {item.label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="hint">{profiles[profile].hint}</p>
        <AccountPicker
          data={data}
          ids={ids}
          single={playback(profile)}
          disabled={!!pending || running}
          onChange={(value) => {
            setIssue('');
            setIds(value);
            setPair(defaultPair(data, profile, value[0]));
          }}
        />
        <PairPicker
          data={data}
          accountId={ids[0]}
          profile={profile}
          pair={pair}
          onChange={setPair}
          disabled={!!pending || running}
        />
        {ids.length > 1 && (
          <p className="hint">
            按勾选顺序依次执行：{ids.map(symbolFor).join(' → ')}。每个账号单独记录结果。
          </p>
        )}
        {stale && !running && (
          <Notice>
            账号列表已变更，请核对当前选择。{' '}
            <button
              className="link-button"
              onClick={() => {
                setIssue('');
                setAccountsRevision(data.accountsRevision);
                setIds([initialId]);
                setPair(defaultPair(data, profile, initialId));
              }}
            >
              重置并重新选择
            </button>
          </Notice>
        )}
        {missing && !running && !stale && (
          <Notice>
            {missing}{' '}
            {(!playback(profile) || data.supportsPlayback) && <a href="#accounts">管理账号 →</a>}
          </Notice>
        )}
        {issue && <Notice kind="error">{issue}</Notice>}
        <div className="actions">
          {running ? (
            <>
              <StopButton runId={latest.id} refresh={refresh} />
              <a className="button" href={'#runs/' + latest.id}>
                查看进度
                <ChevronRight size={16} />
              </a>
            </>
          ) : (
            <>
              <button className="button primary" disabled={blocked} onClick={() => start('run')}>
                {pending === 'run' ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <Play size={16} fill="currentColor" />
                )}
                {profile === 'signin'
                  ? '立即签到'
                  : profile === 'rewards'
                    ? '签到并领奖'
                    : profile === 'together'
                      ? '启动一起听'
                      : '运行完整总控'}
              </button>
              <button className="button" disabled={blocked} onClick={() => start('check')}>
                {pending === 'check' ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <ScanLine size={17} />
                )}
                只读核验
              </button>
            </>
          )}
        </div>
        <p className="hint fine">
          只读核验不会签到、领奖或启动播放。
          {playback(profile) ? '后台播放需单独停止，更换组合前先停止现有播放。' : ''}
        </p>
      </div>
    </section>
  );
}
export function Home(props: PanelProps) {
  const { data } = props;
  const { latest, accounts } = data;
  const count = accounts.filter((account) => account.bound).length;
  return (
    <div className="home-grid">
      <RunCard {...props} />
      <ScheduleForm {...props} />
      <div className="stack">
        <Workers {...props} />
        <section className="card pad stack">
          <div className="row between">
            <h2 className="row">
              <History size={20} />
              最近运行
            </h2>
            <a className="row more" href="#runs">
              全部记录
              <ArrowRight size={15} />
            </a>
          </div>
          {latest ? (
            <>
              <a className="record-line row between" href={'#runs/' + latest.id}>
                <span>
                  #{latest.id} · {symbolFor(latest.accountId)} ·{' '}
                  {latest.mode === 'check' ? '只读核验' : profiles[latest.profile].label} ·{' '}
                  {localTime(latest.startedAt)}
                </span>
                <StateTag state={latest.status} />
              </a>
              <p className="hint">{latest.message}</p>
              <StageList stages={latest.stages} />
            </>
          ) : (
            <div className="empty">
              <ClipboardCheck size={30} />
              <p>还没有运行记录</p>
              <small>首次执行后，这里会显示每个步骤的结果。</small>
            </div>
          )}
        </section>
      </div>
      <section className="card pad stack account-summary">
        <div className="row between">
          <h2 className="row">
            <UsersRound size={19} />
            账号状态
          </h2>
          <span className="muted">已绑定 {count} 个账号</span>
        </div>
        {accounts.map((entry) => {
          const plan = data.schedules.find((item) => item.accountId === entry.id);
          return (
            <div className="slot-row" key={entry.id}>
              <span className={'avatar ' + entry.id}>{symbolFor(entry.id)}</span>
              <div>
                <b>{entry.remark || entry.nickname || '网易云账号'}</b>
                <small>
                  {plan?.enabled ? plan.time + ' · ' + profiles[plan.profile].label : '未启用定时'}
                </small>
              </div>
              <span className={entry?.needsCheck ? 'warning' : entry?.bound ? 'healthy' : 'muted'}>
                {entry?.needsCheck ? '需核验' : entry?.bound ? '已绑定' : '未绑定'}
              </span>
            </div>
          );
        })}
        <a className="button" href="#accounts">
          管理账号
          <ArrowRight size={16} />
        </a>
      </section>
    </div>
  );
}
