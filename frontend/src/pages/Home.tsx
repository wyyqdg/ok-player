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
  switchable,
  symbolFor,
  profiles,
  requirements,
  stateLabels,
  type PanelProps,
  type Profile,
} from '../types';
import { Dialog, Notice, StageList, StateTag } from '../components/Frame';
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
  const [confirm, setConfirm] = useState<{ instance: string; previous: string[] } | null>(null);
  const [issue, setIssue] = useState('');
  const { latest } = data;
  const running = latest?.status === 'running';
  const today = data.history.find((item) => item.id === data.executed);
  const missing = requirements(data, profile, ids, pair);
  const stale = accountsRevision !== data.accountsRevision;
  const blocked = Boolean(pending || running || missing || stale);
  const target = profile === 'solo' ? ids : pair;
  const active = data.workers.filter((worker) => worker.running);
  const kind = profile === 'solo' ? 'a3' : 'together';
  const current = switchable(profile) ? active.find((worker) => worker.kind === kind) : undefined;
  const replacement =
    current?.slots && current.slots.join() !== target.join() ? current : undefined;
  const conflict =
    switchable(profile) &&
    active.some(
      (worker) => worker.kind !== kind && worker.slots?.some((id) => target.includes(id)),
    );
  const runIssue = conflict
    ? '所选账号正在另一种模式播放，请先停止对应任务或换一个账号。'
    : replacement && !replacement.instance
      ? '旧版播放进程须先手动停止，再切换账号。'
      : '';
  async function start(mode: 'check' | 'run', instance?: string) {
    if (blocked) return;
    if (mode === 'run') {
      if (runIssue) return;
      if (instance && instance !== replacement?.instance) {
        setConfirm(null);
        setIssue('后台播放已变化，请核对后重新选择。');
        return;
      }
      if (!instance && replacement?.instance && replacement.slots) {
        setConfirm({ instance: replacement.instance, previous: replacement.slots });
        return;
      }
    }
    setConfirm(null);
    setIssue('');
    setPending(mode);
    try {
      await api.run(profile, mode, ids, pair, accountsRevision, instance);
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
                    const playing = data.workers.find(
                      (worker) =>
                        worker.running && worker.kind === (next === 'solo' ? 'a3' : 'together'),
                    )?.slots;
                    if (switchable(next) && playing?.length) {
                      setIds([playing[0]]);
                      setPair(next === 'solo' ? [] : playing);
                      setProfile(next);
                      return;
                    }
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
            if (profile === 'together')
              setPair([value[0], pair[1] === value[0] ? pair[0] : pair[1]]);
            else if (profile === 'full') setPair(pair.map((id) => (id === value[0] ? ids[0] : id)));
            else setPair([]);
          }}
        />
        <PairPicker
          data={data}
          accountId={ids[0]}
          profile={profile}
          pair={pair}
          onChange={setPair}
          onSwap={
            profile === 'together'
              ? () => {
                  setIds([pair[1]]);
                  setPair([pair[1], pair[0]]);
                  setIssue('');
                }
              : undefined
          }
          disabled={!!pending || running}
        />
        {playback(profile) && !missing && !stale && (
          <p className="hint">
            {profile !== 'together' && '独立播放：' + symbolFor(ids[0])}
            {profile === 'full' && ' · '}
            {profile !== 'solo' && '房主：' + symbolFor(pair[0]) + ' · 成员：' + symbolFor(pair[1])}
          </p>
        )}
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
        {runIssue && !missing && !running && <Notice>{runIssue}</Notice>}
        {confirm && (
          <Dialog title="确认切换播放账号？" close={() => setConfirm(null)}>
            <p>
              {profiles[profile].label}：{confirm.previous.map(symbolFor).join(' / ')} →{' '}
              {target.map(symbolFor).join(' / ')}
            </p>
            <p className="muted">
              先核验新账号，再停止原播放。新任务启动失败时不会自动恢复原任务。另一种播放模式和定时计划不变。
            </p>
            {confirm.instance !== replacement?.instance || stale ? (
              <Notice>账号或播放状态已变化，请取消后重新核对。</Notice>
            ) : null}
            <div className="actions end">
              <button className="button" onClick={() => setConfirm(null)}>
                取消
              </button>
              <button
                className="button primary"
                disabled={blocked || !!runIssue || confirm.instance !== replacement?.instance}
                onClick={() => start('run', confirm.instance)}
              >
                确认切换
              </button>
            </div>
          </Dialog>
        )}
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
              <button
                className="button primary"
                disabled={blocked || !!runIssue}
                onClick={() => start('run')}
              >
                {pending === 'run' ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <Play size={16} fill="currentColor" />
                )}
                {replacement
                  ? '切换播放账号'
                  : profile === 'solo'
                    ? '启动独立播放'
                    : profile === 'signin'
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
          {profile === 'full'
            ? '更换完整组合前先停止原播放，或分别使用独立播放和仅一起听切换。'
            : switchable(profile)
              ? '后台播放持续运行，换号前会要求确认。'
              : ''}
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
