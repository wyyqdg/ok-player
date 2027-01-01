'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { EventEmitter } = require('node:events');
const runtime = require('../lib/task-runtime');
const { writeWorkerState } = require('../lib/playback-state');

test('后台播放退出后仍显示本实例的脱敏停止原因，重新启动不沿用旧状态', async (context) => {
  const current = fixture(context);
  const record = current.install('a3', ['account6']);
  writeWorkerState(current.stateDir, record.id, record.instance, {
    phase: 'blocked',
    reason: 'verification',
  });
  let status = current.launcher
    .workerStatus(current.stateDir)
    .find((entry) => entry.id === record.id);
  assert.equal(status.running, true);
  assert.match(status.state.message, /安全验证/);
  current.proc.delete(record.pid);
  status = current.launcher.workerStatus(current.stateDir).find((entry) => entry.id === record.id);
  assert.equal(status.running, false);
  assert.match(status.state.message, /安全验证/);
  assert.equal(status.instance, undefined);
  await current.launch('private-fm', ['account6']);
  status = current.launcher.workerStatus(current.stateDir).find((entry) => entry.id === record.id);
  assert.equal(status.running, true);
  assert.equal(status.state.phase, 'starting');
  assert.equal(status.state.message.includes('安全验证'), false);
});

test('清单进程有独立 ID、快照和实例，同账号不能同时被其他播放占用', async (context) => {
  const current = fixture(context);
  const result = await current.launch('queue', ['account6'], { songIds: [123, 456] });
  assert.equal(result.details.id, 'queue-account6');
  assert.deepEqual(JSON.parse(current.spawned[0].options.env.PROJECT_PLAYBACK_TARGET), {
    songIds: [123, 456],
  });
  await assert.rejects(current.launch('private-fm', ['account6']), /其他播放任务/);
  await current.launch('private-fm', ['account1']);
  const status = current.launcher
    .workerStatus(current.stateDir)
    .find((entry) => entry.id === 'queue-account6');
  assert.equal(status.kind, 'queue');
  writeWorkerState(current.stateDir, status.id, status.instance, { phase: 'completed' });
  const record = runtime.readJson(path.join(current.stateDir, status.id + '-worker.json'));
  current.proc.delete(record.pid);
  assert.equal(
    current.launcher.workerStatus(current.stateDir).find((entry) => entry.id === status.id).state
      .phase,
    'completed',
  );
});

function fixture(context) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-worker-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const proc = new Map();
  const spawned = [];
  const killed = [];
  const readFile = fs.readFileSync;
  context.mock.method(fs, 'readFileSync', (file, ...args) => {
    const match = typeof file === 'string' && /^\/proc\/(\d+)\/(cmdline|stat)$/.exec(file);
    if (!match) return readFile.call(fs, file, ...args);
    const record = proc.get(Number(match[1]));
    if (!record) throw Object.assign(new Error('Absent fixture process'), { code: 'ENOENT' });
    if (match[2] === 'cmdline') return record.args.join('\0') + '\0';
    const fields = new Array(20).fill('0');
    fields[19] = record.birth;
    return match[1] + ' (fixture process) ' + fields.join(' ');
  });
  context.mock.method(process, 'kill', (pid, signal) => {
    assert.equal(signal, 'SIGTERM');
    killed.push(pid);
    proc.delete(pid);
    return true;
  });
  context.mock.method(childProcess, 'spawn', (command, args, options) => {
    assert.equal(command, process.execPath);
    const child = new EventEmitter();
    child.pid = 800000 + spawned.length;
    child.kill = (signal) => process.kill(child.pid, signal);
    child.unref = () => {};
    proc.set(child.pid, { args: [command, ...args], birth: String(child.pid) });
    spawned.push({ args, options, child });
    process.nextTick(() => child.emit('spawn'));
    return child;
  });
  delete require.cache[require.resolve('../lib/playback-launcher')];
  const launcher = require('../lib/playback-launcher');
  const install = (kind, slots, extra = {}) => {
    const id = extra.id ?? launcher.workerId(kind, slots);
    const pid = 900000 + proc.size;
    const record = {
      pid,
      kind,
      id,
      slots,
      birth: String(pid),
      instance: id,
      ...(kind === 'together' ? { target: { artistId: 123 } } : {}),
      ...extra,
    };
    proc.set(pid, {
      args: [
        process.execPath,
        path.resolve(__dirname, '../lib/playback-worker.js'),
        kind,
        ...(extra.legacy ? [] : [id]),
      ],
      birth: String(pid),
    });
    runtime.writeJson(path.join(stateDir, id + '-worker.json'), record);
    return record;
  };
  const launch = (mode, slots, target) =>
    launcher.launchPlayback(mode, {
      stateDir,
      slots,
      target,
      signal: new AbortController().signal,
      ledgerDir: path.join(stateDir, 'profiles', slots?.join('-') ?? 'absent'),
    });
  return { stateDir, launcher, proc, spawned, killed, install, launch };
}

test('多个独立账号及不同搭档可同时存在，进程记录、日志和目标各自独立', async (context) => {
  const current = fixture(context);
  const first = await current.launch('private-fm', ['account1']);
  const second = await current.launch('random', ['account6']);
  const pair = await current.launch('together', ['account4', 'account5'], { artistId: 123 });
  assert.equal(first.details.id, 'solo-account1');
  assert.equal(second.details.id, 'solo-account6');
  assert.equal(pair.details.id, 'together-account4-account5');
  const workers = current.launcher.workerStatus(current.stateDir);
  assert.equal(workers.filter((entry) => entry.running).length, 3);
  assert.equal(workers.find((entry) => entry.id === 'solo-account6').target, undefined);
  assert.deepEqual(workers.find((entry) => entry.id === 'together-account4-account5').target, {
    artistId: 123,
  });
  assert.equal(workers.filter((entry) => !entry.running).length, 2);
  assert.equal(
    new Set(current.spawned.map((entry) => entry.options.env.PROJECT_WORKER_ID)).size,
    3,
  );
  assert.equal(
    new Set(current.spawned.map((entry) => entry.options.env.PROJECT_PLAYBACK_DIR)).size,
    3,
  );
  assert.equal(current.spawned[1].options.env.PROJECT_PLAYBACK_TARGET, undefined);
  assert.deepEqual(JSON.parse(current.spawned[2].options.env.PROJECT_PLAYBACK_TARGET), {
    artistId: 123,
  });
});

test('同组合只复用原实例，禁止曲目变化、搭档反转和跨模式抢占', async (context) => {
  const current = fixture(context);
  await current.launch('together', ['account4', 'account5'], { artistId: 123 });
  await current.launch('together', ['account4', 'account5'], { artistId: 123 });
  assert.equal(current.spawned.length, 1);
  await assert.rejects(
    current.launch('together', ['account4', 'account5'], { artistId: 456 }),
    /曲目/,
  );
  await assert.rejects(
    current.launch('together', ['account5', 'account4'], { artistId: 123 }),
    /其他播放任务/,
  );
  await assert.rejects(current.launch('private-fm', ['account4']), /其他播放任务/);
  assert.equal(current.killed.length, 0);
});

test('同进程的并发启动也不能绕过账号占用检查，空闲账号可继续启动', async (context) => {
  const current = fixture(context);
  const pending = current.launch('private-fm', ['account6']);
  await assert.rejects(
    current.launch('together', ['account6', 'account1'], { artistId: 123 }),
    /正在启动|其他播放任务/,
  );
  await pending;
  await current.launch('private-fm', ['account1']);
  assert.equal(current.spawned.length, 2);
});

test('旧无 slots 的进程仍按旧身份占用，不能升级绕过或默认启动新进程', async (context) => {
  const current = fixture(context);
  const record = current.install('a3', ['account3'], { id: 'a3', legacy: true, slots: undefined });
  const active = current.launcher.workerStatus(current.stateDir).find((entry) => entry.id === 'a3');
  assert.deepEqual(active.slots, ['account3']);
  await assert.rejects(current.launch('private-fm', ['account3']), /其他播放任务/);
  await assert.rejects(current.launch('private-fm'), /组合/);
  assert.equal(current.launcher.stopWorker(current.stateDir, 'a3', 'stale'), false);
  assert.equal(current.launcher.stopWorker(current.stateDir, 'a3', record.instance), true);
  assert.deepEqual(current.killed, [record.pid]);
});

test('停止明确进程且核验实例，旧 kind 在多实例时拒绝歧义，不影响其他账号', async (context) => {
  const current = fixture(context);
  const first = current.install('a3', ['account1']);
  const second = current.install('a3', ['account6']);
  assert.throws(() => current.launcher.stopWorker(current.stateDir, 'a3'), /多个/);
  assert.equal(current.launcher.stopWorker(current.stateDir, first.id, 'stale'), false);
  await current.launcher.retireWorker(
    current.stateDir,
    first.id,
    first.instance,
    new AbortController().signal,
  );
  assert.deepEqual(current.killed, [first.pid]);
  assert.equal(
    current.launcher.workerStatus(current.stateDir).find((entry) => entry.id === second.id).running,
    true,
  );
});

test('拒绝越界账号、目录穿越及不完整目标，伪造记录或 PID 复用不能被停止', async (context) => {
  const current = fixture(context);
  for (const slots of [undefined, [], ['account0'], ['../../outside'], ['account1', 'account1']])
    await assert.rejects(current.launch('private-fm', slots), /组合/);
  for (const target of [
    undefined,
    {},
    { artistId: 0 },
    { artistId: 123, arbitrary: true },
    { songIds: [123] },
  ])
    await assert.rejects(current.launch('together', ['account1', 'account2'], target));
  const record = current.install('a3', ['account6']);
  current.proc.get(record.pid).birth = '987654321';
  assert.equal(current.launcher.stopWorker(current.stateDir, record.id), false);
  assert.equal(current.launcher.stopWorker(current.stateDir, '../solo-account6'), false);
  current.proc.get(record.pid).birth = record.birth;
  current.proc.get(record.pid).args[3] = 'solo-account1';
  assert.equal(current.launcher.stopWorker(current.stateDir, record.id), false);
  assert.deepEqual(current.killed, []);
  assert.equal(current.spawned.length, 0);
});
