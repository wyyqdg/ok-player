'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execute } = require('../lib/panel/runner');
const { resolveRoles, selection } = require('../lib/panel/selection');
const { createAccounts } = require('../lib/panel/bindings');
const { retireWorker, workerStatus, stopWorker } = require('../lib/playback-launcher');

test('进程换号仅向已确认实例发送一次停止请求，并等待退出；旧页面不能误停新播放', async (context) => {
  const { stateDir } = scenario(context);
  const file = path.join(stateDir, 'a3-worker.json');
  const record = {
    pid: 1234567,
    birth: '7654321',
    kind: 'a3',
    slots: ['account6'],
    instance: 'active',
  };
  fs.writeFileSync(file, JSON.stringify(record));
  const read = fs.readFileSync;
  const signals = [];
  let waitChecks = 0;
  context.mock.method(process, 'kill', (pid, signal) => {
    signals.push([pid, signal]);
    return true;
  });
  context.mock.method(fs, 'readFileSync', (name, ...args) => {
    if (name === '/proc/' + record.pid + '/cmdline') {
      if (signals.length && ++waitChecks >= 2)
        throw Object.assign(new Error('exited'), { code: 'ENOENT' });
      return [process.execPath, require.resolve('../lib/playback-worker'), 'a3', ''].join(
        String.fromCharCode(0),
      );
    }
    if (name === '/proc/' + record.pid + '/stat')
      return '1234567 (node) ' + [...Array(19).fill('0'), record.birth].join(' ');
    return read(name, ...args);
  });
  const { signal } = new AbortController();
  assert.equal(workerStatus(stateDir).find((worker) => worker.kind === 'a3').instance, 'active');
  assert.equal(stopWorker(stateDir, 'a3', 'stale'), false);
  await assert.rejects(retireWorker(stateDir, 'a3', 'stale', signal), /变化/);
  assert.deepEqual(signals, []);
  await retireWorker(stateDir, 'a3', 'active', signal);
  assert.deepEqual(signals, [[record.pid, 'SIGTERM']]);
  assert.equal(waitChecks, 2);
});

function scenario(context) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-switch-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const entries = Array.from({ length: 6 }, (_, index) => ({
    id: 'account' + (index + 1),
    userId: index + 1,
    cookie: 'fixture-' + (index + 1),
  }));
  const abort = new AbortController();
  const actions = [];
  const active = [
    {
      kind: 'together',
      running: true,
      slots: ['account1', 'account2'],
      instance: 'room',
      target: { artistId: 606 },
    },
    { kind: 'a3', running: true, slots: ['account3'], instance: 'music' },
  ];
  const workers = {
    workerStatus: () => active,
    async retireWorker(directory, kind, instance, signal) {
      assert.equal(directory, stateDir);
      assert.equal(signal, abort.signal);
      const worker = active.find((item) => item.kind === kind);
      assert.equal(worker.instance, instance);
      actions.push(['stop', instance]);
      worker.running = false;
    },
    async launchPlayback(stage, { slots, ledgerDir }) {
      actions.push(['start', stage, slots, path.relative(stateDir, ledgerDir)]);
      return { status: 'pending', message: '已启动' };
    },
  };
  const api = async (route, { cookie }) => {
    assert.equal(route, '/user/account');
    const userId = entries.find((entry) => entry.cookie === cookie).userId;
    actions.push(['verify', userId]);
    return { code: 200, profile: { userId } };
  };
  const run = (ids, options = {}) => {
    const profile = ids.length === 1 ? 'solo' : 'together';
    const target = selection(profile, ids[0], profile === 'solo' ? [] : ids);
    return execute({
      mode: 'run',
      profile,
      stateDir,
      accounts: { file: 'unused' },
      selected: resolveRoles(entries, { profile, ...target }),
      signal: abort.signal,
      onProgress: () => {},
      workers,
      api,
      ...(profile === 'together' ? { target: { artistId: 606 } } : {}),
      ...options,
    });
  };
  return { run, workers, api, abort, entries, actions, active, stateDir };
}

test('手动切换独立播放先核验再退出，保留一起听且按真实身份分离账本', async (context) => {
  const data = scenario(context);
  await data.run(['account6'], { replaceWorker: 'music' });
  assert.deepEqual(data.actions, [
    ['verify', 6],
    ['stop', 'music'],
    ['start', 'private-fm', ['account6'], path.join('profiles', '6')],
  ]);
  assert.equal(data.active[0].running, true);
});

test('同一一起听组合换歌手必须确认，新计划可显式换目标且不误停其他账号', async (context) => {
  const data = scenario(context);
  await assert.rejects(
    data.run(['account1', 'account2'], { target: { artistId: 707 } }),
    /确认切换/,
  );
  assert.equal(
    data.actions.some(([action]) => action === 'stop'),
    false,
  );
  data.actions.length = 0;
  await data.run(['account1', 'account2'], { target: { artistId: 707 }, replaceWorker: 'room' });
  assert.deepEqual(
    data.actions.map(([action]) => action),
    ['verify', 'verify', 'stop', 'start'],
  );
  assert.equal(data.active[1].running, true);
});

test('房主与成员可反转，空闲 A4/A5 计划并行且不影响已有播放', async (context) => {
  for (const [pair, options] of [
    [['account2', 'account1'], { replaceWorker: 'room' }],
    [['account4', 'account5'], { autoSwitch: true }],
  ]) {
    const data = scenario(context);
    await data.run(pair, options);
    assert.deepEqual(data.actions.slice(2), [
      ...(options.replaceWorker ? [['stop', 'room']] : []),
      ['start', 'together', pair, path.join('rooms', pair.map((slot) => slot.slice(7)).join('-'))],
    ]);
    assert.equal(data.active[1].running, true);
  }
});

test('未经确认、核验失败、旧进程标识及跨模式占用均不能抢占播放', async (context) => {
  const data = scenario(context);
  await assert.rejects(data.run(['account2', 'account1']), /停止/);
  await assert.rejects(data.run(['account4'], { replaceWorker: 'stale' }), /变化/);
  await assert.rejects(
    data.run(['account4'], {
      replaceWorker: 'music',
      api: async () => ({ code: 200, profile: { userId: 2 } }),
    }),
    /不一致/,
  );
  await assert.rejects(data.run(['account1'], { autoSwitch: true }), /另一种/);
  await assert.rejects(data.run(['account3', 'account4'], { autoSwitch: true }), /另一种/);
  assert.ok(data.actions.every(([action]) => action === 'verify'));
});

test('换号期间停止任务或旧进程未退出，均不启动新进程', async (context) => {
  const data = scenario(context);
  data.workers.retireWorker = async () => {};
  await assert.rejects(data.run(['account2', 'account1'], { autoSwitch: true }), /停止/);
  data.workers.retireWorker = async () => {
    data.active[0].running = false;
    data.abort.abort();
  };
  await assert.rejects(data.run(['account2', 'account1'], { autoSwitch: true }), {
    name: 'AbortError',
  });
  assert.ok(data.actions.every(([action]) => action === 'verify'));
});

test('独立播放期间可添加空闲账号，但不能修改或解绑使用中的账号', async (context) => {
  const data = scenario(context);
  fs.writeFileSync(
    path.join(data.stateDir, 'accounts.json'),
    JSON.stringify({ accounts: data.entries.slice(0, 3) }),
  );
  const accounts = createAccounts({
    stateDir: data.stateDir,
    now: () => new Date(),
    api: async () => ({ code: 200, profile: { userId: 4 } }),
    canEdit: (id) => id === 'account4',
  });
  await accounts.importSession('account4', 'owner', {
    userId: '4',
    cookie: 'MUSIC_U=fixture-4',
    ownAccount: true,
  });
  assert.equal(accounts.get().length, 4);
  assert.throws(() => accounts.remove('account3'), { status: 409 });
  assert.throws(() => accounts.rename('account3', '忙碌'), { status: 409 });
  accounts.rename('account4', '通勤');
  assert.equal(accounts.get().find((entry) => entry.id === 'account4').remark, '通勤');
});
