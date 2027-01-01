'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const { getEventListeners } = require('node:events');
const { spawn, spawnSync } = require('node:child_process');
const runtime = require('../lib/task-runtime');
const { checkPlayback, verifyPlaybackAccounts } = require('../lib/playback-checks');

const ROOT = path.resolve(__dirname, '..');
const TEMP_ROOT = require('node:os').tmpdir();
const CLOCK = () => new Date('2026-11-14T04:00:00.000Z');
const ACCOUNTS = Object.freeze({
  account1: Object.freeze({ id: 'account1', userId: 101, cookie: 'offline-fixture-a1' }),
  account2: Object.freeze({ id: 'account2', userId: 202, cookie: 'offline-fixture-a2' }),
  account3: Object.freeze({ id: 'account3', userId: 303, cookie: 'offline-fixture-a3' }),
});
const ENTRIES = [
  ['listen-loop.js', 'together'],
  ['playback-ctl.js', 'private-fm'],
  ['playback-ctl.js', 'random'],
];
const readdir = fs.readdirSync;

function blocked() {
  throw new Error('离线测试禁止真实网络或写入操作');
}

test.beforeEach((t) => {
  t.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readdir.call(fs, directory, ...args),
  );
  t.mock.method(globalThis, 'fetch', blocked);
  for (const module of [http, https]) {
    t.mock.method(module, 'request', blocked);
    t.mock.method(module, 'get', blocked);
    t.mock.method(module, 'createServer', blocked);
  }
});

function temporaryState(files = {}) {
  assert.ok(fs.statSync(TEMP_ROOT).isDirectory());
  const directory = fs.mkdtempSync(path.join(TEMP_ROOT, 'playback-checks-'));
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(directory, name), text, { mode: 0o600 });
  }
  return directory;
}

function ledgerState(date = '2026-11-14', count = 0, songs = []) {
  return temporaryState({
    'a3-daily-count.json': `${JSON.stringify({ date, count })}\n`,
    'a3-played-songs.json': `${JSON.stringify(songs)}\n`,
  });
}

function fmTask(progressRate = 100, sumTarget = 1800, fields = {}) {
  return {
    actionType: 618,
    taskName: '听音乐30分钟',
    taskPointDetail: [{ progressRate, sumTarget }],
    ...fields,
  };
}

function baseline(endpoint) {
  switch (endpoint) {
    case '/listentogether/status':
      return {
        code: 200,
        data: {
          roomInfo: { roomId: 'fixture-room', roomUsers: [{ userId: 101 }, { userId: 202 }] },
        },
      };
    case '/listentogether/room/check':
      return {
        code: 200,
        data: { status: 'NORMAL', userList: [{ userId: 101 }, { userId: 202 }] },
      };
    case '/yunbei/tasks':
      return { code: 200, data: [fmTask()] };
    case '/user/record':
      return {
        code: 200,
        weekData: [{ song: { id: 901, name: 'RAW_RESPONSE_MARKER' }, playCount: 999 }],
      };
    default:
      throw new Error('离线桩仅允许只读状态接口');
  }
}

function stubApi(respond = baseline) {
  const calls = [];
  const api = async (endpoint, parameters) => {
    assert.match(endpoint, /^\/[a-z_/-]+$/);
    assert.ok(parameters && typeof parameters === 'object');
    calls.push({ endpoint, parameters });
    return respond(endpoint, parameters);
  };
  api.calls = calls;
  return api;
}

function options(api, stateDir = temporaryState(), fields = {}) {
  return { api, accounts: ACCOUNTS, stateDir, now: CLOCK, ...fields };
}

function assertSafe(outcome) {
  assert.deepEqual(Object.keys(outcome).sort(), ['details', 'message', 'status']);
  const text = JSON.stringify(outcome);
  for (const account of Object.values(ACCOUNTS)) assert.ok(!text.includes(account.cookie));
  assert.ok(!text.includes('RAW_RESPONSE_MARKER'));
  assert.ok(!text.includes('SERVER_ONLY_SECRET'));
  assert.ok(!Object.hasOwn(outcome.details, 'response'));
  assert.ok(!text.includes('"cookie"'));
}

test('共享身份核验接受明确成功和合法UID并复用公共运行时', async (t) => {
  const verify = runtime.verifyAccounts;
  let verifications = 0;
  t.mock.method(runtime, 'verifyAccounts', (parameters) => {
    verifications++;
    return verify(parameters);
  });
  for (const [name, code, nested, stringUid] of [
    ['numeric', 200, false, false],
    ['string', '200', false, true],
    ['nested-profile', 200, true, false],
  ]) {
    await t.test(name, async () => {
      const controller = new AbortController();
      const api = stubApi((endpoint, parameters) => {
        assert.equal(endpoint, '/user/account');
        const account = Object.values(ACCOUNTS).find((item) => item.cookie === parameters.cookie);
        const profile = { userId: stringUid ? String(account.userId) : account.userId };
        return nested ? { code, data: { profile } } : { code, profile };
      });
      const accounts = await verifyPlaybackAccounts({
        accounts: Object.values(ACCOUNTS),
        api,
        accountIds: ['account1', 'account2'],
        signal: controller.signal,
      });
      assert.deepEqual(Object.keys(accounts), ['account1', 'account2']);
      assert.equal(accounts.account1.userId, 101);
      assert.equal(accounts.account2.userId, 202);
      assert.deepEqual(
        api.calls.map(({ parameters }) => parameters.cookie),
        [ACCOUNTS.account1.cookie, ACCOUNTS.account2.cookie],
      );
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
    });
  }
  assert.equal(verifications, 3);
});

test('共享身份核验拒绝可强制转换的UID和畸形资料', async (t) => {
  for (const [index, profile] of [{ userId: [1] }, { userId: true }, [], null].entries()) {
    await t.test(`身份资料${index}`, async () => {
      const controller = new AbortController();
      const api = stubApi(() => ({ code: 200, profile }));
      await assert.rejects(
        verifyPlaybackAccounts({
          accounts: [{ ...ACCOUNTS.account3, userId: 1 }],
          api,
          accountIds: ['account3'],
          signal: controller.signal,
        }),
        /UID|有效资料/,
      );
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      assert.equal(api.calls.length, 1);
    });
  }
});

test('共享身份核验的预取消和请求中取消保持调用方监听', async (t) => {
  for (const scenario of ['before', 'during']) {
    await t.test(scenario, async () => {
      const controller = new AbortController();
      const callerListener = () => {};
      controller.signal.addEventListener('abort', callerListener);
      const api = stubApi(() => {
        controller.abort(new Error('SERVER_ONLY_SECRET'));
        return new Promise(() => {});
      });
      if (scenario === 'before') controller.abort(new Error('SERVER_ONLY_SECRET'));
      await assert.rejects(
        verifyPlaybackAccounts({
          accounts: Object.values(ACCOUNTS),
          api,
          accountIds: ['account3'],
          signal: controller.signal,
        }),
        /已取消/,
      );
      assert.equal(api.calls.length, scenario === 'before' ? 0 : 1);
      assert.deepEqual(getEventListeners(controller.signal, 'abort'), [callerListener]);
      controller.signal.removeEventListener('abort', callerListener);
    });
  }
});

test('三个模式接受明确200及字符串200并只使用对应账号', async (t) => {
  for (const [, mode] of ENTRIES) {
    for (const code of [200, '200']) {
      await t.test(`${mode} code=${code}`, async () => {
        const api = stubApi((endpoint) => ({ ...baseline(endpoint), code, success: true }));
        const outcome = await checkPlayback(mode, options(api));
        assert.equal(outcome.status, 'pending');
        const allowedCookies =
          mode === 'together'
            ? [ACCOUNTS.account1.cookie, ACCOUNTS.account2.cookie]
            : [ACCOUNTS.account3.cookie];
        assert.ok(api.calls.every(({ parameters }) => allowedCookies.includes(parameters.cookie)));
        assert.deepEqual(
          outcome.details.accounts,
          mode === 'together' ? { account1: 101, account2: 202 } : { account3: 303 },
        );
        assertSafe(outcome);
      });
    }
  }
});

test('500、缺code、强制转换及伪成功响应均失败且清理信号监听', async (t) => {
  const responses = [
    ['500', { code: 500, success: true, message: 'SERVER_ONLY_SECRET' }],
    ['missing', { success: true, data: true }],
    ['null', null],
    ['array', []],
    ['text', 'SERVER_ONLY_SECRET'],
    ['coercion', { code: [200] }],
    ['padded-code', { code: ' 200 ' }],
    ['false-data', { code: 200, data: false }],
    ['false-success', { code: 200, success: false }],
    ['string-success', { code: 200, success: 'true' }],
    ['nested-500', { code: 200, data: { code: 500 } }],
    ['nested-false', { code: 200, data: { success: false } }],
    ['empty-200', { code: 200 }],
  ];
  for (const [, mode] of ENTRIES) {
    for (const [name, response] of responses) {
      await t.test(`${mode} ${name}`, async () => {
        const controller = new AbortController();
        const api = stubApi(() => response);
        const outcome = await checkPlayback(
          mode,
          options(api, temporaryState(), { signal: controller.signal }),
        );
        assert.equal(outcome.status, 'failed');
        assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
        assertSafe(outcome);
      });
    }
  }
});

test('外部异常内容保持隔离', async () => {
  for (const error of [
    new Error('SERVER_ONLY_SECRET'),
    new runtime.TaskError('SERVER_ONLY_SECRET'),
  ]) {
    const api = stubApi(() => {
      throw error;
    });
    const outcome = await checkPlayback('private-fm', options(api));
    assert.equal(outcome.status, 'failed');
    assertSafe(outcome);
  }
});

test('预取消与请求中取消均失败且没有遗留监听', async (t) => {
  for (const [, mode] of ENTRIES) {
    await t.test(`${mode} 预取消`, async () => {
      const controller = new AbortController();
      controller.abort(new Error('SERVER_ONLY_SECRET'));
      const api = stubApi();
      const outcome = await checkPlayback(
        mode,
        options(api, temporaryState(), { signal: controller.signal }),
      );
      assert.equal(outcome.status, 'failed');
      assert.match(outcome.message, /已取消/);
      assert.equal(api.calls.length, 0);
      assertSafe(outcome);
    });
    await t.test(`${mode} 请求中取消`, async () => {
      const controller = new AbortController();
      const api = stubApi(() => {
        controller.abort(new Error('SERVER_ONLY_SECRET'));
        return new Promise(() => {});
      });
      const outcome = await checkPlayback(
        mode,
        options(api, temporaryState(), { signal: controller.signal }),
      );
      assert.equal(outcome.status, 'failed');
      assert.match(outcome.message, /已取消/);
      assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
      assertSafe(outcome);
    });
  }
});

test('取消正在等待的注入API只清理自己的监听并处理迟到失败', async () => {
  const controller = new AbortController();
  const callerListener = () => {};
  controller.signal.addEventListener('abort', callerListener);
  let entered;
  let rejectLater;
  const started = new Promise((resolve) => {
    entered = resolve;
  });
  const api = stubApi(() => {
    entered();
    return new Promise((resolve, reject) => {
      rejectLater = reject;
    });
  });
  const pending = checkPlayback(
    'private-fm',
    options(api, temporaryState(), { signal: controller.signal }),
  );
  await started;
  controller.abort(new Error('SERVER_ONLY_SECRET'));
  const outcome = await pending;
  assert.equal(outcome.status, 'failed');
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), [callerListener]);
  rejectLater(new Error('SERVER_ONLY_SECRET'));
  await new Promise(setImmediate);
  controller.signal.removeEventListener('abort', callerListener);
  assertSafe(outcome);
});

test('公共传输将参数置于POST body并拒绝带查询参数的路径', async () => {
  const controller = new AbortController();
  const parameters = { uid: 303, type: 1, cookie: ACCOUNTS.account3.cookie };
  let calls = 0;
  const api = runtime.createApi({
    baseUrl: 'https://offline.invalid',
    signal: controller.signal,
    timeoutMs: 15000,
    fetchImpl: async (url, request) => {
      calls++;
      assert.equal(url.pathname, '/user/record');
      assert.equal(url.searchParams.has('_nocache'), true);
      assert.equal(url.searchParams.size, 1);
      assert.equal(request.method, 'POST');
      assert.deepEqual(JSON.parse(request.body), parameters);
      assert.ok(request.signal instanceof AbortSignal);
      assert.notEqual(request.signal, controller.signal);
      return { ok: true, json: async () => ({ code: 200, weekData: [] }) };
    },
  });
  await api('/user/record', parameters);
  await assert.rejects(api('/user/record?uid=303', parameters), /独立参数对象/);
  assert.equal(calls, 1);
});

test('离线注入传输超时会失败，取消会终止传输', async (t) => {
  for (const scenario of ['timeout', 'cancel']) {
    await t.test(scenario, async () => {
      const controller = new AbortController();
      let requestSignal;
      const api = runtime.createApi({
        baseUrl: 'https://offline.invalid',
        signal: controller.signal,
        timeoutMs: 5,
        fetchImpl: (url, request) =>
          new Promise((resolve, reject) => {
            requestSignal = request.signal;
            request.signal.addEventListener(
              'abort',
              () => reject(new Error('SERVER_ONLY_SECRET')),
              { once: true },
            );
            if (scenario === 'cancel') controller.abort(new Error('SERVER_ONLY_SECRET'));
          }),
      });
      const failure = assert.rejects(
        api('/yunbei/tasks', { cookie: ACCOUNTS.account3.cookie }),
        scenario === 'timeout' ? /请求超时/ : /已取消/,
      );
      // Keep only the offline test alive until the transport's unref'ed timeout fires.
      await Promise.all([failure, new Promise((resolve) => setTimeout(resolve, 20))]);
      assert.equal(requestSignal.aborted, true);
      assert.equal(getEventListeners(requestSignal, 'abort').length, 0);
    });
  }
});

test('已核验账号map要求正确用途和唯一UID', async (t) => {
  const cases = [
    ['together', { account1: ACCOUNTS.account1 }],
    ['together', { account1: ACCOUNTS.account1, account2: { ...ACCOUNTS.account2, userId: 101 } }],
    ['random', { account1: ACCOUNTS.account1 }],
    ['private-fm', { account3: { ...ACCOUNTS.account3, userId: 0 } }],
    ['random', { account3: { ...ACCOUNTS.account3, cookie: '' } }],
  ];
  for (const [index, [mode, accounts]] of cases.entries()) {
    await t.test(`账号输入${index}`, async () => {
      const api = stubApi();
      const outcome = await checkPlayback(mode, options(api, temporaryState(), { accounts }));
      assert.equal(outcome.status, 'failed');
      assert.equal(api.calls.length, 0);
      assertSafe(outcome);
    });
  }
  const api = stubApi();
  assert.equal((await checkPlayback('SERVER_ONLY_SECRET', options(api))).status, 'failed');
  assert.equal(api.calls.length, 0);
});

test('一起听仅查询双方房间与成员，旧totalPlayed及PLAY状态均保持pending', async () => {
  const api = stubApi((endpoint) => {
    const response = baseline(endpoint);
    response.totalPlayed = 300;
    response.data.totalPlayed = 300;
    response.data.playStatus = 'PLAY';
    response.data.cookie = 'SERVER_ONLY_SECRET';
    return response;
  });
  const outcome = await checkPlayback('together', options(api));
  assert.equal(outcome.status, 'pending');
  assert.equal(outcome.details.room.membersVerified, true);
  assert.equal(outcome.details.fullPlaybackVerified, false);
  assert.equal(outcome.details.budget.limit, 300);
  assert.ok(!Object.hasOwn(outcome.details, 'totalPlayed'));
  assert.deepEqual(
    api.calls.map(({ endpoint }) => endpoint),
    [
      '/listentogether/status',
      '/listentogether/status',
      '/listentogether/room/check',
      '/listentogether/room/check',
    ],
  );
  assert.deepEqual(
    api.calls.slice(2).map(({ parameters }) => parameters),
    [
      { roomId: 'fixture-room', cookie: ACCOUNTS.account1.cookie },
      { roomId: 'fixture-room', cookie: ACCOUNTS.account2.cookie },
    ],
  );
  assert.match(outcome.message, /官方客户端/);
  assertSafe(outcome);
});

test('房间缺失、过期、无效、不同房间及未知状态均待客户端', async (t) => {
  const cases = [
    ['absent', '/listentogether/status', { code: 200, data: { roomInfo: null } }],
    ['expired-status', '/listentogether/status', { code: 200, data: { status: 'EXPIRED' } }],
    ['expired-check', '/listentogether/room/check', { code: 200, data: { status: 'EXPIRED' } }],
    ['invalid-check', '/listentogether/room/check', { code: 200, data: { status: 'INVALID' } }],
    [
      'unknown-check',
      '/listentogether/room/check',
      { code: 200, data: { status: 'SERVER_ONLY_SECRET' } },
    ],
    [
      'changed-check',
      '/listentogether/room/check',
      { code: 200, data: { status: 'NORMAL', roomInfo: { roomId: 'changed-room' } } },
    ],
  ];
  for (const [name, target, response] of cases) {
    await t.test(name, async () => {
      const api = stubApi((endpoint) => (endpoint === target ? response : baseline(endpoint)));
      const outcome = await checkPlayback('together', options(api));
      assert.equal(outcome.status, 'pending');
      assert.equal(outcome.details.room.membersVerified, false);
      assertSafe(outcome);
    });
  }
  await t.test('账号处于不同房间', async () => {
    const api = stubApi((endpoint, parameters) => {
      const response = baseline(endpoint);
      if (parameters.cookie === ACCOUNTS.account2.cookie)
        response.data.roomInfo.roomId = 'other-room';
      return response;
    });
    const outcome = await checkPlayback('together', options(api));
    assert.equal(outcome.status, 'pending');
    assert.equal(outcome.details.room.status, 'different-rooms');
    assert.equal(api.calls.length, 2);
  });
});

test('成员缺失、重复、异常UID及账号3混入均保持待确认', async (t) => {
  for (const [name, ids] of [
    ['empty', []],
    ['missing', [101]],
    ['duplicate', [101, 101]],
    ['account3', [101, 202, 303]],
    ['replacement', [101, 303]],
    ['unknown', [101, 202, 404]],
  ]) {
    await t.test(name, async () => {
      const api = stubApi((endpoint) =>
        endpoint === '/listentogether/room/check'
          ? { code: 200, data: { status: 'NORMAL', userList: ids.map((userId) => ({ userId })) } }
          : baseline(endpoint),
      );
      const outcome = await checkPlayback('together', options(api));
      assert.equal(outcome.status, 'pending');
      assert.equal(outcome.details.room.membersVerified, false);
      assertSafe(outcome);
    });
  }
});

test('status的roomUsers与room/check的userList均参与成员核验', async () => {
  const api = stubApi((endpoint, parameters) => {
    const response = baseline(endpoint);
    if (endpoint === '/listentogether/status' && parameters.cookie === ACCOUNTS.account2.cookie) {
      response.data.roomInfo.roomUsers.push({ userId: 303 });
    }
    return response;
  });
  const outcome = await checkPlayback('together', options(api));
  assert.equal(outcome.status, 'pending');
  assert.equal(outcome.details.room.status, 'unexpected-members');
  assert.equal(outcome.details.room.membersVerified, false);
});

test('房间成员信息缺失待确认，畸形成员及状态响应失败', async (t) => {
  await t.test('所有成员列表缺失', async () => {
    const api = stubApi((endpoint) =>
      endpoint === '/listentogether/status'
        ? { code: 200, data: { roomInfo: { roomId: 'fixture-room' } } }
        : { code: 200, data: { status: 'NORMAL' } },
    );
    const outcome = await checkPlayback('together', options(api));
    assert.equal(outcome.status, 'pending');
    assert.equal(outcome.details.room.membersVerified, false);
  });
  for (const data of [
    {},
    { roomInfo: [] },
    { status: true },
    { roomInfo: { roomId: 'fixture-room', roomUsers: {} } },
    { roomInfo: { roomId: 'fixture-room', roomUsers: [{ userId: 0 }] } },
  ]) {
    await t.test(`畸形房间${JSON.stringify(data)}`, async () => {
      const api = stubApi(() => ({ code: 200, data }));
      const outcome = await checkPlayback('together', options(api));
      assert.equal(outcome.status, 'failed');
      assertSafe(outcome);
    });
  }
});

test('房间核验中途失败应清除确认标记，缺status的200响应失败', async (t) => {
  const cases = [
    { code: 500 },
    { code: 200, data: { status: 'NORMAL', userList: {} } },
    { code: 200, data: { status: 'NORMAL', userList: [{ userId: 0 }] } },
    { code: 200, data: {} },
    { code: 200, data: { status: '' } },
  ];
  for (const [index, response] of cases.entries()) {
    await t.test(`核验失败${index}`, async () => {
      const api = stubApi((endpoint) =>
        endpoint === '/listentogether/room/check' ? response : baseline(endpoint),
      );
      const outcome = await checkPlayback('together', options(api));
      assert.equal(outcome.status, 'failed');
      assert.notEqual(outcome.details.room?.membersVerified, true);
      assert.notEqual(outcome.details.room?.status, 'confirmed');
      assertSafe(outcome);
    });
  }
});

test('私人FM仅以官方任务1800秒及服务端目标为依据', async (t) => {
  for (const [name, task, status] of [
    ['zero', fmTask(0), 'pending'],
    ['1799', fmTask(1799), 'pending'],
    ['1800', fmTask(1800), 'completed'],
    ['1801', fmTask(1801), 'completed'],
    ['small-target', fmTask(30, 30, { completed: true }), 'pending'],
    ['higher-target', fmTask(1800, 3600), 'pending'],
    ['flag-without-progress', fmTask(0, 1800, { completed: true }), 'pending'],
    ['conflicting-flag', fmTask(1800, 1800, { completed: false }), 'pending'],
    ['numeric-string', fmTask('1800', '1800'), 'completed'],
    [
      'legacy-name',
      { taskName: '听音乐30分钟', taskPointDetail: [{ progressRate: 1800, sumTarget: 1800 }] },
      'completed',
    ],
  ]) {
    await t.test(name, async () => {
      const api = stubApi(() => ({ code: 200, data: [task], cookie: 'SERVER_ONLY_SECRET' }));
      const outcome = await checkPlayback('private-fm', options(api));
      assert.equal(outcome.status, status);
      assert.deepEqual(api.calls, [
        { endpoint: '/yunbei/tasks', parameters: { cookie: ACCOUNTS.account3.cookie } },
      ]);
      assert.equal(outcome.details.progress.requiredSeconds, 1800);
      assertSafe(outcome);
    });
  }
});

test('私人FM缺任务及同名的其他任务保持pending', async () => {
  for (const tasks of [
    [],
    [fmTask(1800, 1800, { actionType: 999 })],
    [{ taskName: '其他任务', completed: true }],
  ]) {
    const api = stubApi(() => ({ code: 200, data: tasks }));
    const outcome = await checkPlayback('private-fm', options(api));
    assert.equal(outcome.status, 'pending');
    assert.equal(outcome.details.progress.taskFound, false);
    assert.match(outcome.message, /官方客户端/);
  }
});

test('私人FM畸形进度、缺明细及重复任务明确失败', async (t) => {
  const cases = [
    null,
    {},
    [null],
    [fmTask(-1)],
    [fmTask(null)],
    [fmTask(false)],
    [fmTask('bad')],
    [fmTask(1800, 0)],
    [fmTask(1800, null)],
    [fmTask(1800, 1800, { completed: 'true' })],
    [{ actionType: 618 }],
    [fmTask(1800, 1800, { taskPointDetail: [] })],
    [fmTask(1800, 1800, { taskPointDetail: [{}] })],
    [fmTask(1800), fmTask(0)],
  ];
  for (const [index, data] of cases.entries()) {
    await t.test(`畸形进度${index}`, async () => {
      const outcome = await checkPlayback(
        'private-fm',
        options(stubApi(() => ({ code: 200, data }))),
      );
      assert.equal(outcome.status, 'failed');
      assertSafe(outcome);
    });
  }
});

test('遗留ISO及YYYY/M/D每日计数199、200、202只用于预算', async (t) => {
  for (const date of ['2026-11-14', '2026/11/14']) {
    for (const count of [199, 200, 202]) {
      await t.test(`${date} count=${count}`, async () => {
        const directory = ledgerState(date, count, [901, 902, 901]);
        const outcome = await checkPlayback('random', options(stubApi(), directory));
        assert.equal(outcome.status, 'pending');
        assert.equal(outcome.details.budget.count, count);
        assert.equal(outcome.details.budget.exhausted, count >= 200);
        assert.equal(outcome.details.budget.remaining, Math.max(0, 200 - count));
        assert.equal(outcome.details.history.legacyMatches, 1);
        assert.equal(outcome.details.fullPlaybackVerified, false);
        assert.equal(outcome.details.ledgers.uniqueSongs, 2);
        if (count >= 200) assert.match(outcome.message, /上限.*下一日/);
        assertSafe(outcome);
      });
    }
  }
  await t.test('月日均未补零的旧格式', async () => {
    const outcome = await checkPlayback(
      'random',
      options(stubApi(), ledgerState('2026/1/9', 199), {
        now: () => new Date('2026-01-09T00:00:00.000Z'),
      }),
    );
    assert.equal(outcome.status, 'pending');
    assert.equal(outcome.details.budget.date, '2026-01-09');
    assert.equal(outcome.details.budget.count, 199);
  });
});

test('跨午夜每次观察重取北京时间，今日预算0且昨日文件保持原样', async () => {
  const directory = ledgerState('2026/11/14', 202, [901]);
  const before = fs.readFileSync(path.join(directory, 'a3-daily-count.json'), 'utf8');
  let clock = new Date('2026-11-14T15:59:59.999Z');
  const observed = [];
  const now = () => {
    observed.push(runtime.getCnDate(clock));
    return new Date(clock);
  };
  const api = stubApi((endpoint) => {
    clock = new Date('2026-11-14T16:00:00.000Z');
    return baseline(endpoint);
  });
  const outcome = await checkPlayback('random', options(api, directory, { now }));
  assert.equal(outcome.status, 'pending');
  assert.deepEqual(observed, ['2026-11-14', '2026-11-15']);
  assert.equal(outcome.details.budget.date, '2026-11-15');
  assert.equal(outcome.details.budget.legacyDate, '2026-11-14');
  assert.equal(outcome.details.budget.legacyCount, 202);
  assert.equal(outcome.details.budget.count, 0);
  assert.equal(outcome.details.budget.remaining, 200);
  assert.equal(outcome.details.budget.exhausted, false);
  const again = await checkPlayback('random', options(api, directory, { now }));
  assert.equal(again.details.budget.count, 0);
  assert.equal(fs.readFileSync(path.join(directory, 'a3-daily-count.json'), 'utf8'), before);
});

test('历史查询失败后也重新观察北京时间预算', async () => {
  let clock = new Date('2026-11-14T15:59:59.000Z');
  const api = stubApi(() => {
    clock = new Date('2026-11-14T16:00:00.000Z');
    return { code: 500 };
  });
  const outcome = await checkPlayback(
    'random',
    options(api, ledgerState('2026-11-14', 200), { now: () => clock }),
  );
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.details.budget.date, '2026-11-15');
  assert.equal(outcome.details.budget.count, 0);
});

test('缺失账本与不存在目录使用内存默认值并保持缺失', async () => {
  const parent = temporaryState();
  const directory = path.join(parent, 'absent-state');
  const outcome = await checkPlayback('random', options(stubApi(), directory));
  assert.equal(outcome.status, 'pending');
  assert.equal(outcome.details.budget.count, 0);
  assert.equal(outcome.details.ledgers.dailyMissing, true);
  assert.equal(outcome.details.ledgers.songsMissing, true);
  assert.equal(fs.existsSync(directory), false);
});

test('默认状态目录遵循ROOT_DIR且虚拟缺失读取隔离真实账本', async (t) => {
  const read = fs.readFileSync;
  const observed = [];
  const expected = ['a3-daily-count.json', 'a3-played-songs.json'].map((name) =>
    path.join(ROOT, 'cli-data', name),
  );
  t.mock.method(fs, 'readFileSync', (file, ...args) => {
    if (expected.includes(file)) {
      observed.push(file);
      throw Object.assign(new Error('虚拟缺失'), { code: 'ENOENT' });
    }
    return read.call(fs, file, ...args);
  });
  const outcome = await checkPlayback('random', { api: stubApi(), accounts: ACCOUNTS, now: CLOCK });
  assert.equal(outcome.status, 'pending');
  assert.deepEqual(observed, expected);
});

test('账本损坏及非整数计数明确失败，完整保留原文件', async (t) => {
  const dailyCases = [
    '{broken',
    '',
    'null',
    '[]',
    '{}',
    JSON.stringify({ date: '2026-11-14', count: -1 }),
    JSON.stringify({ date: '2026-11-14', count: 199.5 }),
    JSON.stringify({ date: '2026-11-14', count: '199' }),
    JSON.stringify({ date: '2026-11-14', count: true }),
    JSON.stringify({ date: '2026-11-14', count: Number.MAX_SAFE_INTEGER + 1 }),
    JSON.stringify({ date: '2026/2/30', count: 0 }),
    JSON.stringify({ date: '', count: 0 }),
    JSON.stringify({ date: null, count: 0 }),
  ];
  const songsCases = [
    '{broken',
    '',
    'null',
    '{}',
    '[0]',
    '[-1]',
    '[1.5]',
    '[null]',
    '[{}]',
    '["bad"]',
  ];
  for (const [name, cases] of [
    ['a3-daily-count.json', dailyCases],
    ['a3-played-songs.json', songsCases],
  ]) {
    for (const [index, text] of cases.entries()) {
      await t.test(`${name} ${index}`, async () => {
        const directory = ledgerState();
        fs.writeFileSync(path.join(directory, name), text);
        const api = stubApi();
        const outcome = await checkPlayback('random', options(api, directory));
        assert.equal(outcome.status, 'failed');
        assert.equal(api.calls.length, 0);
        assert.equal(fs.readFileSync(path.join(directory, name), 'utf8'), text);
        assertSafe(outcome);
      });
    }
  }
});

test('账本EISDIR与EACCES读取错误明确失败', async (t) => {
  await t.test('目录伪装账本', async () => {
    const directory = temporaryState();
    fs.mkdirSync(path.join(directory, 'a3-daily-count.json'));
    const outcome = await checkPlayback('random', options(stubApi(), directory));
    assert.equal(outcome.status, 'failed');
    assert.match(outcome.message, /损坏或读取失败/);
  });
  await t.test('权限读取错误', async (t) => {
    const directory = ledgerState();
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (file, ...args) => {
      if (file === path.join(directory, 'a3-played-songs.json')) {
        throw Object.assign(new Error('SERVER_ONLY_SECRET'), { code: 'EACCES' });
      }
      return read.call(fs, file, ...args);
    });
    const outcome = await checkPlayback('random', options(stubApi(), directory));
    assert.equal(outcome.status, 'failed');
    assert.match(outcome.message, /损坏或读取失败/);
    assertSafe(outcome);
  });
});

test('随机观察全过程只读，历史匹配及外部证明对象均保持pending', async (t) => {
  const directory = temporaryState({
    'a3-daily-count.json': ' { "date": "2026/11/14", "count": 202, "totalPlayed": 999 }\n',
    'a3-played-songs.json': ' [901, "902", 901] \n',
  });
  function snapshot() {
    return ['a3-daily-count.json', 'a3-played-songs.json'].map((name) => {
      const file = path.join(directory, name);
      const stat = fs.statSync(file);
      return {
        text: fs.readFileSync(file, 'utf8'),
        mtime: stat.mtimeMs,
        ctime: stat.ctimeMs,
        size: stat.size,
      };
    });
  }
  const before = snapshot();
  for (const name of ['writeFileSync', 'mkdirSync', 'renameSync']) t.mock.method(fs, name, blocked);
  for (const name of ['writeText', 'writeJson']) t.mock.method(runtime, name, blocked);
  const api = stubApi(() => ({
    code: 200,
    weekData: [
      { song: { id: 901 }, playCount: 200, time: 99999, completed: true },
      { resourceId: 902, playCount: 200, time: 99999, completed: true },
    ],
  }));
  const outcome = await checkPlayback(
    'random',
    options(api, directory, {
      proof: { completed: true, totalPlayed: 999 },
      execute: true,
    }),
  );
  assert.equal(outcome.status, 'pending');
  assert.equal(outcome.details.history.legacyMatches, 2);
  assert.equal(outcome.details.fullPlaybackVerified, false);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(api.calls, [
    {
      endpoint: '/user/record',
      parameters: { uid: 303, type: 1, cookie: ACCOUNTS.account3.cookie },
    },
  ]);
});

test('官方历史的缺失与畸形条目失败，空历史保持pending', async (t) => {
  for (const [index, response] of [
    { code: 200 },
    { code: 200, weekData: {} },
    { code: 200, weekData: [null] },
    { code: 200, weekData: [{}] },
    { code: 200, weekData: [{ song: { id: 0 } }] },
  ].entries()) {
    await t.test(`历史格式${index}`, async () => {
      const outcome = await checkPlayback('random', options(stubApi(() => response)));
      assert.equal(outcome.status, 'failed');
      assertSafe(outcome);
    });
  }
  const outcome = await checkPlayback(
    'random',
    options(stubApi(() => ({ code: 200, weekData: [] }))),
  );
  assert.equal(outcome.status, 'pending');
  assert.equal(outcome.details.history.entries, 0);
});

test('无效观察时钟失败且隔离时钟异常内容', async () => {
  for (const now of [
    () => new Date('invalid'),
    () => '2026-11-14',
    () => {
      throw new Error('SERVER_ONLY_SECRET');
    },
  ]) {
    const outcome = await checkPlayback('random', options(stubApi(), temporaryState(), { now }));
    assert.equal(outcome.status, 'failed');
    assertSafe(outcome);
  }
});

for (const [entry, mode] of [
  ['listen-loop.js', 'together'],
  ['playback-ctl.js', 'private-fm'],
  ['acct3-listen-0822.js', 'private-fm'],
  ['a3-random-play.js', 'random'],
]) {
  test(entry + ' 进程预检仅读取两个参数，提示PID且全程禁止杀进程', async (t) => {
    const pid = process.pid + 1000000;
    const cmdline = Buffer.from(
      'node' +
        String.fromCharCode(0) +
        '/workspace/' +
        entry +
        String.fromCharCode(0) +
        'SERVER_ONLY_SECRET' +
        String.fromCharCode(0),
    );
    const limit = cmdline.indexOf(0, cmdline.indexOf(0) + 1) + 1;
    let offset = 0;
    let closed = false;
    t.mock.method(fs, 'readdirSync', () => [String(pid), String(process.pid), 'self']);
    t.mock.method(fs, 'readlinkSync', (file) => {
      assert.equal(file, `/proc/${pid}/exe`);
      return '/usr/bin/node';
    });
    t.mock.method(fs, 'openSync', (file, flags) => {
      assert.equal(file, `/proc/${pid}/cmdline`);
      assert.equal(flags, 'r');
      return 777;
    });
    t.mock.method(fs, 'readSync', (fd, buffer) => {
      assert.equal(fd, 777);
      assert.ok(offset < limit, '进程预检应在脚本名之后停止读取');
      buffer[0] = cmdline[offset++];
      return 1;
    });
    t.mock.method(fs, 'closeSync', (fd) => {
      assert.equal(fd, 777);
      closed = true;
    });
    t.mock.method(process, 'kill', blocked);
    const api = stubApi();
    const outcome = await checkPlayback(mode, options(api));
    assert.equal(outcome.status, 'pending');
    assert.deepEqual(outcome.details.existingProcesses, [{ pid, entry }]);
    assert.match(outcome.message, new RegExp(`PID=${pid}`));
    assert.match(outcome.message, /按 PID 停止/);
    assert.equal(offset, limit);
    assert.equal(closed, true);
    assert.equal(api.calls.length, 0);
    assertSafe(outcome);
  });
}

test('进程预检读取异常明确失败并隔离原始错误', async (t) => {
  t.mock.method(fs, 'readdirSync', () => {
    throw Object.assign(new Error('SERVER_ONLY_SECRET'), { code: 'EACCES' });
  });
  const outcome = await checkPlayback('private-fm', options(stubApi()));
  assert.equal(outcome.status, 'failed');
  assert.match(outcome.message, /进程预检/);
  assertSafe(outcome);
});

function guardsSource() {
  return `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const blocked = () => { throw new Error('OFFLINE_SIDE_EFFECT_BLOCKED'); };
globalThis.fetch = blocked;
globalThis.setTimeout = blocked;
globalThis.setInterval = blocked;
process.exit = blocked;
for (const name of ['node:http', 'node:https']) {
  const network = require(name);
  network.request = blocked;
  network.get = blocked;
  network.createServer = blocked;
}
require('node:net').Server.prototype.listen = blocked;
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  require('node:child_process')[name] = blocked;
}
const read = fs.readFileSync;
fs.readFileSync = function(file, ...args) {
  if (typeof file === 'string' && (path.basename(file) === 'accounts.js' || path.basename(file).startsWith('.env') ||
      file.startsWith(${JSON.stringify(path.join(ROOT, 'cli-data') + path.sep)}))) blocked();
  return read.call(fs, file, ...args);
};
const load = Module._load;
Module._load = function(request, ...args) {
  if (typeof request === 'string' && (path.basename(request) === 'accounts.js' || request === 'dotenv')) blocked();
  return load.call(this, request, ...args);
};
const sigint = process.listenerCount('SIGINT');
const sigterm = process.listenerCount('SIGTERM');
process.once('beforeExit', () => {
  assert.equal(process.listenerCount('SIGINT'), sigint);
  assert.equal(process.listenerCount('SIGTERM'), sigterm);
  assert.ok(!process.getActiveResourcesInfo().some((name) => /Timeout|TCPServerWrap/i.test(name)));
  console.error('OFFLINE_CLEAN_EXIT');
});
`;
}

test('播放入口import无账号读取、网络、服务器、定时器及子进程', () => {
  const source = `${guardsSource()}
const runtime = require(${JSON.stringify(path.join(ROOT, 'lib/task-runtime.js'))});
runtime.loadAccounts = blocked;
runtime.verifyAccounts = blocked;
runtime.createApi = blocked;
runtime.runCli = blocked;
for (const file of ${JSON.stringify(ENTRIES.map(([name]) => path.join(ROOT, name)))}) {
  const entry = require(file);
  assert.equal(typeof entry.checkPlayback, 'function');
}
`;
  const child = spawnSync(process.execPath, ['-e', source], {
    encoding: 'utf8',
    timeout: 4000,
    env: { TZ: 'UTC' },
  });
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stderr, /OFFLINE_CLEAN_EXIT/);
});

function cliFixture(entry, scenario, execute = spawnSync, identityResponse, mode) {
  const directory = temporaryState();
  const preload = path.join(directory, 'offline-preload.cjs');
  const source = `${guardsSource()}
const runtime = require(${JSON.stringify(path.join(ROOT, 'lib/task-runtime.js'))});
assert.equal(runtime.cliStateDir(), ${JSON.stringify(directory)});
const directoryRead = fs.readdirSync;
fs.readdirSync = (directory, ...args) => directory === '/proc' ? [] : directoryRead.call(fs, directory, ...args);
const accounts = ${JSON.stringify(Object.values(ACCOUNTS))};
runtime.loadAccounts = () => accounts;
const createApi = runtime.createApi;
const scenario = ${JSON.stringify(scenario)};
const identityResponse = ${JSON.stringify(identityResponse)};
let identityReturned = false;
runtime.createApi = (options) => createApi({ ...options, baseUrl: 'https://offline.invalid', fetchImpl: async (url, request) => {
  assert.equal(url.origin, 'https://offline.invalid');
  assert.equal(url.searchParams.has('_nocache'), true);
  assert.equal(url.searchParams.size, 1);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers['content-type'], 'application/json');
  assert.ok(request.signal instanceof AbortSignal);
  assert.notEqual(request.signal, options.signal);
  const parameters = JSON.parse(request.body);
  const account = accounts.find((item) => item.cookie === parameters.cookie);
  assert.ok(account);
  if (scenario === 'cancel' && url.pathname !== '/user/account') {
    return new Promise((resolve, reject) => {
      // The offline request owns a pipe while pending, just as a real request owns its transport.
      process.stdin.resume();
      request.signal.addEventListener('abort', () => {
        process.stdin.pause();
        reject(new Error('SERVER_ONLY_SECRET'));
      }, { once: true });
      console.error('OFFLINE_REQUEST_PENDING');
    });
  }
  let body;
  switch (url.pathname) {
    case '/user/account':
      body = { code: 200, profile: { userId: scenario === 'identity-mismatch' ? 999 : account.userId } };
      break;
    case '/listentogether/status':
      body = { code: 200, data: { roomInfo: { roomId: 'fixture-room', roomUsers: [{ userId: 101 }, { userId: 202 }] } } };
      break;
    case '/listentogether/room/check':
      body = { code: 200, data: { status: 'NORMAL', userList: [{ userId: 101 }, { userId: 202 }] } };
      break;
    case '/yunbei/tasks':
      body = { code: 200, data: [{ actionType: 618, taskPointDetail: [{ progressRate: scenario === 'completed' ? 1800 : 0, sumTarget: 1800 }] }] };
      break;
    case '/user/record':
      assert.equal(parameters.uid, 303);
      assert.equal(parameters.type, 1);
      body = { code: 200, weekData: [] };
      break;
    default: blocked();
  }
  if (url.pathname === '/user/account' && identityResponse !== undefined && !identityReturned) {
    body = identityResponse;
    identityReturned = true;
  }
  if (scenario === 'failed' && url.pathname !== '/user/account') body = { code: 500, message: 'SERVER_ONLY_SECRET' };
  return { ok: true, status: 200, json: async () => body };
} });
`;
  fs.writeFileSync(preload, source, { mode: 0o600 });
  const args =
    entry === 'playback-ctl.js'
      ? ['--account=account3', '--mode=' + mode]
      : ['--host=account1', '--member=account2', '--artist=123'];
  return execute(
    process.execPath,
    ['--require', preload, path.join(ROOT, entry), ...args, '--check'],
    {
      cwd: directory,
      encoding: 'utf8',
      timeout: 4000,
      env: { TZ: 'UTC', PROJECT_STATE_DIR: directory },
    },
  );
}

test('播放入口各模式离线退出2或1并自然清理，FM明确完成退出0', async (t) => {
  for (const [entry, mode] of ENTRIES) {
    for (const [scenario, exit] of [
      ['pending', 2],
      ['failed', 1],
      ...(mode === 'private-fm' ? [['completed', 0]] : []),
    ]) {
      await t.test(`${entry} ${scenario}`, () => {
        const child = cliFixture(entry, scenario, spawnSync, undefined, mode);
        assert.equal(child.error, undefined);
        assert.equal(child.status, exit, child.stderr);
        assert.match(child.stderr, /OFFLINE_CLEAN_EXIT/);
        const outcome = JSON.parse(child.stdout.trim());
        assert.equal(outcome.status, scenario);
        assert.equal(outcome.details.mode, mode);
        assertSafe(outcome);
      });
    }
    await t.test(`${entry} 身份不一致退出1`, () => {
      const child = cliFixture(entry, 'identity-mismatch', spawnSync, undefined, mode);
      assert.equal(child.error, undefined);
      assert.equal(child.status, 1, child.stderr);
      assert.match(child.stderr, /身份与配置 userId 不一致/);
      assert.match(child.stderr, /OFFLINE_CLEAN_EXIT/);
    });
  }
});

test('一起听CLI显式选择角色、默认只读，只有--run分派执行器并设置房间锁', async (context) => {
  const base = ['--host=account1', '--member=account2', '--artist=123'];
  for (const args of [[...base, '--run'], base]) {
    await context.test(JSON.stringify(args), () => {
      const directory = temporaryState();
      const source = `${guardsSource()}
const runtime = require(${JSON.stringify(path.join(ROOT, 'lib/task-runtime.js'))});
const args = ${JSON.stringify(args)};
const expected = ['account1', 'account2'];
let dispatched = 0;
runtime.loadAccounts = () => ${JSON.stringify(Object.values(ACCOUNTS))};
runtime.createApi = () => async (endpoint, parameters) => {
  assert.equal(endpoint, '/user/account');
  const account = runtime.loadAccounts().find((item) => item.cookie === parameters.cookie);
  assert.ok(expected.includes(account.id));
  return { code: 200, profile: { userId: account.userId } };
};
const run = async (options) => {
  dispatched++;
  assert.deepEqual(Object.keys(options.accounts), expected);
  assert.deepEqual(options.accounts.account1.slot, 'account1');
  assert.deepEqual(options.accounts.account2.slot, 'account2');
  assert.equal(options.log, console.log);
  assert.deepEqual(options.target, { artistId: 123 });
  assert.ok(options.signal instanceof AbortSignal);
  return runtime.result('completed', 'injected-execution');
};
require(${JSON.stringify(path.join(ROOT, 'lib/together-playback.js'))}).runTogether = run;
require(${JSON.stringify(path.join(ROOT, 'lib/playback-checks.js'))}).checkPlayback = (mode, options) => { assert.equal(mode, 'together'); return run(options); };
require(${JSON.stringify(path.join(ROOT, 'lib/playback-lease.js'))}).acquirePlayback = () => () => {};
runtime.runCli = async (callback, options) => {
  assert.equal(options.lockName, args.includes('--run') ? 'listen-loop-account1-account2' : undefined);
  assert.ok(options.stateDir.startsWith(${JSON.stringify(directory)}));
  assert.equal((await callback({ signal: new AbortController().signal })).message, 'injected-execution');
  assert.equal(dispatched, 1);
};
process.argv = [process.execPath, ${JSON.stringify(path.join(ROOT, 'listen-loop.js'))}, ...args];
Module._load(${JSON.stringify(path.join(ROOT, 'listen-loop.js'))}, null, true);
`;
      const child = spawnSync(process.execPath, ['-e', source], {
        encoding: 'utf8',
        timeout: 4000,
        env: { TZ: 'UTC', PROJECT_STATE_DIR: directory },
      });
      assert.equal(child.error, undefined);
      assert.equal(child.status, 0, child.stderr);
      assert.match(child.stderr, /OFFLINE_CLEAN_EXIT/);
    });
  }
  for (const args of [
    [],
    ['--unknown'],
    [...base, '--check', '--unknown'],
    [...base, '--check', '--check'],
  ]) {
    await context.test('reject ' + JSON.stringify(args), () => {
      const child = spawnSync(process.execPath, [path.join(ROOT, 'listen-loop.js'), ...args], {
        encoding: 'utf8',
        timeout: 4000,
        env: { TZ: 'UTC', PROJECT_STATE_DIR: temporaryState() },
      });
      assert.equal(child.error, undefined);
      assert.equal(child.status, 1);
      assert.match(child.stderr, /listen-loop|重复/);
    });
  }
});

test('播放入口各模式对伪成功及畸形身份响应均在状态查询前退出1', async (t) => {
  for (const [entry, mode] of ENTRIES) {
    const uid = mode === 'together' ? 101 : 303;
    for (const [name, fields] of [
      ['missing-code', {}],
      ['coerced-code', { code: [200] }],
      ['padded-code', { code: ' 200 ' }],
      ['external-code', { code: 'SERVER_ONLY_SECRET' }],
      ['false-success', { code: 200, success: false }],
      ['string-success', { code: 200, success: 'true' }],
      ['false-data', { code: 200, data: false }],
      ['nested-failed', { code: 200, data: { code: 500 } }],
      ['nested-false', { code: 200, data: { success: false } }],
      ['coerced-uid', { code: 200, profile: { userId: [uid] } }],
    ]) {
      await t.test(`${entry} ${name}`, () => {
        const response = { profile: { userId: uid }, ...fields };
        const child = cliFixture(entry, 'completed', spawnSync, response, mode);
        assert.equal(child.error, undefined);
        assert.equal(child.status, 1, child.stderr);
        assert.equal(child.stdout.trim(), '', '身份核验失败应在状态查询前停止');
        assert.match(child.stderr, /OFFLINE_CLEAN_EXIT/);
        assert.ok(!child.stderr.includes('SERVER_ONLY_SECRET'));
        for (const account of Object.values(ACCOUNTS))
          assert.ok(!child.stderr.includes(account.cookie));
      });
    }
  }
});

test('播放入口各模式在注入请求中收到SIGINT或SIGTERM均自然取消和清理', async (t) => {
  for (const [entry, mode] of ENTRIES) {
    for (const [signal, exit] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ]) {
      await t.test(`${entry} ${signal}`, async () => {
        const child = cliFixture(entry, 'cancel', spawn, undefined, mode);
        let stdout = '';
        let stderr = '';
        let cancelled = false;
        child.stdout.on('data', (data) => {
          stdout += data.toString();
        });
        child.stderr.on('data', (data) => {
          stderr += data.toString();
          if (!cancelled && stderr.includes('OFFLINE_REQUEST_PENDING')) {
            cancelled = true;
            assert.equal(child.kill(signal), true);
          }
        });
        const code = await new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', resolve);
        });
        assert.equal(cancelled, true);
        assert.equal(code, exit, stderr);
        assert.match(stderr, /OFFLINE_CLEAN_EXIT/);
        const outcome = JSON.parse(stdout.trim());
        assert.equal(outcome.status, 'failed');
        assert.match(outcome.message, /已取消/);
        assertSafe(outcome);
      });
    }
  }
});
