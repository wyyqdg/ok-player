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
      case '/user/detail':
      case '/user/detail/new':
        return { code: 200, profile: { userId: body.uid } };
      case '/vip/sign':
        return { code: 200, signed: true, taskSign: { code: 200 }, checkinDetail: { code: 200 } };
      case '/listentogether/status':
        return { code: 200, data: { roomInfo: null } };
      case '/yunbei/tasks':
        return { code: 200, data: [] };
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

test('歌手搜索和作品仅允许登录后查询，无账号凭据或平台写调用', async (context) => {
  const calls = [];
  const artist = { id: 901, name: '离线测试歌手', internal: 'not-public' };
  const data = await fixture(context, undefined, {
    async api(route, params) {
      calls.push([route, params]);
      if (route === '/artist/detail') return { code: 200, data: { artist } };
      if (route === '/cloudsearch')
        return { code: 200, result: { artists: [artist, artist, { id: 0 }] } };
      if (route === '/artist/songs')
        return {
          code: 200,
          more: params.offset === 0,
          songs: [
            {
              id: 902,
              name: '样例作品',
              ar: [artist],
              al: { name: '样例专辑' },
              url: 'https://bad.example',
            },
            { id: 903, name: '非目标作品', artists: [{ id: 904, name: '无关歌手' }] },
          ],
        };
      throw new Error('unexpected route');
    },
  });
  assert.equal((await data.request('/artists?q=901')).status, 401);
  assert.deepEqual(calls, []);
  await data.login();
  for (const value of [
    'https://example.invalid/#/artist?id=901',
    'https://music.163.com/#/user/home?id=901',
    'https://music.163.com.evil.test/artist?id=901',
    '0',
  ])
    assert.equal((await data.request('/artists?q=' + encodeURIComponent(value))).status, 400);
  assert.equal((await data.request('/artists/901/songs?offset=3001')).status, 400);
  assert.deepEqual(calls, []);
  const expected = [{ id: 901, name: artist.name }];
  assert.deepEqual((await data.request('/artists?q=901')).value, expected);
  assert.deepEqual(
    (
      await data.request(
        '/artists?q=' + encodeURIComponent('https://music.163.com/#/artist?id=901'),
      )
    ).value,
    expected,
  );
  assert.deepEqual(
    (await data.request('/artists?q=' + encodeURIComponent(artist.name))).value,
    expected,
  );
  assert.deepEqual((await data.request('/artists/901/songs')).value, {
    songs: [{ id: 902, name: '样例作品', artists: [artist.name], album: '样例专辑' }],
    nextOffset: 30,
  });
  assert.equal((await data.request('/artists/901/songs?offset=30')).value.nextOffset, null);
  assert.deepEqual(calls, [
    ['/artist/detail', { id: 901 }],
    ['/artist/detail', { id: 901 }],
    ['/cloudsearch', { keywords: artist.name, type: 100, limit: 15 }],
    ['/artist/songs', { id: 901, limit: 30, offset: 0, order: 'hot' }],
    ['/artist/songs', { id: 901, limit: 30, offset: 30, order: 'hot' }],
  ]);
});

test('作品查询遇到平台限流后临时停止请求，不使用登录账号重试', async (context) => {
  let calls = 0;
  const data = await fixture(context, undefined, {
    async api() {
      calls++;
      return calls === 1 ? { code: 429 } : { code: 200, result: { artists: [] } };
    },
  });
  await data.login();
  assert.equal((await data.request('/artists?q=示例')).status, 429);
  assert.equal((await data.request('/artists/901/songs')).status, 429);
  assert.equal(calls, 1);
  data.advance(60000);
  assert.deepEqual((await data.request('/artists?q=示例')).value, []);
  assert.equal(calls, 2);
});

async function bind(app, number, identity = number) {
  app.qr.code = 803;
  app.qr.slot = identity;
  const route = '/accounts/account' + number;
  const issued = await app.request(route + '/qr', 'POST');
  assert.equal(issued.status, 200);
  const result = await app.request(route + '/poll', 'POST', { ticket: issued.value.ticket });
  assert.equal(result.value.status, 'bound');
}

test('清单执行和计划要求账号版本，按已保存听众快照执行且与签到计划共存', async (context) => {
  const seen = [];
  const app = await fixture(context, undefined, {
    supportsPlayback: true,
    run: async ({ selected, target, mode, profile }) => {
      seen.push({ slot: selected[0].slot, target, mode, profile });
      return { status: 'completed', message: 'fixture' };
    },
  });
  await app.login();
  await bind(app, 1);
  await bind(app, 4, 4);
  const snapshot = (await app.request('/listening-lists')).value;
  const revisions = Object.fromEntries(
    snapshot.lists.map((list) => [list.accountId, list.revision]),
  );
  assert.equal(
    (
      await app.request('/listening-lists', 'PUT', {
        accountsRevision: snapshot.accountsRevision,
        operation: 'replace',
        accountIds: ['account1', 'account4'],
        revisions,
        songs: [{ id: 901, name: '离线作品', artists: [], album: '' }],
      })
    ).status,
    200,
  );
  const input = {
    profile: 'queue',
    mode: 'check',
    accountIds: ['account1', 'account4'],
    pair: [],
    listRevisions: { account1: 1, account4: 1 },
  };
  assert.equal((await app.request('/runs', 'POST', input)).status, 409);
  const valid = { ...input, accountsRevision: snapshot.accountsRevision };
  assert.equal(
    (await app.request('/runs', 'POST', { ...valid, listRevisions: { account1: 0, account4: 1 } }))
      .status,
    409,
  );
  assert.equal(
    (await app.request('/runs', 'POST', { ...valid, target: { songIds: [999] } })).status,
    400,
  );
  assert.equal((await app.request('/runs', 'POST', valid)).status, 202);
  await app.panel.controller.wait();
  assert.deepEqual(
    seen.map((entry) => [entry.slot, entry.target.songIds]),
    [
      ['account1', [901]],
      ['account4', [901]],
    ],
  );
  const schedule = {
    accountId: 'account4',
    profile: 'queue',
    pair: [],
    enabled: true,
    time: '10:00',
    revision: 0,
    accountsRevision: snapshot.accountsRevision,
  };
  assert.equal(
    (await app.request('/schedule', 'PUT', { ...schedule, accountsRevision: undefined })).status,
    409,
  );
  assert.equal((await app.request('/schedule', 'PUT', schedule)).status, 200);
  assert.equal(
    (await app.request('/schedule', 'PUT', { ...schedule, profile: 'basic', time: '09:00' }))
      .status,
    200,
  );
  const overview = (await app.request('/overview')).value;
  assert.equal(overview.schedules.find((plan) => plan.accountId === 'account4').profile, 'basic');
  assert.deepEqual(overview.queueSchedules.find((plan) => plan.accountId === 'account4').target, {
    songIds: [901],
  });
  assert.equal((await app.request('/accounts/account4', 'DELETE')).status, 409);
});

test('持久听众清单要求管理登录与正确来源，批量保存元数据不调用任何平台接口', async (context) => {
  const app = await fixture(context);
  assert.equal((await app.request('/listening-lists')).status, 401);
  assert.equal((await app.request('/listening-lists', 'PUT', {})).status, 401);
  await app.login();
  await bind(app, 1);
  await bind(app, 4, 4);
  const snapshot = (await app.request('/listening-lists')).value;
  app.calls.length = 0;
  const input = {
    accountsRevision: snapshot.accountsRevision,
    operation: 'append',
    accountIds: ['account1', 'account4'],
    revisions: Object.fromEntries(snapshot.lists.map((list) => [list.accountId, list.revision])),
    songs: Array.from({ length: 65 }, (_, index) => ({
      id: index + 1,
      name: '离线作品 ' + index,
      artists: ['演示歌手'],
      album: '本地元数据',
    })),
  };
  assert.equal(
    (await app.request('/listening-lists', 'PUT', input, { origin: 'https://example.invalid' }))
      .status,
    403,
  );
  const saved = await app.request('/listening-lists', 'PUT', input);
  assert.equal(saved.status, 200);
  assert.ok(saved.value.lists.every((list) => list.songs.length === 65 && list.revision === 1));
  assert.equal((await app.request('/listening-lists', 'PUT', input)).status, 409);
  assert.equal(
    (await app.request('/listening-lists', 'PUT', { ...input, accountsRevision: 'stale' })).status,
    409,
  );
  assert.deepEqual((await app.request('/listening-lists')).value, saved.value);
  assert.deepEqual(app.calls, []);
  assert.equal((await app.request('/runs')).value.length, 0);
  assert.equal(
    (await app.request('/listening-lists', 'PUT', { ...input, padding: 'x'.repeat(530000) }))
      .status,
    400,
  );
});

const phoneInput = { countrycode: '1', phone: '2025550100' };
const mockSession = {
  ownAccount: true,
  userId: '1000004',
  cookie: 'MUSIC_U=offline; __csrf=mock; ignored=unused',
};

async function loginFixture(context, overrides = {}, origin) {
  const calls = [];
  const api = async (route, params) => {
    calls.push(route);
    if (overrides[route]) return overrides[route](params);
    if (route === '/captcha/sent') {
      assert.deepEqual(params, { phone: phoneInput.phone, ctcode: '1' });
      return { code: 200, data: true };
    }
    if (route === '/login/cellphone') {
      assert.deepEqual(params, { ...phoneInput, captcha: '001234' });
      return { code: 200, cookie: mockSession.cookie };
    }
    if (route === '/user/detail' || route === '/user/detail/new')
      return { code: 200, profile: { userId: params.uid } };
    assert.equal(route, '/user/account');
    assert.equal(params.cookie, 'MUSIC_U=offline; __csrf=mock');
    return { code: 200, profile: { userId: 1000004, nickname: '演示用户' } };
  };
  const app = await fixture(context, origin, { api });
  const submit = async (operation, body, id = 4) => {
    const response = await app.request('/accounts/account' + id + '/' + operation, 'POST', body);
    assert.doesNotMatch(
      JSON.stringify(response.value),
      /2025550100|001234|MUSIC_U|offline|__csrf|1000004/,
    );
    return response;
  };
  const send = async () => {
    const result = await submit('sms', phoneInput);
    assert.equal(result.status, 200);
    return { ...phoneInput, ticket: result.value.ticket, captcha: '001234' };
  };
  const file = path.join(path.dirname(app.sourceFile), 'accounts.json');
  return { ...app, calls, submit, send, file };
}

test('签到与领奖记录区分本次成功、复用回执、主任务已领和未达标的 App 任务', async (context) => {
  const activity = (taskName) => ({ taskName, status: 0 });
  const success = () => ({ code: 200 });
  const app = await loginFixture(context, {
    '/daily_signin': success,
    '/vip/sign': () => ({
      ...success(),
      signed: true,
      taskSign: success(),
      checkinDetail: success(),
    }),
    '/yunbei/sign': success,
    '/vip/growthpoint/getall': success,
    '/musician/sign': success,
    '/musician/cloudbean': () => ({ code: 200, data: { cloudBean: 106 } }),
    '/musician/tasks': () => ({
      code: 200,
      data: {
        list: [
          ...Array.from({ length: 6 }, (_, index) => activity('活动 ' + index)),
          { taskName: '音乐人中心签到', status: '100' },
        ],
      },
    }),
    '/musician/tasks/new': () => ({
      code: 200,
      data: {
        list: [
          ...Array.from({ length: 5 }, (_, index) => ({
            taskName: '阶段活动 ' + index,
            userStageTargetList: [{ status: '0' }],
          })),
          {
            taskName: '学习创作指南',
            status: 100,
            userStageTargetList: [{ status: 100, rewardType: 1 }],
          },
        ],
      },
    }),
    '/yunbei/tasks': () => ({
      code: 200,
      data: [
        { ...activity('分享歌曲'), completed: false },
        {
          ...activity('探索小众歌曲'),
          completed: false,
          taskPointDetail: [{ progressRate: '3', sumTarget: 10 }],
        },
        { ...activity('浏览会员中心'), completed: false },
      ],
    }),
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession, 1)).status, 200);
  const run = async (profile, mode = 'run') => {
    const result = await app.request('/runs', 'POST', { profile, mode, accountIds: ['account1'] });
    assert.equal(result.status, 202);
    await app.panel.controller.wait();
    const detail = await app.request('/runs/' + result.value.id);
    assert.equal(detail.status, 200);
    return detail.value;
  };
  assert.equal((await run('musician')).status, 'completed');
  const detail = await run('rewards');
  assert.equal(detail.accountId, 'account1');
  assert.equal(detail.status, 'completed');
  assert.match(detail.message, /自动操作已完成.*App 任务已单列/);
  const { signin, 'musician-rewards': musician, 'yunbei-rewards': yunbei } = detail.stages;
  assert.equal(signin.message, '本次成功 4 项 · 复用当日回执 1 项');
  assert.deepEqual(
    signin.items.map((item) => item.code),
    [200, 200, 200, 200, undefined],
  );
  assert.equal(signin.items[4].status, 'skipped');
  assert.match(signin.items[4].reason, /未重复提交/);
  assert.equal(musician.status, 'completed');
  assert.deepEqual(musician.counters, { clientTasks: 11, balanceBefore: 106, balanceAfter: 106 });
  assert.equal(musician.items.filter((item) => item.clientTask).length, 11);
  const center = musician.items.find((item) => item.label === '音乐人中心签到');
  assert.equal(center.status, 'completed');
  assert.match(center.reason, /已领取，不代表本次新增云豆/);
  assert.equal(musician.items.at(-1).status, 'skipped');
  assert.match(musician.items.at(-1).reason, /主任务已领取.*未单独确认/);
  assert.equal(yunbei.status, 'skipped');
  assert.equal(yunbei.counters.clientTasks, 3);
  assert.ok(yunbei.items.every((item) => item.clientTask && item.status === 'skipped'));
  assert.match(yunbei.items[1].reason, /3 \/ 10/);
  assert.doesNotMatch(JSON.stringify(detail), /userMissionId|userTaskId|MUSIC_U|__csrf|1000004/);
  const check = await run('rewards', 'check');
  assert.equal(check.status, 'completed');
  assert.equal(check.stages.signin.message, '复用当日回执 5 项');
  const start = app.calls.length;
  const beans = await run('cloudbean');
  assert.equal(beans.accountId, 'account1');
  assert.equal(beans.stages.signin, undefined);
  assert.equal(beans.stages['musician-rewards'].status, 'completed');
  assert.ok(!app.calls.slice(start).includes('/yunbei/tasks'));
  const split = app.calls.length;
  const points = await run('yunbei');
  assert.equal(points.status, 'skipped');
  assert.equal(points.stages.signin, undefined);
  assert.equal(points.stages['yunbei-rewards'].counters.clientTasks, 3);
  assert.ok(!app.calls.slice(split).some((route) => route.startsWith('/musician/')));
  for (const route of [
    '/musician/sign',
    '/daily_signin',
    '/vip/sign',
    '/yunbei/sign',
    '/vip/growthpoint/getall',
  ])
    assert.equal(app.calls.filter((call) => call === route).length, 1);
  assert.ok(!app.calls.includes('/musician/cloudbean/obtain'));
  assert.ok(!app.calls.includes('/yunbei/task/finish'));
});

test('按账号读取任务清单：身份验证、分组、部分不可用和限流，不提交任务动作', async (context) => {
  let limited = false;
  let useBackup = false;
  let requestedId;
  const app = await loginFixture(context, {
    '/rep/ugc/user/get': () => ({ code: 200, data: { signed: 1 } }),
    '/rep/ugc/user/vip': () => ({ code: 200, data: { status: '20' } }),
    '/musician/tasks': () => ({
      code: 200,
      data: {
        list: [
          { taskTitle: '发布图片笔记', status: 10 },
          { taskName: '签到', userMissionId: 53, status: 20, period: 1 },
          { taskName: 'MUSIC_U=offline', status: 100 },
        ],
      },
    }),
    '/musician/tasks/new': () => ({ code: limited ? 429 : 403, message: 'offline' }),
    '/musician/vip/tasks': () => ({
      code: 200,
      data: {
        isMusician: true,
        hasOpen: true,
        furtherTask: {
          name: '音乐人成长任务',
          missionStatus: 20,
          taskProgressText: '已完成 4 / 6 项',
          progressRate: 66,
          children: [
            { name: '已发布作品', missionStatus: 100, taskProgressText: '完成 1 首' },
            { name: '完善作品资料', children: [{ name: '更新封面', progressRate: 40 }] },
          ],
        },
      },
    }),
    '/vip/tasks/v1': (params) => {
      requestedId = params.id;
      if (useBackup) return { code: 200, data: Array.from({ length: 9 }, () => ({})) };
      return {
        code: 200,
        data: {
          tasks: Array.from({ length: 9 }, () => ({})),
          userMissionProgressList: [
            { missionId: '1001', missionName: '每日听歌', currentProgress: 0, targetProgress: 300 },
          ],
        },
      };
    },
    '/vip/tasks': () => ({
      code: 200,
      data: {
        taskList: [
          {
            seqName: '每日任务',
            taskItems: [
              {
                currentInfo: {
                  name: '浏览会员中心',
                  currentProgress: 1,
                  targetWorth: 1,
                },
              },
            ],
          },
        ],
      },
    }),
    '/yunbei/tasks': () => ({
      code: 200,
      data: [{ completed: true, userTaskId: 72, taskName: '听歌' }],
    }),
    '/yunbei/tasks/todo': () => ({ code: 200, data: [{ taskName: '发布图文笔记' }] }),
    '/yunbei/task/list/v1': () => ({ code: 200, data: { times: 2, amount: 20, singleAmount: 10 } }),
  });
  const route = '/accounts/account4/tasks';
  assert.equal((await app.request(route)).status, 401);
  await app.login();
  assert.equal((await app.request(route)).status, 404);
  assert.equal((await app.submit('session', mockSession)).status, 200);
  app.calls.length = 0;
  assert.equal((await app.request(route + '?group=constructor')).status, 400);
  const before = fs.readFileSync(app.file);
  const musician = await app.request(route);
  assert.equal(musician.status, 200);
  assert.doesNotMatch(JSON.stringify(musician.value), /MUSIC_U|offline|userMissionId|1000004/);
  const [cycle, stages, rights] = musician.value;
  assert.match(cycle.rows[0].detail, /App/);
  assert.deepEqual(
    cycle.rows.map((row) => row.state),
    ['client', 'ready', 'sent'],
  );
  assert.match(stages.issue, /403/);
  assert.equal(rights.rows[0].name, '音乐人成长任务');
  assert.match(rights.rows[0].detail, /4 \/ 6/);
  assert.match(rights.note, /已开通/);
  assert.equal(rights.rows[1].state, 'done');
  assert.match(rights.rows[1].detail, /完成 1 首/);
  assert.equal(rights.rows[3].name, '更新封面');
  assert.match(rights.rows[3].detail, /40%/);
  const vip = await app.request(route + '?group=vip');
  assert.equal(requestedId, Number(mockSession.userId));
  assert.equal(vip.value.length, 1);
  assert.equal(vip.value[0].rows.length, 1);
  assert.equal(vip.value[0].rows[0].name, '每日听歌');
  assert.match(vip.value[0].rows[0].detail, /进度 0 \/ 300/);
  assert.equal(app.calls.at(-1), '/vip/tasks/v1');
  useBackup = true;
  const legacy = await app.request(route + '?group=vip');
  assert.equal(legacy.value.length, 1);
  assert.equal(legacy.value[0].rows[0].name, '浏览会员中心');
  assert.equal(legacy.value[0].rows[0].state, 'done');
  assert.ok(legacy.value[0].rows[0].detail.includes('1 / 1'));
  assert.match(legacy.value[0].note, /旧版/);
  const yunbei = await app.request(route + '?group=yunbei');
  assert.equal(yunbei.value[0].rows[0].state, 'ready');
  assert.match(yunbei.value[1].rows[0].detail, /App/);
  assert.match(yunbei.value[2].rows[0].name, /2 次/);
  assert.equal(yunbei.value[2].rows[0].reward, '今日累计 20 云贝 · 每次 10 云贝');
  assert.equal(yunbei.value[2].rows[0].state, 'manual');
  const editor = await app.request(route + '?group=editor');
  assert.equal(editor.value[0].rows[0].state, 'done');
  assert.match(editor.value[1].rows[0].detail, /达到领取条件/);
  assert.deepEqual(app.calls, [
    '/user/account',
    '/musician/tasks',
    '/musician/tasks/new',
    '/musician/vip/tasks',
    '/user/account',
    '/vip/tasks/v1',
    '/user/account',
    '/vip/tasks/v1',
    '/vip/tasks',
    '/user/account',
    '/yunbei/tasks',
    '/yunbei/tasks/todo',
    '/yunbei/task/list/v1',
    '/user/account',
    '/rep/ugc/user/get',
    '/rep/ugc/user/vip',
  ]);
  limited = true;
  assert.equal((await app.request(route)).status, 429);
  assert.equal(app.calls.at(-1), '/musician/tasks/new');
  assert.ok(before.equals(fs.readFileSync(app.file)));
});

test('会员任务只接受当前核验账号的数据，归属异常不会泄露清单或尝试旧版', async (context) => {
  let mismatch = false;
  const app = await loginFixture(context, {
    '/vip/tasks/v1': ({ id }) => ({
      code: 200,
      data: [
        { userId: String(id), basicMissionDTO: { name: '本人的任务' } },
        { userId: mismatch ? id + 1 : id, basicMissionDTO: { name: '第二个任务' } },
      ],
    }),
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession)).status, 200);
  const route = '/accounts/account4/tasks?group=vip';
  const valid = await app.request(route);
  assert.equal(valid.status, 200);
  assert.equal(valid.value[0].rows.length, 2);
  mismatch = true;
  app.calls.length = 0;
  const denied = await app.request(route);
  assert.equal(denied.status, 422);
  assert.match(denied.value.error, /归属与当前账号不符/);
  assert.doesNotMatch(JSON.stringify(denied.value), /本人的任务|第二个任务|100000[45]/);
  assert.deepEqual(app.calls, ['/user/account', '/vip/tasks/v1']);
});

test('首次绑定按核验 UID 自动补查歌手，手动刷新才读公开主页和作品数量', async (context) => {
  const userId = Number(mockSession.userId);
  let userQuery;
  let publicQuery;
  const app = await loginFixture(context, {
    '/user/detail': (params) => {
      userQuery = params;
      return { code: 200, profile: { userId, artistId: '12345', artistName: '演示歌手' } };
    },
    '/artist/detail': (params) => {
      publicQuery = params;
      return {
        code: 200,
        data: {
          user: { userId },
          artist: {
            id: 12345,
            name: '歌手主页名称',
            musicSize: 7,
            albumSize: 0,
            mvSize: -1,
            extra: 'private-value',
          },
        },
      };
    },
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession)).value.status, 'bound');
  const entry = async () =>
    (await app.request('/overview')).value.accounts.find((item) => item.id === 'account4');
  assert.equal((await entry()).artistName, '演示歌手');
  assert.equal((await entry()).artistSource, '/user/detail');
  assert.equal(userQuery.uid, userId);
  assert.equal(userQuery.cookie, 'MUSIC_U=offline; __csrf=mock');
  assert.deepEqual(app.calls, ['/user/account', '/user/detail']);
  app.calls.length = 0;
  assert.equal((await app.submit('verify', {})).value.artistStatus, 'linked');
  assert.deepEqual(publicQuery, { id: 12345 });
  assert.deepEqual(app.calls, ['/user/account', '/user/detail', '/artist/detail']);
  const linked = await entry();
  assert.equal(linked.artistId, 12345);
  assert.equal(linked.artistName, '歌手主页名称');
  assert.deepEqual(linked.artistCounts, { musicSize: 7, albumSize: 0 });
  assert.doesNotMatch(JSON.stringify(linked), /MUSIC_U|offline|__csrf|1000004|private-value/);
  assert.equal((await app.request('/overview')).value.apiMode, 'custom');
});

test('两账号并行绑定且详情逆序返回，缺少名字时按各自的歌手 ID 补齐公开资料', async (context) => {
  const firstDetail = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const checks = [];
  const publicQueries = [];
  const app = await loginFixture(context, {
    '/user/account': ({ cookie }) => {
      const userId = cookie.endsWith('alpha') ? 101 : 102;
      return { code: 200, profile: { userId }, account: { id: userId } };
    },
    '/user/detail': async ({ uid, cookie }) => {
      checks.push([uid, cookie.endsWith('alpha')]);
      if (uid === 101) {
        firstDetail.resolve();
        await resume.promise;
      }
      return { code: 200, profile: { userId: uid, artistId: uid + 600 } };
    },
    '/artist/detail': (params) => {
      publicQueries.push(params);
      return {
        code: 200,
        data: {
          artist: { id: params.id, name: '归属' + params.id },
          user: { userId: params.id - 600 },
        },
      };
    },
  });
  await app.login();
  const bindOwn = (slot, userId, mock) =>
    app.submit('session', { ownAccount: true, userId, cookie: 'MUSIC_U=' + mock }, slot);
  const first = bindOwn(1, 101, 'alpha');
  await firstDetail.promise;
  const second = await bindOwn(2, 102, 'beta');
  resume.resolve();
  assert.equal((await first).value.status, 'bound');
  assert.equal(second.value.status, 'bound');
  assert.deepEqual(checks, [
    [101, true],
    [102, false],
  ]);
  assert.deepEqual(publicQueries, [{ id: 702 }, { id: 701 }]);
  const { accounts } = (await app.request('/overview')).value;
  assert.deepEqual(
    accounts.filter((entry) => entry.bound).map((entry) => [entry.id, entry.artistName]),
    [
      ['account1', '归属701'],
      ['account2', '归属702'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(accounts), /alpha|beta|MUSIC_U/);
});

test('身份接口冲突不能绑定，已通过核验时可区分资料接口故障与明确拒绝', async (context) => {
  const userId = Number(mockSession.userId);
  let response = { code: 200, profile: { userId }, account: { id: userId + 1 } };
  let detail = { code: 503 };
  const app = await loginFixture(context, {
    '/user/account': () => response,
    '/user/detail': () => detail,
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession)).status, 422);
  assert.equal(fs.existsSync(app.file), false);
  response = { code: 200, profile: { userId } };
  assert.equal((await app.submit('session', mockSession)).value.status, 'bound');
  const entry = (await app.request('/overview')).value.accounts.find((item) => item.bound);
  assert.equal(entry.artistStatus, 'unavailable');
  assert.equal(entry.artistIssue, 'unavailable');
  assert.equal(entry.needsCheck, false);
  detail = { code: 200, data: { code: -460 } };
  assert.equal((await app.submit('verify', {})).value.artistIssue, 'verification');
  assert.equal(app.calls.at(-1), '/user/detail');
  for (const [code, message] of [
    [301, /登录状态已失效/],
    [401, /登录状态已失效/],
    [-460, /安全验证/],
  ]) {
    for (const rejected of [
      { code },
      { code: 200, data: { code: String(code), profile: { userId } } },
    ]) {
      response = rejected;
      app.calls.length = 0;
      const result = await app.submit('verify', {});
      assert.equal(result.status, 422);
      assert.match(result.value.error, message);
      assert.deepEqual(app.calls, ['/user/account']);
    }
  }
});

test('用户详情缺关联或旧接口不存在才按需查新版，账号资料已有歌手时不重复查用户', async (context) => {
  const userId = Number(mockSession.userId);
  let profile = { userId };
  let response = { code: 200, profile: { userId, artistId: 0, isMusician: false } };
  let newer = { userId };
  let query;
  const app = await loginFixture(context, {
    '/user/account': () => ({ code: 200, profile }),
    '/user/detail': () => response,
    '/user/detail/new': (params) => {
      query = params;
      return { code: 200, data: { profile: newer } };
    },
    '/artist/detail': ({ id }) => ({ code: 200, data: { artist: { id, name: '歌手主页' } } }),
  });
  await app.login();
  await app.submit('session', mockSession);
  assert.deepEqual(app.calls, ['/user/account', '/user/detail']);
  assert.equal((await app.submit('verify', {})).value.artistStatus, 'unlinked');
  newer = { userId: String(userId), artistId: 4321, artistName: '新版关联' };
  for (const old of [response, { code: 404 }, { code: 200 }]) {
    response = old;
    app.calls.length = 0;
    assert.equal((await app.submit('verify', {})).value.artistStatus, 'linked');
    assert.deepEqual(app.calls, [
      '/user/account',
      '/user/detail',
      '/user/detail/new',
      '/artist/detail',
    ]);
    assert.equal(query.uid, userId);
    assert.equal(query.cookie, 'MUSIC_U=offline; __csrf=mock');
    const item = (await app.request('/overview')).value.accounts.find((entry) => entry.bound);
    assert.equal(item.artistSource, '/user/detail/new');
    assert.equal(item.artistId, newer.artistId);
  }
  profile = { userId, artistId: 4321, artistName: '账号自带歌手' };
  app.calls.length = 0;
  await app.submit('session', mockSession);
  assert.deepEqual(app.calls, ['/user/account']);
  assert.equal((await app.submit('verify', {})).value.artistStatus, 'linked');
  assert.deepEqual(app.calls, ['/user/account', '/user/account', '/artist/detail']);
  profile = { userId: userId + 1 };
  assert.equal((await app.submit('verify', {})).status, 422);
  assert.equal(app.calls.at(-1), '/user/account');
});

test('歌手详情区分权限和安全验证，保留同一账号已确认的作品计数', async (context) => {
  let response = { code: 200, data: { artist: { id: 4321, name: '已核实歌手', musicSize: 5 } } };
  const app = await loginFixture(context, {
    '/user/detail': ({ uid }) => ({ code: 200, profile: { userId: uid, artistId: 4321 } }),
    '/artist/detail': () => response,
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession)).status, 200);
  for (const [reply, issue] of [
    [{ code: 403 }, 'denied'],
    [{ code: 200, data: { code: -460 } }, 'verification'],
    [{ code: 502 }, 'unavailable'],
  ]) {
    response = reply;
    const verified = await app.submit('verify', {});
    assert.equal(verified.value.artistIssue, issue);
    const entry = (await app.request('/overview')).value.accounts.find((account) => account.bound);
    assert.equal(entry.artistStatus, 'cached');
    assert.equal(entry.artistName, '已核实歌手');
    assert.equal(entry.artistCounts.musicSize, 5);
  }
});

test('用户资料内嵌歌手只作线索，主页确认归属后才关联，错号或无归属不写入', async (context) => {
  let owner;
  let verifiedId;
  const app = await loginFixture(context, {
    '/user/detail': ({ uid }) => {
      verifiedId = uid;
      return {
        code: 200,
        data: { profile: { userId: uid, artistId: 0, artist: { id: 4321, name: '线索' } } },
      };
    },
    '/artist/detail': (params) => {
      assert.deepEqual(params, { id: 4321 });
      return {
        code: 200,
        data: { artist: { id: 4321, name: '已核实主页' }, user: { userId: owner } },
      };
    },
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession)).status, 200);
  const account = async () =>
    (await app.request('/overview')).value.accounts.find((entry) => entry.bound);
  assert.equal((await account()).artistId, null);
  owner = verifiedId + 1;
  assert.equal((await app.submit('verify', {})).value.artistIssue, 'identity');
  assert.equal((await account()).artistId, null);
  owner = verifiedId;
  assert.equal((await app.submit('verify', {})).value.artistStatus, 'linked');
  const linked = await account();
  assert.equal(linked.artistName, '已核实主页');
  assert.equal(linked.artistSource, '/artist/detail');
});

test('用户详情串号、拒绝、安全验证和限流不回退，不拿错误资料覆盖同一账号的记录', async (context) => {
  const userId = Number(mockSession.userId);
  let response = { code: 200, profile: { userId, artistId: 4321, artistName: '原歌手' } };
  const app = await loginFixture(context, { '/user/detail': () => response });
  await app.login();
  await app.submit('session', mockSession);
  for (const [reply, issue] of [
    [{ code: 200, profile: { userId: userId + 1, artistId: 45 } }, 'identity'],
    [{ code: 200, profile: { artistId: 46 } }, 'format'],
    [{ code: 200, profile: { userId, artistId: [47] } }, 'format'],
    ...[301, 401, 403].map((code) => [{ code }, 'denied']),
    [{ code: -460 }, 'verification'],
    [{ code: 503 }, 'unavailable'],
  ]) {
    response = reply;
    app.calls.length = 0;
    const verified = await app.submit('verify', {});
    assert.equal(verified.value.artistStatus, 'cached');
    assert.equal(verified.value.artistIssue, issue);
    assert.deepEqual(app.calls, ['/user/account', '/user/detail']);
    const cached = (await app.request('/overview')).value.accounts.find((item) => item.bound);
    assert.equal(cached.artistId, 4321);
    assert.equal(cached.artistName, '原歌手');
    assert.equal(cached.needsCheck, false);
  }
  response = { code: 429 };
  const before = fs.readFileSync(app.file);
  app.calls.length = 0;
  assert.equal((await app.submit('verify', {})).status, 429);
  assert.ok(before.equals(fs.readFileSync(app.file)));
  assert.deepEqual(app.calls, ['/user/account', '/user/detail']);
});

test('按歌手主页核对必须同时匹配歌手和用户，未通过、无归属、冲突和限流时不改文件', async (context) => {
  const userId = Number(mockSession.userId);
  const artist = { id: 4321, name: '确认的歌手' };
  let data;
  let code = 200;
  let profile = { userId };
  let query;
  const app = await loginFixture(context, {
    '/user/account': () => ({ code: 200, profile }),
    '/artist/detail': (params) => {
      query = params;
      return { code, data };
    },
  });
  await app.login();
  await app.submit('session', mockSession);
  const { accountsRevision } = (await app.request('/overview')).value;
  const verify = (artist) => app.submit('verify', { accountsRevision, artist });
  const before = fs.readFileSync(app.file);
  app.calls.length = 0;
  assert.equal((await app.submit('verify', { artist: '4321' })).status, 409);
  for (const invalid of [
    null,
    [],
    '0',
    '某位歌手',
    'https://example.com/artist?id=4321',
    'https://music.163.com/#/user/home?id=4321',
  ])
    assert.equal((await verify(invalid)).status, 400);
  assert.deepEqual(app.calls, []);
  for (const rejected of [
    { artist },
    { artist, user: { userId: userId + 1 } },
    { artist: { ...artist, id: 4322 }, user: { userId } },
  ]) {
    data = rejected;
    assert.equal((await verify('4321')).status, 422);
    assert.ok(before.equals(fs.readFileSync(app.file)));
  }
  profile = { userId, artistId: 999 };
  app.calls.length = 0;
  assert.equal((await verify('4321')).status, 422);
  assert.deepEqual(app.calls, ['/user/account']);
  profile = { userId };
  data = { artist, user: { userId: String(userId) } };
  app.calls.length = 0;
  assert.equal(
    (await verify(' https://music.163.com/#/artist?id=4321 ')).value.artistStatus,
    'linked',
  );
  assert.deepEqual(app.calls, ['/user/account', '/artist/detail']);
  assert.deepEqual(query, { id: 4321 });
  const item = (await app.request('/overview')).value.accounts.find((entry) => entry.bound);
  assert.equal(item.artistName, artist.name);
  assert.equal(item.artistSource, '/artist/detail');
  assert.equal((await app.submit('verify', {})).value.artistStatus, 'linked');
  data.user = {};
  assert.equal((await app.submit('verify', {})).value.artistStatus, 'cached');
  const saved = fs.readFileSync(app.file, 'utf8');
  assert.doesNotMatch(saved, /music\.163\.com/);
  code = 429;
  assert.equal((await verify('4321')).status, 429);
  assert.equal(saved, fs.readFileSync(app.file, 'utf8'));
});

test('资料补查期间取消登录或解绑，迟到的响应不会绑定账号或发起后续请求', async (context) => {
  for (const binding of [true, false]) {
    const started = Promise.withResolvers();
    const reply = Promise.withResolvers();
    let wait = binding;
    const app = await loginFixture(context, {
      '/user/detail': ({ uid }) => {
        if (!wait) return { code: 200, profile: { userId: uid } };
        started.resolve(uid);
        return reply.promise;
      },
    });
    await app.login();
    if (!binding) await app.submit('session', mockSession);
    wait = true;
    app.calls.length = 0;
    const pending = binding ? app.submit('session', mockSession) : app.submit('verify', {});
    const userId = await started.promise;
    if (binding) assert.equal((await app.request('/logout', 'POST')).status, 200);
    else assert.equal((await app.request('/accounts/account4', 'DELETE')).status, 200);
    reply.resolve({ code: 200, profile: { userId, artistId: 12345 } });
    assert.equal((await pending).status, 409);
    assert.deepEqual(app.calls, ['/user/account', '/user/detail']);
    if (binding) await app.login();
    assert.ok((await app.request('/overview')).value.accounts.every((entry) => !entry.bound));
  }
});

test('查询期间解绑账号会丢弃在途响应，不再访问后续清单', async (context) => {
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  const app = await loginFixture(context, {
    '/musician/tasks': () => {
      started.resolve();
      return response.promise;
    },
  });
  await app.login();
  assert.equal((await app.submit('session', mockSession)).status, 200);
  const route = '/accounts/account4/tasks';
  const pending = app.request(route);
  await started.promise;
  try {
    assert.equal((await app.request(route)).status, 409);
    assert.equal((await app.request('/accounts/account4', 'DELETE')).status, 200);
  } finally {
    response.resolve({ code: 200, data: { list: [{ name: '过期任务' }] } });
  }
  const result = await pending;
  assert.equal(result.status, 409);
  assert.doesNotMatch(JSON.stringify(result.value), /过期任务/);
  assert.equal(app.calls.at(-1), '/musician/tasks');
});

test('短信绑定扩展账号，只保存核验过的身份与必要登录字段，重登保留备注', async (context) => {
  const app = await loginFixture(context);
  assert.equal((await app.submit('sms', phoneInput)).status, 401);
  await app.login();
  assert.equal((await app.submit('sms', { phone: 'bad' })).status, 400);
  assert.deepEqual(app.calls, []);
  const input = await app.send();
  assert.equal((await app.submit('sms', phoneInput, 1)).status, 429);
  assert.equal((await app.submit('poll', input)).value.status, 'expired');
  assert.equal((await app.submit('sms/confirm', input, 1)).status, 409);
  assert.equal((await app.submit('sms/confirm', { ...input, phone: '2025550101' })).status, 400);
  assert.equal((await app.submit('sms/confirm', { ...input, captcha: 1234 })).status, 400);
  assert.equal((await app.submit('sms/confirm', input)).value.status, 'bound');
  assert.equal((await app.submit('sms/confirm', input)).status, 409);
  assert.deepEqual(app.calls, [
    '/captcha/sent',
    '/login/cellphone',
    '/user/account',
    '/user/detail',
  ]);
  await app.request('/accounts/account4', 'PUT', { remark: '出行' });
  assert.equal((await app.submit('session', mockSession)).status, 200);
  const saved = fs.readFileSync(app.file, 'utf8');
  assert.doesNotMatch(saved, /2025550100|001234|unused|captcha|ticket/);
  assert.equal(JSON.parse(saved).accounts[0].remark, '出行');
  assert.doesNotMatch(
    JSON.stringify((await app.request('/overview')).value),
    /2025550100|001234|offline|1000004/,
  );
});

test('短信票据绑定管理会话，取消、登出与过期均不能继续登录', async (context) => {
  const app = await loginFixture(context);
  await app.login();
  const first = await app.send();
  await app.submit('cancel', { ticket: first.ticket });
  assert.equal((await app.submit('sms/confirm', first)).status, 409);
  app.advance(61000);
  const second = await app.send();
  await app.request('/logout', 'POST');
  await app.login();
  assert.equal((await app.submit('sms/confirm', second)).status, 409);
  app.advance(61000);
  const third = await app.send();
  app.advance(300000);
  assert.equal((await app.submit('sms/confirm', third)).status, 409);
  assert.equal((await app.submit('sms', phoneInput)).status, 429);
  assert.deepEqual(app.calls, Array(3).fill('/captcha/sent'));
  assert.ok(!fs.existsSync(app.file));
});

test('验证码失败次数有限，遇到上游限流暂停，不回显上游信息', async (context) => {
  let code = 503;
  const app = await loginFixture(context, {
    '/login/cellphone': () => ({ code, message: mockSession.cookie }),
  });
  await app.login();
  const input = await app.send();
  for (const status of [422, 422, 409, 409])
    assert.equal((await app.submit('sms/confirm', input)).status, status);
  assert.equal(app.calls.length, 4);
  app.advance(61000);
  code = 429;
  const again = await app.send();
  assert.equal((await app.submit('sms/confirm', again)).status, 429);
  assert.equal((await app.submit('session', mockSession)).status, 429);
  assert.equal((await app.submit('sms/confirm', again)).status, 409);
  assert.ok(!fs.existsSync(app.file));
});

test('本人 CK 导入必须确认、比对 UID、去重，错误输入不写入也不泄露', async (context) => {
  const app = await loginFixture(context);
  await app.login();
  for (const invalid of [
    { ownAccount: false },
    { userId: [] },
    { cookie: 'other=value' },
    { cookie: 'MUSIC_U=a; MUSIC_U=b' },
    { cookie: 'MUSIC_U=a' + String.fromCharCode(10) + 'b' },
  ]) {
    assert.equal((await app.submit('session', { ...mockSession, ...invalid })).status, 400);
  }
  assert.deepEqual(app.calls, []);
  const wrong = { ...mockSession, userId: '1000005' };
  assert.equal((await app.submit('session', wrong)).status, 422);
  assert.ok(!fs.existsSync(app.file));
  assert.equal((await app.submit('session', mockSession)).status, 200);
  assert.equal((await app.submit('session', wrong)).status, 409);
  assert.equal((await app.submit('session', mockSession, 2)).status, 409);
  assert.equal(JSON.parse(fs.readFileSync(app.file, 'utf8')).accounts.length, 1);
});

test('短信验证过程中撤销票据，迟到的响应不能核验或绑定账号', async (context) => {
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  const app = await loginFixture(context, {
    '/login/cellphone': () => {
      started.resolve();
      return result.promise;
    },
  });
  await app.login();
  const input = await app.send();
  const pending = app.submit('sms/confirm', input);
  await started.promise;
  assert.equal((await app.submit('sms/confirm', input)).status, 409);
  await app.submit('cancel', { ticket: input.ticket });
  result.resolve({ code: 200, cookie: mockSession.cookie });
  assert.equal((await pending).status, 409);
  assert.deepEqual(app.calls, ['/captcha/sent', '/login/cellphone']);
  assert.ok(!fs.existsSync(app.file));
});

test('跨方式重登核对原身份，过期列表和不匹配账号均不会覆盖绑定', async (context) => {
  let userId = 1000004;
  const app = await loginFixture(context, {
    '/user/account': () => ({ code: 200, profile: { userId } }),
  });
  await app.login();
  const { accountsRevision } = (await app.request('/overview')).value;
  assert.equal((await app.submit('session', { ...mockSession, accountsRevision })).status, 200);
  const original = fs.readFileSync(app.file, 'utf8');
  assert.equal((await app.submit('sms', { ...phoneInput, accountsRevision })).status, 409);
  userId = 1000005;
  const input = await app.send();
  assert.equal((await app.submit('sms/confirm', input)).status, 409);
  assert.equal((await app.submit('sms/confirm', input)).status, 409);
  assert.equal(fs.readFileSync(app.file, 'utf8'), original);
});

test('非回环 HTTP 不允许提交手机或 CK', async (context) => {
  const app = await loginFixture(context, {}, 'http://panel.example');
  await app.login();
  assert.equal((await app.submit('sms', phoneInput)).status, 403);
  assert.equal((await app.submit('session', mockSession)).status, 403);
  assert.deepEqual(app.calls, []);
});

test('从一个账号扩展到两个和六个，手动批次和音乐人计划不要求先绑定 A3', async (context) => {
  const ran = [];
  const app = await fixture(context, undefined, {
    run: async ({ selected, mode, profile }) => {
      ran.push({ ids: selected.map((account) => account.slot), mode, profile });
      return { status: 'completed' };
    },
  });
  await app.login();
  const batch = async (ids, profile) => {
    const overview = (await app.request('/overview')).value;
    const bound = overview.accounts.filter((entry) => entry.bound);
    assert.equal(bound.length, ids.length);
    const accountIds = ids.map((number) => 'account' + number);
    const response = await app.request('/runs', 'POST', {
      accountIds,
      accountsRevision: overview.accountsRevision,
      profile,
      mode: 'check',
      pair: [],
    });
    assert.equal(response.status, 202);
    await app.panel.controller.wait();
    assert.deepEqual(
      ran.splice(0),
      accountIds.map((id) => ({ ids: [id], mode: 'check', profile })),
    );
  };
  await bind(app, 1);
  await batch([1], 'basic');
  const plan = await app.request('/schedule', 'PUT', {
    accountId: 'account1',
    profile: 'musician',
    enabled: true,
    time: '09:30',
    pair: [],
  });
  assert.equal(plan.status, 200);
  await bind(app, 2);
  await batch([2, 1], 'musician');
  for (const number of [4, 5, 6, 7]) await bind(app, number);
  await batch([7, 5, 2, 1, 4, 6], 'signin');
  const overview = (await app.request('/overview')).value;
  assert.equal(overview.nextAccountId, 'account8');
  assert.equal(overview.musicianSchedules.find((item) => item.enabled).accountId, 'account1');
  assert.equal(overview.accounts.find((entry) => entry.id === 'account3').bound, false);
});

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

test('单独选择第六个账号核验私人 FM，无需搭档、不签到也不启动进程', async (context) => {
  const readdir = fs.readdirSync;
  context.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readdir.call(fs, directory, ...args),
  );
  const app = await fixture(context, undefined, { supportsPlayback: true });
  await app.login();
  for (const slot of [1, 2, 3, 4, 5, 6]) await bind(app, slot);
  app.calls.length = 0;
  const request = { mode: 'check', profile: 'solo', accountIds: ['account6'], pair: [] };
  const { accountsRevision } = (await app.request('/overview')).value;
  for (const invalid of [
    { accountIds: ['account4', 'account4'] },
    { pair: ['account4', 'account5'] },
    { replaceWorker: 'expired' },
    { mode: 'run', autoSwitch: true },
  ])
    assert.equal(
      (await app.request('/runs', 'POST', { ...request, accountsRevision, ...invalid })).status,
      400,
    );
  assert.equal(
    (await app.request('/runs', 'POST', { ...request, mode: 'run', replaceWorker: 'expired' }))
      .status,
    409,
  );
  assert.equal((await app.request('/runs', 'POST', request)).status, 202);
  await app.panel.controller.wait();
  assert.deepEqual(app.calls, ['/user/account', '/yunbei/tasks']);
  const overview = (await app.request('/overview')).value;
  assert.equal(overview.latest.accountId, 'account6');
  assert.equal(overview.latest.stages['private-fm'].status, 'pending');
  assert.deepEqual(overview.latest.pair, []);
  assert.ok(overview.workers.every((worker) => !worker.running));
});

test('不支持播放的服务拒绝独立播放和启用定时换号', async (context) => {
  const app = await fixture(context, undefined, { supportsPlayback: false });
  await app.login();
  await bind(app, 3);
  assert.equal((await app.request('/runs', 'POST', { mode: 'run', profile: 'solo' })).status, 422);
  assert.equal(
    (
      await app.request('/schedule', 'PUT', {
        enabled: true,
        time: '09:00',
        profile: 'solo',
        autoSwitch: true,
      })
    ).status,
    422,
  );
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
    target: { artistId: 606 },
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

test('音乐人计划独立阻止解绑，关闭后不影响常规计划', async (context) => {
  const app = await fixture(context);
  await app.login();
  await bind(app, 3);
  const plan = {
    profile: 'musician',
    accountId: 'account3',
    enabled: true,
    time: '09:15',
    revision: 0,
  };
  assert.equal((await app.request('/schedule', 'PUT', plan)).status, 200);
  const overview = (await app.request('/overview')).value;
  assert.equal(
    overview.musicianSchedules.find((item) => item.accountId === plan.accountId).enabled,
    true,
  );
  assert.equal(overview.schedule.enabled, false);
  assert.equal((await app.request('/accounts/account3', 'DELETE')).status, 409);
  assert.equal(
    (await app.request('/schedule', 'PUT', { ...plan, revision: 1, enabled: false })).status,
    200,
  );
  assert.equal((await app.request('/accounts/account3', 'DELETE')).status, 200);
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
    target: { artistId: 606 },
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
    target: { artistId: 606 },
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
