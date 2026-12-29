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
  accountMeta,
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
  const [profile, setProfile] = useState<Profile>(
    data.schedule.enabled ? data.schedule.profile : 'signin',
  );
  const [pending, setPending] = useState<'check' | 'run' | null>(null);
  const [issue, setIssue] = useState('');
  const { latest } = data;
  const running = latest?.status === 'running';
  const today = data.history.find((item) => item.id === data.executed);
  const missing = requirements(data, profile);
  const blocked = Boolean(pending || running || missing);
  async function start(mode: 'check' | 'run') {
    if (blocked) return;
    setIssue('');
    setPending(mode);
    try {
      await api.run(profile, mode);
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
            ? '本次范围：' + profiles[latest.profile].label
            : today
              ? '上次执行于 ' + localTime(today.startedAt) + ' · ' + profiles[today.profile].label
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
                    setProfile(key as Profile);
                  }}
                />
                {item.label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="hint">{profiles[profile].hint}</p>
        {missing && !running && (
          <Notice>
            {missing}{' '}
            {(profile !== 'full' || data.supportsPlayback) && <a href="#accounts">前往绑定 →</a>}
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
          {profile === 'full' ? '完整总控的后台播放需单独停止。' : ''}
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
                  #{latest.id} ·{' '}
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
          <span className="muted">{count} / 3 已绑定</span>
        </div>
        {accountMeta.map((slot) => {
          const entry = accounts.find((item) => item.id === slot.id);
          return (
            <div className="slot-row" key={slot.id}>
              <span className={'avatar ' + slot.id}>{slot.symbol}</span>
              <div>
                <b>{slot.title}</b>
                <small>
                  {entry?.bound
                    ? entry.nickname || '尾号 ' + entry.suffix
                    : slot.required
                      ? '签到必需'
                      : '完整总控使用'}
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
