import { useState, type FormEvent } from 'react';
import { CalendarClock, Check, Clock3, LoaderCircle } from 'lucide-react';
import { api, failure } from '../api';
import { profiles, requirements, type PanelProps, type Profile, type Schedule } from '../types';
import { Notice, StateTag } from '../components/Frame';
import { fullTime, localTime } from '../display';

type Draft = Pick<Schedule, 'time' | 'profile' | 'enabled' | 'revision'>;
export function ScheduleForm({ data, refresh }: PanelProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const { schedule } = data;
  const { time, profile, enabled, revision } = draft ?? schedule;
  const conflict = !saving && revision !== schedule.revision;
  const changed =
    enabled !== schedule.enabled || profile !== schedule.profile || time !== schedule.time;
  const missing = enabled ? requirements(data, profile) : '';
  function update(partial: Partial<Draft>) {
    setError('');
    setNotice('');
    setDraft({ time, profile, enabled, revision, ...partial });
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
      const saved = await api.saveSchedule({ enabled, time, profile, revision });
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
          onChange={(event) => update({ profile: event.target.value as Profile })}
        >
          {Object.entries(profiles).map(([key, item]) => (
            <option value={key} key={key}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">{profiles[profile].hint}</p>
      {missing && (
        <Notice>
          {missing}{' '}
          {profile !== 'full' || data.supportsPlayback ? <a href="#accounts">管理账号</a> : null}
        </Notice>
      )}
      <div className="next-run row">
        <Clock3 size={16} />
        <span>
          {changed
            ? '有更改未保存'
            : schedule.enabled
              ? '下次运行：' + localTime(schedule.nextAt)
              : '自动运行未开启'}
        </span>
      </div>
      {conflict ? (
        <Notice kind="error">其他窗口已修改计划。当前草稿未提交，请使用最新计划重新编辑。</Notice>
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
  return (
    <div className="schedule-grid">
      <ScheduleForm {...props} />
      <div className="stack">
        <section className="card pad stack">
          <h2>运行规则</h2>
          <div className="steps">
            <div>
              <b>按北京时间，每天一次</b>
              <p>计划保存在服务器，关掉网页或退出面板不会影响执行。请保持服务器和服务进程运行。</p>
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
                已启动的总控和后台播放需在总控页分别停止。当天定时任务中断或失败后，请先只读核验，再决定是否手动重试。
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
                  {fullTime(run.startedAt)} · {profiles[run.profile].label}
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
