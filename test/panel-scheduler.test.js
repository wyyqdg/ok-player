'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createStore, scheduleUpdate, nextRun } = require('../lib/panel/store');
const { createController, publicStage } = require('../lib/panel/controller');
const { DatabaseSync } = require('node:sqlite');
const { RateLimitError, StateError } = require('../lib/task-runtime');

const daily = { enabled: true, time: '08:30', profile: 'signin' };
const success = { status: 'completed', message: '执行结束' };

test('独立播放批量启动任意多个所选账号，逐个记录且不省略后续账号', async (context) => {
  const selected = [];
  const ids = ['account6', 'account1', 'account4'];
  const data = fixture(
    context,
    async (options) => {
      selected.push(options.selected[0].slot);
      return { status: 'pending', message: '后台已启动，非完成证明' };
    },
    ids,
  );
  data.controller.start({ profile: 'solo', mode: 'run', accountIds: ids, pair: [] });
  await data.controller.wait();
  assert.deepEqual(selected, ids);
  assert.deepEqual(
    data.store.recent().map((entry) => entry.accountId),
    [...ids].reverse(),
  );
  assert.ok(data.store.recent().every((entry) => entry.status === 'pending'));
  const count = data.store.recent().length;
  assert.throws(
    () =>
      data.controller.start({ profile: 'solo', mode: 'run', accountIds: ['account6', 'account6'] }),
    /不重复/,
  );
  assert.throws(
    () =>
      data.controller.start({
        profile: 'solo',
        mode: 'run',
        accountIds: ['account6', 'account99'],
      }),
    /先绑定/,
  );
  assert.equal(data.store.recent().length, count);
});

test('旧播放计划缺歌手时不运行且不阻塞其他账号，新歌手配置经重启和记录保留', async (context) => {
  const seen = [];
  const data = fixture(
    context,
    async (options) => {
      seen.push([options.selected.at(-1).slot, options.target]);
      return success;
    },
    ['account1', 'account2', 'account4', 'account6'],
  );
  data.store.saveSchedule({
    ...daily,
    accountId: 'account4',
    profile: 'full',
    pair: ['account1', 'account2'],
    startOn: '2026-12-06',
    lastDay: '',
  });
  data.controller.configure({ ...daily, accountId: 'account6', profile: 'basic', time: '08:31' });
  data.set('2026-12-06T00:32:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.deepEqual(seen, [['account6', undefined]]);
  assert.equal(data.controller.plan(data.now(), 'account4').nextAt, null);
  assert.match(data.controller.plan(data.now(), 'account4').error, /歌手/);
  data.controller.configure({
    ...daily,
    accountId: 'account4',
    profile: 'full',
    pair: ['account1', 'account2'],
    target: { artistId: 606 },
    time: '08:35',
  });
  data.restart();
  assert.deepEqual(data.controller.plan(data.now(), 'account4').target, { artistId: 606 });
  data.set('2026-12-06T00:35:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.deepEqual(seen.at(-1), ['account4', { artistId: 606 }]);
  assert.deepEqual(data.store.recent()[0].target, { artistId: 606 });
  assert.deepEqual(data.store.detail(data.store.recent()[0].id).target, { artistId: 606 });
});

test('独立计划按 A4、A5、A6 分时播放，重启保留自动换号授权，默认不接替', async (context) => {
  const runs = [];
  const ids = ['account4', 'account5', 'account6'];
  const data = fixture(
    context,
    async ({ selected, autoSwitch }) => {
      runs.push([selected[0].slot, autoSwitch]);
      return success;
    },
    ids,
  );
  assert.throws(
    () => data.controller.configure({ ...daily, accountId: ids[0], autoSwitch: true }),
    /自动换号/,
  );
  for (const [index, accountId] of ids.entries()) {
    data.controller.configure({
      ...daily,
      accountId,
      profile: 'solo',
      time: '08:3' + index,
      autoSwitch: index ? true : undefined,
    });
  }
  data.restart();
  for (const index of ids.keys()) {
    data.set('2026-12-06T00:3' + index + ':00Z');
    data.controller.tick();
    await data.controller.wait();
  }
  assert.deepEqual(runs, [
    ['account4', false],
    ['account5', true],
    ['account6', true],
  ]);
  data.controller.configure({ ...daily, accountId: ids[1], profile: 'solo' });
  assert.equal(data.controller.plan(data.now(), ids[1]).autoSwitch, false);
});

function fixture(context, run = async () => success, ids = ['account3']) {
  let clock = new Date('2026-12-06T00:00:00Z');
  const now = () => clock;
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-schedule-'));
  const accounts = { get: () => ids.map((id) => ({ id })) };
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

test('历史 SQLite 表平滑升级，旧完整任务归 A3，独立保留每个账号的最近 60 条', (context) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'schedule-upgrade-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const old = new DatabaseSync(path.join(dir, 'panel.sqlite'));
  old.exec(
    "CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT,source TEXT,profile TEXT,mode TEXT,startedAt TEXT,endedAt TEXT,status TEXT,message TEXT,stages TEXT DEFAULT '{}'); CREATE UNIQUE INDEX scheduled_day ON runs(day) WHERE source='scheduled'; INSERT INTO runs (day,source,profile,status) VALUES ('2026-12-06','scheduled','full','completed');",
  );
  old.close();
  const store = createStore(dir, () => new Date());
  try {
    assert.equal(store.detail(1).accountId, 'account3');
    assert.deepEqual(store.detail(1).pair, ['account1', 'account2']);
    for (let index = 0; index < 62; index++)
      store.start({
        accountId: 'account4',
        day: '2026-12-06',
        source: index ? 'manual' : 'scheduled',
        mode: 'run',
        profile: 'signin',
        startedAt: new Date().toISOString(),
      });
    assert.equal(store.recent('account3').length, 1);
    assert.equal(store.recent('account4').length, 60);
    assert.equal(store.recent().length, 60);
  } finally {
    store.close();
  }
});

test('不同位置分别编辑计划，同一时间串行调度，重启不重跑', async (context) => {
  const ids = ['account3', 'account4', 'account1'];
  const data = fixture(context, undefined, ids);
  for (const id of ids) data.controller.configure({ ...daily, accountId: id, revision: 0 });
  data.controller.configure({ ...daily, accountId: 'account1', revision: 1, time: '09:10' });
  assert.equal(data.store.schedule('account3').revision, 1);
  assert.throws(
    () => data.controller.configure({ ...daily, accountId: 'account1', revision: 1 }),
    /其他窗口/,
  );
  data.set('2026-12-06T00:30:00Z');
  for (let count = 0; count < 3; count++) {
    data.controller.tick();
    await data.controller.wait();
    data.restart();
  }
  assert.deepEqual(
    data.store.recent().map((row) => row.accountId),
    ['account4', 'account3'],
  );
  data.set('2026-12-06T01:10:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.equal(data.store.recent()[0].accountId, 'account1');
});

test('单类领奖计划重启后各自只使用所选账号，不需要播放搭档，跳过后当天不重试', async (context) => {
  const runs = [];
  const data = fixture(
    context,
    async ({ profile, selected }) => {
      runs.push([profile, selected.map((entry) => entry.slot)]);
      return { status: 'skipped', message: '无需领取' };
    },
    ['account4', 'account6'],
  );
  data.controller.configure({ ...daily, accountId: 'account4', profile: 'cloudbean' });
  data.controller.configure({ ...daily, accountId: 'account6', profile: 'yunbei', time: '08:45' });
  data.set('2026-12-06T00:45:00Z');
  for (let tick = 0; tick < 3; tick++) {
    data.restart();
    data.controller.tick();
    await data.controller.wait();
  }
  assert.deepEqual(runs, [
    ['cloudbean', ['account4']],
    ['yunbei', ['account6']],
  ]);
});

test('同一个账号的普通签到、音乐人计划独立保存和调度，各自每日只启动一次', async (context) => {
  const runs = [];
  const accountId = 'account4';
  const data = fixture(
    context,
    async ({ profile, selected }) => {
      runs.push([profile, selected.map((entry) => entry.slot)]);
      return success;
    },
    [accountId],
  );
  data.controller.configure({ ...daily, accountId, profile: 'basic', revision: 0 });
  data.controller.configure({
    ...daily,
    accountId,
    profile: 'musician',
    time: '08:45',
    revision: 0,
  });
  data.restart();
  assert.equal(data.controller.plan(data.now(), accountId).time, '08:30');
  assert.equal(data.controller.plan(data.now(), accountId, 'musician').time, '08:45');
  data.set('2026-12-06T00:45:00Z');
  for (let ticks = 0; ticks < 3; ticks++) {
    data.controller.tick();
    await data.controller.wait();
  }
  assert.deepEqual(runs, [
    ['basic', [accountId]],
    ['musician', [accountId]],
  ]);
  data.restart();
  data.controller.tick();
  await data.controller.wait();
  assert.equal(runs.length, 2);
  const saved = data.controller.configure({
    ...daily,
    accountId,
    enabled: false,
    profile: 'musician',
    revision: 1,
  });
  assert.equal(saved.enabled, false);
  assert.equal(data.controller.plan(data.now(), accountId).enabled, true);
  assert.deepEqual(
    data.store.recent(accountId).map((entry) => entry.profile),
    ['musician', 'basic'],
  );
});

test('限制频率停止整个批次，重启仍暂停当天的自动调度，次日恢复', async (context) => {
  const accountIds = ['account3', 'account1'];
  const data = fixture(
    context,
    async () => {
      throw new RateLimitError();
    },
    accountIds,
  );
  data.controller.configure({ ...daily, accountId: 'account1' });
  data.controller.start({ mode: 'run', profile: 'signin', accountIds });
  await data.controller.wait();
  data.restart();
  data.set('2026-12-06T01:00:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.match(data.controller.plan().error, /限流/);
  assert.equal(data.store.recent().length, 1);
  assert.match(data.store.recent()[0].message, /未启动/);
  data.set('2026-12-07T01:00:00Z');
  data.controller.tick();
  await data.controller.wait();
  assert.equal(data.store.recent()[0].accountId, 'account1');
});

test('安全验证停止当前批次，不把后续账号标记为已执行或错误标记为限流', async (context) => {
  const { VerificationError } = require('../lib/task-runtime');
  const accountIds = ['account1', 'account4'];
  const data = fixture(
    context,
    async () => {
      throw new VerificationError();
    },
    accountIds,
  );
  data.controller.start({ mode: 'run', profile: 'signin', accountIds });
  await data.controller.wait();
  assert.equal(data.store.recent().length, 1);
  assert.match(data.store.recent()[0].message, /安全验证.*未启动/);
  assert.equal(data.controller.plan().error, '');
});

test('登录失效停止整批执行，后续账号不写入执行回执且不伪装成限流', async (context) => {
  const { SessionError } = require('../lib/task-runtime');
  const accountIds = ['account1', 'account4'];
  const data = fixture(
    context,
    async () => {
      throw new SessionError();
    },
    accountIds,
  );
  data.controller.start({ mode: 'run', profile: 'signin', accountIds });
  await data.controller.wait();
  assert.equal(data.store.recent().length, 1);
  assert.match(data.store.recent()[0].message, /登录状态已失效.*未启动/);
  assert.equal(data.controller.plan().error, '');
});

test('业务账本无法写入时停止整个批次，不向下一个账号继续提交', async (context) => {
  const accountIds = ['account4', 'account1'];
  const data = fixture(
    context,
    async () => {
      throw new StateError('private-directory');
    },
    accountIds,
  );
  data.controller.start({ mode: 'run', profile: 'signin', accountIds });
  await data.controller.wait();
  assert.equal(data.store.recent().length, 1);
  assert.match(data.store.recent()[0].message, /状态写入失败.*未启动/);
  assert.ok(!JSON.stringify(data.store.recent()).includes('private-directory'));
});

test('取消当前运行时清空后续账号，不会把排队账号误记为已执行', async (context) => {
  const accountIds = ['account4', 'account2'];
  const data = fixture(
    context,
    async ({ signal }) => {
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      return success;
    },
    accountIds,
  );
  const { id } = data.controller.start({ profile: 'signin', mode: 'run', accountIds });
  await Promise.resolve();
  assert.deepEqual(data.controller.queued(), ['account2']);
  data.controller.cancel(id);
  await data.controller.wait();
  assert.equal(data.store.detail(id).status, 'cancelled');
  assert.equal(data.store.recent('account2').length, 0);
  assert.deepEqual(data.controller.queued(), []);
});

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
  assert.throws(
    () => data.controller.configure({ ...daily, profile: 'full', target: { artistId: 606 } }),
    /A1、A2/,
  );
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

test('超长奖励列表优先保留异常和待确认项，客户端总数与未结回执仅公开计数', () => {
  const items = Array.from({ length: 101 }, (_, index) => ({
    label: '活动 ' + index,
    status: 'skipped',
    clientTask: true,
  }));
  items.push({ label: '待核实', status: 'pending' }, { label: '请求异常', status: 'failed' });
  const stage = publicStage({
    status: 'failed',
    message: '请核实',
    details: {
      items,
      clientTasks: 101,
      unsettledClaims: [
        { status: 'uncertain', id: 987654 },
        { status: 'accepted', id: 123456 },
      ],
    },
  });
  assert.equal(stage.items.length, 100);
  assert.deepEqual(
    stage.items.slice(0, 2).map((item) => item.status),
    ['failed', 'pending'],
  );
  assert.equal(stage.items.filter((item) => item.clientTask).length, 98);
  assert.deepEqual(stage.counters, { clientTasks: 101, omitted: 3, unsettled: 2, uncertain: 1 });
  assert.doesNotMatch(JSON.stringify(stage), /987654|123456/);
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
