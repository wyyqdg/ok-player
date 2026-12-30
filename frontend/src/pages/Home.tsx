import {
  Activity,
  ArrowRight,
  AudioLines,
  CalendarClock,
  ClipboardCheck,
  Clock3,
  History,
  MicVocal,
  ShieldCheck,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { StateTag } from '../components/Frame';
import { fullTime, localTime } from '../display';
import {
  accountLabel,
  profiles,
  stateLabels,
  symbolFor,
  type Overview,
  type PanelProps,
} from '../types';

const profileLabel = (profile: keyof typeof profiles) => profiles[profile]?.label ?? profile;

function Metric({
  icon: Glyph,
  label,
  value,
  detail,
}: {
  icon: LucideIcon;
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <section className="metric card">
      <span className="metric-icon">
        <Glyph size={18} />
      </span>
      <div>
        <span>{label}</span>
        <b>{value}</b>
        <small>{detail}</small>
      </div>
    </section>
  );
}

function QuickLink({
  href,
  icon: Glyph,
  title,
  description,
}: {
  href: string;
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <a className="quick-link" href={href}>
      <span className="metric-icon">
        <Glyph size={18} />
      </span>
      <span>
        <b>{title}</b>
        <small>{description}</small>
      </span>
      <ArrowRight size={16} />
    </a>
  );
}

function PlanLine({ plan }: { plan: Overview['schedules'][number] }) {
  return (
    <div className="record-line row between">
      <span>
        <b>{symbolFor(plan.accountId)}</b> · {profileLabel(plan.profile)}
        <br />
        <small className="muted">
          {plan.enabled ? '下次 ' + localTime(plan.nextAt) : '自动运行未开启'}
        </small>
      </span>
      <b>{plan.time}</b>
    </div>
  );
}

export function Home({ data }: PanelProps) {
  const bound = data.accounts.filter((account) => account.bound);
  const activeWorkers = data.workers.filter((worker) => worker.running);
  const enabledPlans = [
    ...data.schedules.filter((plan) => plan.enabled),
    ...(data.musicianSchedules ?? []).filter((plan) => plan.enabled),
  ].sort((left, right) => left.time.localeCompare(right.time));
  const todayRuns = data.history.filter((run) => run.day === data.day);
  const latest = data.latest;
  const running = latest?.status === 'running';
  return (
    <div className="stack dashboard">
      <section className="dashboard-hero card">
        <div className="dashboard-intro">
          <div className="hero-day">{data.day} · 每日自动管理</div>
          <h2>
            {running
              ? '任务正在执行'
              : latest
                ? '最近运行 · ' + stateLabels[latest.status]
                : '今天还没有运行记录'}
          </h2>
          <p>
            {running && latest
              ? symbolFor(latest.accountId) +
                ' · ' +
                profileLabel(latest.profile) +
                ' · ' +
                localTime(latest.startedAt)
              : latest
                ? symbolFor(latest.accountId) +
                  ' · ' +
                  profileLabel(latest.profile) +
                  ' · ' +
                  fullTime(latest.startedAt)
                : '账号绑定完成后，可在签到管理或音乐人管理发起只读核验。'}
          </p>
          <div className="actions">
            <a className="button primary" href="#signin">
              <ClipboardCheck size={16} />
              打开签到管理
            </a>
            <a className="button" href="#schedule">
              <CalendarClock size={16} />
              查看定时任务
            </a>
          </div>
        </div>
        <div className="dashboard-now">
          <span className={'signal-dot ' + (running ? '' : 'idle')} />
          <span>{running ? '有任务执行中' : '暂无任务执行中'}</span>
          <small>状态采集于 {localTime(data.now)}</small>
        </div>
      </section>

      <div className="metric-grid">
        <Metric
          icon={UsersRound}
          label="已绑定账号"
          value={bound.length + ' / ' + data.accounts.length}
          detail={bound.length ? '可用于签到、任务与听众清单' : '请先扫码或导入本人 CK'}
        />
        <Metric
          icon={Activity}
          label="今日运行记录"
          value={todayRuns.length}
          detail={todayRuns.length ? '按最近 60 条记录统计' : '今天尚无运行记录'}
        />
        <Metric
          icon={CalendarClock}
          label="启用计划"
          value={enabledPlans.length}
          detail={enabledPlans.length ? '签到、音乐人及播放计划' : '所有自动运行均未开启'}
        />
        <Metric
          icon={AudioLines}
          label="后台播放"
          value={activeWorkers.length}
          detail={
            activeWorkers.length
              ? activeWorkers
                  .map((worker) => (worker.kind === 'a3' ? '独立播放' : '一起听'))
                  .join(' · ')
              : data.supportsPlayback
                ? '当前没有播放进程'
                : '当前平台不支持后台播放'
          }
        />
      </div>

      <div className="dashboard-grid">
        <section className="card pad stack">
          <div className="row between">
            <h2 className="row">
              <History size={19} />
              最近运行
            </h2>
            <a className="more row" href="#runs">
              全部记录
              <ArrowRight size={15} />
            </a>
          </div>
          {data.history.length ? (
            data.history.slice(0, 5).map((run) => (
              <a className="record-line row between" href={'#runs/' + run.id} key={run.id}>
                <span>
                  <b>#{run.id}</b> · {symbolFor(run.accountId)} · {profileLabel(run.profile)}
                  <br />
                  <small className="muted">
                    {run.source === 'scheduled' ? '定时' : '手动'} · {localTime(run.startedAt)}
                  </small>
                </span>
                <StateTag state={run.status} />
              </a>
            ))
          ) : (
            <div className="empty compact">
              <Clock3 size={26} />
              <p>还没有运行记录</p>
              <small>提交只读核验后，这里会显示执行结果。</small>
            </div>
          )}
        </section>

        <section className="card pad stack">
          <div className="row between">
            <h2 className="row">
              <UsersRound size={19} />
              账号状态
            </h2>
            <a className="more" href="#accounts">
              管理
            </a>
          </div>
          {data.accounts.map((entry) => (
            <a className="slot-row" href="#accounts" key={entry.id}>
              <span className={'avatar ' + entry.id}>{symbolFor(entry.id)}</span>
              <span>
                <b>{accountLabel(entry)}</b>
                <small>
                  {entry.artistName
                    ? '音乐人 · ' + entry.artistName
                    : entry.needsCheck
                      ? '需要重新核验'
                      : entry.bound
                        ? '身份已核验'
                        : '尚未绑定'}
                </small>
              </span>
              <span className={entry.needsCheck ? 'warning' : entry.bound ? 'healthy' : 'muted'}>
                {entry.needsCheck ? '需核验' : entry.bound ? '可用' : '未绑定'}
              </span>
            </a>
          ))}
        </section>

        <section className="card pad stack">
          <div className="row between">
            <h2 className="row">
              <CalendarClock size={19} />
              已启用计划
            </h2>
            <a className="more" href="#schedule">
              设置
            </a>
          </div>
          {enabledPlans.length ? (
            <>
              {enabledPlans.slice(0, 4).map((plan) => (
                <PlanLine
                  key={(plan.profile === 'musician' ? 'm-' : 's-') + plan.accountId}
                  plan={plan}
                />
              ))}
              {enabledPlans.length > 4 && (
                <p className="hint">另有 {enabledPlans.length - 4} 个计划，前往定时任务查看。</p>
              )}
            </>
          ) : (
            <p className="hint">
              还没有启用的计划。可以在<a href="#schedule">定时任务</a>设置签到或播放，在
              <a href="#musicians">音乐人管理</a>设置独立音乐人计划。
            </p>
          )}
        </section>

        <section className="card pad stack">
          <h2 className="row">
            <ShieldCheck size={19} />
            快捷入口
          </h2>
          <div className="quick-grid">
            <QuickLink
              href="#signin"
              icon={ClipboardCheck}
              title="签到管理"
              description="多账号普通签到、领奖与只读核验"
            />
            <QuickLink
              href="#musicians"
              icon={MicVocal}
              title="音乐人管理"
              description="音乐人任务、云豆奖励和作品入口"
            />
            <QuickLink
              href="#playback"
              icon={AudioLines}
              title="播放管理"
              description="选歌手作品、分配听众和后台播放"
            />
          </div>
        </section>
      </div>
    </div>
  );
}
