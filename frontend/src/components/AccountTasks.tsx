import { useEffect, useState } from 'react';
import { api, failure } from '../api';
import { symbolFor, type TaskGroup, type TaskSection } from '../types';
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
};

function TaskList({ id, group }: { id: string; group: TaskGroup }) {
  const [sections, setSections] = useState<TaskSection[] | null>(null);
  const [error, setError] = useState('');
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
  return (
    <div className="task-sections stack" tabIndex={0} aria-label="任务列表" role="region">
      {sections.map(({ title, issue, rows }) => (
        <section key={title}>
          <h3>
            {title}
            {!issue && ' · ' + rows.length}
          </h3>
          {issue ? (
            <Notice kind="error">{issue}</Notice>
          ) : (
            !rows.length && <p className="muted">平台未返回任务</p>
          )}
          {rows.map(({ name, state, detail }, index) => (
            <div className="task-entry" key={index}>
              <div className="row between">
                <strong>{name}</strong>
                <span className={state}>{labels[state]}</span>
              </div>
              <small>{detail}</small>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

export function AccountTasks({
  id,
  close,
  initialGroup = 'musician',
}: {
  id: string;
  close: () => void;
  initialGroup?: TaskGroup;
}) {
  const [group, setGroup] = useState<TaskGroup>(initialGroup);
  const [version, setVersion] = useState(0);
  return (
    <Dialog title={symbolFor(id) + ' · 任务清单'} close={close}>
      <p className="muted">仅查询，不会签到、领奖或发布内容。图文笔记请在网易云音乐 App 内发布。</p>
      <div className="actions">
        {groups.map(([value, name]) => (
          <button
            key={value}
            className={'button small' + (value === group ? ' primary' : '')}
            aria-pressed={value === group}
            onClick={() => setGroup(value)}
          >
            {name}
          </button>
        ))}
        <button className="link-button" onClick={() => setVersion((previous) => previous + 1)}>
          重新查询
        </button>
      </div>
      <TaskList key={group + version} id={id} group={group} />
    </Dialog>
  );
}
