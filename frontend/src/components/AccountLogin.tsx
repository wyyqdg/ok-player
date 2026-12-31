import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, KeyRound, LoaderCircle, QrCode, Smartphone } from 'lucide-react';
import { api, failure } from '../api';
import { Dialog, Notice } from './Frame';

const methods = [
  { id: 'qr', title: '扫码登录', hint: '使用网易云音乐 App 确认', Icon: QrCode },
  { id: 'sms', title: '手机号登录', hint: '接收短信验证码，无需密码', Icon: Smartphone },
  { id: 'session', title: '导入本人 CK', hint: '使用已有 Cookie 和账号 UID 核验', Icon: KeyRound },
] as const;
type Method = (typeof methods)[number]['id'];
type LoginProps = {
  id: string;
  revision: string;
  onBound: () => void;
  setBusy: (busy: boolean) => void;
  busy: boolean;
};

function PhoneLogin({ id, revision, onBound, setBusy, busy }: LoginProps) {
  const [phone, setPhone] = useState('');
  const [countrycode, setCountrycode] = useState('86');
  const [captcha, setCaptcha] = useState('');
  const [issue, setIssue] = useState('');
  const [expires, setExpires] = useState(0);
  const [resend, setResend] = useState(0);
  const [now, setNow] = useState(Date.now);
  const ticket = useRef('');
  const active = useRef(true);
  const seconds = Math.max(0, Math.ceil((resend - now) / 1000));
  const validPhone =
    /^[1-9][0-9]{0,2}$/.test(countrycode) &&
    phone.length + countrycode.length <= 15 &&
    (countrycode === '86' ? /^1[3-9][0-9]{9}$/.test(phone) : /^[0-9]{5,14}$/.test(phone));
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (ticket.current) void api.cancelLogin(id, ticket.current).catch(() => {});
    };
  }, [id]);
  useEffect(() => {
    if (!expires && !resend) return;
    const timer = window.setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (resend && time >= resend) setResend(0);
      if (expires && time >= expires) {
        ticket.current = '';
        setCaptcha('');
        setExpires(0);
        setIssue('验证码已过期，请重新获取。');
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [expires, resend]);
  function reset() {
    if (ticket.current) void api.cancelLogin(id, ticket.current).catch(() => {});
    ticket.current = '';
    setExpires(0);
    setCaptcha('');
    setIssue('');
  }
  async function send() {
    if (busy || seconds || !validPhone) return;
    setBusy(true);
    setIssue('');
    setCaptcha('');
    try {
      const reply = await api.sendSms(id, revision, phone, countrycode);
      if (!active.current) {
        void api.cancelLogin(id, reply.ticket).catch(() => {});
        return;
      }
      const time = Date.now();
      ticket.current = reply.ticket;
      setNow(time);
      setExpires(time + reply.ttlMs);
      setResend(time + reply.resendMs);
    } catch (reason) {
      reset();
      setIssue(failure(reason).message);
    } finally {
      if (active.current) setBusy(false);
    }
  }
  async function confirm() {
    if (busy || !ticket.current || !/^[0-9]{4,8}$/.test(captcha)) return;
    setBusy(true);
    setIssue('');
    try {
      const reply = await api.confirmSms(id, revision, phone, countrycode, ticket.current, captcha);
      if (reply.status !== 'bound') throw new Error();
      ticket.current = '';
      if (active.current) onBound();
    } catch (reason) {
      const error = failure(reason);
      if ([409, 429].includes(error.status)) reset();
      setIssue(error.message);
    } finally {
      setCaptcha('');
      if (active.current) setBusy(false);
    }
  }
  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (expires) void confirm();
        else void send();
      }}
    >
      <div className="phone-fields">
        <label className="field">
          区号
          <input
            aria-label="国际区号"
            inputMode="numeric"
            autoComplete="tel-country-code"
            value={'+' + countrycode}
            disabled={busy || !!expires}
            onChange={(event) =>
              setCountrycode(event.target.value.replace(/[^0-9]/g, '').slice(0, 3))
            }
          />
        </label>
        <label className="field">
          手机号
          <input
            type="tel"
            autoComplete="tel-national"
            placeholder="请输入本人手机号"
            value={phone}
            disabled={busy || !!expires}
            onChange={(event) => setPhone(event.target.value.replace(/[ -]/g, ''))}
            maxLength={18}
            required
          />
        </label>
      </div>
      {expires > 0 && (
        <>
          <div className="row between">
            <span role="status" className="hint">
              验证码已发送，剩余 {Math.max(0, Math.ceil((expires - now) / 1000))} 秒
            </span>
            <button className="link-button" type="button" disabled={busy} onClick={reset}>
              修改号码
            </button>
          </div>
          <label className="field">
            短信验证码
            <input
              autoFocus
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={8}
              value={captcha}
              onChange={(event) => setCaptcha(event.target.value.replace(/[^0-9]/g, ''))}
              placeholder="请输入短信验证码"
              disabled={busy}
              required
            />
          </label>
        </>
      )}
      {issue && <Notice kind="error">{issue}</Notice>}
      {expires > 0 && (
        <button className="button primary" disabled={busy || captcha.length < 4}>
          验证并登录
        </button>
      )}
      <button
        type={expires ? 'button' : 'submit'}
        className={'button' + (expires ? '' : ' primary')}
        disabled={busy || !validPhone || !!seconds}
        onClick={expires ? () => void send() : undefined}
      >
        {seconds ? seconds + ' 秒后可重发' : expires ? '重新发送' : '发送验证码'}
      </button>
      <p className="hint">
        仅向本人号码发送。手机号和验证码不写入面板账号文件。若平台要求额外验证，请改用扫码。
      </p>
    </form>
  );
}

function SessionLogin({ id, revision, onBound, setBusy, busy }: LoginProps) {
  const [userId, setUserId] = useState('');
  const [value, setValue] = useState('');
  const [own, setOwn] = useState(false);
  const [issue, setIssue] = useState('');
  const ready = own && /^[1-9][0-9]{0,15}$/.test(userId) && !!value.trim();
  async function submit() {
    if (busy || !ready) return;
    setBusy(true);
    setIssue('');
    setValue('');
    try {
      const reply = await api.importSession(id, revision, userId, value.trim(), own);
      if (reply.status !== 'bound') throw new Error();
      onBound();
    } catch (reason) {
      setIssue(failure(reason).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="stack"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Notice>
        仅在自己信任的服务器导入。CK 等同登录凭据，核验通过后将以明文保存在服务器数据目录。
      </Notice>
      <label className="field">
        网易云 UID
        <input
          inputMode="numeric"
          value={userId}
          maxLength={16}
          placeholder="请输入本人账号的数字 UID"
          onChange={(event) => setUserId(event.target.value.trim())}
          disabled={busy}
          required
        />
      </label>
      <label className="field">
        Cookie（CK）
        <input
          type="password"
          autoComplete="off"
          value={value}
          maxLength={3500}
          onChange={(event) => setValue(event.target.value)}
          disabled={busy}
          placeholder="粘贴本人有效的网易云 Cookie"
          required
        />
      </label>
      <small className="hint">需包含 MUSIC_U，仅保留登录所需字段。提交后立即清空输入框。</small>
      <label className="row">
        <input
          type="checkbox"
          checked={own}
          disabled={busy}
          onChange={(event) => setOwn(event.target.checked)}
        />
        这是我本人的账号，我同意保存登录信息。
      </label>
      {issue && <Notice kind="error">{issue}</Notice>}
      <button className="button primary" disabled={busy || !ready}>
        核验并导入
      </button>
    </form>
  );
}

export function AccountLogin({
  title,
  renew,
  children,
  close,
  targets,
  onTarget,
  ...props
}: Omit<LoginProps, 'setBusy' | 'busy'> & {
  title: string;
  renew: boolean;
  children: ReactNode;
  close: () => void;
  targets?: { id: string; label: string }[];
  onTarget?: (id: string) => void;
}) {
  const [method, setMethod] = useState<Method | null>(null);
  const [busy, setBusy] = useState(false);
  const secure =
    window.location.protocol === 'https:' ||
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  useEffect(() => {
    const clear = () => {
      setMethod(null);
      setBusy(false);
    };
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, []);
  return (
    <Dialog
      title={title}
      close={() => {
        if (!busy) close();
      }}
    >
      {renew && <Notice>请使用原账号重新登录。如需换号，请先解绑。</Notice>}
      {!method && targets && targets.length > 1 && (
        <label className="field">
          新账号编号（可选）
          <select
            aria-label="新账号编号"
            value={props.id}
            disabled={busy}
            onChange={(event) => onTarget?.(event.target.value)}
          >
            {targets.map((target) => (
              <option key={target.id} value={target.id}>
                {target.label}
              </option>
            ))}
          </select>
          <small className="hint">默认自动分配；编号只用于区分账号，不代表角色或数量上限。</small>
        </label>
      )}
      {method ? (
        <button className="link-button" disabled={busy} onClick={() => setMethod(null)}>
          <ArrowLeft size={16} />
          切换登录方式
        </button>
      ) : (
        <>
          <p className="muted">选择登录方式</p>
          {methods.map(({ id, title, hint, Icon }) => (
            <button
              key={id}
              aria-label={title}
              className="login-method"
              disabled={id !== 'qr' && !secure}
              onClick={() => setMethod(id)}
            >
              <Icon size={22} />
              <span>
                <strong>{title}</strong>
                <small>{hint}</small>
              </span>
              <ChevronRight size={17} />
            </button>
          ))}
          {!secure && (
            <Notice>手机和 CK 登录仅限 HTTPS 或本机回环地址。请通过安全连接访问面板。</Notice>
          )}
        </>
      )}
      {method === 'qr' && children}
      {method === 'sms' && <PhoneLogin {...props} busy={busy} setBusy={setBusy} />}
      {method === 'session' && <SessionLogin {...props} busy={busy} setBusy={setBusy} />}
      {busy && (
        <span className="row center" role="status">
          <LoaderCircle className="spin" size={16} />
          正在处理，请稍候…
        </span>
      )}
      <button className="button" disabled={busy} onClick={close}>
        取消绑定
      </button>
    </Dialog>
  );
}
