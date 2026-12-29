'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runDaily } = require('../daily-ctl');
const { savedState, snapshotStatus } = require('../lib/daily/state');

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
