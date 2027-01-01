const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { runDaily } = require('../daily-ctl');
const runtime = require('../lib/task-runtime');

const TODAY = '2026-11-14';
const INSTANT = new Date('2026-11-14T00:00:00.000Z');
const ACCOUNTS = [1, 2, 3].map((id) => ({
  id: `account${id}`,
  userId: id,
  nickname: `fixture-${id}`,
  cookie: `fixture-${id}`,
}));
const SIGNINS = [
  '/daily_signin',
  '/vip/sign',
  '/yunbei/sign',
  '/vip/growthpoint/getall',
  '/musician/sign',
];

function directory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'daily-ctl-test-'));
}

function signinSuccess(endpoint) {
  return endpoint === '/vip/sign'
    ? { code: 200, signed: true, taskSign: { code: 200 }, checkinDetail: { code: 200 } }
    : { code: 200, data: true };
}

function fixtureApi(overrides = {}) {
  const calls = [];
  const api = async (endpoint, parameters) => {
    calls.push({ endpoint, parameters });
    if (Object.hasOwn(overrides, endpoint)) {
      const response = overrides[endpoint];
      return typeof response === 'function'
        ? response(parameters, calls)
        : structuredClone(response);
    }
    if (endpoint === '/user/account') {
      const account = ACCOUNTS.find((entry) => entry.cookie === parameters.cookie);
      return { code: 200, profile: { userId: account?.userId, nickname: account?.nickname } };
    }
    if (SIGNINS.includes(endpoint)) return signinSuccess(endpoint);
    if (['/musician/cloudbean/obtain', '/yunbei/task/finish'].includes(endpoint)) {
      return { code: 200, data: true };
    }
    if (endpoint === '/musician/cloudbean') return { code: 200, data: { cloudBean: 0 } };
    if (['/musician/tasks', '/musician/tasks/new'].includes(endpoint))
      return { code: 200, data: { list: [] } };
    if (endpoint === '/yunbei/task/list/v1')
      return { code: 200, data: { times: 10, singleAmount: 150 } };
    if (endpoint === '/yunbei/info') return { code: 200, userPoint: { balance: 0 } };
    if (endpoint === '/yunbei/tasks') return { code: 200, data: [] };
    if (endpoint === '/listentogether/status') return { code: 200, data: { roomInfo: null } };
    if (endpoint === '/user/record') return { code: 200, weekData: [] };
    throw new Error(`Unconfigured fixture endpoint: ${endpoint}`);
  };
  api.calls = calls;
  return api;
}

function options(api, extra = {}) {
  const modes = [];
  return {
    accounts: structuredClone(ACCOUNTS),
    api,
    stateDir: directory(),
    now: () => INSTANT,
    log: () => {},
    playback: async (mode) => {
      modes.push(mode);
      return runtime.result('completed', 'fixture-completed');
    },
    modes,
    ...extra,
  };
}

function count(api, endpoint) {
  return api.calls.filter((call) => call.endpoint === endpoint).length;
}

function state(opts) {
  return JSON.parse(fs.readFileSync(path.join(opts.stateDir, 'daily-state.json'), 'utf8'));
}

test('全链路完成时才返回completed，并保留零余额', async () => {
  const api = fixtureApi();
  const opts = options(api);
  const outcome = await runDaily(opts);
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(opts.modes, ['together', 'private-fm', 'random']);
  assert.equal(outcome.details.stages.advertisements.details.balanceAfter, 0);
  assert.equal(outcome.details.stages['musician-rewards'].details.balanceBefore, 0);
  assert.equal(count(api, '/yunbei/tasks'), 2);
  assert.equal(fs.readFileSync(path.join(opts.stateDir, 'last-signin-date'), 'utf8').trim(), TODAY);
  assert.equal(state(opts).finished, true);
  for (const endpoint of SIGNINS) assert.equal(count(api, endpoint), 1);
  assert.ok(
    api.calls
      .filter(({ endpoint }) => SIGNINS.includes(endpoint))
      .every(({ parameters }) => parameters.cookie === 'fixture-3'),
  );
});

test('同日日期仅跳过签到，仍执行全部阶段与收尾', async () => {
  const api = fixtureApi();
  const opts = options(api);
  fs.writeFileSync(path.join(opts.stateDir, 'last-signin-date'), `${TODAY}\n`);
  const outcome = await runDaily(opts);
  assert.equal(outcome.status, 'completed');
  for (const endpoint of SIGNINS) assert.equal(count(api, endpoint), 0);
  for (const endpoint of [
    '/musician/tasks',
    '/musician/tasks/new',
    '/yunbei/task/list/v1',
    '/yunbei/tasks',
  ]) {
    assert.ok(count(api, endpoint) > 0);
  }
  assert.deepEqual(opts.modes, ['together', 'private-fm', 'random']);
});

for (const endpoint of SIGNINS) {
  test(`${endpoint}失败会传播且重试仅重做失败项`, async () => {
    let fail = true;
    const api = fixtureApi({ [endpoint]: () => (fail ? { code: 500 } : signinSuccess(endpoint)) });
    const opts = options(api);
    assert.equal((await runDaily(opts)).status, 'failed');
    assert.equal(fs.existsSync(path.join(opts.stateDir, 'last-signin-date')), false);
    assert.equal(state(opts).status, 'failed');
    assert.ok(count(api, '/yunbei/task/list/v1') > 0);
    fail = false;
    assert.equal((await runDaily(opts)).status, 'completed');
    for (const item of SIGNINS) assert.equal(count(api, item), item === endpoint ? 2 : 1);
  });
}

for (const response of [
  { code: 200, success: 'false' },
  { code: 200, data: { success: 0 } },
  { code: 200, data: false },
  { code: [200] },
  {},
]) {
  test(`签到拒绝非法成功标志 ${JSON.stringify(response)}`, async () => {
    const api = fixtureApi({ '/daily_signin': response });
    const opts = options(api);
    assert.equal((await runDaily(opts)).status, 'failed');
    assert.equal(fs.existsSync(path.join(opts.stateDir, 'last-signin-date')), false);
  });
}

test('仅接受明确重复签到及字符串成功返回码', async () => {
  const api = fixtureApi({
    '/daily_signin': { code: '-2', msg: '重复签到' },
    '/vip/growthpoint/getall': { code: '200' },
  });
  const outcome = await runDaily(options(api));
  assert.equal(outcome.status, 'completed');
  const items = outcome.details.stages.signin.details.items;
  assert.equal(items[0].status, 'completed');
  assert.equal(items[1].status, 'completed');
});

for (const endpoint of SIGNINS) {
  test(`${endpoint}返回1000保留失败，禁止泛化为不支持后写签到日期`, async () => {
    const opts = options(fixtureApi({ [endpoint]: { code: 1000 } }));
    const outcome = await runDaily(opts);
    assert.equal(outcome.status, 'failed');
    assert.equal(
      outcome.details.stages.signin.details.items[SIGNINS.indexOf(endpoint)].status,
      'failed',
    );
    assert.equal(fs.existsSync(path.join(opts.stateDir, 'last-signin-date')), false);
  });
}

for (const response of [
  { code: 200, signed: false, taskSign: { code: 500 }, checkinDetail: { code: 200 } },
  { code: 200, signed: false, taskSign: { code: 200 }, checkinDetail: { code: 500 } },
  { code: 200, signed: true, taskSign: { code: 500 }, checkinDetail: { code: 200 } },
  { code: 200, signed: 'false', taskSign: { code: 200 }, checkinDetail: { code: 200 } },
  { code: 200, signed: true, checkinDetail: { code: 200 } },
  { code: 200, taskSign: { code: 200 }, checkinDetail: { code: 200 } },
]) {
  test(`VIP外层200必须核验signed及两个子结果 ${JSON.stringify(response)}`, async () => {
    const opts = options(fixtureApi({ '/vip/sign': response }));
    assert.equal((await runDaily(opts)).status, 'failed');
    assert.equal(fs.existsSync(path.join(opts.stateDir, 'last-signin-date')), false);
  });
}

test('其他负返回码保留失败', async () => {
  assert.equal(
    (await runDaily(options(fixtureApi({ '/daily_signin': { code: -2, msg: '其他错误' } }))))
      .status,
    'failed',
  );
});

for (const fmStatus of ['pending', 'failed']) {
  test(`FM ${fmStatus}时停止a3随机核验并传播依赖状态`, async () => {
    const opts = options(fixtureApi(), {
      playback: async (mode) => {
        opts.modes.push(mode);
        return runtime.result(mode === 'private-fm' ? fmStatus : 'completed', 'fixture');
      },
    });
    const outcome = await runDaily(opts);
    assert.equal(outcome.status, fmStatus);
    assert.deepEqual(opts.modes, ['together', 'private-fm']);
    assert.equal(outcome.details.stages.random.details.dependency, 'private-fm');
  });
}

test('FM前后云贝核验分开保存，后置结果保留前置失败', async () => {
  let calls = 0;
  const api = fixtureApi({
    '/yunbei/tasks': () =>
      ++calls === 1 ? { code: 500 } : { code: 200, data: [{ taskName: '待办', completed: false }] },
  });
  const outcome = await runDaily(options(api));
  assert.equal(outcome.status, 'failed');
  assert.equal(outcome.details.stages['yunbei-rewards'].status, 'failed');
  assert.equal(outcome.details.stages['yunbei-rewards-after-fm'].status, 'skipped');
  assert.ok(outcome.details.failed.includes('yunbei-rewards'));
});

for (const times of [0, 1, 9, 10, 12]) {
  test(`广告次数${times}按剩余额度领取并回查官方计数`, async () => {
    let currentTimes = times;
    const api = fixtureApi({
      '/yunbei/task/list/v1': () => ({
        code: 200,
        data: { times: currentTimes, singleAmount: 150 },
      }),
      '/yunbei/task/finish/v1': (parameters) => {
        assert.equal(parameters.yunbeiAmount, 150);
        currentTimes += 1;
        return { code: 200, data: true };
      },
    });
    const opts = options(api, { wait: async () => {} });
    const outcome = await runDaily(opts);
    assert.equal(outcome.details.stages.advertisements.status, 'completed');
    assert.equal(count(api, '/yunbei/task/finish/v1'), times >= 10 ? 0 : 10 - times);
    assert.equal(
      outcome.details.stages.advertisements.details.confirmedCount,
      Math.max(0, 10 - times),
    );
    assert.equal(count(api, '/scrobble/v1'), 0);
  });
}

test('广告领取失败立即停止并保留已确认计数', async () => {
  let calls = 0;
  const api = fixtureApi({
    '/yunbei/task/list/v1': { code: 200, data: { times: 0, singleAmount: 150 } },
    '/yunbei/task/finish/v1': () => {
      calls += 1;
      return { code: calls === 1 ? 200 : 400, message: 'rejected' };
    },
  });
  const outcome = await runDaily(options(api, { wait: async () => {} }));
  const stage = outcome.details.stages.advertisements;
  assert.equal(stage.status, 'failed');
  assert.equal(calls, 2);
  assert.equal(stage.details.attempts.at(-1).status, 'failed');
});

test('广告检查模式只读并校验奖励字段', async () => {
  const api = fixtureApi({
    '/yunbei/task/list/v1': { code: 200, data: { times: 3, singleAmount: 150 } },
  });
  const outcome = await runDaily(options(api, { readOnly: true }));
  assert.equal(outcome.details.stages.advertisements.status, 'pending');
  assert.equal(count(api, '/yunbei/task/finish/v1'), 0);
});

for (const times of [-1, 'bad', 1.5, null]) {
  test(`广告畸形计数${times}作为失败`, async () => {
    const outcome = await runDaily(
      options(fixtureApi({ '/yunbei/task/list/v1': { code: 200, data: { times } } })),
    );
    assert.equal(outcome.details.stages.advertisements.status, 'failed');
  });
}

function musicTask(period = 1) {
  return {
    code: 200,
    data: { list: [{ description: '音乐人中心签到', status: 20, period, userMissionId: 400 }] },
  };
}

test('音乐人period=0完整保留，受理和余额未变化保持pending且同日不重复', async () => {
  const api = fixtureApi({ '/musician/tasks': musicTask(0) });
  const opts = options(api);
  const first = await runDaily(opts);
  assert.equal(first.details.stages['musician-rewards'].status, 'pending');
  assert.equal(
    api.calls.find(({ endpoint }) => endpoint === '/musician/cloudbean/obtain').parameters.period,
    0,
  );
  assert.equal(state(opts).claims['musician:400:0'].status, 'accepted');
  await runDaily(opts);
  assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
});

test('音乐人每日回执按北京时间分开，允许复用任务ID的新一天领取', async () => {
  let instant = INSTANT;
  const api = fixtureApi({ '/musician/tasks': musicTask(1) });
  const opts = options(api, { now: () => instant });
  await runDaily(opts);
  instant = new Date('2026-11-15T00:00:00.000Z');
  await runDaily(opts);
  assert.equal(count(api, '/musician/cloudbean/obtain'), 2);
  assert.ok(state(opts).claims['musician:2026-11-14:400:1']);
  assert.ok(state(opts).claims['musician:2026-11-15:400:1']);
});

test('a1变化保留a3永久回执和签到记录', async () => {
  const api = fixtureApi({ '/musician/tasks': musicTask(0) });
  const opts = options(api);
  await runDaily(opts);
  opts.accounts[0] = { id: 'account1', userId: 11, nickname: 'changed', cookie: 'changed' };
  const changedApi = fixtureApi({
    '/musician/tasks': musicTask(0),
    '/user/account': ({ cookie }) => ({
      code: 200,
      profile: {
        userId:
          cookie === 'changed' ? 11 : ACCOUNTS.find((account) => account.cookie === cookie).userId,
      },
    }),
  });
  await runDaily({ ...opts, api: changedApi });
  assert.equal(count(changedApi, '/musician/cloudbean/obtain'), 0);
  for (const endpoint of SIGNINS) assert.equal(count(changedApi, endpoint), 0);
  assert.equal(state(opts).accountIds.account1, 11);
  assert.equal(state(opts).claims['musician:400:0'].status, 'accepted');
});

test('a3更换身份后重签并独立领取', async () => {
  const api = fixtureApi({ '/musician/tasks': musicTask(0) });
  const opts = options(api);
  await runDaily(opts);
  opts.accounts[2] = { id: 'account3', userId: 33, nickname: 'changed', cookie: 'changed' };
  const changedApi = fixtureApi({
    '/musician/tasks': musicTask(0),
    '/user/account': ({ cookie }) => ({
      code: 200,
      profile: {
        userId:
          cookie === 'changed' ? 33 : ACCOUNTS.find((account) => account.cookie === cookie).userId,
      },
    }),
  });
  await runDaily({ ...opts, api: changedApi });
  assert.equal(count(changedApi, '/musician/cloudbean/obtain'), 1);
  assert.equal(count(changedApi, '/daily_signin'), 1);
});

test('领取意图在请求之前落盘，超时后保留不确定结果且阻止重发', async () => {
  let opts;
  const api = fixtureApi({
    '/musician/tasks': musicTask(),
    '/musician/cloudbean/obtain': () => {
      assert.equal(state(opts).claims['musician:2026-11-14:400:1'].status, 'uncertain');
      throw new runtime.TaskError('fixture-timeout');
    },
  });
  opts = options(api);
  assert.equal((await runDaily(opts)).status, 'failed');
  assert.equal(state(opts).claims['musician:2026-11-14:400:1'].status, 'uncertain');
  assert.equal((await runDaily(opts)).status, 'pending');
  assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
});

test('领取成功后的回执写失败，先前意图足以阻止下一次重发', async () => {
  const original = runtime.writeJson;
  let breakOnce = true;
  runtime.writeJson = (file, value) => {
    if (
      breakOnce &&
      Object.values(value.claims || {}).some((receipt) => receipt.status === 'accepted')
    ) {
      breakOnce = false;
      throw new runtime.StateError('fixture-write-failure');
    }
    return original(file, value);
  };
  const api = fixtureApi({ '/musician/tasks': musicTask() });
  const opts = options(api);
  try {
    await assert.rejects(runDaily(opts), runtime.StateError);
    assert.equal(state(opts).claims['musician:2026-11-14:400:1'].status, 'uncertain');
    await runDaily(opts);
    assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
  } finally {
    runtime.writeJson = original;
  }
});

test('云贝每日领取200保持pending，同日FM收尾和重试均复用回执', async () => {
  const task = {
    taskName: '听音乐30分钟',
    period: 1,
    completed: true,
    status: 20,
    userTaskId: 900,
  };
  const api = fixtureApi({ '/yunbei/tasks': { code: 200, data: [task] } });
  const opts = options(api);
  const first = await runDaily(opts);
  assert.equal(first.details.stages['yunbei-rewards'].status, 'pending');
  assert.equal(first.details.stages['yunbei-rewards-after-fm'].status, 'pending');
  await runDaily(opts);
  assert.equal(count(api, '/yunbei/task/finish'), 1);
  assert.equal(state(opts).claims['yunbei:2026-11-14:900:1'].status, 'accepted');
});

for (const [source, period] of [
  ['musician', 0],
  ['musician', 1],
  ['yunbei', 1],
]) {
  for (const firstReceipt of ['accepted', 'uncertain']) {
    test(`${source}周期${period}平台发放后结清${firstReceipt}回执并正确处理次日`, async () => {
      let instant = INSTANT;
      let received = false;
      const id = source === 'musician' ? 400 : 900;
      const endpoint = source === 'musician' ? '/musician/cloudbean/obtain' : '/yunbei/task/finish';
      const tasksEndpoint = source === 'musician' ? '/musician/tasks' : '/yunbei/tasks';
      const task =
        source === 'musician'
          ? { description: 'fixture-reward', status: 20, period, userMissionId: id }
          : { taskName: 'fixture-reward', completed: true, status: 20, period, userTaskId: id };
      const api = fixtureApi({
        [tasksEndpoint]: () => ({
          code: 200,
          data:
            source === 'musician'
              ? { list: [{ ...task, hasSendWorth: received }] }
              : [{ ...task, hasSendWorth: received }],
        }),
        [endpoint]: () => {
          if (firstReceipt === 'uncertain' && count(api, endpoint) === 1)
            throw new runtime.TaskError('fixture-timeout');
          return { code: 200 };
        },
      });
      const opts = options(api, { now: () => instant });
      const key = `${source}:${period === 1 ? `${TODAY}:` : ''}${id}:${period}`;
      await runDaily(opts);
      assert.equal(state(opts).claims[key].status, firstReceipt);
      received = true;
      assert.equal((await runDaily(opts)).status, 'completed');
      assert.equal(state(opts).claims[key].status, 'settled');
      assert.equal(state(opts).claims[key].confirmedAt, INSTANT.toISOString());
      assert.equal(count(api, endpoint), 1);
      instant = new Date('2026-11-15T00:00:00.000Z');
      received = false;
      await runDaily(opts);
      assert.equal(count(api, endpoint), period === 1 ? 2 : 1);
      assert.equal(state(opts).claims[key].status, 'settled');
    });
  }
}

test('检查模式看到发放标志也保留既有回执原文件', async () => {
  let received = false;
  const api = fixtureApi({
    '/musician/tasks': () => ({
      code: 200,
      data: { list: [{ ...musicTask().data.list[0], hasSendWorth: received }] },
    }),
  });
  const opts = options(api);
  await runDaily(opts);
  const file = path.join(opts.stateDir, 'daily-state.json');
  const before = fs.readFileSync(file, 'utf8');
  received = true;
  await runDaily({ ...opts, readOnly: true });
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
});

test('今日发放标志不能结清同ID昨日的未知每日领取', async () => {
  let instant = INSTANT;
  let received = false;
  const api = fixtureApi({
    '/musician/tasks': () => ({
      code: 200,
      data: { list: [{ ...musicTask().data.list[0], hasSendWorth: received }] },
    }),
    '/musician/cloudbean/obtain': () => {
      throw new runtime.TaskError('fixture-timeout');
    },
  });
  const opts = options(api, { now: () => instant });
  await runDaily(opts);
  instant = new Date('2026-11-15T00:00:00.000Z');
  received = true;
  await runDaily(opts);
  assert.equal(state(opts).claims['musician:2026-11-14:400:1'].status, 'uncertain');
  assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
});

test('一次性云贝完成项不重复领取', async () => {
  const api = fixtureApi({
    '/yunbei/tasks': {
      code: 200,
      data: [{ taskName: '设置音效', period: 0, completed: true, userTaskId: 900 }],
    },
  });
  assert.equal((await runDaily(options(api))).status, 'completed');
  assert.equal(count(api, '/yunbei/task/finish'), 0);
});

test('已明确发放与未完成不可领取状态分别处理', async () => {
  const api = fixtureApi({
    '/musician/tasks': {
      code: 200,
      data: {
        list: [
          { description: '已发放', status: 100, hasSendWorth: true },
          { description: '未完成', status: 0, needToReceive: 0 },
        ],
      },
    },
  });
  const items = (await runDaily(options(api))).details.stages['musician-rewards'].details.items;
  assert.equal(items[0].status, 'completed');
  assert.equal(items[1].status, 'skipped');
  assert.equal(items[1].clientTask, true);
  assert.equal(count(api, '/musician/cloudbean/obtain'), 0);
});

test('检查模式仅查询，保留日期、状态和领取待办', async () => {
  const api = fixtureApi({
    '/musician/tasks': musicTask(),
    '/yunbei/tasks': { code: 200, data: [{ completed: true, userTaskId: 900 }] },
  });
  const opts = options(api, { readOnly: true });
  const before = fs.readdirSync(opts.stateDir);
  const outcome = await runDaily(opts);
  assert.equal(outcome.status, 'pending');
  assert.deepEqual(fs.readdirSync(opts.stateDir), before);
  for (const endpoint of [...SIGNINS, '/musician/cloudbean/obtain', '/yunbei/task/finish'])
    assert.equal(count(api, endpoint), 0);
});

test('跨午夜响应保留领取意图并终止后续阶段', async () => {
  let instant = new Date('2026-11-14T15:59:59.000Z');
  const api = fixtureApi({
    '/musician/tasks': musicTask(),
    '/musician/cloudbean/obtain': () => {
      instant = new Date('2026-11-14T16:00:00.000Z');
      return { code: 200 };
    },
  });
  const opts = options(api, { now: () => instant });
  await assert.rejects(runDaily(opts), /跨日/);
  assert.equal(count(api, '/yunbei/task/list/v1'), 0);
  assert.deepEqual(opts.modes, []);
  assert.equal(state(opts).interrupted, true);
  assert.equal(state(opts).status, 'failed');
  assert.equal(state(opts).claims['musician:2026-11-14:400:1'].status, 'uncertain');
});

test('取消终止新请求并保留中间状态', async () => {
  const controller = new AbortController();
  const api = fixtureApi({
    '/musician/cloudbean': () => {
      controller.abort();
      return { code: 200, data: { cloudBean: 0 } };
    },
  });
  const opts = options(api, { signal: controller.signal });
  await assert.rejects(runDaily(opts));
  assert.equal(count(api, '/yunbei/task/list/v1'), 0);
  assert.equal(state(opts).interrupted, true);
  assert.equal(state(opts).status, 'pending');
});

for (const interruption of ['cross-day', 'cancel']) {
  test(`阶段切换时${interruption}保存中断并终止后续请求`, async () => {
    let instant = INSTANT;
    const controller = new AbortController();
    const api = fixtureApi();
    const opts = options(api, {
      now: () => instant,
      signal: controller.signal,
      log: (line) => {
        if (!line.startsWith('[signin]')) return;
        if (interruption === 'cross-day') instant = new Date('2026-11-14T16:00:00.000Z');
        else controller.abort();
      },
    });
    await assert.rejects(runDaily(opts));
    assert.equal(count(api, '/musician/cloudbean'), 0);
    assert.equal(state(opts).interrupted, true);
    assert.equal(
      state(opts).stages['musician-rewards'].status,
      interruption === 'cross-day' ? 'failed' : 'pending',
    );
    assert.equal(state(opts).finished, false);
  });

  test(`最终落盘前${interruption}保留中断且禁止完成快照`, async () => {
    let instant = INSTANT;
    const controller = new AbortController();
    const opts = options(fixtureApi(), {
      now: () => instant,
      signal: controller.signal,
      log: (line) => {
        if (!line.startsWith('[random]')) return;
        if (interruption === 'cross-day') instant = new Date('2026-11-14T16:00:00.000Z');
        else controller.abort();
      },
    });
    await assert.rejects(runDaily(opts));
    assert.equal(state(opts).interrupted, true);
    assert.equal(state(opts).finished, false);
    assert.equal(state(opts).status, interruption === 'cross-day' ? 'failed' : 'pending');
    assert.equal(
      state(opts).stages.finalization.status,
      interruption === 'cross-day' ? 'failed' : 'pending',
    );
  });
}

for (const invalid of ['', 'broken', '2026-99-99', '2026-11-15']) {
  test(`非法或未来签到日期${invalid}保留文件且执行前失败`, async () => {
    const api = fixtureApi();
    const opts = options(api);
    fs.writeFileSync(path.join(opts.stateDir, 'last-signin-date'), invalid);
    await assert.rejects(runDaily(opts), runtime.TaskError);
    assert.equal(api.calls.length, 0);
    assert.equal(fs.readFileSync(path.join(opts.stateDir, 'last-signin-date'), 'utf8'), invalid);
  });
}

test('状态损坏时保留原文件并禁止副作用', async () => {
  const api = fixtureApi();
  const opts = options(api);
  fs.writeFileSync(path.join(opts.stateDir, 'daily-state.json'), '{');
  await assert.rejects(runDaily(opts), runtime.TaskError);
  assert.equal(api.calls.length, 0);
  assert.equal(fs.readFileSync(path.join(opts.stateDir, 'daily-state.json'), 'utf8'), '{');
});

async function cliFixture(t, overrides = {}) {
  const api = fixtureApi(overrides);
  const dir = directory();
  const accountFile = path.join(dir, 'fixture-accounts.cjs');
  fs.writeFileSync(accountFile, `module.exports = { accounts: ${JSON.stringify(ACCOUNTS)} };\n`);
  const preload = path.join(dir, 'playback-preload.cjs');
  fs.writeFileSync(
    preload,
    `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const directoryRead = fs.readdirSync;
fs.readdirSync = (directory, ...args) => directory === '/proc' ? [] : directoryRead.call(fs, directory, ...args);
const runtime = require(${JSON.stringify(path.resolve(__dirname, '../lib/task-runtime'))});
globalThis.fetch = ((fetch) => (url, ...args) => {
  assert.equal(new URL(url).origin, new URL(process.env.PROJECT_API_URL).origin);
  return fetch(url, ...args);
})(globalThis.fetch);
require(${JSON.stringify(path.resolve(__dirname, '../lib/together-playback'))}).runTogether = async (options) => {
  assert.deepEqual(Object.keys(options.accounts), ['account1', 'account2']);
  assert.equal(options.log, console.log);
  console.log('INJECTED_TOGETHER');
  if (process.env.HOLD_TOGETHER === '1')
    await options.api('/user/record', { cookie: options.accounts.account1.cookie });
  return runtime.result('completed', 'fixture');
};
require(${JSON.stringify(path.resolve(__dirname, '../lib/solo-playback'))}).runSolo = async (mode, options) => {
  assert.deepEqual(Object.keys(options.accounts), ['account3']);
  assert.equal(options.account.userId, options.accounts.account3.userId);
  assert.equal(options.account.cookie, options.accounts.account3.cookie);
  console.log('INJECTED_A3_' + mode);
  return runtime.result('pending', 'fixture');
};
`,
  );
  const server = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    assert.equal(request.method, 'POST');
    const data = await api(new URL(request.url, 'http://localhost').pathname, JSON.parse(body));
    if (!response.destroyed) {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(data));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    for (const id of ['together-account1-account2', 'solo-account3']) {
      const record = runtime.readJson(path.join(dir, `${id}-worker.json`));
      if (record?.pid) {
        try {
          process.kill(-record.pid, 'SIGTERM');
        } catch {}
      }
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const env = {
    ...process.env,
    PROJECT_STATE_DIR: dir,
    PROJECT_ACCOUNTS_FILE: accountFile,
    PROJECT_API_URL: `http://127.0.0.1:${server.address().port}`,
    NODE_OPTIONS: `--require=${preload}`,
  };
  return { api, dir, env };
}

function beginCli(t, fixture, args = []) {
  const selection = args.includes('--status')
    ? ['--accounts=account3']
    : ['--accounts=account3', '--profile=full', '--pair=account1,account2', '--artist=123'];
  const flags = args.length ? args : ['--run'];
  const child = spawn(
    process.execPath,
    [path.resolve(__dirname, '../daily-ctl.js'), ...selection, ...flags],
    {
      env: fixture.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('Fixture CLI timed out'));
    }, 10000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  });
  return { child, done };
}

test('真实CLI在离线替身上走完整总控，pending退出2且日志无凭据', async (t) => {
  const fixture = await cliFixture(t);
  const finished = await beginCli(t, fixture, ['--check']).done;
  assert.equal(finished.code, 2, finished.stdout + finished.stderr);
  assert.ok(finished.stdout.includes('[advertisements]'));
  assert.ok(finished.stdout.includes('[together]'));
  assert.ok(finished.stdout.includes('[private-fm]'));
  assert.ok(finished.stdout.includes('[random]'));
  assert.equal(finished.stdout.includes('fixture-3'), false);
  assert.equal(count(fixture.api, '/scrobble/v1'), 0);
  assert.ok(!finished.stdout.includes('INJECTED_'));
});

test('普通总控CLI启动独立播放进程并自然退出', async (t) => {
  const fixture = await cliFixture(t);
  const finished = await beginCli(t, fixture).done;
  assert.equal(finished.code, 2, finished.stderr);
  assert.match(finished.stdout, /独立后台播放已启动，不随签到总控退出/);
  for (const id of ['together-account1-account2', 'solo-account3']) {
    const record = runtime.readJson(path.join(fixture.dir, `${id}-worker.json`));
    assert.ok(record.pid > 0);
    assert.doesNotThrow(() => process.kill(record.pid, 0));
  }
  assert.equal(count(fixture.api, '/daily_signin'), 1);
});

test('总控退出后独立工作进程继续持有账号播放锁', async (t) => {
  let release;
  let notify;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const requested = new Promise((resolve) => {
    notify = resolve;
  });
  const fixture = await cliFixture(t, {
    '/user/record': async () => {
      notify();
      await waiting;
      return { code: 200, weekData: [] };
    },
  });
  t.after(() => release());
  fixture.env.HOLD_TOGETHER = '1';
  const daily = beginCli(t, fixture);
  await requested;
  const standalone = () =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          path.resolve(__dirname, '../listen-loop.js'),
          '--host=account1',
          '--member=account2',
          '--artist=123',
          '--run',
        ],
        {
          env: { ...fixture.env, HOLD_TOGETHER: '0' },
          stdio: 'ignore',
        },
      );
      child.once('error', reject);
      child.once('close', resolve);
    });
  assert.equal(await standalone(), 1);
  release();
  assert.equal((await daily.done).code, 2);
  assert.equal(await standalone(), 1);
});

test('一起听晚于A3跨日返回时终止总控且禁止完成快照', async () => {
  let instant = INSTANT;
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const opts = options(fixtureApi(), {
    now: () => instant,
    playback: async (mode) => {
      if (mode === 'together') {
        await waiting;
        instant = new Date('2026-11-14T16:00:00.000Z');
      }
      if (mode === 'random') release();
      return runtime.result('completed', 'fixture');
    },
  });
  await assert.rejects(runDaily(opts), /跨日/);
  assert.equal(state(opts).finished, false);
  assert.equal(state(opts).interrupted, true);
  assert.equal(state(opts).stages.together.status, 'failed');
});

test('一起听未结束时FM和随机播放继续，最终快照等待一起听且账号严格隔离', async () => {
  let release;
  let randomStarted;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const randomReady = new Promise((resolve) => {
    randomStarted = resolve;
  });
  const modes = [];
  const opts = options(fixtureApi(), {
    playback: async (mode, parameters) => {
      modes.push(mode);
      assert.equal(parameters.log, opts.log);
      assert.deepEqual(
        Object.keys(parameters.accounts),
        mode === 'together' ? ['account1', 'account2'] : ['account3'],
      );
      if (mode === 'together') await waiting;
      if (mode === 'random') randomStarted();
      return runtime.result('completed', 'fixture');
    },
  });
  let finished = false;
  const pending = runDaily(opts).then((outcome) => {
    finished = true;
    return outcome;
  });
  try {
    await randomReady;
    await new Promise(setImmediate);
    assert.deepEqual(modes, ['together', 'private-fm', 'random']);
    assert.equal(finished, false);
    assert.equal(state(opts).finished, false);
  } finally {
    release();
  }
  assert.equal((await pending).status, 'completed');
  assert.equal(state(opts).finished, true);
});

test('中断快照含失败时--status传播失败退出1', async (t) => {
  const fixture = await cliFixture(t);
  fs.writeFileSync(
    path.join(fixture.dir, 'daily-state.json'),
    JSON.stringify({
      version: 1,
      date: runtime.getCnDate(),
      accountIds: { account1: 1, account2: 2, account3: 3 },
      signinItems: {},
      claims: {},
      stages: { signin: runtime.result('failed', 'fixture-failure') },
    }),
  );
  const finished = await beginCli(t, fixture, ['--status']).done;
  assert.equal(finished.code, 1, finished.stderr);
  assert.equal(JSON.parse(finished.stdout).status, 'failed');
  assert.equal(fixture.api.calls.length, 0);
});

test('finished快照缺少必需阶段时--status保留pending', async (t) => {
  const fixture = await cliFixture(t);
  fs.writeFileSync(
    path.join(fixture.dir, 'daily-state.json'),
    JSON.stringify({
      version: 1,
      date: runtime.getCnDate(),
      accountIds: { account1: 1, account2: 2, account3: 3 },
      signinItems: {},
      claims: {},
      finished: true,
      stages: { signin: runtime.result('completed', 'fixture') },
    }),
  );
  const finished = await beginCli(t, fixture, ['--status']).done;
  assert.equal(finished.code, 2, finished.stderr);
  assert.equal(JSON.parse(finished.stdout).status, 'pending');
  assert.equal(fixture.api.calls.length, 0);
});

test('FM完成快照必须包含独立的FM后云贝阶段', async (t) => {
  const fixture = await cliFixture(t);
  const stages = Object.fromEntries(
    [
      'signin',
      'musician-rewards',
      'advertisements',
      'yunbei-rewards',
      'together',
      'private-fm',
      'random',
    ].map((key) => [key, runtime.result('completed', 'fixture')]),
  );
  fs.writeFileSync(
    path.join(fixture.dir, 'daily-state.json'),
    JSON.stringify({
      version: 1,
      date: runtime.getCnDate(),
      accountIds: { account1: 1, account2: 2, account3: 3 },
      signinItems: {},
      claims: {},
      finished: true,
      stages,
    }),
  );
  assert.equal((await beginCli(t, fixture, ['--status']).done).code, 2);
});

test('finished字符串视为损坏状态，保留文件并退出失败', async (t) => {
  const fixture = await cliFixture(t);
  const file = path.join(fixture.dir, 'daily-state.json');
  const text = JSON.stringify({
    version: 1,
    date: runtime.getCnDate(),
    accountIds: { account1: 1, account2: 2, account3: 3 },
    signinItems: {},
    claims: {},
    finished: 'false',
    stages: { signin: runtime.result('completed', 'fixture') },
  });
  fs.writeFileSync(file, text);
  assert.equal((await beginCli(t, fixture, ['--status']).done).code, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), text);
  assert.equal(fixture.api.calls.length, 0);
});

test('总控并发返回75，内部参数需要实际持锁，完成后释放锁', async (t) => {
  let release;
  let notify;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const requested = new Promise((resolve) => {
    notify = resolve;
  });
  const fixture = await cliFixture(t, {
    '/daily_signin': async () => {
      notify();
      await waiting;
      return { code: 200 };
    },
  });
  t.after(() => release());
  const first = beginCli(t, fixture);
  await requested;
  assert.equal((await beginCli(t, fixture).done).code, 75);
  assert.equal((await beginCli(t, fixture, ['--lock-held', '--run']).done).code, 1);
  release();
  assert.equal((await first.done).code, 2);
  assert.equal((await beginCli(t, fixture, ['--status']).done).code, 2);
});

test('结算轮询在同一次运行内确认音乐人奖励发放', async () => {
  let received = false;
  const api = fixtureApi({
    '/musician/tasks': () => ({
      code: 200,
      data: {
        list: [
          {
            description: 'fixture-reward',
            status: 20,
            period: 1,
            userMissionId: 400,
            hasSendWorth: received,
          },
        ],
      },
    }),
  });
  const opts = options(api, {
    wait: async () => {
      received = true;
    },
    settle: { attempts: 3, intervalMs: 1 },
  });
  const outcome = await runDaily(opts);
  const stage = outcome.details.stages['musician-rewards'];
  assert.equal(stage.status, 'completed');
  assert.ok(stage.details.settlementPolls >= 1);
  assert.equal(state(opts).claims[`musician:${TODAY}:400:1`].status, 'settled');
  assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
});

test('结算轮询用尽后保留未结清回执并报告轮询次数', async () => {
  const api = fixtureApi({
    '/musician/tasks': {
      code: 200,
      data: {
        list: [{ description: 'fixture-reward', status: 20, period: 1, userMissionId: 400 }],
      },
    },
  });
  const opts = options(api, { wait: async () => {}, settle: { attempts: 2, intervalMs: 1 } });
  const outcome = await runDaily(opts);
  const stage = outcome.details.stages['musician-rewards'];
  assert.equal(stage.status, 'pending');
  assert.equal(stage.details.settlementPolls, 2);
  assert.deepEqual(stage.details.unsettledClaims, [
    { source: 'musician', id: 400, period: 1, status: 'accepted' },
  ]);
  assert.equal(state(opts).claims[`musician:${TODAY}:400:1`].status, 'accepted');
  assert.equal(count(api, '/musician/cloudbean/obtain'), 1);
});

test('云豆余额增长后自动结清领取回执', async () => {
  let cloudBean = 5;
  const api = fixtureApi({
    '/musician/cloudbean': () => ({ code: 200, data: { cloudBean } }),
    '/musician/tasks': {
      code: 200,
      data: {
        list: [{ description: 'fixture-reward', status: 20, period: 1, userMissionId: 500 }],
      },
    },
  });
  const opts = options(api, {
    wait: async () => {
      cloudBean = 6;
    },
    settle: { attempts: 2, intervalMs: 1 },
  });
  const outcome = await runDaily(opts);
  const receipt = state(opts).claims[`musician:${TODAY}:500:1`];
  assert.equal(outcome.details.stages['musician-rewards'].status, 'completed');
  assert.equal(receipt.status, 'settled');
  assert.equal(receipt.settledBy, 'balance-gain');
  assert.equal(receipt.balanceAfter, 6);
});

test('结算复核接口短暂失败时保留上次结果并继续轮询', async () => {
  let beanCalls = 0;
  const api = fixtureApi({
    '/musician/cloudbean': () => {
      beanCalls += 1;
      if (beanCalls === 3) throw new Error('/musician/cloudbean: 请求或响应解析失败');
      return { code: 200, data: { cloudBean: 0 } };
    },
    '/musician/tasks': {
      code: 200,
      data: {
        list: [{ description: 'fixture-reward', status: 20, period: 1, userMissionId: 600 }],
      },
    },
  });
  const opts = options(api, { wait: async () => {}, settle: { attempts: 2, intervalMs: 1 } });
  const outcome = await runDaily(opts);
  const stage = outcome.details.stages['musician-rewards'];
  assert.equal(stage.status, 'pending');
  assert.equal(stage.details.settlementErrors, 1);
  assert.equal(stage.details.settlementPolls, 2);
  assert.equal(state(opts).claims[`musician:${TODAY}:600:1`].status, 'accepted');
});
