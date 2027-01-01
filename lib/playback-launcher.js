'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const runtime = require('./task-runtime');
const { playbackTarget, queueTarget } = require('./playback-target');
const { readWorkerState, writeWorkerState } = require('./playback-state');

const workerPath = path.join(__dirname, 'playback-worker.js');
const kinds = ['together', 'a3', 'queue'];
const slotPattern = /^account[1-9]\d{0,8}$/;
const pendingLaunches = new Map();

function workerId(kind, slots) {
  if (
    !kinds.includes(kind) ||
    !Array.isArray(slots) ||
    slots.length !== (kind === 'together' ? 2 : 1) ||
    slots.some((slot) => typeof slot !== 'string' || !slotPattern.test(slot)) ||
    new Set(slots).size !== slots.length
  )
    throw new runtime.TaskError('播放账号组合无效');
  return (kind === 'a3' ? 'solo-' : kind === 'queue' ? 'queue-' : 'together-') + slots.join('-');
}

function validId(id) {
  return (
    typeof id === 'string' &&
    (kinds.includes(id) ||
      /^queue-account[1-9]\d{0,8}$/.test(id) ||
      /^solo-account[1-9]\d{0,8}$/.test(id) ||
      /^together-account[1-9]\d{0,8}-account[1-9]\d{0,8}$/.test(id))
  );
}

function targetValue(target, kind) {
  if (kind === 'queue') return queueTarget(target);
  if (target === undefined && kind === 'a3') return undefined;
  if (kind !== 'together')
    throw new runtime.TaskError('私人 FM 使用平台队列，不接受自选歌手或作品');
  return playbackTarget(target, true);
}

function birth(pid) {
  const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

function lookupWorker(stateDir, id) {
  if (!validId(id)) return null;
  const record = runtime.readJson(path.join(stateDir, id + '-worker.json'));
  if (
    !Number.isSafeInteger(record?.pid) ||
    record.pid <= 1 ||
    !kinds.includes(record.kind) ||
    typeof record.birth !== 'string' ||
    !/^\d+$/.test(record.birth) ||
    (record.instance !== undefined &&
      (typeof record.instance !== 'string' || !record.instance || record.instance.length > 64))
  )
    return null;
  const legacy = kinds.includes(id);
  if ((legacy && record.kind !== id) || (!legacy && record.id !== id)) return null;
  let slots;
  try {
    slots =
      record.slots ??
      (legacy ? (id === 'together' ? ['account1', 'account2'] : ['account3']) : undefined);
    if (workerId(record.kind, slots) !== id && !legacy) return null;
    if (!legacy) targetValue(record.target, record.kind);
  } catch {
    return null;
  }
  try {
    const args = fs.readFileSync('/proc/' + record.pid + '/cmdline', 'utf8').split('\0');
    if (
      args[1] !== workerPath ||
      args[2] !== record.kind ||
      (!legacy && args[3] !== id) ||
      birth(record.pid) !== record.birth
    )
      return null;
    return { ...record, id, slots };
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes(error.code)) return null;
    throw new runtime.TaskError('无法核验后台播放进程身份');
  }
}

function records(stateDir) {
  let entries;
  try {
    entries = fs.readdirSync(stateDir);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new runtime.TaskError('无法读取后台播放进程记录');
  }
  return entries
    .filter((name) => name.endsWith('-worker.json'))
    .map((name) => name.slice(0, -'-worker.json'.length))
    .filter(validId)
    .sort()
    .map((id) => lookupWorker(stateDir, id))
    .filter(Boolean);
}

function workerStatus(stateDir) {
  const workers = records(stateDir).map((worker) => ({
    id: worker.id,
    kind: worker.kind,
    running: true,
    slots: worker.slots,
    instance: worker.instance,
    state: readWorkerState(stateDir, worker),
    ...(worker.target ? { target: worker.target } : {}),
  }));
  const activeIds = new Set(workers.map((worker) => worker.id));
  let stopped = [];
  try {
    stopped = fs
      .readdirSync(stateDir)
      .filter((name) => name.endsWith('-worker.json'))
      .map((name) => name.slice(0, -'-worker.json'.length))
      .filter((id) => validId(id) && !kinds.includes(id) && !activeIds.has(id))
      .map((id) => {
        const record = runtime.readJson(path.join(stateDir, id + '-worker.json'));
        if (record?.id !== id || workerId(record.kind, record.slots) !== id) return null;
        const state = readWorkerState(stateDir, record);
        if (!state) return null;
        return {
          id,
          kind: record.kind,
          slots: record.slots,
          running: false,
          state: {
            ...state,
            ...(!['blocked', 'stopped', 'completed', 'unavailable'].includes(state.phase)
              ? { phase: 'stopped', message: '播放进程已退出，请核对服务日志后手动启动' }
              : {}),
          },
        };
      })
      .filter(Boolean)
      .sort((left, right) =>
        (right.state.updatedAt ?? '').localeCompare(left.state.updatedAt ?? ''),
      )
      .slice(0, 12);
  } catch (error) {
    if (error.code !== 'ENOENT') stopped = [];
  }
  workers.push(...stopped);
  for (const kind of ['together', 'a3']) {
    if (!workers.some((worker) => worker.id === kind))
      workers.push({ id: kind, kind, running: false });
  }
  return workers;
}

function assertWorkerSlots(worker, slots) {
  if (worker.running && JSON.stringify(worker.slots) !== JSON.stringify(slots))
    throw new runtime.TaskError('后台播放仍在使用其他账号，请先停止对应进程再更换组合');
}

function resolveWorker(stateDir, id) {
  if (!validId(id)) return null;
  if (!kinds.includes(id)) return lookupWorker(stateDir, id);
  const matches = records(stateDir).filter((worker) => worker.kind === id);
  if (matches.length > 1) throw new runtime.TaskError('存在多个播放进程，请按进程编号明确选择');
  return matches[0] ?? null;
}

function stopWorker(stateDir, id, expected) {
  const record = resolveWorker(stateDir, id);
  if (!record || (expected !== undefined && record.instance !== expected)) return false;
  process.kill(record.pid, 'SIGTERM');
  return true;
}

async function retireWorker(stateDir, id, expected, signal) {
  signal.throwIfAborted();
  const original = resolveWorker(stateDir, id);
  if (
    !expected ||
    !original ||
    original.instance !== expected ||
    !stopWorker(stateDir, original.id, expected)
  )
    throw new runtime.TaskError('播放进程已变化，请刷新后重新确认');
  for (let attempt = 0; attempt < 150; attempt++) {
    await sleep(100, undefined, { signal });
    const worker = lookupWorker(stateDir, original.id);
    if (!worker) return;
    if (worker.instance !== expected) throw new runtime.TaskError('已有新的播放进程，取消切换');
  }
  throw new runtime.TaskError('原播放进程尚未退出，未启动新账号');
}

async function launchPlayback(
  mode,
  { stateDir, accountsFile, signal, slots, ledgerDir, target } = {},
) {
  signal?.throwIfAborted();
  if (!['together', 'private-fm', 'random', 'queue'].includes(mode))
    throw new runtime.TaskError('播放模式无效');
  const kind = mode === 'together' ? 'together' : mode === 'queue' ? 'queue' : 'a3';
  const id = workerId(kind, slots);
  target = targetValue(target, kind);
  const pendingKey = path.resolve(stateDir);
  const pending = pendingLaunches.get(pendingKey) ?? new Set();
  if ([...pending].some((active) => active.some((slot) => slots.includes(slot))))
    throw new runtime.TaskError('所选账号的后台播放正在启动，请稍后刷新');
  const recordFile = path.join(stateDir, id + '-worker.json');
  const running = records(stateDir);
  const previous = running.find((worker) => worker.id === id);
  for (const worker of running) {
    if (worker === previous) continue;
    if (worker.slots.some((slot) => slots.includes(slot)))
      throw new runtime.TaskError('所选账号正在其他播放任务中，请先停止对应进程');
  }
  if (previous) {
    assertWorkerSlots({ running: true, slots: previous.slots }, slots);
    if (JSON.stringify(previous.target) !== JSON.stringify(target))
      throw new runtime.TaskError('后台播放曲目已变化，请先停止对应进程再更换作品');
    return runtime.result('pending', '独立后台播放运行健康，保留现有任务', {
      id,
      kind,
      pid: previous.pid,
    });
  }
  const env = { ...process.env, PROJECT_STATE_DIR: stateDir };
  delete env.PANEL_SECRET;
  delete env.PANEL_SECRET_FILE;
  delete env.NETEASE_COOKIE;
  delete env.PROJECT_PLAYBACK_TARGET;
  if (accountsFile) env.PROJECT_ACCOUNTS_FILE = accountsFile;
  env.PROJECT_WORKER_SLOTS = JSON.stringify(slots);
  env.PROJECT_WORKER_ID = id;
  env.PROJECT_PLAYBACK_DIR = ledgerDir ?? stateDir;
  if (target) env.PROJECT_PLAYBACK_TARGET = JSON.stringify(target);
  const instance = randomUUID();
  env.PROJECT_WORKER_INSTANCE = instance;
  const logfile = path.join(stateDir, id + '.log');
  const output = fs.openSync(logfile, 'a', 0o600);
  const reservation = [...slots];
  pending.add(reservation);
  pendingLaunches.set(pendingKey, pending);
  try {
    const child = spawn(process.execPath, [workerPath, kind, id], {
      detached: true,
      stdio: ['ignore', output, output],
      env,
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    try {
      runtime.writeJson(recordFile, {
        pid: child.pid,
        birth: birth(child.pid),
        instance,
        id,
        kind,
        logfile,
        slots,
        ...(target ? { target } : {}),
      });
      if (!readWorkerState(stateDir, { id, instance }))
        writeWorkerState(stateDir, id, instance, { phase: 'starting' });
    } catch (error) {
      child.kill('SIGTERM');
      throw error;
    }
    child.unref();
    return runtime.result('pending', '独立后台播放已启动，不随签到总控退出', {
      id,
      kind,
      pid: child.pid,
      logfile,
    });
  } finally {
    fs.closeSync(output);
    pending.delete(reservation);
    if (!pending.size) pendingLaunches.delete(pendingKey);
  }
}

module.exports = {
  launchPlayback,
  workerStatus,
  stopWorker,
  retireWorker,
  assertWorkerSlots,
  workerId,
  targetValue,
};
