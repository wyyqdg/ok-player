import { useState } from 'react';
import {
  CalendarClock,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  LoaderCircle,
  Play,
  ScanLine,
  ShieldCheck,
} from 'lucide-react';
import { api, failure } from '../api';
import { AccountPicker } from '../components/AccountPicker';
import { Dialog, Notice, StateTag } from '../components/Frame';
import { StopButton } from '../components/RunActions';
import { localTime } from '../display';
import {
  defaultAccount,
  profiles,
  requirements,
  symbolFor,
  type PanelProps,
  type Profile,
} from '../types';

const scopes: Profile[] = ['signin', 'rewards', 'basic'];
const isScope = (profile: Profile) => scopes.includes(profile);

export function Signin({ data, refresh }: PanelProps) {
  const initialAccount = defaultAccount(data);
  const initialPlan = data.schedules.find(
    (plan) => plan.accountId === initialAccount && plan.enabled && isScope(plan.profile),
  );
  const [profile, setProfile] = useState<Profile>(
    initialPlan && isScope(initialPlan.profile) ? initialPlan.profile : 'signin',
  );
  const [ids, setIds] = useState(initialAccount ? [initialAccount] : []);
  const [accountsRevision, setAccountsRevision] = useState(data.accountsRevision);
  const [pending, setPending] = useState<'check' | 'run' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [issue, setIssue] = useState('');
  const [submitted, setSubmitted] = useState(0);
  const latest = data.latest;
  const running = latest?.status === 'running';
  const stale = accountsRevision !== data.accountsRevision;
  const missing = requirements(data, profile, ids, []);
  const blocked = Boolean(pending || running || missing || stale);
  const recent = data.history.filter((run) => isScope(run.profile)).slice(0, 4);

  async function start(mode: 'check' | 'run') {
    if (blocked) return;
    setConfirm(false);
    setIssue('');
    setSubmitted(0);
    setPending(mode);
    try {
      const result = await api.run(profile, mode, ids, [], data.accountsRevision);
      setSubmitted(result.id);
      await refresh();
    } catch (reason) {
      setIssue(failure(reason).message);
      await refresh();
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="signin-grid">
      <section className="card pad stack signin-runner">
        <div>
          <span className="eyebrow">多账号签到</span>
          <h2>{running ? '总控正在运行' : '签到与奖励'}</h2>
          <p className="muted">
            可选择任意多个账号，按勾选顺序依次执行。每个账号单独记录结果，不会启动播放或改变定时计划。
          </p>
        </div>
        <fieldset disabled={Boolean(pending || running)}>
          <legend>执行范围</legend>
          <div className="profile-select">
            {scopes.map((key) => (
              <label key={key} className={profile === key ? 'chosen' : ''}>
                <input
                  type="radio"
                  name="signin-profile"
                  value={key}
                  checked={profile === key}
                  onChange={() => {
                    setIssue('');
                    setProfile(key);
                  }}
                />
                {profiles[key].label}
              </label>
            ))}
          </div>
        </fieldset>
        <p className="hint">{profiles[profile].hint}</p>
        <AccountPicker
          data={data}
          ids={ids}
          onChange={(value) => {
            setIssue('');
            setIds(value);
          }}
          disabled={Boolean(pending || running)}
          single={false}
          label="签到账号"
          name="signin-account"
        />
        {ids.length > 1 && <p className="hint">执行顺序：{ids.map(symbolFor).join(' → ')}</p>}
        {stale && !running && (
          <Notice>
            账号列表已变化，请核对当前选择。
            <button
              className="link-button"
              onClick={() => {
                setIssue('');
                setAccountsRevision(data.accountsRevision);
                setIds(initialAccount ? [initialAccount] : []);
              }}
            >
              重置并重新选择
            </button>
          </Notice>
        )}
        {missing && !stale && !running && (
          <Notice>
            {missing} <a href="#accounts">管理账号</a>
          </Notice>
        )}
        {running && latest && (
          <Notice>
            当前批次 #{latest.id} · {symbolFor(latest.accountId)} ·{' '}
            {profiles[latest.profile]?.label ?? latest.profile}
            {latest.message ? ' · ' + latest.message : ''}。
            <a href={'#runs/' + latest.id}>查看进度</a>
          </Notice>
        )}
        {issue && <Notice kind="error">{issue}</Notice>}
        {submitted > 0 && (
          <Notice kind="success">
            批次已提交，每个账号会分别执行。
            <a href={'#runs/' + submitted}>查看运行记录</a>
          </Notice>
        )}
        <div className="actions">
          {running ? (
            <>
              <StopButton runId={latest?.id} refresh={refresh} />
              <a className="button" href={'#runs/' + latest?.id}>
                查看进度
                <ChevronRight size={16} />
              </a>
            </>
          ) : (
            <>
              <button
                className="button primary"
                disabled={blocked}
                onClick={() => setConfirm(true)}
              >
                {pending === 'run' ? (
                  <LoaderCircle className="spin" size={17} />
                ) : (
                  <Play size={16} fill="currentColor" />
                )}
                {profile === 'rewards' ? '签到并领奖' : '立即签到'}
              </button>
              <button className="button" disabled={blocked} onClick={() => void start('check')}>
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
        <p className="hint fine">只读核验不会发送签到、领取奖励或调用播放接口。</p>
      </section>

      <div className="stack">
        <section className="card pad stack">
          <h2 className="row">
            <ShieldCheck size={19} />
            这个范围会执行什么
          </h2>
          <div className="steps">
            <div>
              <b>普通签到</b>
              <p>每日签到、VIP 任务、云贝签到和成长值任务。只选普通签到时不会调用音乐人接口。</p>
            </div>
            <div>
              <b>音乐人签到</b>
              <p>仅“仅签到”和“签到与领奖”包含音乐人签到；批量音乐人任务在音乐人管理单独执行。</p>
            </div>
            <div>
              <b>奖励核验</b>
              <p>“签到与领奖”会读取任务状态并领取符合条件的音乐人和云贝奖励，需要等待回执确认。</p>
            </div>
          </div>
          <p className="hint">
            想每天自动执行，请前往<a href="#schedule">定时任务</a>；音乐人计划在
            <a href="#musicians">音乐人管理</a>单独设置。
          </p>
        </section>

        <section className="card pad stack">
          <div className="row between">
            <h2 className="row">
              <Clock3 size={19} />
              最近签到
            </h2>
            <a className="more row" href="#runs">
              全部
              <ChevronRight size={15} />
            </a>
          </div>
          {recent.length ? (
            recent.map((run) => (
              <a className="record-line row between" href={'#runs/' + run.id} key={run.id}>
                <span>
                  <b>#{run.id}</b> · {symbolFor(run.accountId)}
                  <br />
                  <small className="muted">
                    {profiles[run.profile]?.label ?? run.profile} · {localTime(run.startedAt)}
                  </small>
                </span>
                <StateTag state={run.status} />
              </a>
            ))
          ) : (
            <div className="empty compact">
              <ClipboardCheck size={26} />
              <p>还没有签到记录</p>
              <small>先做一次只读核验，确认账号和接口状态。</small>
            </div>
          )}
          <a className="button" href="#schedule">
            <CalendarClock size={16} />
            设置每日定时
          </a>
        </section>
      </div>

      {confirm && (
        <Dialog title="确认执行签到任务" close={() => setConfirm(false)}>
          <p>
            执行范围：{profiles[profile].label}
            <br />
            账号：{ids.map(symbolFor).join('、')}
          </p>
          <p className="muted">
            将按顺序处理每个账号，可能提交签到并领取符合条件的奖励。不会启动播放，也不会修改定时计划。
          </p>
          <div className="actions end">
            <button className="button" onClick={() => setConfirm(false)}>
              取消
            </button>
            <button className="button primary" disabled={blocked} onClick={() => void start('run')}>
              确认执行
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
