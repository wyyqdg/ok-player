'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const runtime = require('../task-runtime');
const { PanelError, cleanText } = require('./errors');

const SLOTS = ['account3', 'account1', 'account2'];
const QR_TTL = 120000;

function requireSlot(id) {
  if (!SLOTS.includes(id)) throw new PanelError(400, '账号位置无效');
}

function validate(accounts) {
  if (!Array.isArray(accounts) || accounts.length > SLOTS.length)
    throw new PanelError(400, '账号文件格式错误');
  const slots = new Set();
  const users = new Set();
  for (const account of accounts) {
    requireSlot(account?.id);
    const userId = Number(account.userId);
    if (
      !/^\d+$/.test(String(account.userId)) ||
      !Number.isSafeInteger(userId) ||
      userId <= 0 ||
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
  let entries = validate(runtime.readJson(file, { accounts: [] }).accounts);
  const challenges = new Map();
  const failed = new Set();
  const find = (id) => entries.find((entry) => entry.id === id);

  function assertEditable() {
    if (!canEdit()) throw new PanelError(409, '请先停止正在执行的总控和后台播放');
  }

  function save(next) {
    assertEditable();
    validate(next);
    runtime.writeJson(file, { accounts: next });
    entries = next;
  }

  function summary() {
    return SLOTS.map((id) => {
      const entry = find(id);
      if (!entry) return { id, bound: false };
      return {
        id,
        bound: true,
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
      const rawUserId = profile?.userId;
      const userId =
        typeof rawUserId === 'number' || (typeof rawUserId === 'string' && /^\d+$/.test(rawUserId))
          ? Number(rawUserId)
          : NaN;
      if (!Number.isSafeInteger(userId) || userId <= 0 || (expected && userId !== Number(expected)))
        throw new Error();
      return {
        id,
        userId,
        nickname: cleanText(profile.nickname, 32),
        cookie,
        verifiedAt: now().toISOString(),
      };
    } catch {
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
      if (!find(item.id)) additions.push(await identify(item.id, item.cookie, item.userId));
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
      if (find(id) === entry) failed.add(id);
      throw error;
    }
    if (find(id) !== entry) throw new PanelError(409, '账号已变化，请重新核验');
    save(entries.map((item) => (item === entry ? verified : item)));
    failed.delete(id);
    return { verified: true };
  }

  async function begin(id, owner) {
    requireSlot(id);
    assertEditable();
    const ticket = { id: randomUUID(), owner, expires: now().getTime() + QR_TTL };
    challenges.set(id, ticket);
    try {
      const response = await api('/login/qr/key');
      const key = response?.data?.unikey;
      if (!key || typeof key !== 'string') throw new Error();
      const image = (await api('/login/qr/create', { key, qrimg: true }))?.data?.qrimg;
      if (typeof image !== 'string' || !image.startsWith('data:image/png;base64,'))
        throw new Error();
      if (challenges.get(id) !== ticket) throw new Error();
      ticket.key = key;
      return { ticket: ticket.id, expires: ticket.expires, image };
    } catch {
      if (challenges.get(id) === ticket) challenges.delete(id);
      throw new PanelError(502, '获取二维码失败，请稍后重试');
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
      save([...entries.filter((entry) => entry.id !== id), updated]);
      failed.delete(id);
      return { status: 'bound' };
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

  return {
    file,
    summary,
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
