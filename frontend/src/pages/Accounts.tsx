import { useCallback, useEffect, useState } from 'react';
import {
  CheckCheck,
  FileInput,
  ListChecks,
  LoaderCircle,
  Plus,
  Pencil,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Unlink2,
  UsersRound,
} from 'lucide-react';
import { api, failure } from '../api';
import { symbolFor, profiles, sortAccounts, type Account, type PanelProps } from '../types';
import { Dialog, Notice } from '../components/Frame';
import { artistFeedback, localTime } from '../display';
import { AccountLogin } from '../components/AccountLogin';
import { AccountTasks } from '../components/AccountTasks';

function describe(entry: Account) {
  return {
    ...entry,
    symbol: symbolFor(entry.id),
    title: entry.remark || entry.nickname || '网易云账号',
  };
}
type Slot = ReturnType<typeof describe>;
type Code = Awaited<ReturnType<typeof api.qr>>;
function QrLogin({ slot, onBound }: { slot: Slot & { revision: string }; onBound: () => void }) {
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
        void api.cancelLogin(slot.id, ticket).catch(() => {});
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
        const value = await api.qr(slot.id, slot.revision);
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
  }, [slot.id, slot.revision, round, onBound]);
  function retry() {
    setCode(null);
    setState('waiting');
    setIssue('');
    setRound((current) => current + 1);
  }
  return (
    <>
      <p className="muted">请使用网易云音乐 App 扫描二维码，并在手机上确认。</p>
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
    </>
  );
}
export function Accounts(props: PanelProps) {
  const { data, refresh } = props;
  const [login, setLogin] = useState<(Slot & { revision: string }) | null>(null);
  const [remove, setRemove] = useState<(Slot & { revision: string }) | null>(null);
  const [editing, setEditing] = useState<(Slot & { revision: string }) | null>(null);
  const [inspecting, setInspecting] = useState<(Slot & { revision: string }) | null>(null);
  const [remark, setRemark] = useState('');
  const [search, setSearch] = useState('');
  const targets = [
    ...sortAccounts(data.accounts.filter((entry) => !entry.bound)).map(describe),
    describe({ id: data.nextAccountId, bound: false }),
  ];
  const next = targets[0];
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [issue, setIssue] = useState('');
  const locked = data.latest?.status === 'running';
  const playing = data.workers
    .filter((worker) => worker.running)
    .flatMap((worker) => worker.slots ?? []);
  const disabled = Boolean(locked || busy);
  const regularPlans = [...data.schedules, ...(data.queueSchedules ?? [])].filter(
    (plan) => plan.enabled,
  );
  const regularSlots = new Set(regularPlans.flatMap((plan) => [plan.accountId, ...plan.pair]));
  const musicianPlans = new Map(
    data.musicianSchedules?.filter((plan) => plan.enabled).map((plan) => [plan.accountId, plan]),
  );
  const boundAccounts = sortAccounts(data.accounts.filter((entry) => entry.bound));
  const query = search.trim().toLowerCase();
  const matchingAccounts = query
    ? boundAccounts.filter((entry) =>
        [symbolFor(entry.id), entry.nickname, entry.remark].some((value) =>
          value?.toLowerCase().includes(query),
        ),
      )
    : boundAccounts;
  const handleBound = useCallback(() => {
    setLogin(null);
    setSearch('');
    setBusy('binding');
    setMessage('绑定成功，正在同步账号列表…');
    setIssue('');
    void refresh().finally(() => {
      setMessage(login?.symbol + ' 已通过身份核验并绑定。');
      setBusy('');
    });
  }, [login, refresh]);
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
        <p className="muted">已绑定 {boundAccounts.length} 个账号 · 可随时继续添加</p>
        <button
          className="button primary"
          disabled={disabled}
          onClick={() => {
            setIssue('');
            setMessage('');
            setLogin({ ...next, revision: data.accountsRevision });
          }}
        >
          <Plus size={17} />
          添加账号
        </button>
        {data.canImport && (
          <button
            className="button"
            disabled={disabled || playing.length > 0}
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
      {locked ? (
        <Notice>
          总控正在运行。请等待完成或在<a href="#signin">签到管理</a>停止任务，再修改账号。
        </Notice>
      ) : (
        playing.length > 0 && (
          <Notice>
            正在播放的账号暂时锁定。可继续添加和管理其他账号，或在
            <a href="#playback/background">后台播放</a>切换或停止播放。
          </Notice>
        )
      )}
      {issue && <Notice kind="error">{issue}</Notice>}
      {message && <Notice kind="success">{message}</Notice>}
      {!boundAccounts.length && (
        <section className="card pad empty compact">
          <UsersRound size={28} />
          <h2>还没有绑定账号</h2>
          <p>点击“添加账号”，选择扫码、手机号或本人 CK 登录。一个账号就能使用。</p>
        </section>
      )}
      {(boundAccounts.length > 4 || search) && (
        <label className="field">
          查找账号
          <input
            type="search"
            value={search}
            placeholder="输入编号、昵称或备注"
            onChange={(event) => setSearch(event.target.value)}
          />
          {query && <small>找到 {matchingAccounts.length} 个账号</small>}
        </label>
      )}
      <div className="accounts-grid">
        {matchingAccounts.map((entry) => {
          const slot = describe(entry);
          const unavailable = disabled || playing.includes(slot.id);
          const plans = regularPlans.filter((item) => item.accountId === slot.id);
          const plan = plans[0];
          const musician = musicianPlans.get(slot.id);
          const regular = regularSlots.has(slot.id);
          const inUse = regular || Boolean(musician);
          return (
            <section className="account-card card pad stack" key={slot.id}>
              <div className="row between">
                <span className={'avatar ' + slot.id}>{slot.symbol}</span>
                <span className={'tag ' + (entry.needsCheck ? 'failed' : 'completed')}>
                  {playing.includes(slot.id)
                    ? '播放中'
                    : entry.needsCheck
                      ? '核验未通过'
                      : '已绑定'}
                </span>
              </div>
              <div>
                <h2>{slot.title}</h2>
                <p className="hint">
                  {plans.map((item) => (
                    <span key={item.profile}>
                      每天 {item.time} · {profiles[item.profile].label}
                      <br />
                    </span>
                  ))}
                  {regular && !plan && '参与一起听定时计划'}
                  {regular && musician && <br />}
                  {musician && '每天 ' + musician.time + ' · 音乐人任务'}
                  {!inUse && '尚未启用定时计划'}
                </p>
              </div>
              <div className="identity">
                {entry.remark && <b>{entry.nickname || '网易云账号'}</b>}
                {entry.artistId && (
                  <p>
                    {entry.artistStatus === 'cached' ? '上次关联：' : '歌手主页：'}
                    <a
                      href={'https://music.163.com/#/artist?id=' + entry.artistId}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {entry.artistName || '在网易云查看'}
                    </a>
                  </p>
                )}
                {artistFeedback(entry) && <p>{artistFeedback(entry)}</p>}
                {!entry.artistId && <a href="#musicians">前往音乐人管理核对歌手</a>}
                <p>UID 尾号 {entry.suffix}</p>
                <p>上次核验：{localTime(entry.verifiedAt, '暂无记录')}</p>
                <button
                  className="link-button"
                  disabled={unavailable}
                  onClick={() => {
                    setIssue('');
                    setEditing({ ...slot, revision: data.accountsRevision });
                    setRemark(entry.remark ?? '');
                  }}
                >
                  <Pencil size={14} />
                  编辑备注
                </button>
              </div>
              <button
                className="button"
                disabled={unavailable}
                onClick={() => {
                  setIssue('');
                  setMessage('');
                  setLogin({ ...slot, revision: data.accountsRevision });
                }}
              >
                <ShieldCheck size={17} />
                重新登录 {slot.symbol}
              </button>
              <button
                className="button"
                disabled={disabled}
                onClick={() => setInspecting({ ...slot, revision: data.accountsRevision })}
              >
                <ListChecks size={17} />
                查看任务清单
              </button>
              <div className="actions between">
                <button
                  className="button small"
                  disabled={unavailable}
                  onClick={() =>
                    perform(slot.id, async () => {
                      const result = await api.verify(slot.id, data.accountsRevision);
                      return slot.symbol + ' 身份核验通过。' + artistFeedback(result);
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
                  disabled={unavailable || inUse}
                  onClick={() => setRemove({ ...slot, revision: data.accountsRevision })}
                >
                  <Unlink2 size={15} />
                  解绑
                </button>
              </div>
              {inUse && (
                <p className="hint fine">
                  解绑前请先关闭或调整
                  {regular && <a href="#schedule">常规计划</a>}
                  {regular && musician && '和'}
                  {musician && <a href="#musicians">音乐人计划</a>}。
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
          支持扫码、手机号验证码和本人 CK
          导入。登录凭据保存在服务器数据目录，不会回传到网页。重新登录只能更新原账号。解绑仅删除本地登录信息，不注销网易云账号。
        </p>
        <p className="muted">
          {data.canImport
            ? '服务器已配置旧账号文件。导入仅填充空位置，所有待导入账号核验通过后才统一保存。'
            : '如需从旧版批量迁移，请在服务器配置 PROJECT_ACCOUNTS_FILE。'}
        </p>
      </section>
      {inspecting && inspecting.revision === data.accountsRevision && (
        <AccountTasks {...props} id={inspecting.id} close={() => setInspecting(null)} />
      )}
      {editing && (
        <Dialog
          title={'编辑备注 · ' + editing.symbol}
          close={() => {
            if (!busy) setEditing(null);
          }}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void perform('rename', async () => {
                await api.rename(editing.id, remark, editing.revision);
                setEditing(null);
                return editing.symbol + ' 备注已更新。';
              });
            }}
          >
            <label className="field">
              账号备注
              <input
                autoFocus
                maxLength={32}
                value={remark}
                disabled={disabled}
                onChange={(event) => setRemark(event.target.value)}
                placeholder="例如：工作手机"
              />
            </label>
            <p className="hint">最多 32 个字符，留空则显示网易云昵称。不要填写登录凭据或手机号。</p>
            {issue && <Notice kind="error">{issue}</Notice>}
            <div className="actions end">
              <button
                type="button"
                className="button"
                disabled={!!busy}
                onClick={() => setEditing(null)}
              >
                取消
              </button>
              <button className="button primary" disabled={disabled}>
                保存备注
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {login && login.revision === data.accountsRevision && (
        <AccountLogin
          id={login.id}
          revision={login.revision}
          title={(login.bound ? '重新登录 ' : '绑定 ') + login.symbol + ' · ' + login.title}
          renew={login.bound}
          onBound={handleBound}
          close={() => setLogin(null)}
          targets={
            !login.bound
              ? targets.map((target) => ({ id: target.id, label: target.symbol + ' · 新账号' }))
              : undefined
          }
          onTarget={(id) => {
            const target = targets.find((item) => item.id === id);
            if (target) setLogin({ ...target, revision: data.accountsRevision });
          }}
        >
          <QrLogin slot={login} onBound={handleBound} />
        </AccountLogin>
      )}
      {remove && remove.revision === data.accountsRevision && (
        <Dialog
          title={'解绑 ' + remove.symbol + '？'}
          close={() => {
            if (!busy) setRemove(null);
          }}
        >
          <p className="muted">将删除该账号的本地登录信息和备注，保留运行记录和防重复回执。</p>
          {(regularSlots.has(remove.id) || musicianPlans.has(remove.id)) && (
            <Notice>该账号已被定时计划使用，请取消解绑并先调整计划。</Notice>
          )}
          <div className="actions end">
            <button className="button" disabled={!!busy} onClick={() => setRemove(null)}>
              取消
            </button>
            <button
              className="button danger solid"
              disabled={
                disabled ||
                playing.includes(remove.id) ||
                regularSlots.has(remove.id) ||
                musicianPlans.has(remove.id)
              }
              onClick={() =>
                perform(remove.id, async () => {
                  await api.remove(remove.id, remove.revision);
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
