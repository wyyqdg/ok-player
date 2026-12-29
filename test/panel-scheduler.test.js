'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createStore, scheduleUpdate, nextRun } = require('../lib/panel/store');
const { createController } = require('../lib/panel/controller');

const daily = { enabled: true, time: '08:30', profile: 'signin' };
const success = { status: 'completed', message: '执行结束' };

function fixture(context, run = async () => success) {
  let clock = new Date('2026-12-06T00:00:00Z');
  const now = () => clock;
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-schedule-'));
  const accounts = { get: () => [{ id: 'account3' }] };
  let store = createStore(stateDir, now);
  const make = () =>
    createController({ store, accounts, stateDir, now, run, supportsPlayback: true });
  let controller = make();
  context.after(async () => {
    await controller.close();
    store.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  return {
    now,
    stateDir,
    get controller() {
      return controller;
    },
    get store() {
      return store;
    },
    set: (date) => {
      clock = new Date(date);
    },
    restart: () => {
      store.close();
      store = createStore(stateDir, now);
      controller = make();
    },
  };
}

test('按北京时间到点运行，关闭浏览器不影响，同日只调度一次且重启不重复', async (context) => {
  const data = fixture(context);
  assert.equal(data.controller.plan().enabled, false);
  assert.equal(data.controller.configure(daily).nextAt, '2026-12-06T00:30:00.000Z');
  data.controller.tick();
  assert.equal(data.store.recent().length, 0);
  data.set('2026-12-06T00:30:00Z');
  data.controller.tick();
  data.controller.tick();
  await data.controller.wait();
  data.restart();
  data.controller.tick();
  assert.equal(data.store.recent().length, 1);
  assert.equal(data.store.recent()[0].source, 'scheduled');
  assert.equal(
    data.controller.configure({ ...daily, time: '09:00' }).nextAt,
    '2026-12-07T01:00:00.000Z',
  );
  data.set('2026-12-07T01:00:02Z');
  data.controller.tick();
  await data.controller.wait();
  assert.equal(data.store.recent().length, 2);
});

test('等待总控锁时跨过北京午夜，不提前运行或占用次日计划', async (context) => {
  const data = fixture(context);
  data.controller.configure(daily);
  data.set('2026-12-06T15:59:59.999Z');
  let released = false;
  const delayed = createController({
    now: data.now,
    store: data.store,
    lock() {
      data.set('2026-12-06T16:00:00Z');
      return () => {
        released = true;
      };
    },
  });
  delayed.tick();
  await delayed.close();
  assert.equal(released, true);
  assert.equal(data.store.recent().length, 0);
  assert.equal(data.controller.plan().nextAt, '2026-12-07T00:30:00.000Z');
  data.set('2026-12-07T00:30:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.equal(data.store.recent()[0].status, 'completed');
});

test('只补当天，首次启用已经过去的时间从次日开始，关闭即取消后续计划', async (context) => {
  const data = fixture(context);
  data.set('2026-12-06T01:15:00Z');
  assert.equal(data.controller.configure(daily).nextAt, '2026-12-07T00:30:00.000Z');
  data.controller.tick();
  assert.equal(data.store.recent().length, 0);
  data.set('2026-12-09T01:00:00Z');
  data.restart();
  data.controller.tick();
  await data.controller.wait();
  assert.deepEqual(
    data.store.recent().map((row) => row.day),
    ['2026-12-09'],
  );
  assert.equal(data.controller.configure({ ...daily, enabled: false }).nextAt, null);
  data.set('2026-12-10T00:30:00Z');
  data.controller.tick();
  assert.equal(data.store.recent().length, 1);
});

test('旧计划自动兼容；多窗口保存冲突不能覆盖新值，定时触发不改变编辑版本', async (context) => {
  const data = fixture(context);
  data.store.saveSchedule({ ...daily, startOn: '2026-12-06', lastDay: '' });
  const { revision } = data.controller.plan();
  assert.equal(revision, 0);
  const saved = data.controller.configure({ ...daily, revision, time: '08:45' });
  data.restart();
  assert.throws(
    () => data.controller.configure({ ...daily, revision }),
    (error) => error.status === 409,
  );
  assert.equal(data.controller.plan().time, '08:45');
  data.set('2026-12-06T00:45:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.equal(data.controller.plan().revision, saved.revision);
});

test('日期按东八区跨年，拒绝非法时间、类型及缺少的 A1/A2', (context) => {
  const data = fixture(context);
  const current = new Date('2026-12-31T15:59:59Z');
  assert.equal(
    nextRun(scheduleUpdate(data.store.schedule(), { ...daily, time: '00:00' }, current), current),
    '2026-12-31T16:00:00.000Z',
  );
  for (const time of ['24:00', '00:60', '9:00', null])
    assert.throws(() => data.controller.configure({ ...daily, time }), /北京时间/);
  assert.throws(() => data.controller.configure({ ...daily, profile: ['full'] }), /北京时间/);
  assert.throws(() => data.controller.configure({ ...daily, profile: 'full' }), /A1、A2/);
  assert.throws(() => data.controller.start({ profile: 'signin', mode: 'other' }), /模式/);
  assert.throws(() => createStore(data.stateDir, data.now), /占用/);
});

test('手动和定时互斥，停止只作用于匹配的运行，结束后补跑', async (context) => {
  const data = fixture(context, async ({ signal, onProgress }) => {
    onProgress('signin', { status: 'running', message: '执行中' });
    if (data.store.recent().length === 1)
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
    return success;
  });
  data.controller.configure(daily);
  const request = { mode: 'check', profile: 'signin' };
  const { id } = data.controller.start(request);
  await Promise.resolve();
  data.set('2026-12-06T00:30:02Z');
  data.controller.tick();
  assert.throws(() => data.controller.start(request), /正在运行/);
  assert.throws(() => data.controller.cancel(id + 1), /结束/);
  data.controller.cancel(id);
  await data.controller.wait();
  assert.equal(data.store.detail(id).status, 'cancelled');
  data.controller.tick();
  await data.controller.wait();
  assert.deepEqual(
    data.store.recent().map((row) => row.source),
    ['scheduled', 'manual'],
  );
});

test('重启将未完成的运行标为中断，保留当日调度占位，不自动二次发请求', (context) => {
  const data = fixture(context);
  data.controller.configure(daily);
  data.set('2026-12-06T00:31:00Z');
  const id = data.store.start({
    source: 'scheduled',
    day: '2026-12-06',
    profile: 'signin',
    mode: 'run',
    startedAt: data.now().toISOString(),
  });
  data.restart();
  data.controller.tick();
  assert.equal(data.store.detail(id).status, 'interrupted');
  assert.equal(data.store.recent().length, 1);
});

test('明细仅收录可展示字段，任务异常和敏感内容不进入运行历史', async (context) => {
  const data = fixture(context, async ({ onProgress }) => {
    onProgress('signin', {
      status: 'failed',
      message: 'cookie=example',
      details: {
        items: [
          {
            label: '每日签到',
            status: 'failed',
            reason: 'https://invalid.test/private',
            cookie: 'test-value',
          },
        ],
        accounts: { userId: 987654 },
        balanceBefore: 0,
        balanceAfter: 18,
        unsettledClaims: [{ id: 987654 }],
      },
    });
    throw new Error('private-error');
  });
  const { id } = data.controller.start({ mode: 'run', profile: 'signin' });
  await data.controller.wait();
  const detail = data.store.detail(id);
  assert.equal(detail.status, 'failed');
  assert.deepEqual(detail.stages.signin.counters, {
    balanceBefore: 0,
    balanceAfter: 18,
    unsettled: 1,
  });
  assert.doesNotMatch(
    JSON.stringify(detail),
    /example|invalid.test|test-value|private-error|987654/,
  );
});
