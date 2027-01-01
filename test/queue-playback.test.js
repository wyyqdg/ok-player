'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/task-runtime');
const { runQueue } = require('../lib/queue-playback');
const { queueTarget } = require('../lib/playback-target');
const { createController } = require('../lib/panel/controller');
const { createStore } = require('../lib/panel/store');
const { execute } = require('../lib/panel/runner');
const { resolveRoles } = require('../lib/panel/selection');

function playback(options = {}) {
  const calls = [];
  const events = [];
  const api = async (route, params) => {
    assert.equal(params.cookie, 'private-fixture');
    calls.push([route, params]);
    events.push(route);
    if (route === '/user/account') return { code: 200, profile: { userId: 606 } };
    if (route === '/song/url')
      return { code: 200, data: [{ id: params.id, url: 'https://audio.example/fixture' }] };
    if (route === '/scrobble/v1') return { code: 200, data: 'scrobble_v1 上报成功' };
    assert.fail('不允许额外平台操作');
  };
  return {
    calls,
    events,
    run: (overrides = {}) =>
      runQueue({
        api,
        target: { songIds: [123, 456] },
        account: { id: 'account6', userId: 606, cookie: 'private-fixture' },
        signal: new AbortController().signal,
        playMedia: async () => {
          events.push('media');
          return { completed: true, seconds: 17.25 };
        },
        ...options,
        ...overrides,
      }),
  };
}

test('清单执行先核验身份，顺序真实处理媒体后才上报对应时长，不循环或执行签到', async () => {
  const current = playback();
  const result = await current.run();
  assert.equal(result.status, 'completed');
  assert.equal(result.details.played, 2);
  assert.equal(result.details.seconds, 34.5);
  assert.deepEqual(current.events, [
    '/user/account',
    '/song/url',
    'media',
    '/scrobble/v1',
    '/song/url',
    'media',
    '/scrobble/v1',
  ]);
  assert.deepEqual(
    current.calls
      .filter(([route]) => route === '/scrobble/v1')
      .map(([, body]) => [body.id, body.time, body.source]),
    [
      [123, 17.25, 'list'],
      [456, 17.25, 'list'],
    ],
  );
});

test('媒体未完整完成或取消时不提交播放记录，不以下载成功冒充完成', async () => {
  const current = playback();
  const result = await current.run({ playMedia: async () => ({ completed: false, seconds: 2 }) });
  assert.equal(result.status, 'pending');
  assert.equal(
    current.calls.some(([route]) => route === '/scrobble/v1'),
    false,
  );
  const controller = new AbortController();
  await assert.rejects(
    current.run({
      signal: controller.signal,
      playMedia: async () => {
        controller.abort();
        return { completed: true, seconds: 9 };
      },
    }),
  );
  assert.equal(
    current.calls.some(([route]) => route === '/scrobble/v1'),
    false,
  );
});

test('清单上报必须明确确认 PLV 和 PLD，仅有 200 或互相矛盾的回执立即停止', async () => {
  for (const receipt of [
    { code: 200 },
    { code: 200, data: true },
    { code: 200, data: 'scrobble_v1 上报成功', message: 'PLD error' },
  ]) {
    let streams = 0;
    await assert.rejects(
      playback().run({
        api: async (route) => {
          if (route === '/user/account') return { code: 200, profile: { userId: 606 } };
          if (route === '/song/url') {
            streams++;
            return { code: 200, data: [{ id: 123, url: 'https://audio.example/fixture' }] };
          }
          assert.equal(route, '/scrobble/v1');
          return receipt;
        },
      }),
      /PLV\/PLD/,
    );
    assert.equal(streams, 1);
  }
});

for (const response of [
  { code: 301 },
  { code: -460 },
  { code: 429 },
  { code: 200, profile: { userId: 707 } },
])
  test('清单身份响应异常时不取流或上报：' + JSON.stringify(response), async () => {
    const calls = [];
    await assert.rejects(
      playback().run({
        api: async (route) => {
          calls.push(route);
          return response;
        },
      }),
    );
    assert.deepEqual(calls, ['/user/account']);
  });

for (const [position, media] of [
  null,
  { id: 123, url: 'https://audio.example', freeTrialInfo: {} },
  { id: 123, url: 'file:///private' },
  { id: 123, url: 'https://user:password@audio.example' },
  { id: 456, url: 'https://audio.example' },
].entries())
  test('缺失、错曲、试听或非法媒体地址拒绝处理：用例 ' + position, async () => {
    await assert.rejects(
      playback().run({
        api: async (route) =>
          route === '/user/account'
            ? { code: 200, profile: { userId: 606 } }
            : { code: 200, data: [media] },
        playMedia: async () => assert.fail('不得调用媒体'),
      }),
    );
  });

test('清单只接受有界、不重复的整数歌曲 ID，参数不能携带任意媒体地址', () => {
  for (const value of [
    undefined,
    {},
    { songIds: [] },
    { songIds: [1, 1] },
    { songIds: ['1'] },
    { songIds: [0] },
    { songIds: [1], url: 'https://private' },
    { songIds: Array.from({ length: 501 }, (_, index) => index + 1) },
  ])
    assert.throws(() => queueTarget(value));
  assert.deepEqual(queueTarget({ songIds: [123, 456] }), { songIds: [123, 456] });
});

test('手动按各听众清单版本捕获快照，拒绝旧页面、空清单和客户端指定曲目；计划持久化不受后来编辑影响', async (context) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-controller-'));
  let clock = new Date('2026-12-06T00:00:00Z');
  const now = () => clock;
  let store = createStore(stateDir, now);
  let controller;
  context.after(async () => {
    await controller?.close();
    store.close();
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const entries = [1, 6].map((number) => ({
    id: 'account' + number,
    userId: number,
    cookie: 'fixture',
  }));
  const accounts = { get: () => entries };
  const seen = [];
  const run = async ({ selected, target, mode }) => {
    seen.push({ slot: selected[0].slot, target, mode });
    return runtime.result('pending', 'started');
  };
  const create = () =>
    createController({
      store,
      stateDir,
      accounts,
      now,
      run,
      lock: () => () => {},
      supportsPlayback: true,
    });
  const song = (id) => ({ id, name: 'fixture', artists: [], album: '' });
  store.saveListeningLists([
    { owner: 1, revision: 0, songs: [song(123)] },
    { owner: 6, revision: 0, songs: [song(456)] },
  ]);
  controller = create();
  const input = {
    profile: 'queue',
    mode: 'run',
    accountIds: ['account1', 'account6'],
    pair: [],
    listRevisions: { account1: 1, account6: 1 },
  };
  assert.throws(
    () => controller.start({ ...input, listRevisions: { account1: 0, account6: 1 } }),
    /清单已变化/,
  );
  assert.throws(() => controller.start({ ...input, target: { songIds: [999] } }), /不接受直接传入/);
  assert.equal(store.recent().length, 0);
  controller.start(input);
  await controller.wait();
  assert.deepEqual(
    seen.map((entry) => [entry.slot, entry.target.songIds]),
    [
      ['account1', [123]],
      ['account6', [456]],
    ],
  );
  controller.configure({
    enabled: true,
    profile: 'queue',
    time: '08:01',
    accountId: 'account6',
    pair: [],
  });
  controller.configure({
    enabled: true,
    profile: 'basic',
    time: '08:01',
    accountId: 'account6',
    pair: [],
  });
  controller.configure({
    enabled: true,
    profile: 'musician',
    time: '08:01',
    accountId: 'account6',
    pair: [],
  });
  store.saveListeningLists([{ owner: 6, revision: 1, songs: [song(789)] }]);
  await controller.close();
  store.close();
  store = createStore(stateDir, now);
  controller = create();
  clock = new Date('2026-12-06T00:02:00Z');
  controller.tick();
  await controller.wait();
  controller.tick();
  await controller.wait();
  controller.tick();
  await controller.wait();
  assert.equal(store.recent().filter((entry) => entry.source === 'scheduled').length, 3);
  assert.deepEqual(seen.filter((entry) => entry.target).at(-1).target, { songIds: [456] });
  const count = seen.length;
  controller.tick();
  await controller.wait();
  assert.equal(seen.length, count);
  store.saveListeningLists([{ owner: 6, revision: 2, songs: [] }]);
  assert.throws(
    () =>
      controller.configure({
        enabled: true,
        profile: 'queue',
        time: '08:05',
        accountId: 'account6',
        pair: [],
      }),
    /清单为空/,
  );
});

test('面板清单只读仅核验所选账号，执行仅启动明确的清单 worker，不串其他听众', async (context) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-runner-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const selected = resolveRoles([{ id: 'account6', userId: 606, cookie: 'fixture' }], {
    accountId: 'account6',
    profile: 'queue',
    pair: [],
  });
  const launched = [];
  const options = {
    selected,
    profile: 'queue',
    stateDir,
    accounts: { file: 'private' },
    signal: new AbortController().signal,
    target: { songIds: [123] },
    onProgress() {},
    api: async (route) => {
      assert.equal(route, '/user/account');
      return { code: 200, profile: { userId: 606 } };
    },
    workers: {
      workerStatus: () => [],
      launchPlayback: async (mode, details) => {
        launched.push([mode, details.slots, details.target]);
        return runtime.result('pending', 'started');
      },
    },
  };
  const read = await execute({ ...options, mode: 'check' });
  assert.equal(read.status, 'completed');
  assert.equal(launched.length, 0);
  await execute({ ...options, mode: 'run' });
  assert.deepEqual(launched, [['queue', ['account6'], { songIds: [123] }]]);
});
