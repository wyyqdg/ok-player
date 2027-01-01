import { useRef, useState } from 'react';
import { api, failure } from '../api';
import { Dialog, Notice } from './Frame';
import { symbolFor, type ListeningLists, type PanelProps } from '../types';

export function QueueActions({
  data,
  refresh,
  lists,
  ids,
  disabled,
}: PanelProps & {
  lists: ListeningLists | null;
  ids: string[];
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);
  const pending = useRef(false);
  const selected = lists?.lists.filter((list) => ids.includes(list.accountId)) ?? [];
  const conflict = data.workers.some(
    (worker) =>
      worker.running && (!worker.slots?.length || worker.slots.some((id) => ids.includes(id))),
  );
  const blocked =
    disabled ||
    busy ||
    data.latest?.status === 'running' ||
    !data.supportsPlayback ||
    !ids.length ||
    lists?.accountsRevision !== data.accountsRevision ||
    selected.length !== ids.length ||
    selected.some((list) => !list.songs.length);
  async function start(mode: 'check' | 'run') {
    if (blocked || pending.current || (mode === 'run' && conflict)) return;
    pending.current = true;
    setBusy(true);
    setIssue('');
    setNotice('');
    setConfirming(false);
    try {
      const result = await api.runQueue(
        mode,
        ids,
        data.accountsRevision,
        Object.fromEntries(selected.map((list) => [list.accountId, list.revision])),
      );
      setNotice('已创建运行 #' + result.id + '，请在运行记录和后台播放状态查看结果。');
      await refresh();
    } catch (error) {
      setIssue(failure(error).message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="stack">
      <h3>执行已保存的听众清单</h3>
      <p className="hint">
        各账号使用自己的作品快照，顺序处理一次后退出。不循环、不自动重试、不签到或领奖。无权限或仅试听作品会停止；不会绕过平台验证。
      </p>
      {selected.map((list) => (
        <p key={list.accountId}>
          {symbolFor(list.accountId)} · {list.songs.length} 首
        </p>
      ))}
      {!data.supportsPlayback && <Notice>后台清单播放需要 Linux 服务端。</Notice>}
      {conflict && <Notice>所选账号正在播放，请先在后台播放页停止对应进程。</Notice>}
      {issue && <Notice kind="error">{issue}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}
      <div className="actions">
        <button className="button" disabled={blocked} onClick={() => void start('check')}>
          核验清单
        </button>
        <button
          className="button primary"
          disabled={blocked || conflict}
          onClick={() => setConfirming(true)}
        >
          启动清单播放
        </button>
        <a className="button" href="#schedule">
          设置每日清单计划
        </a>
      </div>
      {confirming && (
        <Dialog title="确认执行听众清单？" close={() => setConfirming(false)}>
          <p>
            将使用 {ids.map(symbolFor).join('、')}{' '}
            当前保存的作品快照。只在媒体完整处理后提交对应时长，不代表平台已记账；每个账号独立运行一次。
          </p>
          <div className="actions end">
            <button className="button" onClick={() => setConfirming(false)}>
              取消
            </button>
            <button
              className="button primary"
              disabled={blocked || conflict}
              onClick={() => void start('run')}
            >
              确认清单播放
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
