import { useState, type FormEvent } from 'react';
import { CalendarClock, Check, Clock3, LoaderCircle } from 'lucide-react';
import { api, failure } from '../api';
import {
  profiles,
  requirements,
  playback,
  switchable,
  defaultAccount,
  defaultPair,
  accountLabel,
  sortAccounts,
  symbolFor,
  type PanelProps,
  type Profile,
  type Schedule,
} from '../types';
import { PairPicker } from '../components/AccountPicker';
import { Notice, StateTag } from '../components/Frame';
import { fullTime, localTime } from '../display';

type Draft = Pick<
  Schedule,
  'time' | 'profile' | 'enabled' | 'revision' | 'pair' | 'autoSwitch' | 'target'
> & {
  accountsRevision: string;
};
export function ScheduleForm({ data, refresh }: PanelProps) {
  const [queueMode, setQueueMode] = useState(false);
  const enabledIds = new Set(
    data.schedules.filter((plan) => plan.enabled).map((plan) => plan.accountId),
  );
  const accounts = sortAccounts(
    data.accounts.filter((entry) => entry.bound || enabledIds.has(entry.id)),
  );
  const initialAccount = defaultAccount(data) || accounts[0]?.id || '';
  const [accountId, setAccountId] = useState(initialAccount);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const schedule = (queueMode ? (data.queueSchedules ?? []) : data.schedules).find(
    (plan) => plan.accountId === accountId,
  );
  if (!accounts.length)
    return (
      <section className="card pad stack">
        <Notice>请先添加至少一个账号，再设置签到或播放计划。</Notice>
        <a className="button primary" href="#accounts">
          添加账号
        </a>
      </section>
    );
  if (!schedule || !accounts.some((entry) => entry.id === accountId))
    return (
      <section className="card pad stack">
        <Notice>所选账号已移除，请重新选择。</Notice>
        <button
          className="button"
          onClick={() => {
            reset();
            setAccountId(initialAccount);
          }}
        >
          返回定时设置
        </button>
      </section>
    );
  const { time, profile, enabled, revision, pair, autoSwitch = false, target } = draft ?? schedule;
  const accountsRevision = draft?.accountsRevision ?? data.accountsRevision;
  const conflict =
    !saving && (revision !== schedule.revision || accountsRevision !== data.accountsRevision);
  const changed =
    enabled !== schedule.enabled ||
    autoSwitch !== Boolean(schedule.autoSwitch) ||
    profile !== schedule.profile ||
    time !== schedule.time ||
    target?.artistId !== schedule.target?.artistId ||
    pair.join() !== schedule.pair.join();
  const artistRequired = profile === 'full' || profile === 'together';
  const missing =
    (enabled || pair.includes('') ? requirements(data, profile, [accountId], pair) : '') ||
    (enabled &&
    artistRequired &&
    (!Number.isSafeInteger(target?.artistId) || (target?.artistId ?? 0) <= 0)
      ? '请明确选择一起听的歌手 ID。'
      : '');
  function update(partial: Partial<Draft>) {
    setError('');
    setNotice('');
    setDraft({
      time,
      profile,
      enabled,
      revision,
      pair,
      accountsRevision,
      autoSwitch,
      target,
      ...partial,
    });
  }
  function reset() {
    setDraft(null);
    setError('');
    setNotice('');
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!time || missing || saving || !changed || conflict) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await api.saveSchedule({
        accountId,
        ...(autoSwitch ? { autoSwitch } : {}),
        pair,
        enabled,
        time,
        profile,
        revision,
        accountsRevision,
        ...(artistRequired && target ? { target } : {}),
      });
      setNotice(
        saved.enabled
          ? '已保存，下次运行：' + localTime(saved.nextAt)
          : '计划已保存，自动运行已关闭。',
      );
      await refresh();
      setDraft(null);
    } catch (reason) {
      const problem = failure(reason);
      setError(problem.message);
      if (problem.status === 409) await refresh();
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="card pad stack schedule" onSubmit={save}>
      <label className="field">
        计划类别
        <select
          aria-label="计划类别"
          value={queueMode ? 'queue' : 'main'}
          disabled={saving || changed || conflict}
          onChange={(event) => {
            reset();
            setQueueMode(event.target.value === 'queue');
          }}
        >
          <option value="main">常规签到或播放计划</option>
          <option value="queue">独立听众清单计划</option>
        </select>
      </label>
      <div className="row between">
        <h2 className="row">
          <CalendarClock size={20} />
          每日定时
        </h2>
        <label className="row switch-label">
          自动运行
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            disabled={saving}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
        </label>
      </div>
      <label className="field">
        定时账号
        <select
          aria-label="定时账号"
          value={accountId}
          disabled={saving || changed || conflict}
          onChange={(event) => {
            reset();
            setAccountId(event.target.value);
          }}
        >
          {accounts.map((entry) => (
            <option value={entry.id} key={entry.id}>
              {accountLabel(entry)}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        执行时间 · 北京时间
        <input
          type="time"
          value={time}
          required
          step="60"
          disabled={saving}
          onChange={(event) => update({ time: event.target.value })}
        />
      </label>
      <label className="field">
        定时执行范围
        <select
          value={profile}
          disabled={saving}
          onChange={(event) => {
            const next = event.target.value as Profile;
            update({
              profile: next,
              pair: defaultPair(data, next, accountId),
              autoSwitch: false,
              target: undefined,
            });
          }}
        >
          {Object.entries(profiles)
            .filter(([key]) =>
              queueMode ? key === 'queue' : key !== 'musician' && key !== 'queue',
            )
            .map(([key, item]) => (
              <option value={key} key={key}>
                {item.label}
              </option>
            ))}
        </select>
      </label>
      {profile === 'queue' && (
        <Notice>
          保存时捕获当前账号的听众清单快照，每天顺序处理一次后退出。修改听众清单不会悄悄改变已保存计划；需要使用新作品时，请关闭并重新启用保存计划。空清单不能启用，不自动代替签到。
        </Notice>
      )}
      <p className="hint">{profiles[profile].hint}</p>
      {artistRequired && (
        <label className="field">
          一起听歌手 ID
          <input
            type="text"
            aria-label="定时一起听歌手 ID"
            inputMode="numeric"
            value={target?.artistId || ''}
            disabled={saving}
            onChange={(event) =>
              update({
                target: {
                  artistId: /^\d+$/.test(event.target.value) ? Number(event.target.value) : 0,
                },
              })
            }
          />
          <span className="hint">
            从播放管理查询歌手 ID。旧计划未指定歌手时不会自动使用原来写死的歌手，请重新确认保存。
          </span>
        </label>
      )}
      {switchable(profile) && (
        <div className="stack">
          <label className="row">
            <input
              type="checkbox"
              checked={autoSwitch}
              disabled={saving}
              onChange={(event) => update({ autoSwitch: event.target.checked })}
            />
            到点自动切换播放账号
          </label>
          <p className="hint">
            {autoSwitch
              ? '仅在同一账号发生同模式组合冲突时，核验后停止旧组合并切换。'
              : '账号有重叠的组合不会自动接替，请先停止冲突进程。'}
            空闲账号独立并行，不会停止其他账号或另一种模式。
          </p>
        </div>
      )}
      <PairPicker
        data={data}
        accountId={accountId}
        profile={profile}
        pair={pair}
        onChange={(value) => update({ pair: value })}
        disabled={saving}
      />
      {missing && (
        <Notice>
          {missing}{' '}
          {!playback(profile) || data.supportsPlayback ? <a href="#accounts">管理账号</a> : null}
        </Notice>
      )}
      <div className="next-run row">
        <Clock3 size={16} />
        <span>
          {changed
            ? '有更改未保存，保存或撤销后可切换账号'
            : schedule.enabled
              ? '下次运行：' + localTime(schedule.nextAt)
              : '自动运行未开启'}
        </span>
      </div>
      {conflict ? (
        <Notice kind="error">
          账号或计划已在其他窗口修改。当前草稿未提交，请重新核对账号后编辑。
        </Notice>
      ) : (
        error && <Notice kind="error">{error}</Notice>
      )}
      {notice && <Notice kind="success">{notice}</Notice>}
      <button
        className="button primary"
        disabled={saving || !!missing || !time || !changed || conflict}
      >
        {saving ? <LoaderCircle className="spin" size={17} /> : <Check size={17} />}
        {saving ? '保存中…' : '保存计划'}
      </button>
      {(changed || conflict) && !saving && (
        <button type="button" className="button" onClick={reset}>
          {conflict ? '放弃草稿并使用最新计划' : '撤销更改'}
        </button>
      )}
    </form>
  );
}
export function SchedulePage(props: PanelProps) {
  const { data } = props;
  const recent = data.history.filter((run) => run.source === 'scheduled').slice(0, 3);
  const enabled = [
    ...data.schedules,
    ...(data.musicianSchedules ?? []),
    ...(data.queueSchedules ?? []),
  ]
    .filter((plan) => plan.enabled)
    .sort((left, right) => left.time.localeCompare(right.time));
  return (
    <div className="schedule-grid">
      <ScheduleForm {...props} />
      <div className="stack">
        <p className="hint">
          每个账号可分别设置常规计划与听众清单计划，互不覆盖。音乐人签到与奖励也有独立计划，请前往
          <a href="#musicians">音乐人管理 → 音乐人列表</a>。
        </p>
        <section className="card pad stack">
          <h2>已启用计划 · {enabled.length}</h2>
          {enabled.length ? (
            enabled.map((plan) => (
              <div
                className="record-line row between"
                key={
                  (plan.profile === 'musician'
                    ? 'musician:'
                    : plan.profile === 'queue'
                      ? 'queue:'
                      : 'regular:') + plan.accountId
                }
              >
                <span>
                  <b>
                    {symbolFor(plan.accountId)} · {profiles[plan.profile].label}
                  </b>
                  {plan.pair.length > 0 && <small> · {plan.pair.map(symbolFor).join(' → ')}</small>}
                  {plan.autoSwitch && <small> · 自动换号</small>}
                  {plan.target?.artistId && <small> · 目标歌手 ID：{plan.target.artistId}</small>}
                  {plan.target?.songIds && (
                    <small> · 清单快照：{plan.target.songIds.length} 首</small>
                  )}
                  <br />
                  <small className="muted">下次运行：{localTime(plan.nextAt)}</small>
                </span>
                <b>{plan.time}</b>
              </div>
            ))
          ) : (
            <p className="hint">选择定时账号并开启自动运行，可为每个账号单独保存一份计划。</p>
          )}
        </section>
        <section className="card pad stack">
          <h2>运行规则</h2>
          <div className="steps">
            <div>
              <b>按北京时间，每天一次</b>
              <p>
                每个账号的常规、音乐人和清单计划分别调度。相同时间的任务依次启动，关闭网页不影响执行。
              </p>
            </div>
            <div>
              <b>首次启用或更改时间</b>
              <p>当天时间已过则从明天开始。服务重启只补当天错过的计划，不补更早日期。</p>
            </div>
            <div>
              <b>不会并行启动两个总控</b>
              <p>
                手动任务占用时，定时任务等待空闲。手动运行不取消当天计划；已确认的签到和领取回执不会重复提交。
              </p>
            </div>
            <div>
              <b>关闭计划仅影响后续调度</b>
              <p>
                已启动的任务可在运行记录停止，播放进程需在后台播放单独停止。当天任务中断或失败后，请先只读核验，再决定是否手动重试。
              </p>
            </div>
          </div>
        </section>
        <section className="card pad stack">
          <div className="row between">
            <h2>最近的定时运行</h2>
            <a href="#runs">全部记录</a>
          </div>
          {recent.length ? (
            recent.map((run) => (
              <a className="record-line row between" key={run.id} href={'#runs/' + run.id}>
                <span>
                  {symbolFor(run.accountId)} · {fullTime(run.startedAt)} ·{' '}
                  {profiles[run.profile].label}
                </span>
                <StateTag state={run.status} />
              </a>
            ))
          ) : (
            <p className="muted">尚无定时运行记录。</p>
          )}
        </section>
      </div>
    </div>
  );
}
