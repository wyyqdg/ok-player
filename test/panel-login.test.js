'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  requirePrivateTransport,
  loginLimits,
  phoneNumber,
  sessionFields,
  ownSession,
} = require('../lib/panel/account-login');

test('登录仅接受 HTTPS 或本机回环来源，不允许外部明文接口', (context) => {
  const saved = process.env.PROJECT_API_URL;
  context.after(() => {
    if (saved === undefined) delete process.env.PROJECT_API_URL;
    else process.env.PROJECT_API_URL = saved;
  });
  delete process.env.PROJECT_API_URL;
  let accepted = 0;
  const origin = (value) => ({ get: () => value });
  const next = () => accepted++;
  for (const value of [
    'https://panel.example',
    'http://localhost:8787',
    'http://127.0.0.1:1',
    'http://[::1]:8787',
  ])
    requirePrivateTransport(origin(value), {}, next);
  assert.equal(accepted, 4);
  for (const value of [
    undefined,
    '',
    'not a URL',
    'http://localhost.example',
    'http://panel.example',
    'ftp://localhost',
  ])
    assert.throws(() => requirePrivateTransport(origin(value), {}, next), { status: 403 });
  for (const address of ['http://api.example', 'invalid']) {
    process.env.PROJECT_API_URL = address;
    assert.throws(() => requirePrivateTransport(origin('https://panel.example'), {}, next), {
      status: 403,
    });
  }
  process.env.PROJECT_API_URL = 'http://127.0.0.1:3000';
  requirePrivateTransport(origin('https://panel.example'), {}, next);
  assert.equal(accepted, 5);
});

test('手机号与 CK 严格校验且不从不可信字段推断身份', () => {
  for (const body of [
    null,
    {},
    { phone: 2025550100 },
    { phone: '2025550100', countrycode: 1 },
    { phone: '12025550100', countrycode: '0' },
    { phone: '2025550100', countrycode: '1234' },
    { phone: '2025550100' },
  ]) {
    assert.throws(() => phoneNumber(body), { status: 400 });
  }
  const parsed = phoneNumber({ phone: '2025550100', countrycode: '1' });
  assert.equal(parsed.phone, '2025550100');
  assert.equal(parsed.countrycode, '1');
  assert.match(parsed.key, /^[a-f0-9]{64}$/);
  assert.ok(!parsed.key.includes(parsed.phone));
  const supplied = 'other=ignored; __csrf=fixture; MUSIC_U=demo%2Fvalue==';
  assert.equal(sessionFields(supplied), '__csrf=fixture; MUSIC_U=demo%2Fvalue==');
  for (const value of [
    null,
    1,
    {},
    '',
    'MUSIC_U=',
    'MUSIC_A=only',
    'MUSIC_U=with space',
    'MUSIC_U=one; MUSIC_U=two',
    'MUSIC_U=one; __csrf=two; __csrf=three',
    'MUSIC_U=one' + String.fromCharCode(13) + 'another',
  ]) {
    assert.throws(() => sessionFields(value), { status: 400 });
  }
  assert.deepEqual(ownSession({ userId: '42', cookie: supplied, ownAccount: true }), {
    userId: 42,
    cookie: sessionFields(supplied),
  });
  for (const userId of [true, [], {}, '1.0', -1, 0, '9007199254740992'])
    assert.throws(() => ownSession({ userId, cookie: supplied, ownAccount: true }), {
      status: 400,
    });
});

test('短信频率按号码与整个服务限制，失败导入也计数且暂停会恢复', () => {
  let time = 0;
  const limits = loginLimits(() => new Date(time));
  limits.send('first');
  assert.throws(() => limits.send('first'), { status: 429 });
  time = 60000;
  limits.send('first');
  time = 120000;
  limits.send('first');
  time = 180000;
  assert.throws(() => limits.send('first'), { status: 429 });
  for (const key of ['second', 'third', 'fourth']) limits.send(key);
  assert.throws(() => limits.send('fifth'), { status: 429 });
  time = 800000;
  limits.send('first');
  for (let count = 0; count < 5; count++) limits.importOne();
  assert.throws(() => limits.importOne(), { status: 429 });
  limits.pause();
  assert.throws(() => limits.check(), { status: 429 });
  time += 60000;
  limits.check();
  limits.importOne();
});
