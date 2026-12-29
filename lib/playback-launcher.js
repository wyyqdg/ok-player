'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const runtime = require('./task-runtime');

const workerPath = path.join(__dirname, 'playback-worker.js');
const kinds = ['together', 'a3'];

function birth(pid) {
  const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

function lookupWorker(stateDir, kind) {
  if (!kinds.includes(kind)) return null;
  const record = runtime.readJson(path.join(stateDir, kind + '-worker.json'));
  if (
    !Number.isSafeInteger(record?.pid) ||
    record.pid <= 1 ||
    record.kind !== kind ||
    !record.birth
  )
    return null;
  try {
    const args = fs.readFileSync(`/proc/${record.pid}/cmdline`, 'utf8').split('\0');
    if (args[1] !== workerPath || args[2] !== kind || birth(record.pid) !== record.birth)
      return null;
    return record;
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes(error.code)) return null;
    throw new runtime.TaskError('无法核验后台播放进程身份');
  }
}

function workerStatus(stateDir) {
  return kinds.map((kind) => {
    const worker = lookupWorker(stateDir, kind);
    return worker
      ? { kind, running: true, slots: worker.slots ?? defaultSlots(kind) }
      : { kind, running: false };
  });
}

const defaultSlots = (kind) => (kind === 'together' ? ['account1', 'account2'] : ['account3']);

function assertWorkerSlots(worker, slots) {
  if (worker.running && JSON.stringify(worker.slots) !== JSON.stringify(slots))
    throw new runtime.TaskError('后台播放仍在使用其他账号，请先停止对应进程再更换组合');
}

function stopWorker(stateDir, kind) {
  const record = lookupWorker(stateDir, kind);
  if (!record) return false;
  process.kill(record.pid, 'SIGTERM');
  return true;
}

async function launchPlayback(mode, { stateDir, accountsFile, signal, slots, ledgerDir } = {}) {
  signal?.throwIfAborted();
  const kind = mode === 'together' ? 'together' : 'a3';
  slots ??= defaultSlots(kind);
  const recordFile = path.join(stateDir, kind + '-worker.json');
  const previous = lookupWorker(stateDir, kind);
  if (previous)
    assertWorkerSlots({ running: true, slots: previous.slots ?? defaultSlots(kind) }, slots);
  if (previous)
    return runtime.result('pending', '独立后台播放运行健康，保留现有任务', {
      kind,
      pid: previous.pid,
    });
  const env = { ...process.env, PROJECT_STATE_DIR: stateDir };
  delete env.PANEL_SECRET;
  delete env.PANEL_SECRET_FILE;
  delete env.NETEASE_COOKIE;
  if (accountsFile) env.PROJECT_ACCOUNTS_FILE = accountsFile;
  env.PROJECT_WORKER_SLOTS = JSON.stringify(slots);
  env.PROJECT_PLAYBACK_DIR = ledgerDir ?? stateDir;
  const logName = kind === 'together' ? 'listen-loop.log' : 'a3-random-play.log';
  const logfile =
    path.resolve(stateDir) === path.join(runtime.ROOT_DIR, '.monkeycode')
      ? path.join('/tmp', logName)
      : path.join(stateDir, logName);
  const output = fs.openSync(logfile, 'a', 0o600);
  try {
    const child = spawn(process.execPath, [workerPath, kind], {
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
        kind,
        logfile,
        slots,
      });
    } catch (error) {
      child.kill('SIGTERM');
      throw error;
    }
    child.unref();
    return runtime.result('pending', '独立后台播放已启动，不随签到总控退出', {
      kind,
      pid: child.pid,
      logfile,
    });
  } finally {
    fs.closeSync(output);
  }
}

module.exports = { launchPlayback, workerStatus, stopWorker, assertWorkerSlots };
