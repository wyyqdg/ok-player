'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runDaily } = require('../daily-ctl');
const { savedState, snapshotStatus } = require('../lib/daily/state');
const runtime = require('../lib/task-runtime');

function fixture(context) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-daily-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const steps = [];
  const api = async (endpoint, params) => {
    calls.push(endpoint);
    assert.equal(params.cookie, 'fixture');
    if (endpoint === '/user/account') return { code: 200, profile: { userId: 3 } };
    if (endpoint === '/vip/sign')
      return { code: 200, signed: true, taskSign: { code: 200 }, checkinDetail: { code: 200 } };
    if (endpoint === '/musician/cloudbean') return { code: 200, data: { cloudBean: 0 } };
    if (endpoint.startsWith('/musician/tasks')) return { code: 200, data: { list: [] } };
    if (endpoint === '/yunbei/tasks') return { code: 200, data: [] };
    return { code: 200 };
  };
  const options = {
    stateDir,
    api,
    log: () => {},
    accounts: [{ id: 'account3', userId: 3, cookie: 'fixture' }],
    now: () => new Date('2026-12-06T11:20:00Z'),
    onProgress: (step, outcome) => steps.push([step, outcome.status]),
  };
  return { calls, steps, options };
}

test('签到阶段登录失效立即中止，不继续领奖或写入当日签到成功标记', async (context) => {
  const current = fixture(context);
  const calls = [];
  await assert.rejects(
    runDaily({
      ...current.options,
      profile: 'rewards',
      api: async (route) => {
        calls.push(route);
        if (route === '/user/account') return { code: 200, profile: { userId: 3 } };
        return { code: 301 };
      },
    }),
    runtime.SessionError,
  );
  assert.deepEqual(calls, ['/user/account', '/daily_signin']);
  assert.equal(fs.existsSync(path.join(current.options.stateDir, 'last-signin-date')), false);
});

test('面板切换 A1、A4 时，上游模块按所选身份获取不同任务；只读不签到或领奖', async (context) => {
  const { execute } = require('../lib/panel/runner');
  const { resolveRoles } = require('../lib/panel/selection');
  const { invoke } = require('../lib/ncm/routes');
  const { options } = fixture(context);
  const entries = [
    { id: 'account1', userId: 101, cookie: 'fixture=first' },
    { id: 'account4', userId: 104, cookie: 'fixture=second' },
  ];
  const profile = 'rewards';
  for (const account of entries) {
    const observed = [];
    const api = (route, params) =>
      invoke(route, params, async (uri, payload, requestOptions) => {
        const owner = requestOptions.cookie.fixture;
        observed.push([uri, owner]);
        const body = { code: 200 };
        switch (uri) {
          case '/api/nuser/account/get':
            body.profile = { userId: owner === 'first' ? 101 : 104 };
            break;
          case '/api/cloudbean/get':
            body.data = { cloudBean: 0 };
            break;
          case '/api/nmusician/workbench/mission/cycle/list':
            body.data = {
              list: [{ taskName: owner + ' 周期', status: 20, userMissionId: 9, period: 1 }],
            };
            break;
          case '/api/nmusician/workbench/mission/stage/list':
            body.data = { list: [{ taskName: owner + ' 活动', status: 10 }] };
            break;
          case '/api/usertool/task/list/all':
            body.data = [{ taskName: owner + ' 云贝', completed: false }];
            break;
          default:
            assert.fail('只读核验不应调用 ' + uri);
        }
        return { status: 200, body };
      });
    const result = await execute({
      ...options,
      api,
      profile,
      mode: 'check',
      signal: new AbortController().signal,
      selected: resolveRoles(entries, { accountId: account.id, pair: [], profile }),
    });
    const owner = account.id === 'account1' ? 'first' : 'second';
    assert.deepEqual(observed, [
      ['/api/nuser/account/get', owner],
      ['/api/cloudbean/get', owner],
      ['/api/nmusician/workbench/mission/cycle/list', owner],
      ['/api/nmusician/workbench/mission/stage/list', owner],
      ['/api/cloudbean/get', owner],
      ['/api/usertool/task/list/all', owner],
    ]);
    const { stages, failed } = result.details;
    assert.deepEqual(failed, []);
    assert.equal(stages.signin.details.items.length, 5);
    assert.deepEqual(
      stages['musician-rewards'].details.items.map(({ label, status }) => [label, status]),
      [
        [owner + ' 周期', 'pending'],
        [owner + ' 活动', 'skipped'],
      ],
    );
    assert.equal(stages['yunbei-rewards'].details.items[0].label, owner + ' 云贝');
    assert.equal(stages['yunbei-rewards'].status, 'skipped');
  }
  assert.deepEqual(fs.readdirSync(options.stateDir), []);
});

test('只领成长值先核验身份，只调用会员领取，和普通签到共用当日回执', async (context) => {
  const { calls, options } = fixture(context);
  const settings = { ...options, profile: 'growth' };
  const check = await runDaily({ ...settings, readOnly: true });
  assert.equal(check.status, 'pending');
  assert.deepEqual(calls.splice(0), ['/user/account']);
  const run = await runDaily(settings);
  assert.equal(run.status, 'completed');
  assert.deepEqual(calls.splice(0), ['/user/account', '/vip/growthpoint/getall']);
  assert.deepEqual(Object.keys(run.details.stages), ['vip-growth']);
  assert.match(run.details.stages['vip-growth'].details.items[0].reason, /不代表成长值有增加/);
  await runDaily({ ...options, profile: 'basic' });
  assert.deepEqual(calls.splice(0), [
    '/user/account',
    '/daily_signin',
    '/vip/sign',
    '/yunbei/sign',
  ]);
  const repeated = await runDaily(settings);
  assert.match(repeated.details.stages['vip-growth'].message, /复用当日回执/);
  assert.deepEqual(calls, ['/user/account']);
});

test('先只领云贝且没有达标任务，不覆盖旧版当日签到标记', async (context) => {
  const { options, calls } = fixture(context);
  runtime.writeText(
    path.join(options.stateDir, 'last-signin-date'),
    runtime.getCnDate(options.now()),
  );
  const api = (endpoint, params) =>
    endpoint === '/yunbei/tasks'
      ? { code: 200, data: { tasks: [{ completed: false, taskName: '分享歌曲' }] } }
      : options.api(endpoint, params);
  const result = await runDaily({ ...options, api, profile: 'yunbei' });
  assert.equal(result.status, 'skipped');
  assert.match(result.message, /无需领取/);
  const saved = savedState(runtime.readJson(path.join(options.stateDir, 'daily-state.json')));
  assert.equal(snapshotStatus(saved), 'skipped');
  await runDaily({ ...options, profile: 'signin' });
  assert.deepEqual(calls, ['/user/account', '/user/account']);
});

test('单类领奖先重新核验、只提交本类达标奖励，保留签到与领取回执', async (context) => {
  const { calls, options } = fixture(context);
  await runDaily({ ...options, profile: 'basic' });
  const api = async (endpoint, params) => {
    const response = await options.api(endpoint, params);
    if (endpoint === '/musician/tasks')
      return { code: 200, data: [{ status: 20, period: 1, userMissionId: 16 }] };
    if (endpoint === '/yunbei/tasks')
      return { code: 200, data: [{ completed: true, userTaskId: 92 }] };
    return response;
  };
  for (const [profile, stage, queries, action] of [
    [
      'cloudbean',
      'musician-rewards',
      ['/musician/cloudbean', '/musician/tasks', '/musician/tasks/new', '/musician/cloudbean'],
      '/musician/cloudbean/obtain',
    ],
    ['yunbei', 'yunbei-rewards', ['/yunbei/tasks'], '/yunbei/task/finish'],
  ]) {
    for (const mode of ['check', 'run', 'repeat']) {
      calls.length = 0;
      const result = await runDaily({ ...options, api, profile, readOnly: mode === 'check' });
      assert.deepEqual(Object.keys(result.details.stages), [stage]);
      assert.deepEqual(
        calls.filter((route) => route !== action),
        ['/user/account', ...queries],
      );
      assert.equal(calls.filter((route) => route === action).length, mode === 'run' ? 1 : 0);
    }
  }
  const state = savedState(runtime.readJson(path.join(options.stateDir, 'daily-state.json')));
  assert.equal(Object.keys(state.claims).length, 2);
  assert.equal(state.signinItems.daily.status, 'completed');
});

test('仅签到：A3 独立运行，五项逐项判定，二次运行不重复提交', async (context) => {
  const { calls, options, steps } = fixture(context);
  const settings = { ...options, profile: 'signin' };
  assert.equal((await runDaily(settings)).status, 'completed');
  assert.deepEqual(calls, [
    '/user/account',
    '/daily_signin',
    '/vip/sign',
    '/yunbei/sign',
    '/vip/growthpoint/getall',
    '/musician/sign',
  ]);
  assert.deepEqual(steps, [
    ['preflight', 'running'],
    ['preflight', 'completed'],
    ['signin', 'running'],
    ['signin', 'completed'],
  ]);
  const state = savedState(
    JSON.parse(fs.readFileSync(path.join(options.stateDir, 'daily-state.json'))),
  );
  assert.equal(snapshotStatus(state), 'completed');
  assert.deepEqual(state.accountIds, { account3: 3 });
  calls.length = 0;
  await runDaily(settings);
  assert.deepEqual(calls, ['/user/account']);
});

test('重复签到若同时携带明确失败标志，不能写入当日已签到标记', async (context) => {
  const { options } = fixture(context);
  const api = (endpoint, params) =>
    endpoint === '/daily_signin'
      ? { code: -2, msg: '重复签到', success: false }
      : options.api(endpoint, params);
  const result = await runDaily({ ...options, api, profile: 'signin' });
  assert.equal(result.status, 'failed');
  assert.equal(fs.existsSync(path.join(options.stateDir, 'last-signin-date')), false);
});

test('只有每日签到的明确重复响应可沿用，VIP 和成长值不能绕过成功判定', async (context) => {
  const { options } = fixture(context);
  const api = (route, params) =>
    ['/daily_signin', '/vip/sign', '/vip/growthpoint/getall'].includes(route)
      ? { code: -2, msg: '重复签到' }
      : options.api(route, params);
  const result = await runDaily({ ...options, profile: 'basic', api });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.details.failed, ['signin']);
  const { message, details } = result.details.stages.signin;
  assert.equal(message, '本次成功 1 项 · 平台确认重复 1 项 · 失败 2 项');
  assert.deepEqual(
    details.items.map((item) => item.status),
    ['completed', 'failed', 'completed', 'failed'],
  );
});

test('普通签到与音乐人任务独立，旧完整签到复用同日账本', async (context) => {
  const { calls, options } = fixture(context);
  const marker = path.join(options.stateDir, 'last-signin-date');
  assert.equal((await runDaily({ ...options, profile: 'basic' })).status, 'completed');
  assert.deepEqual(calls.splice(0), [
    '/user/account',
    '/daily_signin',
    '/vip/sign',
    '/yunbei/sign',
    '/vip/growthpoint/getall',
  ]);
  assert.equal(fs.existsSync(marker), false);
  const readOnly = await runDaily({ ...options, profile: 'musician', readOnly: true });
  assert.equal(readOnly.status, 'pending');
  assert.deepEqual(calls.splice(0), [
    '/user/account',
    '/musician/cloudbean',
    '/musician/tasks',
    '/musician/tasks/new',
    '/musician/cloudbean',
  ]);
  const music = await runDaily({ ...options, profile: 'musician' });
  assert.equal(music.status, 'completed');
  assert.deepEqual(Object.keys(music.details.stages), ['signin', 'musician-rewards']);
  assert.deepEqual(calls.splice(0), [
    '/user/account',
    '/musician/sign',
    '/musician/cloudbean',
    '/musician/tasks',
    '/musician/tasks/new',
    '/musician/cloudbean',
  ]);
  assert.equal(runtime.readText(marker), '2026-12-06');
  await runDaily({ ...options, profile: 'signin' });
  assert.deepEqual(calls, ['/user/account']);
});

test('旧版当日签到标记拆为不同任务后不会再提交签到', async (context) => {
  const { calls, options } = fixture(context);
  runtime.writeText(path.join(options.stateDir, 'last-signin-date'), '2026-12-06\n');
  await runDaily({ ...options, profile: 'basic' });
  await runDaily({ ...options, profile: 'musician' });
  assert.deepEqual(calls, [
    '/user/account',
    '/user/account',
    '/musician/cloudbean',
    '/musician/tasks',
    '/musician/tasks/new',
    '/musician/cloudbean',
  ]);
});

test('从仅签到切换到奖励范围不重签，不启动广告或播放', async (context) => {
  const { calls, options } = fixture(context);
  await runDaily({ ...options, profile: 'signin' });
  calls.length = 0;
  const result = await runDaily({ ...options, profile: 'rewards' });
  assert.equal(result.status, 'completed');
  assert.deepEqual(Object.keys(result.details.stages), [
    'signin',
    'musician-rewards',
    'yunbei-rewards',
  ]);
  assert.deepEqual(calls, [
    '/user/account',
    '/musician/cloudbean',
    '/musician/tasks',
    '/musician/tasks/new',
    '/musician/cloudbean',
    '/yunbei/tasks',
  ]);
});

test('只读核验不会写入回执；缺少其他账号时完整总控不触发签到', async (context) => {
  const { calls, options } = fixture(context);
  const result = await runDaily({ ...options, readOnly: true, profile: 'signin' });
  assert.equal(result.status, 'pending');
  assert.deepEqual(calls, ['/user/account']);
  assert.deepEqual(fs.readdirSync(options.stateDir), []);
  await assert.rejects(
    runDaily({ ...options, profile: 'full', target: { artistId: 606 } }),
    /account1/,
  );
  await assert.rejects(runDaily({ ...options, profile: 'other' }), /范围/);
  assert.deepEqual(calls, ['/user/account']);
});

test('平台要求安全验证时停止其余签到和领奖，不把失败记成已完成', async (context) => {
  for (const blocked of [
    { code: -460 },
    { code: 200, data: { code: '-460' } },
    { code: 200, signed: false, taskSign: { code: -460 } },
    new runtime.TaskError('/vip/sign: code=-460'),
  ]) {
    const { calls, options } = fixture(context);
    const api = (endpoint, params) => {
      if (endpoint !== '/vip/sign') return options.api(endpoint, params);
      calls.push(endpoint);
      if (blocked instanceof Error) throw blocked;
      return blocked;
    };
    await assert.rejects(runDaily({ ...options, api, profile: 'rewards' }), /安全验证/);
    assert.deepEqual(calls, ['/user/account', '/daily_signin', '/vip/sign']);
    const state = savedState(runtime.readJson(path.join(options.stateDir, 'daily-state.json')));
    assert.equal(state.signinItems.daily.status, 'completed');
    assert.equal(state.interrupted, true);
    assert.match(state.stages.signin.message, /安全验证/);
    assert.equal(fs.existsSync(path.join(options.stateDir, 'last-signin-date')), false);
  }
});

test('音乐人或云贝清单明确返回其他账号时，总控不领取、不继续请求', async (context) => {
  for (const [route, data] of [
    ['/musician/tasks', { userId: 99, list: [{ status: 20, userMissionId: 7, period: 1 }] }],
    [
      '/musician/tasks/new',
      [
        {
          userStageTargetList: [
            { userId: 99, status: 20, rewardType: 1, userMissionId: 8, period: 1 },
          ],
        },
      ],
    ],
    ['/yunbei/tasks', [{ userId: 99, completed: true, userTaskId: 9 }]],
  ]) {
    const { calls, options } = fixture(context);
    const api = async (endpoint, params) => {
      const response = await options.api(endpoint, params);
      return route === endpoint ? { code: 200, data } : response;
    };
    await assert.rejects(runDaily({ ...options, api, profile: 'rewards' }), /任务归属/);
    assert.equal(calls.at(-1), route);
    assert.equal(calls.includes('/musician/cloudbean/obtain'), false);
    assert.equal(calls.includes('/yunbei/task/finish'), false);
  }
});

test('总控拒绝账号和资料身份冲突的回包，不再访问任务接口', async (context) => {
  const { calls, options } = fixture(context);
  const api = async (route, params) => {
    const response = await options.api(route, params);
    return { ...response, account: { id: 8 } };
  };
  await assert.rejects(runDaily({ ...options, api, profile: 'rewards' }), /身份/);
  assert.deepEqual(calls, ['/user/account']);
  assert.deepEqual(fs.readdirSync(options.stateDir), []);
});

test('签到遇到明确限流立即停止批次，保留已完成步骤，不继续其他账号操作', async (context) => {
  const { options, calls } = fixture(context);
  const api = (endpoint, params) =>
    endpoint === '/vip/sign'
      ? (calls.push(endpoint), { code: 429 })
      : options.api(endpoint, params);
  await assert.rejects(runDaily({ ...options, api, profile: 'rewards' }), runtime.RateLimitError);
  assert.deepEqual(calls, ['/user/account', '/daily_signin', '/vip/sign']);
  const state = savedState(runtime.readJson(path.join(options.stateDir, 'daily-state.json')));
  assert.equal(state.signinItems.daily.status, 'completed');
  assert.equal(state.interrupted, true);
  assert.match(state.stages.signin.message, /平台限制请求频率/);
  assert.equal(fs.existsSync(path.join(options.stateDir, 'last-signin-date')), false);
});

test('领取限流后保留未知回执且不继续后续奖励与播放', async (context) => {
  const { options, calls } = fixture(context);
  const api = async (endpoint, params) => {
    if (endpoint === '/musician/tasks') {
      calls.push(endpoint);
      return {
        code: 200,
        data: { list: [{ description: '离线演示任务', userMissionId: 13, status: 20, period: 1 }] },
      };
    }
    if (endpoint === '/musician/cloudbean/obtain') {
      calls.push(endpoint);
      throw new runtime.RateLimitError();
    }
    return options.api(endpoint, params);
  };
  await assert.rejects(runDaily({ ...options, api, profile: 'rewards' }), runtime.RateLimitError);
  const state = savedState(runtime.readJson(path.join(options.stateDir, 'daily-state.json')));
  assert.equal(state.claims['musician:2026-12-06:13:1'].status, 'uncertain');
  assert.equal(calls.filter((endpoint) => endpoint === '/musician/cloudbean/obtain').length, 1);
  assert.equal(calls.includes('/yunbei/tasks'), false);
  assert.equal(Object.hasOwn(state.stages, 'yunbei-rewards'), false);
});

test('只读核验限流后同样停止且不生成任何业务文件', async (context) => {
  const { options, calls } = fixture(context);
  const api = (endpoint, params) =>
    endpoint === '/musician/cloudbean'
      ? (calls.push(endpoint), { code: 200, data: { code: 429 } })
      : options.api(endpoint, params);
  await assert.rejects(
    runDaily({ ...options, api, profile: 'rewards', readOnly: true }),
    runtime.RateLimitError,
  );
  assert.deepEqual(calls, ['/user/account', '/musician/cloudbean']);
  assert.deepEqual(fs.readdirSync(options.stateDir), []);
});

test('结算仅复核本阶段有效回执，未完成的客户端任务和旧日回执不占用等待时间', async (context) => {
  const { options } = fixture(context);
  let waits = 0;
  let visible = true;
  const config = {
    ...options,
    profile: 'rewards',
    settle: { attempts: 2, intervalMs: 25 },
    wait: async () => {
      waits++;
    },
    api: async (route, params) => {
      if (route === '/yunbei/tasks') return { code: 200, data: [{ completed: false }] };
      if (visible && route === '/musician/tasks') {
        return { code: 200, data: { list: [{ userMissionId: 8, status: 20, period: 1 }] } };
      }
      return options.api(route, params);
    },
  };
  const first = await runDaily(config);
  assert.equal(waits, 2);
  assert.equal(first.details.stages['musician-rewards'].details.unsettledClaims.length, 1);
  assert.equal(first.details.stages['yunbei-rewards'].details.unsettledClaims, undefined);
  visible = false;
  const missing = await runDaily(config);
  assert.equal(missing.details.stages['musician-rewards'].status, 'pending');
  assert.equal(waits, 4);
  const tomorrow = await runDaily({ ...config, now: () => new Date('2026-12-07T03:00:00Z') });
  assert.equal(tomorrow.details.stages['musician-rewards'].status, 'completed');
  assert.equal(waits, 4);
});

test('音乐人领奖只接受平台明确的周期，未知和缺失周期都不提交', async (context) => {
  const { options } = fixture(context);
  const claims = [];
  const tasks = ['WEEK', 'ONCE', 'DAY', undefined].map((period, index) => ({
    description: '签到任务',
    status: 20,
    userMissionId: index + 1,
    period,
  }));
  const api = async (route, params) => {
    if (route === '/musician/tasks') return { code: 200, data: { list: tasks } };
    if (route === '/musician/cloudbean/obtain') claims.push([params.id, params.period]);
    return options.api(route, params);
  };
  const result = await runDaily({ ...options, profile: 'rewards', api });
  assert.equal(result.details.stages['musician-rewards'].status, 'pending');
  assert.deepEqual(claims, [
    [2, 0],
    [3, 1],
  ]);
  const { items } = result.details.stages['musician-rewards'].details;
  for (const index of [0, 3]) assert.match(items[index].reason, /周期/);
});

test('音乐人签到不按名称抢领，周期只领 20，同日 100 能结清对应回执', async (context) => {
  const { options, calls } = fixture(context);
  const claims = [];
  let settled = false;
  const api = async (route, params) => {
    if (route === '/musician/tasks') {
      calls.push(route);
      const list = [0, '10', 100, undefined, settled ? '100' : '20'].map((status, index) => ({
        description: '签到',
        userMissionId: index + 1,
        status,
        period: 1,
      }));
      return { code: 200, data: { list } };
    }
    if (route === '/musician/cloudbean/obtain') claims.push([params.id, params.period]);
    return options.api(route, params);
  };
  const config = { ...options, api, profile: 'rewards' };
  const first = await runDaily(config);
  assert.equal(calls.filter((route) => route === '/musician/tasks').length, 1);
  assert.equal(first.details.stages.signin.status, 'completed');
  assert.equal(first.details.stages['musician-rewards'].details.items[2].status, 'completed');
  settled = true;
  const second = await runDaily(config);
  assert.equal(second.details.stages['musician-rewards'].details.unsettledClaims, undefined);
  assert.deepEqual(claims, [[5, 1]]);
});

test('阶段任务不使用外层任务 ID，已发放、缺少证据和未完成的子项不提交', async (context) => {
  const { options } = fixture(context);
  const claims = [];
  const api = async (route, params) => {
    if (route === '/musician/tasks/new') {
      const userStageTargetList = [
        { status: 100, rewardType: 1 },
        { status: 100, rewardType: 1, hasSendWorth: true },
        { status: 100, rewardType: 1, hasSendWorth: 0 },
        { status: 20, rewardType: 1, period: 0 },
        { status: 10, rewardType: 1 },
        { status: 100, rewardType: '0', hasSendWorth: false },
        { status: 20, rewardType: 1, period: null },
        { status: 20, rewardType: 1 },
      ].map((stage, index) => ({ ...stage, userMissionId: index + 1 }));
      const list = [
        { taskTitle: '发布图文笔记', period: 1, userMissionId: 900, userStageTargetList },
        { status: 100, period: 1, userMissionId: 901 },
        { status: 20, period: 1, userMissionId: 902, userStageTargetList: [] },
      ];
      return { code: 200, data: { list } };
    }
    if (route === '/musician/cloudbean/obtain') claims.push([params.id, params.period]);
    return options.api(route, params);
  };
  const result = await runDaily({ ...options, api, profile: 'rewards' });
  const items = result.details.stages['musician-rewards'].details.items;
  assert.equal(items.length, 10);
  assert.equal(items[2].status, 'pending');
  assert.match(items[2].reason, /未提交/);
  assert.match(items[6].reason, /周期/);
  assert.match(items[4].reason, /App/);
  assert.deepEqual(claims, [
    [4, 0],
    [8, 1],
  ]);
});

test('主任务领取不结清子回执，平台后续明确发放才能消除待确认', async (context) => {
  const { options, calls } = fixture(context);
  let cloudBean = 106;
  const child = { status: 20, userMissionId: 18, rewardType: 1, period: 1 };
  const parent = { taskName: '学习创作指南', userStageTargetList: [child] };
  const api = (route, params) => {
    if (route === '/musician/cloudbean') return { code: 200, data: { cloudBean } };
    if (route === '/musician/tasks/new') return { code: 200, data: [parent] };
    if (route === '/yunbei/tasks') return { code: 200, data: [{ completed: false }] };
    return options.api(route, params);
  };
  const run = () => runDaily({ ...options, api, profile: 'rewards' });
  const snapshot = () =>
    savedState(runtime.readJson(path.join(options.stateDir, 'daily-state.json')));
  assert.equal((await run()).status, 'pending');
  parent.status = 100;
  parent.hasSendWorth = true;
  cloudBean++;
  child.status = 100;
  const second = await run();
  assert.deepEqual(second.details.pending, ['musician-rewards']);
  const stage = second.details.stages['musician-rewards'];
  assert.equal(stage.details.items[0].status, 'skipped');
  assert.equal(stage.details.unsettledClaims[0].status, 'accepted');
  assert.match(stage.message, /1 笔未结清/);
  assert.equal(snapshotStatus(snapshot()), 'pending');
  child.hasSendWorth = true;
  assert.equal((await run()).status, 'completed');
  assert.equal(snapshotStatus(snapshot()), 'completed');
  assert.equal(Object.values(snapshot().claims)[0].status, 'settled');
  assert.equal(Object.values(snapshot().claims)[0].settledBy, undefined);
  assert.equal(calls.filter((route) => route === '/musician/cloudbean/obtain').length, 1);
});

test('领取字段冲突、发放未知和缺失领取参数保留待确认，不能被客户端待办掩盖', async (context) => {
  const { options, calls } = fixture(context);
  const api = (route, params) => {
    if (route === '/musician/tasks')
      return {
        code: 200,
        data: [
          { status: 100, hasSendWorth: false },
          { status: 20 },
          { status: 30 },
          { status: 20, userMissionId: 79, period: 1 },
          { status: 10 },
        ],
      };
    if (route === '/musician/tasks/new')
      return {
        code: 200,
        data: [
          {
            status: 100,
            period: 1,
            userStageTargetList: [
              { status: 20, userMissionId: 78, rewardType: 1 },
              { status: 100, userMissionId: 79, rewardType: 1, hasSendWorth: false },
            ],
          },
        ],
      };
    if (route === '/yunbei/tasks')
      return {
        code: 200,
        data: [
          { status: 0 },
          { completed: true },
          { completed: false, status: 100 },
          { completed: false, taskPointDetail: [{ progressRate: '3a5', sumTarget: '10' }] },
        ],
      };
    return options.api(route, params);
  };
  const result = await runDaily({ ...options, profile: 'rewards', api });
  assert.deepEqual(result.details.pending, ['musician-rewards', 'yunbei-rewards']);
  const music = result.details.stages['musician-rewards'].details;
  assert.equal(music.clientTasks, 1);
  assert.equal(music.items.filter((item) => item.status === 'pending').length, 6);
  const yunbei = result.details.stages['yunbei-rewards'].details;
  assert.equal(yunbei.clientTasks, 1);
  assert.equal(yunbei.items.filter((item) => item.status === 'pending').length, 3);
  assert.doesNotMatch(yunbei.items.at(-1).reason, /3a5|进度|尚未开始/);
  assert.ok(!calls.includes('/musician/cloudbean/obtain'));
  assert.ok(!calls.includes('/yunbei/task/finish'));
});

test('云贝单条进度能说明未达标，不能替代完成标记或覆盖矛盾数据', async (context) => {
  const { options, calls } = fixture(context);
  const point = (progressRate, sumTarget = 10) => ({
    taskPointDetail: [{ progressRate, sumTarget }],
  });
  const tasks = [
    point('0'),
    point('2.5'),
    point(10),
    point(0, 0),
    point(false),
    { ...point(10), completed: false },
    { ...point(1), completed: true, userTaskId: 12 },
    { completed: false, hasSendWorth: true },
    { completed: false, userTaskId: 13 },
    { completed: true, userTaskId: 13 },
    { completed: true, userTaskId: 14, taskPointDetail: [{ completed: false }] },
    { taskPointDetail: [{ completed: false }] },
    { taskPointDetail: [{ completed: true, progressRate: 1, sumTarget: 2 }] },
  ];
  const api = (route, params) =>
    route === '/yunbei/tasks' ? { code: 200, data: tasks } : options.api(route, params);
  const result = await runDaily({ ...options, api, profile: 'rewards' });
  const { items, clientTasks } = result.details.stages['yunbei-rewards'].details;
  assert.equal(result.status, 'pending');
  assert.equal(clientTasks, 4);
  assert.match(items[0].reason, /0 \/ 10/);
  assert.match(items[1].reason, /2\.5 \/ 10/);
  assert.ok(items.slice(2, 8).every((item) => item.status === 'pending'));
  assert.match(items[9].reason, /不一致/);
  assert.deepEqual(
    items.slice(10).map((item) => item.status),
    ['pending', 'skipped', 'pending'],
  );
  assert.ok(!calls.includes('/yunbei/task/finish'));
});

test('外层可领但子阶段均未达标时，保留主任务待确认且不以外层标识领奖', async (context) => {
  const { options, calls } = fixture(context);
  const task = {
    userMissionId: 19,
    status: 20,
    period: 1,
    userStageTargetList: [{ status: 0 }, { status: 10 }],
  };
  const api = (route, params) =>
    route === '/musician/tasks/new' ? { code: 200, data: [task] } : options.api(route, params);
  const result = await runDaily({ ...options, api, profile: 'musician' });
  const { items, clientTasks } = result.details.stages['musician-rewards'].details;
  assert.equal(result.status, 'pending');
  assert.equal(clientTasks, 2);
  assert.match(items[0].reason, /主任务显示可领取/);
  assert.ok(!calls.includes('/musician/cloudbean/obtain'));
});

test('领取失败不被下一轮复核改写，任务又变为未完成时仍保留未知回执', async (context) => {
  const { options } = fixture(context);
  let eligible = true;
  let attempts = 0;
  let waits = 0;
  const api = (route, params) => {
    if (route === '/yunbei/tasks')
      return { code: 200, data: [{ completed: eligible, userTaskId: 8 }] };
    if (route === '/yunbei/task/finish') {
      attempts++;
      return { code: 503 };
    }
    return options.api(route, params);
  };
  const settings = { ...options, profile: 'rewards', api };
  const first = await runDaily({
    ...settings,
    settle: { attempts: 3 },
    wait: async () => {
      waits++;
    },
  });
  assert.equal(first.status, 'failed');
  assert.equal(waits, 0);
  assert.deepEqual(first.details.failed, ['yunbei-rewards']);
  eligible = false;
  const check = await runDaily({ ...settings, readOnly: true });
  assert.equal(check.status, 'pending');
  const stage = check.details.stages['yunbei-rewards'];
  assert.equal(stage.details.items[0].clientTask, true);
  assert.equal(stage.details.unsettledClaims[0].status, 'uncertain');
  assert.equal(attempts, 1);
});

test('周期与阶段、云贝重复行出现同周期已发放证据时不再提交', async (context) => {
  const { options, calls } = fixture(context);
  const api = async (route, params) => {
    if (route === '/musician/tasks')
      return { code: 200, data: [{ userMissionId: 12, status: 20, period: 1 }] };
    if (route === '/musician/tasks/new')
      return {
        code: 200,
        data: {
          tasks: [
            { userStageTargetList: [{ userMissionId: '12', hasSendWorth: true, period: 'DAY' }] },
          ],
        },
      };
    if (route === '/yunbei/tasks')
      return {
        code: 200,
        data: [
          { userTaskId: 7, completed: true },
          { userTaskId: 7, hasSendWorth: '1' },
        ],
      };
    return options.api(route, params);
  };
  const result = await runDaily({ ...options, api, profile: 'rewards' });
  assert.equal(result.status, 'completed');
  assert.ok(!calls.includes('/musician/cloudbean/obtain'));
  assert.ok(!calls.includes('/yunbei/task/finish'));
});

test('云贝只透传合格任务的存入码，格式异常不猜参数', async (context) => {
  const { options } = fixture(context);
  const claims = [];
  const api = async (route, params) => {
    if (route === '/yunbei/tasks')
      return {
        code: 200,
        data: ['008', {}, undefined].map((depositCode, index) => ({
          completed: true,
          userTaskId: index + 1,
          depositCode,
        })),
      };
    if (route === '/yunbei/task/finish') claims.push([params.userTaskId, params.depositCode]);
    return options.api(route, params);
  };
  await runDaily({ ...options, api, profile: 'rewards' });
  assert.deepEqual(claims, [
    [1, '008'],
    [3, undefined],
  ]);
});

test('云贝排除一次性、未完成、未知周期及已发放任务；内部失败码不会判成受理', async (context) => {
  const { options } = fixture(context);
  const claims = [];
  const tasks = [
    { period: 'ONCE' },
    { completed: false },
    { period: 'WEEK' },
    { hasSendWorth: true },
    { status: 100 },
    { period: 'DAY' },
  ];
  const api = async (route, params) => {
    if (route === '/yunbei/tasks')
      return {
        code: 200,
        data: tasks.map((task, index) => ({
          userTaskId: index + 1,
          completed: true,
          ...task,
        })),
      };
    if (route === '/yunbei/task/finish') {
      claims.push(params.userTaskId);
      return { code: 200, data: { code: 500 } };
    }
    return options.api(route, params);
  };
  const result = await runDaily({ ...options, profile: 'rewards', api });
  const stage = result.details.stages['yunbei-rewards'];
  assert.equal(stage.status, 'failed');
  assert.equal(stage.details.unsettledClaims[0].status, 'uncertain');
  await runDaily({ ...options, profile: 'rewards', api });
  assert.deepEqual(claims, [6]);
});

test('任务消失或明确未发放时，其他余额增长不能结清音乐人回执', async (context) => {
  const { options, calls } = fixture(context);
  let cloudBean = 106;
  const task = { status: 20, userMissionId: 47, period: 1, hasSendWorth: false };
  let tasks = [task];
  const api = (route, params) => {
    if (route === '/musician/cloudbean') return { code: 200, data: { cloudBean } };
    if (route === '/musician/tasks') return { code: 200, data: tasks };
    return options.api(route, params);
  };
  const run = () => runDaily({ ...options, api, profile: 'musician' });
  assert.equal((await run()).status, 'pending');
  cloudBean++;
  tasks = [];
  assert.equal((await run()).status, 'pending');
  tasks = [task];
  assert.equal((await run()).status, 'pending');
  task.hasSendWorth = true;
  assert.equal((await run()).status, 'completed');
  assert.equal(calls.filter((route) => route === '/musician/cloudbean/obtain').length, 1);
});

test('跨日或多笔音乐人回执不能因余额增长被全部判定为已发放', async (context) => {
  const { options } = fixture(context);
  let balance = 1;
  let tasks = [1, 2];
  const api = (endpoint, params) => {
    if (endpoint === '/musician/cloudbean') return { code: 200, data: { cloudBean: balance } };
    if (endpoint === '/musician/tasks') {
      const list = tasks.map((userMissionId) => ({ userMissionId, status: 20, period: 1 }));
      return { code: 200, data: { list } };
    }
    return options.api(endpoint, params);
  };
  const settings = { ...options, api, profile: 'rewards' };
  const file = path.join(options.stateDir, 'daily-state.json');
  const receipts = () =>
    Object.values(savedState(JSON.parse(fs.readFileSync(file, 'utf8'))).claims);
  await runDaily(settings);
  balance++;
  await runDaily(settings);
  assert.deepEqual(
    receipts().map((item) => item.status),
    ['accepted', 'accepted'],
  );
  tasks = [];
  const previous = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [first, second] = Object.values(previous.claims);
  first.status = 'settled';
  delete second.balanceAtClaim;
  fs.writeFileSync(file, JSON.stringify(previous));
  await runDaily({ ...settings, now: () => new Date('2026-12-07T11:20:00Z') });
  assert.deepEqual(
    receipts().map((item) => item.status),
    ['settled', 'accepted'],
  );
});
