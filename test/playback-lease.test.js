'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/task-runtime');
const { acquirePlayback, registeredPlayback } = require('../lib/playback-lease');
const { stopAfter } = require('../lib/playback-auto-stop');
const { roomDirectory } = require('../lib/account-state');

function fixture(context) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playback-lease-'));
  const previous = process.env.PROJECT_PLAYBACK_LEASE_ROOT;
  context.after(() => {
    if (previous === undefined) delete process.env.PROJECT_PLAYBACK_LEASE_ROOT;
    else process.env.PROJECT_PLAYBACK_LEASE_ROOT = previous;
    fs.rmSync(stateDir, { recursive: true, force: true });
  });
  const files = new Map();
  const locks = new Map();
  const open = fs.openSync;
  const close = fs.closeSync;
  context.mock.method(fs, 'openSync', (file, ...args) => {
    const descriptor = open(file, ...args);
    files.set(descriptor, file);
    return descriptor;
  });
  context.mock.method(fs, 'closeSync', (descriptor) => {
    if (locks.get(files.get(descriptor)) === descriptor) locks.delete(files.get(descriptor));
    files.delete(descriptor);
    return close(descriptor);
  });
  const options = {
    birth: () => '123',
    lock(descriptor) {
      const file = files.get(descriptor);
      if (locks.has(file)) throw new runtime.TaskError('所选账号正在播放');
      locks.set(file, descriptor);
    },
  };
  return { stateDir, locks, options };
}

test('播放 UID 租约允许空闲账号并存，同身份换槽及跨组合均不能重复占用', (context) => {
  const data = fixture(context);
  const first = acquirePlayback(data.stateDir, [{ userId: 66 }], data.options);
  const second = acquirePlayback(data.stateDir, [{ userId: 11 }], data.options);
  assert.equal(data.locks.size, 2);
  assert.throws(
    () => acquirePlayback(data.stateDir, [{ id: 'account99', userId: 66 }], data.options),
    /正在播放/,
  );
  assert.throws(
    () => acquirePlayback(data.stateDir, [{ userId: 22 }, { userId: 66 }], data.options),
    /正在播放/,
  );
  assert.equal(data.locks.size, 2);
  assert.equal(fs.existsSync(path.join(data.stateDir, 'playback-leases', '22.json')), false);
  second();
  first();
  first();
  assert.equal(data.locks.size, 0);
  assert.equal(
    fs
      .readdirSync(path.join(data.stateDir, 'playback-leases'))
      .filter((file) => file.endsWith('.json')).length,
    0,
  );
});

test('播放租约拒绝无效或重复身份；失败不遗留文件锁，清理不删除其他实例', (context) => {
  const data = fixture(context);
  for (const accounts of [[], [{ userId: true }], [{ userId: 11 }, { userId: 11 }]])
    assert.throws(() => acquirePlayback(data.stateDir, accounts, data.options), /身份/);
  const release = acquirePlayback(data.stateDir, [{ userId: 11 }], data.options);
  const file = path.join(data.stateDir, 'playback-leases', '11.json');
  runtime.writeJson(file, { pid: process.pid, birth: '123', instance: 'new-instance' });
  release();
  assert.equal(data.locks.size, 0);
  assert.equal(runtime.readJson(file).instance, 'new-instance');
});

test('只读进程识别核对租约的 PID 出生时间，不需设置持锁环境变量', (context) => {
  const data = fixture(context);
  delete process.env.PROJECT_PLAYBACK_LEASE_ROOT;
  const file = path.join(data.stateDir, 'playback-leases', '11.json');
  runtime.writeJson(file, { pid: 123456, birth: '456', instance: 'fixture' });
  const read = fs.readFileSync;
  context.mock.method(fs, 'readFileSync', (name, ...args) =>
    name === '/proc/123456/stat'
      ? '123456 (node) ' + [...Array(19).fill('0'), '456'].join(' ')
      : read(name, ...args),
  );
  assert.equal(registeredPlayback(123456, data.stateDir), true);
  runtime.writeJson(file, { pid: 123456, birth: '999', instance: 'fixture' });
  assert.equal(registeredPlayback(123456, data.stateDir), false);
});

test('配对账本按真实身份和房主顺序隔离，只复用归属已确认的旧快照', (context) => {
  const { stateDir } = fixture(context);
  const pair = [{ userId: 66 }, { userId: 11 }];
  assert.equal(roomDirectory(stateDir, pair), path.join(stateDir, 'rooms', '66-11'));
  assert.equal(roomDirectory(stateDir, [...pair].reverse()), path.join(stateDir, 'rooms', '11-66'));
  runtime.writeJson(path.join(stateDir, 'listen-status.json'), { members: [66, 11] });
  assert.equal(roomDirectory(stateDir, pair), stateDir);
  assert.throws(() => roomDirectory(stateDir, [pair[0], pair[0]]), /身份/);
});

test('自动停止只作用于开始时的实例，不影响后来新增、替换播放及其他服务', async (context) => {
  const { stateDir } = fixture(context);
  const calls = [];
  const active = new Map([
    ['solo-account6', 'first'],
    ['together-account1-account2', 'room'],
  ]);
  const results = await stopAfter({
    stateDir,
    minutes: 1,
    now: () => new Date('2026-12-31T00:00:00Z'),
    workers: {
      workerStatus: () => [...active].map(([id, instance]) => ({ id, instance, running: true })),
      stopWorker(directory, id, expected) {
        assert.equal(directory, stateDir);
        calls.push([id, expected]);
        if (active.get(id) !== expected) return false;
        return active.delete(id);
      },
    },
    wait: async (milliseconds) => {
      assert.equal(milliseconds, 60000);
      active.set('solo-account6', 'replacement');
      active.set('solo-account5', 'later');
    },
  });
  assert.deepEqual(calls, [
    ['solo-account6', 'first'],
    ['together-account1-account2', 'room'],
  ]);
  assert.deepEqual(
    results.map((entry) => entry.stopped),
    [false, true],
  );
  assert.deepEqual(
    [...active],
    [
      ['solo-account6', 'replacement'],
      ['solo-account5', 'later'],
    ],
  );
});
