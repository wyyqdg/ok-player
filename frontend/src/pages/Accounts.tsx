import { useCallback, useEffect, useState } from 'react';
import {
  CheckCheck,
  FileInput,
  LoaderCircle,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Unlink2,
} from 'lucide-react';
import { api, failure } from '../api';
import { accountMeta, type PanelProps } from '../types';
import { Dialog, Notice } from '../components/Frame';
import { localTime } from '../display';
import { Workers } from '../components/RunActions';

type Slot = (typeof accountMeta)[number];
type Code = Awaited<ReturnType<typeof api.qr>>;
function QrDialog({
  slot,
  renew,
  onBound,
  close,
}: {
  slot: Slot;
  renew: boolean;
  onBound: () => void;
  close: () => void;
}) {
  const [round, setRound] = useState(0);
  const [code, setCode] = useState<Code | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [state, setState] = useState<'waiting' | 'scanned' | 'expired'>('waiting');
  const [issue, setIssue] = useState('');
  useEffect(() => {
    let ticket = '';
    let stopped = false;
    let timer: number;
    let countdown: number;
    const cancel = () => {
      stopped = true;
      window.clearTimeout(timer);
      window.clearInterval(countdown);
      if (ticket) {
        void api.cancelQr(slot.id, ticket).catch(() => {});
        ticket = '';
      }
    };
    const report = (reason: unknown) => {
      window.clearInterval(countdown);
      if (!stopped) setIssue(failure(reason).message);
    };
    async function poll() {
      try {
        const reply = await api.poll(slot.id, ticket);
        if (stopped) return;
        if (reply.status === 'bound') {
          ticket = '';
          onBound();
          return;
        }
        setState(reply.status);
        if (reply.status === 'expired') cancel();
        else timer = window.setTimeout(poll, 2000);
      } catch (reason) {
        report(reason);
      }
    }
    async function begin() {
      try {
        const value = await api.qr(slot.id);
        ticket = value.ticket;
        if (stopped) {
          cancel();
          return;
        }
        const deadline = Date.now() + value.ttlMs;
        const tick = () => {
          const left = Math.ceil((deadline - Date.now()) / 1000);
          if (left <= 0) {
            setState('expired');
            cancel();
          } else setSeconds(left);
        };
        setCode(value);
        timer = window.setTimeout(poll, 2000);
        countdown = window.setInterval(tick, 1000);
        tick();
      } catch (reason) {
        report(reason);
      }
    }
    timer = window.setTimeout(begin, 0);
    const leave = () => {
      setState('expired');
      cancel();
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      cancel();
    };
  }, [slot.id, round, onBound]);
  function retry() {
    setCode(null);
    setState('waiting');
    setIssue('');
    setRound((current) => current + 1);
  }
  return (
    <Dialog
      title={(renew ? '重新登录 ' : '绑定 ') + slot.symbol + ' · ' + slot.title}
      close={close}
    >
      <p className="muted">
        请使用网易云音乐 App 扫描二维码，并在手机上确认。
        {renew ? '请使用原账号；如需更换账号，请先解绑。' : ''}
      </p>
      {issue || state === 'expired' ? (
        <>
          <Notice kind="error">{issue || '二维码已失效，请重新获取。'}</Notice>
          <button className="button" onClick={retry}>
            <RefreshCw size={16} />
            重新获取二维码
          </button>
        </>
      ) : code ? (
        <>
          <div className="qr-frame">
            <img alt="网易云音乐登录二维码" width="206" height="206" src={code.image} />
          </div>
          <p className="row center" role="status">
            {state === 'scanned' ? (
              <>
                <CheckCheck size={18} />
                已扫码，请在手机确认登录
              </>
            ) : (
              <>
                <QrCode size={18} />
                等待扫码
              </>
            )}
          </p>
          <small className="row center muted" role="timer">
            二维码剩余 {seconds} 秒
          </small>
        </>
      ) : (
        <div className="empty" role="status">
          <LoaderCircle className="spin" />
          正在生成二维码…
        </div>
      )}
      <button className="button" onClick={close}>
        取消绑定
      </button>
    </Dialog>
  );
}
export function Accounts(props: PanelProps) {
  const { data, refresh } = props;
  const [qr, setQr] = useState<Slot | null>(null);
  const [remove, setRemove] = useState<Slot | null>(null);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [issue, setIssue] = useState('');
  const locked = data.latest?.status === 'running' || data.workers.some((worker) => worker.running);
  const disabled = Boolean(locked || busy);
  const bound = useCallback(() => {
    setQr(null);
    setMessage(qr?.symbol + ' 已通过身份核验并绑定。');
    setIssue('');
    void refresh();
  }, [qr, refresh]);
  async function perform(key: string, operation: () => Promise<string>) {
    if (disabled) return;
    setBusy(key);
    setMessage('');
    setIssue('');
    try {
      setMessage(await operation());
    } catch (reason) {
      setIssue(failure(reason).message);
    } finally {
      setRemove(null);
      await refresh();
      setBusy('');
    }
  }
  return (
    <div className="stack">
      <div className="row between intro">
        <p className="muted">只签到或领奖，绑定 A3 即可。完整总控还需要 A1 和 A2。</p>
        {data.canImport && (
          <button
            className="button"
            disabled={disabled}
            onClick={() =>
              perform(
                'import',
                async () => '已核验并导入 ' + (await api.importLocal()).imported + ' 个账号。',
              )
            }
          >
            {busy === 'import' ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <FileInput size={17} />
            )}
            从服务器导入旧账号
          </button>
        )}
      </div>
      {locked && (
        <Notice>
          总控或后台播放正在运行。请先在<a href="#home">总控概览</a>停止运行中的任务，再修改账号。
        </Notice>
      )}
      <Workers {...props} />
      {issue && <Notice kind="error">{issue}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      <div className="accounts-grid">
        {accountMeta.map((slot) => {
          const entry = data.accounts.find((item) => item.id === slot.id);
          const inUse =
            data.schedule.enabled && (slot.required || data.schedule.profile === 'full');
          return (
            <section className="account-card card pad stack" key={slot.id}>
              <div className="row between">
                <span className={'avatar ' + slot.id}>{slot.symbol}</span>
                <span
                  className={
                    'tag ' +
                    (entry?.needsCheck ? 'failed' : entry?.bound ? 'completed' : 'cancelled')
                  }
                >
                  {entry?.needsCheck ? '核验未通过' : entry?.bound ? '已绑定' : '未绑定'}
                </span>
              </div>
              <div>
                <h2>{slot.title}</h2>
                <p className="hint">{slot.hint}</p>
              </div>
              <div className="identity">
                {entry?.bound ? (
                  <>
                    <b>{entry.nickname || '网易云账号'}</b>
                    <p>UID 尾号 {entry.suffix}</p>
                    <p>上次核验：{localTime(entry.verifiedAt, '暂无记录')}</p>
                  </>
                ) : (
                  <>
                    <QrCode size={25} />
                    <p>尚未绑定 {slot.symbol}</p>
                  </>
                )}
              </div>
              <button
                className={'button ' + (entry?.bound ? '' : 'primary')}
                disabled={disabled}
                onClick={() => {
                  setIssue('');
                  setMessage('');
                  setQr(slot);
                }}
              >
                <QrCode size={17} />
                {entry?.bound ? '重新扫码登录' : '扫码绑定 ' + slot.symbol}
              </button>
              {entry?.bound && (
                <div className="actions between">
                  <button
                    className="button small"
                    disabled={disabled}
                    onClick={() =>
                      perform(slot.id, async () => {
                        await api.verify(slot.id);
                        return slot.symbol + ' 身份核验通过。';
                      })
                    }
                  >
                    {busy === slot.id ? (
                      <LoaderCircle className="spin" size={15} />
                    ) : (
                      <ShieldCheck size={15} />
                    )}
                    核验身份
                  </button>
                  <button
                    className="button small danger"
                    disabled={disabled || inUse}
                    onClick={() => setRemove(slot)}
                  >
                    <Unlink2 size={15} />
                    解绑
                  </button>
                </div>
              )}
              {inUse && (
                <p className="hint fine">
                  定时计划正在使用，<a href="#schedule">调整计划</a>后可解绑。
                </p>
              )}
            </section>
          );
        })}
      </div>
      <section className="card pad stack">
        <h2 className="row">
          <ShieldCheck size={19} />
          登录信息
        </h2>
        <p className="muted">
          登录凭据仅保存在服务器数据目录，网页不展示
          Cookie。重新扫码只能更新原账号。解绑仅删除本服务保存的登录信息，不注销网易云账号。
        </p>
        <p className="muted">
          {data.canImport
            ? '服务器已配置旧账号文件。导入仅填充空位置，所有待导入账号核验通过后才统一保存。'
            : '如需迁移原账号，请在服务器配置 PROJECT_ACCOUNTS_FILE，或为每个账号重新扫码。'}
        </p>
      </section>
      {qr && (
        <QrDialog
          slot={qr}
          renew={Boolean(data.accounts.find((item) => item.id === qr.id)?.bound)}
          onBound={bound}
          close={() => setQr(null)}
        />
      )}
      {remove && (
        <Dialog
          title={'解绑 ' + remove.symbol + '？'}
          close={() => {
            if (!busy) setRemove(null);
          }}
        >
          <p className="muted">
            将删除本地登录信息，保留历史记录。后续需要重新绑定才能使用此位置。
          </p>
          <div className="actions end">
            <button className="button" disabled={!!busy} onClick={() => setRemove(null)}>
              取消
            </button>
            <button
              className="button danger solid"
              disabled={disabled}
              onClick={() =>
                perform(remove.id, async () => {
                  await api.remove(remove.id);
                  return remove.symbol + ' 已解绑。';
                })
              }
            >
              确认解绑
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
