'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const runtime = require('../task-runtime');
const { PanelError, cleanText } = require('./errors');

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

function createAccounts({ stateDir, sourceFile, api, now, canEdit = () => true }) {
  const file = path.join(stateDir, 'accounts.json');
  const saved = runtime.readJson(file, { accounts: [] });
  let entries = validate(saved.accounts);
  let revision = randomUUID();
  let next = Math.max(nextNumber(entries), saved.next ?? 4);
  const nextId = () => 'account' + next;
  const challenges = new Map();
  const starting = new Set();
  const failed = new Set();
  const find = (id) => entries.find((entry) => entry.id === id);

  function assertEditable() {
    if (!canEdit()) throw new PanelError(409, '请先停止正在执行的总控和后台播放');
  }

  function save(updated) {
    assertEditable();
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
        suffix: String(entry.userId).length > 3 ? String(entry.userId).slice(-3) : '***',
        verifiedAt: entry.verifiedAt ?? null,
        needsCheck: failed.has(id),
      };
    });
  }

  async function identify(id, cookie, expected) {
    try {
      const response = runtime.assertSuccess(await api('/user/account', { cookie }), '身份核验');
      const profile = response.profile ?? response.data?.profile;
      const userId = runtime.parseUserId(profile?.userId);
      if (userId === null || (expected !== undefined && userId !== runtime.parseUserId(expected)))
        throw new Error();
      return {
        id,
        userId,
        nickname: cleanText(profile.nickname, 32),
        cookie,
        verifiedAt: now().toISOString(),
      };
    } catch (error) {
      if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
      throw new PanelError(422, '无法核对账号身份，请检查网络或重新扫码');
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
          throw new PanelError(409, '旧位置已被移除，请使用新增账号扫码绑定');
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

  async function verify(id) {
    requireSlot(id);
    assertEditable();
    const entry = find(id);
    if (!entry) throw new PanelError(404, '请先绑定账号');
    let verified;
    try {
      verified = await identify(id, entry.cookie, entry.userId);
    } catch (error) {
      if (!runtime.isRateLimited(error) && find(id) === entry) failed.add(id);
      throw error;
    }
    if (find(id) !== entry) throw new PanelError(409, '账号已变化，请重新核验');
    save(entries.map((item) => (item === entry ? { ...verified, remark: entry.remark } : item)));
    failed.delete(id);
    return { verified: true };
  }

  async function begin(id, owner) {
    requireSlot(id);
    assertEditable();
    if (!find(id) && !SLOTS.includes(id) && id !== nextId())
      throw new PanelError(409, '账号列表已变化，请刷新后添加');
    if (starting.has(id)) throw new PanelError(409, '二维码正在生成，请勿重复获取');
    starting.add(id);
    const ticket = { id: randomUUID(), owner, expires: now().getTime() + QR_TTL };
    challenges.set(id, ticket);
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
      if (challenges.get(id) === ticket) challenges.delete(id);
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
    if (!valid(id, owner, ticket)) return { status: 'expired' };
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
      const updated = await identify(id, response.cookie, find(id)?.userId);
      if (!valid(id, owner, ticket)) return { status: 'expired' };
      challenges.delete(id);
      const original = find(id);
      if (!original && !SLOTS.includes(id) && id !== nextId())
        throw new PanelError(409, '账号列表已变化，请刷新后添加');
      save(
        original
          ? entries.map((entry) =>
              entry === original ? { ...updated, remark: original.remark } : entry,
            )
          : [...entries, updated],
      );
      failed.delete(id);
      return { status: 'bound' };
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
    save(entries.filter((entry) => entry.id !== id));
    failed.delete(id);
    challenges.delete(id);
  }

  function rename(id, remark) {
    requireSlot(id);
    if (!find(id)) throw new PanelError(404, '请先绑定账号');
    if (typeof remark !== 'string' || remark.length > 32 || cleanText(remark, 32) !== remark)
      throw new PanelError(400, '备注最多 32 个字符，请勿包含链接、长号码或登录信息');
    save(entries.map((entry) => (entry.id === id ? { ...entry, remark: remark.trim() } : entry)));
  }

  return {
    file,
    summary,
    revision: () => revision,
    rename,
    nextId,
    begin,
    poll,
    verify,
    remove,
    cancel,
    importLocal,
    importAvailable,
    get: () => entries,
  };
}

module.exports = { createAccounts, SLOTS };
