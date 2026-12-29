'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { createPanel } = require('../lib/panel/server');

async function fixture(context, origin, options = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-http-'));
  const sourceFile = path.join(stateDir, 'legacy.json');
  const secret = randomUUID();
  let clock = Date.parse('2026-12-03T00:15:00Z');
  const now = () => new Date(clock);
  const qr = { code: 801, slot: 3 };
  const calls = [];
  const api = async (route, body = {}) => {
    calls.push(route);
    switch (route) {
      case '/login/qr/key':
        return { code: 200, data: { unikey: 'test-key' } };
      case '/login/qr/create':
        return { code: 200, data: { qrimg: 'data:image/png;base64,dGVzdA==' } };
      case '/login/qr/check':
        return { code: qr.code, cookie: 'fake-account-' + qr.slot };
      case '/user/account':
        return {
          code: 200,
          profile: { userId: 1000000 + Number(body.cookie.slice(-1)), nickname: '演示账号' },
        };
      case '/vip/sign':
        return { code: 200, signed: true, taskSign: { code: 200 }, checkinDetail: { code: 200 } };
      case '/listentogether/status':
        return { code: 200, data: { roomInfo: null } };
      default:
        return { code: 200 };
    }
  };
  const panel = createPanel({ stateDir, sourceFile, secret, now, api, origin, ...options });
  const server = panel.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  context.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await panel.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  let current = '';
  async function request(route, method = 'GET', body = {}, extra = {}) {
    const headers = {
      'content-type': 'application/json',
      'x-ok-player': 'panel',
      origin: origin ?? base,
      cookie: current,
      ...extra,
    };
    const response = await fetch(base + '/control' + route, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    const value = await response.json();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.ok(!JSON.stringify(value).includes(secret));
    assert.doesNotMatch(JSON.stringify(value), /fake-account|test-key|100000[123]/);
    return { status: response.status, value, headers: response.headers };
  }
  async function login() {
    const response = await request('/login', 'POST', { secret });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    current = cookie.split(';')[0];
    return cookie;
  }
  return {
    panel,
    request,
    login,
    sourceFile,
    qr,
    calls,
    base,
    advance: (ms) => {
      clock += ms;
    },
  };
}

async function bind(app, number, identity = number) {
  app.qr.code = 803;
  app.qr.slot = identity;
  const route = '/accounts/account' + number;
  const issued = await app.request(route + '/qr', 'POST');
  assert.equal(issued.status, 200);
  const result = await app.request(route + '/poll', 'POST', { ticket: issued.value.ticket });
  assert.equal(result.value.status, 'bound');
}

test('扩展扫码位置、备注保留、独立签到账本和按账号历史', async (context) => {
  const app = await fixture(context);
  await app.login();
  const { request, panel, calls } = app;
  assert.equal((await request('/accounts/account9/qr', 'POST')).status, 409);
  for (const number of [3, 1, 2, 4]) await bind(app, number);
  const detail = async () => (await request('/overview')).value;
  assert.equal((await detail()).nextAccountId, 'account5');
  assert.equal((await request('/accounts/account4', 'PUT', { remark: '备用手机' })).status, 200);
  assert.equal(
    (await request('/accounts/account4', 'PUT', { remark: 'a'.repeat(33) })).status,
    400,
  );
  await request('/accounts/account4/verify', 'POST');
  await bind(app, 4);
  assert.equal(
    (await detail()).accounts.find((entry) => entry.id === 'account4').remark,
    '备用手机',
  );
  const run = async (accountIds) => {
    const result = await request('/runs', 'POST', { profile: 'signin', mode: 'run', accountIds });
    await panel.controller.wait();
    return result.status;
  };
  for (const invalid of [[], ['account4', 'account4'], ['../'], ['account1', 'account5'], [null]])
    assert.ok([400, 422].includes(await run(invalid)));
  assert.equal((await detail()).history.length, 0);
  assert.equal(await run(['account4', 'account1', 'account3']), 202);
  assert.deepEqual(
    (await detail()).history.map((record) => record.accountId),
    ['account3', 'account1', 'account4'],
  );
  assert.equal(await run(['account1', 'account4']), 202);
  assert.equal(calls.filter((route) => route === '/daily_signin').length, 3);
  const history = (await request('/runs?accountId=account4')).value;
  assert.deepEqual(
    history.map((record) => record.status),
    ['completed', 'completed'],
  );
  assert.ok(history.every((record) => record.accountId === 'account4'));
  await request('/accounts/account4', 'DELETE');
  assert.equal((await request('/accounts/account4/qr', 'POST')).status, 409);
  await bind(app, 5, 4);
  await run(['account5']);
  assert.equal(calls.filter((route) => route === '/daily_signin').length, 3);
  await request('/accounts/account1', 'DELETE');
  await bind(app, 1, 6);
  await run(['account1']);
  assert.equal(calls.filter((route) => route === '/daily_signin').length, 4);
});

test('旧根目录快照只由同一身份复用，跨窗口旧选择不能操作新身份', async (context) => {
  const app = await fixture(context);
  await app.login();
  const { request, panel, sourceFile, calls } = app;
  await bind(app, 3);
  await bind(app, 1);
  const accountsRevision = (await request('/overview')).value.accountsRevision;
  const snapshot = {
    version: 1,
    profile: 'signin',
    date: '2026-12-03',
    accountIds: { account3: 1000003 },
    signinItems: Object.fromEntries(
      ['daily', 'vip', 'yunbei', 'growth', 'musician'].map((key) => [key, { status: 'completed' }]),
    ),
    claims: {},
    stages: {},
  };
  const file = path.join(path.dirname(sourceFile), 'daily-state.json');
  fs.writeFileSync(file, JSON.stringify(snapshot));
  const body = {
    mode: 'run',
    profile: 'signin',
    accountIds: ['account3', 'account1'],
    accountsRevision,
  };
  assert.equal((await request('/runs', 'POST', body)).status, 202);
  await panel.controller.wait();
  assert.equal(calls.filter((route) => route === '/daily_signin').length, 1);
  assert.equal(JSON.parse(fs.readFileSync(file)).accountIds.account3, 1000003);
  await request('/accounts/account3', 'DELETE');
  await bind(app, 3, 6);
  assert.equal((await request('/runs', 'POST', body)).status, 409);
  assert.equal(
    (
      await request('/schedule', 'PUT', {
        enabled: true,
        time: '08:30',
        profile: 'signin',
        accountsRevision,
      })
    ).status,
    409,
  );
  assert.equal((await request('/accounts/account3', 'DELETE', { accountsRevision })).status, 409);
  assert.equal(
    (await request('/accounts/account3', 'PUT', { remark: '备注', accountsRevision })).status,
    409,
  );
  assert.equal(calls.filter((route) => route === '/daily_signin').length, 1);
});

test('仅一起听只读模式核验两位搭档，不提交签到或启动进程', async (context) => {
  const readdir = fs.readdirSync;
  context.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readdir.call(fs, directory, ...args),
  );
  const app = await fixture(context, undefined, { supportsPlayback: true });
  await app.login();
  await bind(app, 1);
  await bind(app, 4);
  app.calls.length = 0;
  const response = await app.request('/runs', 'POST', {
    mode: 'check',
    profile: 'together',
    accountIds: ['account4'],
    pair: ['account4', 'account1'],
  });
  assert.equal(response.status, 202);
  await app.panel.controller.wait();
  assert.deepEqual(app.calls, [
    '/user/account',
    '/user/account',
    '/listentogether/status',
    '/listentogether/status',
  ]);
  const overview = (await app.request('/overview')).value;
  assert.equal(overview.latest.stages.together.status, 'pending');
  assert.ok(overview.workers.every((worker) => !worker.running));
});

test('完整总控可交换搭档，单独一起听只需两人；计划引用的成员不可解绑', async (context) => {
  const selections = [];
  const app = await fixture(context, undefined, {
    supportsPlayback: true,
    run: async ({ selected }) => {
      selections.push(selected.map((entry) => [entry.id, entry.slot, entry.userId]));
      return { status: 'completed', message: 'done' };
    },
  });
  await app.login();
  for (const number of [1, 2, 4]) await bind(app, number);
  const { request, panel } = app;
  const full = {
    profile: 'full',
    mode: 'run',
    accountIds: ['account1'],
    pair: ['account4', 'account2'],
  };
  for (const pair of [
    ['account1', 'account2'],
    ['account4', 'account4'],
    ['account4'],
    ['account3', 'account4'],
  ])
    assert.ok([400, 422].includes((await request('/runs', 'POST', { ...full, pair })).status));
  assert.equal((await request('/runs', 'POST', full)).status, 202);
  await panel.controller.wait();
  assert.deepEqual(selections[0], [
    ['account1', 'account4', 1000004],
    ['account2', 'account2', 1000002],
    ['account3', 'account1', 1000001],
  ]);
  const schedule = {
    profile: 'together',
    accountId: 'account2',
    pair: ['account2', 'account4'],
    time: '08:30',
    enabled: true,
    revision: 0,
  };
  assert.equal((await request('/schedule', 'PUT', schedule)).status, 200);
  assert.equal((await request('/accounts/account4', 'DELETE')).status, 409);
  assert.equal((await request('/accounts/account1', 'DELETE')).status, 200);
  app.advance(900000);
  panel.controller.tick();
  await panel.controller.wait();
  assert.deepEqual(selections[1], [
    ['account1', 'account2', 1000002],
    ['account2', 'account4', 1000004],
  ]);
  const overview = (await request('/overview')).value;
  assert.deepEqual(overview.latest.pair, schedule.pair);
  assert.equal(overview.schedule.enabled, false);
  assert.equal(overview.schedules.find((plan) => plan.accountId === 'account2').enabled, true);
});

test('未登录不能控制面板，没有公开的原始 API，登出和过期会撤销访问', async (context) => {
  const app = await fixture(context);
  assert.equal((await fetch(app.base + '/healthz')).status, 200);
  assert.equal((await fetch(app.base + '/api/user/account')).status, 404);
  assert.equal((await app.request('/overview')).status, 401);
  assert.equal((await app.request('/login', 'POST', { secret: 'invalid' })).status, 401);
  await app.login();
  assert.equal(
    (await app.request('/runs', 'POST', {}, { origin: 'https://other.test' })).status,
    403,
  );
  assert.equal((await app.request('/runs', 'POST', {}, { 'x-ok-player': '' })).status, 403);
  assert.equal((await app.request('/overview')).status, 200);
  assert.equal((await app.request('/logout', 'POST')).status, 200);
  assert.equal((await app.request('/routes')).status, 401);
  await app.login();
  app.advance(13 * 3600000);
  assert.equal((await app.request('/overview')).status, 401);
  assert.equal(app.calls.length, 0);
});

test('HTTPS 反向代理使用 Secure 主机会话，拒绝错误来源并限制失败频率', async (context) => {
  const app = await fixture(context, 'https://panel.example.test');
  const cookie = await app.login();
  assert.match(cookie, /^__Host-ok_panel=/);
  assert.match(cookie, /; Secure/);
  assert.equal((await app.request('/logout', 'POST', {}, { origin: app.base })).status, 403);
  assert.equal((await app.request('/logout', 'POST')).status, 200);
  for (let attempt = 0; attempt < 8; attempt++) {
    assert.equal((await app.request('/login', 'POST', {})).status, 401);
  }
  assert.equal((await app.request('/login', 'POST', {})).status, 429);
  app.advance(60001);
  await app.login();
  assert.equal(app.calls.length, 0);
});

test('A3 扫码确认、只读核验、手动签到、历史明细及定时计划端到端', async (context) => {
  const app = await fixture(context);
  await app.login();
  const request = app.request;
  const options = { profile: 'signin', mode: 'run' };
  assert.equal((await request('/runs', 'POST', options)).status, 422);
  const { ticket, image } = (await request('/accounts/account3/qr', 'POST')).value;
  assert.ok(image.startsWith('data:image/png'));
  for (const [code, status] of [
    [801, 'waiting'],
    [802, 'scanned'],
    [803, 'bound'],
    [803, 'expired'],
  ]) {
    app.qr.code = code;
    assert.equal(
      (await request('/accounts/account3/poll', 'POST', { ticket })).value.status,
      status,
    );
  }
  assert.equal((await request('/accounts/account3/verify', 'POST')).status, 200);
  assert.equal((await request('/runs', 'POST', { ...options, mode: 'check' })).status, 202);
  await app.panel.controller.wait();
  assert.ok(!app.calls.includes('/daily_signin'));
  const run = await request('/runs', 'POST', options);
  assert.equal(run.status, 202);
  await app.panel.controller.wait();
  const detail = (await request('/runs/' + run.value.id)).value;
  assert.equal(detail.status, 'completed');
  assert.equal(detail.stages.signin.items.length, 5);
  assert.equal(
    (await request('/schedule', 'PUT', { enabled: true, profile: 'signin', time: '08:30' })).status,
    200,
  );
  app.advance(15 * 60000);
  app.panel.controller.tick();
  await app.panel.controller.wait();
  const overview = (await request('/overview')).value;
  assert.equal(overview.latest.source, 'scheduled');
  assert.equal(overview.latest.status, 'completed');
  assert.equal(overview.history.length, 3);
  assert.equal(overview.accounts.filter((account) => account.bound).length, 1);
  assert.equal(app.calls.filter((route) => route === '/daily_signin').length, 1);
  assert.equal((await request('/accounts/account3', 'DELETE')).status, 409);
  await request('/schedule', 'PUT', { enabled: false, profile: 'signin', time: '08:30' });
  assert.equal((await request('/accounts/account3', 'DELETE')).status, 200);
  assert.equal((await request('/routes')).value.length, overview.routeCount);
});

test('扫码票据与位置、会话和有效期绑定，过期或撤销均不能写入账号', async (context) => {
  const app = await fixture(context);
  await app.login();
  const begin = async () => (await app.request('/accounts/account1/qr', 'POST')).value.ticket;
  const poll = async (ticket, id = 'account1') =>
    (await app.request('/accounts/' + id + '/poll', 'POST', { ticket })).value.status;
  const ticket = await begin();
  assert.equal(await poll(ticket, 'account2'), 'expired');
  await app.request('/accounts/account1/cancel', 'POST', { ticket });
  assert.equal(await poll(ticket), 'expired');
  const next = await begin();
  app.advance(120001);
  assert.equal(await poll(next), 'expired');
  const last = await begin();
  await app.login();
  assert.equal(await poll(last), 'expired');
  assert.ok(!app.calls.includes('/login/qr/check'));
});

test('扫码取消限定账号位置，更新登录时不允许静默更换身份', async (context) => {
  const app = await fixture(context);
  await app.login();
  const path = '/accounts/account3/';
  const start = async () => (await app.request(path + 'qr', 'POST')).value.ticket;
  app.qr.code = 803;
  const ticket = await start();
  await app.request('/accounts/account2/cancel', 'POST', { ticket });
  assert.equal((await app.request(path + 'poll', 'POST', { ticket })).value.status, 'bound');
  app.qr.slot = 1;
  assert.equal((await app.request(path + 'poll', 'POST', { ticket: await start() })).status, 422);
  const account = (await app.request('/overview')).value.accounts.find(
    (item) => item.id === 'account3',
  );
  assert.equal(account.suffix, '003');
  assert.equal((await app.request(path + 'verify', 'POST')).status, 200);
});

test('扫码查询上游限流返回脱敏的 429，旧票据随即失效', async (context) => {
  const app = await fixture(context);
  await app.login();
  const base = '/accounts/account3/';
  const { ticket } = (await app.request(base + 'qr', 'POST')).value;
  app.qr.code = 429;
  const limited = await app.request(base + 'poll', 'POST', { ticket });
  assert.equal(limited.status, 429);
  assert.match(limited.value.error, /平台限制请求频率/);
  const count = app.calls.length;
  assert.equal((await app.request(base + 'poll', 'POST', { ticket })).value.status, 'expired');
  assert.equal(app.calls.length, count);
});

test('原有三账号导入逐项核验，失败不部分入库，同一身份不得重复绑定', async (context) => {
  const app = await fixture(context);
  await app.login();
  const accounts = [1, 2, 3].map((num) => ({
    id: 'account' + num,
    userId: 1000000 + num,
    cookie: 'fake-account-' + num,
  }));
  fs.writeFileSync(
    app.sourceFile,
    JSON.stringify({
      accounts: [...accounts.slice(0, 2), { ...accounts[2], cookie: 'fake-account-4' }],
    }),
  );
  assert.equal((await app.request('/accounts/import', 'POST')).status, 422);
  assert.equal(
    (await app.request('/overview')).value.accounts.some((account) => account.bound),
    false,
  );
  fs.writeFileSync(app.sourceFile, JSON.stringify({ accounts }));
  assert.equal((await app.request('/accounts/import', 'POST')).value.imported, 3);
  assert.equal((await app.request('/accounts/import', 'POST')).status, 409);
  assert.equal((await app.request('/accounts/account2', 'DELETE')).status, 200);
  const { ticket } = (await app.request('/accounts/account2/qr', 'POST')).value;
  app.qr.code = 803;
  assert.equal((await app.request('/accounts/account2/poll', 'POST', { ticket })).status, 409);
  assert.equal(
    (await app.request('/overview')).value.accounts.filter((account) => account.bound).length,
    2,
  );
});

test('账号身份核验只接受数字或数字字符串 UID', async (context) => {
  const { createAccounts } = require('../lib/panel/bindings');
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-binding-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const sourceFile = path.join(stateDir, 'legacy.json');
  fs.writeFileSync(
    sourceFile,
    JSON.stringify({ accounts: [{ id: 'account3', userId: 1, cookie: 'fake-account-3' }] }),
  );
  const accounts = createAccounts({
    stateDir,
    sourceFile,
    api: async () => ({ code: 200, profile: { userId: true, nickname: '演示账号' } }),
    now: () => new Date('2026-12-03T00:15:00Z'),
  });
  await assert.rejects(accounts.importLocal(), (error) => error.status === 422);
  assert.deepEqual(accounts.get(), []);
  for (const userId of [[1], true, 0, -1, '1e2', '9007199254740992']) {
    fs.writeFileSync(
      path.join(stateDir, 'accounts.json'),
      JSON.stringify({
        accounts: [{ id: 'account3', userId, cookie: 'fixture' }],
      }),
    );
    assert.throws(
      () => createAccounts({ stateDir }),
      (error) => error.status === 400,
    );
  }
});
