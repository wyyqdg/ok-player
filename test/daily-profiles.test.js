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
  await assert.rejects(runDaily({ ...options, profile: 'full' }), /account1/);
  await assert.rejects(runDaily({ ...options, profile: 'other' }), /范围/);
  assert.deepEqual(calls, ['/user/account']);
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
        return { code: 200, data: { list: [{ userMissionId: 8, status: 20 }] } };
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

test('音乐人签到和任务阶段共用周期规则，未知周期不提交，每笔最多一次', async (context) => {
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
    [4, 1],
  ]);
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
  assert.equal(items.length, 8);
  assert.match(items[4].reason, /App/);
  assert.deepEqual(claims, [
    [3, 1],
    [4, 0],
  ]);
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
