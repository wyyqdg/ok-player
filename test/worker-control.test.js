'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/task-runtime');
const leases = require('../lib/playback-lease');
const { supervise } = require('../lib/playback-worker');
const { writeWorkerState, readWorkerState } = require('../lib/playback-state');
const { setImmediate: nextTurn } = require('node:timers/promises');

test('随机播放预算写入失败立即终止 supervisor，不重新播放或上报', async (context) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-budget-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const budget = path.join(stateDir, 'a3-daily-count.json');
  const date = runtime.getCnDate();
  fs.writeFileSync(budget, JSON.stringify({ date, count: 199 }));
  const write = runtime.writeJson;
  context.mock.method(runtime, 'writeJson', (file, value) => {
    if (file === budget) throw new runtime.StateError('fixture disk failure');
    return write(file, value);
  });
  const readDirectory = fs.readdirSync;
  context.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readDirectory(directory, ...args),
  );
  let releases = 0;
  context.mock.method(leases, 'acquirePlayback', () => () => {
    releases++;
  });
  context.mock.method(runtime, 'loadAccounts', () => [
    { id: 'account6', userId: 606, cookie: 'fixture' },
  ]);
  context.mock.method(require('../lib/media-playback'), 'playMedia', async () => ({
    seconds: 12,
    completed: true,
  }));
  const calls = [];
  context.mock.method(runtime, 'createApi', () => async (route) => {
    calls.push(route);
    if (route === '/user/account') return { code: 200, profile: { userId: 606 } };
    if (route === '/yunbei/tasks')
      return {
        code: 200,
        data: [{ actionType: 618, taskPointDetail: [{ progressRate: 1800, sumTarget: 1800 }] }],
      };
    if (route === '/radio/fm/personal') return { code: 200, data: [{ id: 123 }] };
    if (route === '/song/url')
      return { code: 200, data: [{ id: 123, url: 'https://audio.example/fixture' }] };
    assert.equal(route, '/scrobble/v1');
    return { code: 200, data: 'scrobble_v1 上报成功' };
  });
  const states = [];
  const outcome = await supervise('a3', {
    slots: ['account6'],
    stateDir,
    signal: AbortSignal.timeout(2000),
    onState: (state) => states.push(state),
    log() {},
  });
  assert.equal(outcome.status, 'pending');
  assert.deepEqual(states.at(-1), { phase: 'blocked', reason: 'state' });
  assert.equal(
    states.some((state) => state.phase === 'retrying'),
    false,
  );
  assert.equal(calls.filter((route) => route === '/scrobble/v1').length, 1);
  assert.equal(calls.filter((route) => route === '/radio/fm/personal').length, 1);
  assert.equal(JSON.parse(fs.readFileSync(budget)).count, 199);
  assert.equal(fs.existsSync(path.join(stateDir, 'a3-playback.lock')), false);
  assert.equal(releases, 1);
});

for (const scenario of ['manual', 'timeout', 'verification', 'limited', 'login']) {
  test('一起听实际 worker 传输生命周期：' + scenario, async (context) => {
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-room-'));
    context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
    const controller = new AbortController();
    const deadline = new AbortController();
    const timeout = AbortSignal.timeout;
    const deadlines = [];
    context.mock.method(AbortSignal, 'timeout', (ms) => {
      if (controller.signal.aborted) {
        deadlines.push(ms);
        return deadline.signal;
      }
      return timeout(ms);
    });
    context.mock.method(leases, 'acquirePlayback', () => () => {});
    context.mock.method(runtime, 'loadAccounts', () => [
      { id: 'account4', userId: 404, cookie: 'host-fixture' },
      { id: 'account6', userId: 606, cookie: 'member-fixture' },
    ]);
    context.mock.method(require('../lib/media-playback'), 'playMedia', async () => {
      void nextTurn().then(() => controller.abort());
      return new Promise(() => {});
    });
    const createApi = runtime.createApi;
    const transports = [];
    const requests = [];
    let created = false;
    context.mock.method(runtime, 'createApi', (options) => {
      transports.push(options);
      return createApi({
        ...options,
        baseUrl: 'https://fixture.invalid',
        fetchImpl: async (url, request) => {
          request.signal.throwIfAborted();
          const route = new URL(url).pathname;
          const params = JSON.parse(request.body);
          requests.push(route);
          let body = { code: 200 };
          if (route === '/user/account')
            body.profile = { userId: params.cookie === 'host-fixture' ? 404 : 606 };
          else if (route === '/artist/songs') body.songs = [{ id: 123 }];
          else if (route === '/listentogether/status')
            body.data = {
              roomInfo: created
                ? { roomId: 'fixture-room', roomUsers: [{ userId: 404 }, { userId: 606 }] }
                : null,
            };
          else if (route === '/listentogether/room/create') {
            created = true;
            body.data = { roomInfo: { roomId: 'fixture-room' } };
          } else if (route === '/listentogether/room/check') body.data = { status: 'NORMAL' };
          else if (route === '/song/url') {
            const code = { verification: -460, limited: 429, login: 301 }[scenario];
            body = code
              ? { code }
              : { code: 200, data: [{ id: 123, url: 'https://audio.example/fixture' }] };
          } else if (route === '/listentogether/end') {
            assert.equal(controller.signal.aborted, true);
            assert.equal(request.signal.aborted, false);
            assert.equal(params.roomId, 'fixture-room');
            assert.equal(params.cookie, 'host-fixture');
            if (scenario === 'timeout') {
              void nextTurn().then(() => deadline.abort());
              return new Promise((resolve, reject) =>
                request.signal.addEventListener('abort', () => reject(request.signal.reason), {
                  once: true,
                }),
              );
            }
          }
          return Response.json(body);
        },
      });
    });
    const states = [];
    await supervise('together', {
      slots: ['account4', 'account6'],
      target: { artistId: 707 },
      stateDir,
      signal: controller.signal,
      onState: (state) => states.push(state),
      log() {},
    });
    const manual = ['manual', 'timeout'].includes(scenario);
    assert.equal(transports.length, manual ? 2 : 1);
    assert.equal(
      requests.filter((route) => route === '/listentogether/end').length,
      manual ? 1 : 0,
    );
    assert.equal(
      requests.some((route) => route === '/scrobble/v1'),
      false,
    );
    if (manual) {
      assert.equal(transports[0].signal.aborted, true);
      assert.notEqual(transports[1].signal, transports[0].signal);
      assert.equal(transports[1].timeoutMs, 15000);
      assert.ok(deadlines.length >= 1);
      assert.ok(deadlines.every((ms) => ms === 15000));
      const state = runtime.readJson(path.join(stateDir, 'listen-status.json'));
      assert.equal(state.running, false);
      if (scenario === 'timeout') assert.match(state.lastError, /房间关闭失败/);
    } else {
      assert.deepEqual(states.at(-1), { phase: 'blocked', reason: scenario });
    }
  });
}

test('清单 supervisor 只处理一轮，完成后释放租约并保留完成状态，不重新打开清单', async (context) => {
  const media = require('../lib/media-playback');
  let releases = 0;
  context.mock.method(leases, 'acquirePlayback', () => () => {
    releases++;
  });
  context.mock.method(runtime, 'loadAccounts', () => [
    { id: 'account6', userId: 606, cookie: 'fixture' },
  ]);
  context.mock.method(media, 'playMedia', async () => ({ completed: true, seconds: 12 }));
  const calls = [];
  context.mock.method(runtime, 'createApi', () => async (route) => {
    calls.push(route);
    if (route === '/user/account') return { code: 200, profile: { userId: 606 } };
    if (route === '/song/url')
      return { code: 200, data: [{ id: 123, url: 'https://audio.example/fixture' }] };
    assert.equal(route, '/scrobble/v1');
    return { code: 200, data: 'scrobble_v1 上报成功' };
  });
  const states = [];
  const outcome = await supervise('queue', {
    slots: ['account6'],
    target: { songIds: [123] },
    stateDir: 'unused',
    signal: AbortSignal.timeout(1000),
    onState: (state) => states.push(state),
    log() {},
  });
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(calls, ['/user/account', '/user/account', '/song/url', '/scrobble/v1']);
  assert.equal(releases, 1);
  assert.deepEqual(states.at(-1), { phase: 'completed' });
});

for (const route of ['/user/account', '/yunbei/tasks']) {
  for (const [code, reason] of [
    [-460, 'verification'],
    [301, 'login'],
    [401, 'login'],
  ]) {
    for (const nested of [false, true]) {
      test(`工作进程在 ${route} 收到 ${nested ? '嵌套' : '直接'} ${code} 后停止并显示原因`, async (context) => {
        let released = 0;
        context.mock.method(leases, 'acquirePlayback', () => () => {
          released++;
        });
        const readDirectory = fs.readdirSync;
        context.mock.method(fs, 'readdirSync', (directory, ...args) =>
          directory === '/proc' ? [] : readDirectory(directory, ...args),
        );
        context.mock.method(runtime, 'loadAccounts', () => [
          { id: 'account6', userId: 606, cookie: 'PRIVATE_SESSION' },
        ]);
        const calls = [];
        const logs = [];
        const states = [];
        context.mock.method(runtime, 'createApi', () => async (endpoint) => {
          calls.push(endpoint);
          if (endpoint === route) return nested ? { code: 200, data: { code } } : { code };
          assert.equal(endpoint, '/user/account');
          return { code: 200, profile: { userId: 606 } };
        });
        const result = await supervise('a3', {
          signal: AbortSignal.timeout(1000),
          slots: ['account6'],
          stateDir: 'unused',
          log: (message) => logs.push(message),
          onState: (state) => states.push(state),
        });
        assert.equal(result.status, 'pending');
        assert.deepEqual(states.at(-1), { phase: 'blocked', reason });
        assert.equal(calls.length, route === '/user/account' ? 1 : 2);
        assert.equal(released, route === '/user/account' ? 0 : 1);
        assert.equal(
          logs.some(
            (message) => message.includes('后重新预检') || message.includes('PRIVATE_SESSION'),
          ),
          false,
        );
      });
    }
  }
}

for (const route of ['/song/url', '/scrobble/v1']) {
  for (const [code, reason] of [
    [-460, 'verification'],
    [301, 'login'],
    [429, 'limited'],
  ]) {
    test('清单在 ' + route + ' 收到 ' + code + ' 立即停止，不取下一首或重试', async (context) => {
      context.mock.method(leases, 'acquirePlayback', () => () => {});
      context.mock.method(runtime, 'loadAccounts', () => [
        { id: 'account6', userId: 606, cookie: 'fixture' },
      ]);
      context.mock.method(require('../lib/media-playback'), 'playMedia', async () => ({
        completed: true,
        seconds: 10,
      }));
      const calls = [];
      context.mock.method(runtime, 'createApi', () => async (endpoint) => {
        calls.push(endpoint);
        if (endpoint === route) return { code: 200, data: { code } };
        if (endpoint === '/user/account') return { code: 200, profile: { userId: 606 } };
        assert.equal(endpoint, '/song/url');
        return { code: 200, data: [{ id: 123, url: 'https://audio.example/fixture' }] };
      });
      const states = [];
      await supervise('queue', {
        slots: ['account6'],
        target: { songIds: [123, 456] },
        stateDir: 'unused',
        signal: AbortSignal.timeout(1000),
        log() {},
        onState: (state) => states.push(state),
      });
      assert.deepEqual(states.at(-1), { phase: 'blocked', reason });
      assert.equal(calls.filter((endpoint) => endpoint === route).length, 1);
      assert.equal(calls.at(-1), route);
    });
  }
}

test('播放状态写入失败时不继续请求，错号核验也不重试', async (context) => {
  let requests = 0;
  context.mock.method(runtime, 'loadAccounts', () => [
    { id: 'account6', userId: 606, cookie: 'private' },
  ]);
  context.mock.method(runtime, 'createApi', () => async () => {
    requests++;
    return { code: 200, profile: { userId: 707 } };
  });
  const stopped = await supervise('a3', {
    signal: AbortSignal.timeout(1000),
    slots: ['account6'],
    stateDir: 'unused',
    log() {},
    onState() {
      throw new Error('PRIVATE_DISK_FAILURE');
    },
  });
  assert.equal(requests, 0);
  assert.match(stopped.message, /无法保存/);
  const states = [];
  await supervise('a3', {
    signal: AbortSignal.timeout(1000),
    slots: ['account6'],
    stateDir: 'unused',
    log() {},
    onState: (state) => states.push(state),
  });
  assert.equal(requests, 1);
  assert.deepEqual(states.at(-1), { phase: 'blocked', reason: 'identity' });
});

test('公开播放状态按实例隔离，仅保存固定说明，不回传原始错误或旧实例内容', (context) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-state-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const record = { id: 'solo-account6', instance: 'first' };
  runtime.writeJson(path.join(stateDir, record.id + '-worker.json'), record);
  assert.equal(
    writeWorkerState(stateDir, record.id, 'stale', { phase: 'blocked', reason: 'login' }),
    false,
  );
  assert.equal(writeWorkerState(stateDir, '../outside', 'first', { phase: 'playing' }), false);
  assert.equal(
    writeWorkerState(stateDir, record.id, 'first', {
      phase: 'blocked',
      reason: 'verification',
      message: 'PRIVATE_RESPONSE',
      cookie: 'PRIVATE_SESSION',
    }),
    true,
  );
  const state = readWorkerState(stateDir, record);
  assert.match(state.message, /安全验证/);
  assert.equal(JSON.stringify(state).includes('PRIVATE_'), false);
  assert.equal(readWorkerState(stateDir, { ...record, instance: 'second' }), undefined);
  runtime.writeJson(path.join(stateDir, record.id + '-worker.json'), {
    ...record,
    instance: 'second',
  });
  assert.equal(writeWorkerState(stateDir, record.id, 'first', { phase: 'stopped' }), false);
  fs.writeFileSync(path.join(stateDir, record.id + '-status.json'), '{corrupt');
  assert.equal(readWorkerState(stateDir, record).phase, 'unavailable');
});
