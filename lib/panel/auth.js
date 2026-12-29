'use strict';

const { randomBytes, timingSafeEqual, createHash } = require('node:crypto');
const { PanelError } = require('./errors');

const ttl = 12 * 60 * 60 * 1000;
const digest = (value) => createHash('sha256').update(value).digest();

function authentication({ secret, origin, now, revoke }) {
  if (typeof secret !== 'string' || secret.trim().length < 16 || secret.length > 512) {
    throw new Error('请设置 16 至 512 字符的 PANEL_SECRET 或 PANEL_SECRET_FILE');
  }
  if (origin && (new URL(origin).origin !== origin || !/^https?:\/\//.test(origin)))
    throw new Error('PANEL_ORIGIN 应为完整来源，不含路径和结尾斜杠');
  const expected = digest(secret);
  const sessions = new Map();
  const attempts = new Map();
  const secure = origin?.startsWith('https://') === true;
  const cookieName = secure ? '__Host-ok_panel' : 'ok_panel';
  const options = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  function discard(key) {
    if (sessions.delete(key)) revoke(key);
  }
  function sessionFrom(req) {
    const cookie = (req.get('cookie') ?? '')
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + '='));
    return cookie?.slice(cookieName.length + 1);
  }
  function protect(req, _res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const from = req.get('origin');
      const permitted = origin
        ? from === origin
        : !from || from === 'http://' + req.get('host') || from === 'https://' + req.get('host');
      if (!permitted || req.get('x-ok-player') !== 'panel' || !req.is('application/json'))
        throw new PanelError(403, '请求来源或格式无效');
    }
    next();
  }
  function login(req, res) {
    const time = now().getTime();
    for (const [key, deadline] of sessions) if (deadline <= time) discard(key);
    for (const [addr, entry] of attempts) if (entry.until <= time) attempts.delete(addr);
    const address = req.socket.remoteAddress;
    const hit = attempts.get(address) ?? { count: 0, until: time + 60000 };
    if (hit.count >= 8 || attempts.size >= 1024)
      throw new PanelError(429, '登录尝试过于频繁，请一分钟后再试');
    if (
      typeof req.body?.secret !== 'string' ||
      !timingSafeEqual(digest(req.body.secret), expected)
    ) {
      hit.count++;
      attempts.set(address, hit);
      throw new PanelError(401, '管理密钥有误');
    }
    attempts.delete(address);
    discard(sessionFrom(req));
    if (sessions.size >= 12) discard(sessions.keys().next().value);
    const key = randomBytes(32).toString('hex');
    sessions.set(key, time + ttl);
    res.cookie(cookieName, key, { ...options, maxAge: ttl }).json({ ok: true });
  }
  function authorize(req, _res, next) {
    const key = sessionFrom(req);
    if (!key || !sessions.has(key) || sessions.get(key) <= now().getTime()) {
      discard(key);
      throw new PanelError(401, '请登录管理面板');
    }
    req.sessionId = key;
    next();
  }
  function logout(req, res) {
    discard(req.sessionId);
    res.clearCookie(cookieName, options).json({ ok: true });
  }
  return { protect, login, authorize, logout };
}

module.exports = { authentication };
