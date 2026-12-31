import { useEffect, useRef, useState } from 'react';
import { api, failure } from '../api';
import { profiles, symbolFor, type PanelProps, type TaskGroup, type TaskSection } from '../types';
import { Dialog, Notice } from './Frame';

const groups = [
  ['musician', '音乐人'],
  ['yunbei', '云贝'],
  ['vip', '会员'],
  ['editor', '云小编'],
] as const;
const labels = {
  ready: '待核验领取',
  pending: '待确认',
  sent: '已发放',
  done: '已完成',
  manual: '仅查看',
  client: '待完成',
  covered: '主任务已领',
};

function claimAction(group: TaskGroup, sections: TaskSection[]) {
  if (group === 'editor') return null;
  if (group === 'vip') {
    const readable = sections.some(
      (section) =>
        !section.issue &&
        section.rows.length > 0 &&
        (section.route === '/vip/tasks/v1' || section.route === '/vip/tasks'),
    );
    return readable
      ? {
          profile: 'growth' as const,
          incomplete: false,
          label: '会员成长值 · 平台核定',
          message:
            '仅请求领取已完成会员任务的成长值，由平台判断可领项目。与签到共用当天成功回执，不重复提交。',
        }
      : null;
  }
  const required =
    group === 'musician' ? ['/musician/tasks', '/musician/tasks/new'] : ['/yunbei/tasks'];
  const lists = required.map((route) => sections.find((section) => section.route === route));
  const ready = lists.reduce(
    (total, section) => total + (section?.rows.filter((row) => row.state === 'ready').length ?? 0),
    0,
  );
  if (!ready) return null;
  return {
    profile: group === 'musician' ? ('cloudbean' as const) : ('yunbei' as const),
    incomplete: lists.some((section) => !section || section.issue),
    label: ready + ' 项待核验领取',
    message: '将重新读取该账号本类全部任务，核对历史回执后领取符合条件的奖励。',
  };
}

type ListProps = PanelProps & {
  id: string;
  group: TaskGroup;
  submitting: boolean;
  setSubmitting: (busy: boolean) => void;
};

function TaskList({ id, group, data, refresh, submitting, setSubmitting }: ListProps) {
  const [sections, setSections] = useState<TaskSection[] | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  const [submitError, setSubmitError] = useState('');
  const claimStarted = useRef(false);
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .tasks(id, group, request.signal)
        .then((result) => {
          if (!request.signal.aborted) setSections(result);
        })
        .catch((reason) => {
          if (!request.signal.aborted) setError(failure(reason).message);
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [id, group]);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!sections) return <p role="status">正在读取任务…</p>;
  const action = claimAction(group, sections);
  const blocked =
    submitting ||
    data.latest?.status === 'running' ||
    !data.accounts.find((entry) => entry.id === id)?.bound;
  async function claim() {
    if (claimStarted.current || !action || !confirming || submitted || action.incomplete || blocked)
      return;
    claimStarted.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      const result = await api.run(action.profile, 'run', [id], [], data.accountsRevision);
      setSubmitted(result.id);
    } catch (reason) {
      setSubmitError(failure(reason).message + '。请先核对运行记录，再重新查询清单。');
    } finally {
      setConfirming(false);
      setSubmitting(false);
      void refresh();
    }
  }
  return (
    <>
      {submitted ? (
        <Notice kind="success">
          已提交 #{submitted}，不代表已到账。<a href={'#runs/' + submitted}>查看运行记录</a>
        </Notice>
      ) : (
        action && (
          <div className="claim-bar">
            {submitError ? (
              <Notice kind="error">{submitError}</Notice>
            ) : action.incomplete ? (
              <Notice>领奖所需的清单未读全，请重新查询。</Notice>
            ) : confirming ? (
              <>
                <p>
                  <strong>
                    {symbolFor(id)} · {profiles[action.profile].label}
                  </strong>
                  。{action.message}不签到、不播放、不发布内容。
                </p>
                <div className="actions">
                  <button
                    className="button primary small"
                    disabled={blocked}
                    onClick={() => void claim()}
                  >
                    {submitting ? '正在提交…' : '确认领取'}
                  </button>
                  <button
                    className="button small"
                    disabled={submitting}
                    onClick={() => setConfirming(false)}
                  >
                    取消
                  </button>
                </div>
              </>
            ) : (
              <div className="row between">
                <strong>{action.label}</strong>
                <button
                  className="button primary small"
                  disabled={blocked}
                  onClick={() => setConfirming(true)}
                >
                  {profiles[action.profile].label}
                </button>
              </div>
            )}
          </div>
        )
      )}
      <div className="task-sections stack" tabIndex={0} aria-label="任务列表" role="region">
        {sections.map(({ title, issue, rows, note, route, shape }) => (
          <section key={title}>
            <h3>
              {title}
              {!issue && (rows.length > 0 || !note) && ' · ' + rows.length}
            </h3>
            {route && (
              <code className="task-route">
                {route}
                {shape && (issue || note) ? ' · ' + shape : ''}
              </code>
            )}
            {issue ? (
              <Notice kind="error">{issue}</Notice>
            ) : note ? (
              <p className="muted">{note}</p>
            ) : (
              !rows.length && <p className="muted">平台未返回任务</p>
            )}
            {rows.map(({ name, state, detail, requirement, progress, reward, hint }, index) => (
              <div className="task-entry" key={index}>
                <div className="row between">
                  <strong>{name}</strong>
                  <span className={state}>{labels[state]}</span>
                </div>
                {(requirement || progress || reward) && (
                  <dl className="task-facts">
                    {requirement && (
                      <>
                        <dt>要求</dt>
                        <dd>{requirement}</dd>
                      </>
                    )}
                    {progress && (
                      <>
                        <dt>进度</dt>
                        <dd>{progress}</dd>
                      </>
                    )}
                    {reward && (
                      <>
                        <dt>奖励</dt>
                        <dd>{reward}</dd>
                      </>
                    )}
                  </dl>
                )}
                <small>{hint || detail}</small>
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

export function AccountTasks({
  id,
  close,
  data,
  refresh,
  initialGroup = 'musician',
}: PanelProps & {
  id: string;
  close: () => void;
  initialGroup?: TaskGroup;
}) {
  const [group, setGroup] = useState<TaskGroup>(initialGroup);
  const [version, setVersion] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  return (
    <Dialog
      title={symbolFor(id) + ' · 任务清单'}
      close={() => {
        if (!submitting) close();
      }}
    >
      <p className="muted">打开清单仅查询。领奖需另行确认，图文笔记请在网易云音乐 App 内发布。</p>
      <div className="actions">
        {groups.map(([value, name]) => (
          <button
            key={value}
            disabled={submitting}
            className={'button small' + (value === group ? ' primary' : '')}
            aria-pressed={value === group}
            onClick={() => setGroup(value)}
          >
            {name}
          </button>
        ))}
        <button
          className="link-button"
          disabled={submitting}
          onClick={() => setVersion((previous) => previous + 1)}
        >
          重新查询
        </button>
      </div>
      <TaskList
        key={id + group + version}
        id={id}
        group={group}
        data={data}
        refresh={refresh}
        submitting={submitting}
        setSubmitting={setSubmitting}
      />
    </Dialog>
  );
}
