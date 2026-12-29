'use strict';

const { createHash } = require('node:crypto');
const runtime = require('../task-runtime');
const { PanelError } = require('./errors');

const SMS_TTL = 300000;
const RESEND_DELAY = 60000;

function privateTransport(address) {
  if (!address || !URL.canParse(address)) return false;
  const url = new URL(address);
  return (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  );
}

function requirePrivateTransport(req, _res, next) {
  const upstream = process.env.PROJECT_API_URL;
  if (!privateTransport(req.get('origin')) || (upstream && !privateTransport(upstream)))
    throw new PanelError(403, '请使用 HTTPS 或本机回环地址连接面板和接口服务');
  next();
}

function phoneNumber(body) {
  const { phone, countrycode = '86' } = body ?? {};
  if (
    typeof countrycode !== 'string' ||
    !/^[1-9][0-9]{0,2}$/.test(countrycode) ||
    typeof phone !== 'string' ||
    !/^[0-9]{5,14}$/.test(phone) ||
    phone.length + countrycode.length > 15 ||
    (countrycode === '86' && !/^1[3-9][0-9]{9}$/.test(phone))
  )
    throw new PanelError(400, '请分别填写国际区号和有效手机号');
  const key = createHash('sha256')
    .update(countrycode + phone)
    .digest('hex');
  return { phone, countrycode, key };
}

function sessionFields(value) {
  if (typeof value !== 'string' || !value || /[\r\n]/.test(value))
    throw new PanelError(400, '登录信息格式不正确');
  const fields = new Map();
  for (const part of value.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    if (name !== 'MUSIC_U' && name !== '__csrf') continue;
    const token = part.slice(separator + 1).trim();
    if (fields.has(name) || !/^[A-Za-z0-9._~%+/=-]{1,3072}$/.test(token))
      throw new PanelError(400, '登录信息重复或格式有误');
    fields.set(name, token);
  }
  if (!fields.has('MUSIC_U')) throw new PanelError(400, '缺少有效的网易云登录信息');
  return Array.from(fields, ([name, token]) => name + '=' + token).join('; ');
}

function loginLimits(now) {
  let sends = [];
  let imports = [];
  let pausedUntil = 0;
  function check() {
    const time = now().getTime();
    if (time < pausedUntil) throw new PanelError(429, '平台已限流，稍后再试');
    return time;
  }
  return {
    check,
    pause() {
      pausedUntil = now().getTime() + RESEND_DELAY;
    },
    send(key) {
      const time = check();
      sends = sends.filter((entry) => time - entry.time < 600000);
      const same = sends.filter((entry) => entry.key === key);
      if (same.length && time - same.at(-1).time < RESEND_DELAY)
        throw new PanelError(429, '同一号码发送间隔为 60 秒，请稍后再试');
      if (sends.length >= 6 || same.length >= 3)
        throw new PanelError(429, '验证码请求过于频繁，请 10 分钟后再试');
      sends.push({ time, key });
    },
    importOne() {
      const time = check();
      imports = imports.filter((start) => time - start < 60000);
      if (imports.length >= 5) throw new PanelError(429, '导入过于频繁，请一分钟后再试');
      imports.push(time);
    },
  };
}

function ownSession(body) {
  const userId = runtime.parseUserId(body?.userId);
  if (body?.ownAccount !== true || userId === null)
    throw new PanelError(400, '请确认是本人账号并填写正确的网易云 UID');
  return { userId, cookie: sessionFields(body.cookie) };
}

module.exports = {
  requirePrivateTransport,
  loginLimits,
  phoneNumber,
  ownSession,
  sessionFields,
  SMS_TTL,
  RESEND_DELAY,
};
