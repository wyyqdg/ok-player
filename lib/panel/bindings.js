'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const runtime = require('../task-runtime');
const { PanelError, cleanText } = require('./errors');
const { artistId: parseArtistId, createArtistCatalog } = require('./artists');
const { artistSummary, readProfile, resolveArtist } = require('./artist-profile');
const { taskSources, readTasks } = require('./tasks');
const {
  loginLimits,
  phoneNumber,
  ownSession,
  sessionFields,
  SMS_TTL,
  RESEND_DELAY,
} = require('./account-login');

const { SLOTS, requireSlot } = require('./selection');
const QR_TTL = 120000;

function nextNumber(entries) {
  return entries.reduce((next, entry) => Math.max(next, Number(entry.id.slice(7)) + 1), 4);
}

function validate(accounts) {
  if (!Array.isArray(accounts)) throw new PanelError(400, '账号文件格式错误');
  const slots = new Set();
  const users = new Set();
  for (const account of accounts) {
    requireSlot(account?.id);
    const userId = runtime.parseUserId(account.userId);
    if (
      userId === null ||
      typeof account.cookie !== 'string' ||
      !account.cookie.trim() ||
      /[\r\n]/.test(account.cookie)
    ) {
      throw new PanelError(400, '账号缺少有效的身份或登录信息');
    }
    if (slots.has(account.id) || users.has(userId))
      throw new PanelError(409, '同一个网易云账号不能绑定到多个位置');
    slots.add(account.id);
    users.add(userId);
  }
  return accounts;
}

function createAccounts({
  stateDir,
  sourceFile,
  api,
  now,
  detail = createArtistCatalog({ api, now }).detail,
  canEdit = () => true,
}) {
  const file = path.join(stateDir, 'accounts.json');
  const saved = runtime.readJson(file, { accounts: [] });
  let entries = validate(saved.accounts);
  let revision = randomUUID();
  let next = Math.max(nextNumber(entries), saved.next ?? 4);
  const nextId = () => 'account' + next;
  const challenges = new Map();
  const limits = loginLimits(now);
  const starting = new Set();
  const failed = new Set();
  const querying = new Map();
  const find = (id) => entries.find((entry) => entry.id === id);

  function assertEditable(id) {
    if (!canEdit(id)) throw new PanelError(409, '请先停止正在执行的总控或该账号的播放');
  }

  function save(updated, id) {
    assertEditable(id);
    validate(updated);
    const number = Math.max(next, nextNumber(updated));
    runtime.writeJson(file, { accounts: updated, next: number });
    if (entries.length !== updated.length) revision = randomUUID();
    next = number;
    entries = updated;
  }

  function summary() {
    const ids = [...new Set([...SLOTS, ...entries.map((entry) => entry.id)])];
    return ids.map((id) => {
      const entry = find(id);
      if (!entry) return { id, bound: false };
      return {
        id,
        bound: true,
        remark: cleanText(entry.remark, 32),
        nickname: cleanText(entry.nickname, 32),
        ...artistSummary(entry),
        suffix: String(entry.userId).length > 3 ? String(entry.userId).slice(-3) : '***',
        verifiedAt: entry.verifiedAt ?? null,
        needsCheck: failed.has(id),
      };
    });
  }

  async function identify(id, cookie, expected, signal) {
    try {
      const response = await api('/user/account', { cookie }, { signal });
      const profile = readProfile(response, '身份核验');
      const userId = runtime.parseUserId(profile?.userId);
      const accountId = response.account?.id ?? response.data?.account?.id;
      if (
        userId === null ||
        (accountId != null && runtime.parseUserId(accountId) !== userId) ||
        (expected !== undefined && userId !== runtime.parseUserId(expected))
      )
        throw new Error();
      const artistId = runtime.parseUserId(profile.artistId);
      return {
        id,
        userId,
        nickname: cleanText(profile.nickname, 32),
        artistId,
        artistName: artistId ? cleanText(profile.artistName, 64) : '',
        cookie,
        verifiedAt: now().toISOString(),
      };
    } catch (error) {
      if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
      if (error instanceof runtime.TaskError && error.message.endsWith('code=-460'))
        throw new PanelError(422, '网易云要求安全验证，请先在官方 App 中确认');
      if (runtime.requiresLogin(error))
        throw new PanelError(422, '登录状态已失效，请重新登录该账号');
      throw new PanelError(422, '无法核对账号身份，请检查账号、网络或重新登录');
    }
  }

  const importAvailable = () =>
    Boolean(sourceFile && path.resolve(sourceFile) !== file && fs.existsSync(sourceFile));
  async function importLocal() {
    assertEditable();
    if (!importAvailable()) throw new PanelError(404, '服务器未配置可导入的账号文件');
    const before = entries;
    let legacy;
    try {
      legacy = validate(runtime.loadAccounts(sourceFile));
    } catch {
      throw new PanelError(422, '旧账号文件无效，请检查格式、UID 和账号分工');
    }
    const additions = [];
    for (const item of legacy) {
      if (!find(item.id)) {
        if (!SLOTS.includes(item.id) && Number(item.id.slice(7)) < next)
          throw new PanelError(409, '旧位置已被移除，请使用添加账号重新绑定');
        additions.push({
          ...(await identify(item.id, item.cookie, item.userId)),
          remark: cleanText(item.remark, 32),
        });
      }
    }
    if (before !== entries) throw new PanelError(409, '账号列表已变化，请重新导入');
    if (!additions.length) throw new PanelError(409, '没有可导入的空位置');
    save([...entries, ...additions]);
    for (const item of additions) challenges.delete(item.id);
    return { imported: additions.length };
  }

  async function tasks(id, group, signal) {
    requireSlot(id);
    const sources = taskSources(group);
    const entry = find(id);
    if (!entry) throw new PanelError(404, '请先绑定账号');
    if (querying.has(id) && !querying.get(id).aborted)
      throw new PanelError(409, '正在读取该账号的任务，请稍后再试');
    const check = () => {
      if (signal.aborted) throw new PanelError(408, '任务查询已取消或超时');
      if (find(id) !== entry) throw new PanelError(409, '账号已变化，请重新查询');
    };
    querying.set(id, signal);
    try {
      const verified = await identify(id, entry.cookie, entry.userId, signal);
      return await readTasks(
        sources,
        (route) =>
          api(
            route,
            {
              cookie: entry.cookie,
              ...(route === '/vip/tasks/v1' ? { id: verified.userId } : {}),
            },
            { signal },
          ),
        check,
        verified.userId,
      );
    } finally {
      if (querying.get(id) === signal) querying.delete(id);
    }
  }

  async function verify(id, artistInput) {
    requireSlot(id);
    assertEditable(id);
    const entry = find(id);
    if (!entry) throw new PanelError(404, '请先绑定账号');
    const candidate = typeof artistInput === 'string' ? parseArtistId(artistInput.trim()) : null;
    if (artistInput !== undefined && !candidate)
      throw new PanelError(400, '请填写网易云歌手主页链接或歌手 ID，不是用户主页或用户 ID');
    const check = () => {
      if (find(id) !== entry) throw new PanelError(409, '账号已变化，请重新核验');
      assertEditable(id);
    };
    let verified;
    try {
      verified = await identify(id, entry.cookie, entry.userId);
    } catch (error) {
      if (!runtime.isRateLimited(error) && find(id) === entry) failed.add(id);
      throw error;
    }
    check();
    const artist = await resolveArtist({
      api,
      detail,
      verified,
      previous: entry,
      candidate,
      refresh: true,
      isCurrent: () => find(id) === entry,
    });
    check();
    save(
      entries.map((item) =>
        item === entry ? { ...verified, ...artist, remark: entry.remark } : item,
      ),
      id,
    );
    failed.delete(id);
    return { verified: true, artistStatus: artist.artistStatus, artistIssue: artist.artistIssue };
  }

  function checkSlot(id) {
    requireSlot(id);
    assertEditable(id);
    if (!find(id) && !SLOTS.includes(id) && id !== nextId())
      throw new PanelError(409, '账号列表已变化，请刷新后添加');
    if (starting.has(id) || challenges.get(id)?.polling)
      throw new PanelError(409, '正在处理该位置的登录请求');
  }

  function issue(id, owner, kind, ttl) {
    const ticket = { id: randomUUID(), owner, kind, expires: now().getTime() + ttl };
    challenges.set(id, ticket);
    return ticket;
  }

  function discard(id, ticket) {
    if (challenges.get(id) === ticket) challenges.delete(id);
  }

  async function finish(id, ticket, cookie, expected) {
    const original = find(id);
    const current = () => valid(id, ticket.owner, ticket.id) && find(id) === original;
    if (!current()) return { status: 'expired' };
    const verified = await identify(id, cookie, expected ?? original?.userId);
    if (!current()) return { status: 'expired' };
    const artist = await resolveArtist({
      api,
      detail,
      verified,
      previous: original,
      isCurrent: current,
    });
    if (!current()) return { status: 'expired' };
    const updated = { ...verified, ...artist };
    challenges.delete(id);
    if (!original && !SLOTS.includes(id) && id !== nextId())
      throw new PanelError(409, '账号列表已变化，请刷新后添加');
    save(
      original
        ? entries.map((entry) =>
            entry === original ? { ...updated, remark: original.remark } : entry,
          )
        : [...entries, updated],
      id,
    );
    failed.delete(id);
    return { status: 'bound' };
  }

  function handleLimit(error) {
    if (runtime.isRateLimited(error)) {
      limits.pause();
      throw new runtime.RateLimitError();
    }
  }

  async function sendSms(id, owner, body) {
    checkSlot(id);
    const { phone, countrycode, key } = phoneNumber(body);
    limits.send(key);
    for (const [position, active] of challenges) {
      if (active.phoneKey === key) challenges.delete(position);
    }
    const ticket = issue(id, owner, 'sms', SMS_TTL);
    ticket.phoneKey = key;
    ticket.attempts = 0;
    starting.add(id);
    try {
      runtime.assertSuccess(
        await api('/captcha/sent', { phone, ctcode: countrycode }),
        '发送验证码',
      );
      if (!valid(id, owner, ticket.id)) throw new PanelError(409, '登录已取消，请重新获取验证码');
      const ttlMs = ticket.expires - now().getTime();
      return { ticket: ticket.id, ttlMs, resendMs: Math.max(0, RESEND_DELAY - SMS_TTL + ttlMs) };
    } catch (error) {
      discard(id, ticket);
      handleLimit(error);
      if (error instanceof PanelError) throw error;
      throw new PanelError(422, '短信发送未确认，请稍后重试或使用扫码登录');
    } finally {
      starting.delete(id);
    }
  }

  async function confirmSms(id, owner, body) {
    checkSlot(id);
    const ticket = challenges.get(id);
    if (ticket?.kind !== 'sms' || !valid(id, owner, body?.ticket))
      throw new PanelError(409, '短信登录已失效，请重新获取验证码');
    const { phone, countrycode, key } = phoneNumber(body);
    const { captcha } = body;
    if (ticket.phoneKey !== key || typeof captcha !== 'string' || !/^[0-9]{4,8}$/.test(captcha))
      throw new PanelError(400, '请核对接收短信的号码和验证码格式');
    limits.check();
    ticket.polling = true;
    ticket.attempts++;
    let response;
    try {
      response = runtime.assertSuccess(
        await api('/login/cellphone', { phone, countrycode, captcha }),
        '短信登录',
      );
    } catch (error) {
      ticket.polling = false;
      if (ticket.attempts >= 3 || runtime.isRateLimited(error)) discard(id, ticket);
      handleLimit(error);
      if (ticket.attempts >= 3) throw new PanelError(409, '验证次数已用完，请重新获取验证码');
      throw new PanelError(422, '短信登录未通过，请核对验证码或改用扫码登录');
    }
    try {
      const result = await finish(id, ticket, sessionFields(response.cookie));
      if (result.status !== 'bound') throw new PanelError(409, '短信登录已失效，请重新获取验证码');
      return result;
    } catch (error) {
      handleLimit(error);
      if (error instanceof PanelError && error.status !== 409)
        throw new PanelError(409, '短信已验证但未能核对账号，请确认是原账号后重新登录');
      throw error;
    } finally {
      discard(id, ticket);
    }
  }

  async function importSession(id, owner, body) {
    checkSlot(id);
    const { userId, cookie } = ownSession(body);
    if (find(id) && runtime.parseUserId(find(id).userId) !== userId)
      throw new PanelError(409, '重新登录必须使用原账号');
    limits.importOne();
    const ticket = issue(id, owner, 'import', QR_TTL);
    ticket.polling = true;
    try {
      const result = await finish(id, ticket, cookie, userId);
      if (result.status !== 'bound') throw new PanelError(409, '导入已取消，请刷新后确认');
      return result;
    } catch (error) {
      handleLimit(error);
      throw error;
    } finally {
      discard(id, ticket);
    }
  }

  async function begin(id, owner) {
    checkSlot(id);
    starting.add(id);
    const ticket = issue(id, owner, 'qr', QR_TTL);
    try {
      const response = runtime.assertSuccess(await api('/login/qr/key'), '二维码签发');
      const key = response?.data?.unikey;
      if (!key || typeof key !== 'string') throw new Error();
      if (challenges.get(id) !== ticket || ticket.expires <= now().getTime()) throw new Error();
      const created = runtime.assertSuccess(
        await api('/login/qr/create', { key, qrimg: true }),
        '二维码生成',
      );
      const image = created.data?.qrimg;
      if (typeof image !== 'string' || !image.startsWith('data:image/png;base64,'))
        throw new Error();
      const ttlMs = ticket.expires - now().getTime();
      if (challenges.get(id) !== ticket || ttlMs <= 0) throw new Error();
      ticket.key = key;
      return { ticket: ticket.id, expires: ticket.expires, ttlMs, image };
    } catch (error) {
      discard(id, ticket);
      if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
      throw new PanelError(502, '获取二维码失败，请稍后重试');
    } finally {
      starting.delete(id);
    }
  }

  function valid(id, owner, ticket) {
    const current = challenges.get(id);
    return (
      current &&
      current.owner === owner &&
      current.id === ticket &&
      current.expires > now().getTime()
    );
  }

  async function poll(id, owner, ticket) {
    requireSlot(id);
    if (!valid(id, owner, ticket) || challenges.get(id).kind !== 'qr') return { status: 'expired' };
    const current = challenges.get(id);
    if (current.polling) throw new PanelError(409, '正在查询扫码状态');
    current.polling = true;
    try {
      const response = await api('/login/qr/check', { key: current.key });
      if (!valid(id, owner, ticket)) return { status: 'expired' };
      if (runtime.isRateLimited(response)) throw new runtime.RateLimitError();
      switch (Number(response.code)) {
        case 800:
          challenges.delete(id);
          return { status: 'expired' };
        case 801:
          return { status: 'waiting' };
        case 802:
          return { status: 'scanned' };
        case 803:
          break;
        default:
          throw new PanelError(502, '扫码状态异常，请刷新二维码');
      }
      if (typeof response.cookie !== 'string' || !response.cookie.trim())
        throw new PanelError(422, '扫码未返回有效登录信息');
      return await finish(id, current, response.cookie);
    } catch (error) {
      if (runtime.isRateLimited(error)) {
        if (challenges.get(id) === current) challenges.delete(id);
        throw new runtime.RateLimitError();
      }
      throw error;
    } finally {
      current.polling = false;
    }
  }

  function cancel(owner, ticket, slot) {
    if (slot !== undefined) requireSlot(slot);
    for (const [id, current] of challenges) {
      if (slot !== undefined && slot !== id) continue;
      if (current.owner === owner && (!ticket || ticket === current.id)) challenges.delete(id);
    }
  }

  function remove(id) {
    requireSlot(id);
    save(
      entries.filter((entry) => entry.id !== id),
      id,
    );
    failed.delete(id);
    challenges.delete(id);
  }

  function rename(id, remark) {
    requireSlot(id);
    if (!find(id)) throw new PanelError(404, '请先绑定账号');
    if (typeof remark !== 'string' || remark.length > 32 || cleanText(remark, 32) !== remark)
      throw new PanelError(400, '备注最多 32 个字符，请勿包含链接、长号码或登录信息');
    save(
      entries.map((entry) => (entry.id === id ? { ...entry, remark: remark.trim() } : entry)),
      id,
    );
  }

  return {
    file,
    summary,
    revision: () => revision,
    rename,
    nextId,
    sendSms,
    confirmSms,
    importSession,
    begin,
    poll,
    tasks,
    verify,
    remove,
    cancel,
    importLocal,
    importAvailable,
    get: () => entries,
  };
}

module.exports = { createAccounts, SLOTS };
