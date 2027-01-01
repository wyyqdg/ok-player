import { useState } from 'react';
import { Headphones, Square } from 'lucide-react';
import { api, failure } from '../api';
import { symbolFor, type PanelProps } from '../types';
import { Dialog, Notice } from './Frame';

export function StopButton({
  runId,
  worker,
  instance,
  refresh,
}: {
  runId?: number;
  worker?: string;
  instance?: string;
  refresh: PanelProps['refresh'];
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title = worker
    ? worker === 'a3' || worker.startsWith('solo-')
      ? '后台播放'
      : worker.startsWith('queue-')
        ? '清单播放'
        : '一起听'
    : '总控 #' + runId;
  async function stop() {
    setBusy(true);
    setError('');
    try {
      if (worker) await api.stopWorker(worker, instance);
      else if (runId) await api.stop(runId);
      setConfirming(false);
      await refresh();
    } catch (reason) {
      setError(failure(reason).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="button small danger"
        disabled={busy}
        onClick={() => {
          setError('');
          setConfirming(true);
        }}
      >
        <Square size={14} />
        {worker ? '停止播放' : '停止总控'}
      </button>
      {confirming && (
        <Dialog
          title={'停止' + title + '？'}
          close={() => {
            if (!busy) setConfirming(false);
          }}
        >
          <p className="muted">
            {worker
              ? '将向该播放进程发送停止请求，定时计划不会改变。'
              : '将停止当前任务和本批排队账号。保留已完成步骤和领取回执，独立播放不会随总控停止。'}
          </p>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="actions end">
            <button disabled={busy} className="button" onClick={() => setConfirming(false)}>
              取消
            </button>
            <button disabled={busy} className="button danger solid" onClick={stop}>
              {busy ? '正在停止…' : '确认停止'}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
export function Workers({ data, refresh }: PanelProps) {
  const active = data.workers.filter((worker) => worker.running);
  const stopped = data.workers.filter((worker) => !worker.running && worker.state).slice(0, 5);
  if (!active.length && !stopped.length) return null;
  return (
    <section className="card pad stack">
      <h2 className="row">
        <Headphones size={19} />
        独立后台播放
      </h2>
      <p className="hint">
        进程运行不代表平台已记账。
        {data.latest?.status === 'running'
          ? '请先停止总控，再停止播放。'
          : '关闭页面或关闭计划不会中断播放。'}
      </p>
      {active.map((worker) => (
        <div className="row between" key={worker.id ?? worker.instance ?? worker.kind}>
          <span className="stack">
            <span className="row">
              <span className="signal-dot" />
              {worker.slots?.map(symbolFor).join(' / ')}{' '}
              {worker.kind === 'a3'
                ? '私人 FM / 随机播放'
                : worker.kind === 'queue'
                  ? '清单播放'
                  : '一起听'}
              {worker.target?.artistId && <small> · 目标歌手 ID：{worker.target.artistId}</small>}
              {worker.target?.songIds && (
                <small> · 作品快照：{worker.target.songIds.length} 首</small>
              )}
            </span>
            {worker.state && <small className="muted">{worker.state.message}</small>}
          </span>
          {data.latest?.status !== 'running' && (
            <StopButton
              worker={worker.id ?? worker.kind}
              instance={worker.instance}
              refresh={refresh}
            />
          )}
        </div>
      ))}
      {stopped.map((worker) => (
        <Notice
          key={worker.id ?? worker.kind}
          kind={worker.state?.phase === 'blocked' ? 'error' : undefined}
        >
          {worker.slots?.map(symbolFor).join(' / ')} · {worker.state?.message}
        </Notice>
      ))}
    </section>
  );
}
