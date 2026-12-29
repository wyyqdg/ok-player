'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runDaily } = require('../daily');
const { launchPlayback, workerStatus, assertWorkerSlots } = require('../playback-launcher');
const { checkPlayback } = require('../playback-checks');
const runtime = require('../task-runtime');
const { PanelError } = require('./errors');

function takeLock(stateDir) {
  if (process.platform !== 'linux') return () => {};
  const dir = path.join(stateDir, 'runtime');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const descriptor = fs.openSync(path.join(dir, 'daily-ctl.lock'), 'a', 0o600);
  const lock = spawnSync('flock', ['--nonblock', '--conflict-exit-code', '75', '3'], {
    stdio: ['ignore', 'ignore', 'ignore', descriptor],
    timeout: 3000,
  });
  if (!lock.error && lock.status === 0) return () => fs.closeSync(descriptor);
  fs.closeSync(descriptor);
  if (lock.status === 75) throw new PanelError(409, '命令行总控正在运行，请稍后再试');
  throw new PanelError(503, '总控锁不可用，请安装 util-linux');
}

function ledgerDirectory(stateDir, account) {
  const owner = runtime.parseUserId(account.userId);
  if (!owner) throw new PanelError(422, '账号身份无效');
  const legacy = runtime.readJson(path.join(stateDir, 'daily-state.json'));
  if (legacy && runtime.parseUserId(legacy.accountIds?.account3) === owner) return stateDir;
  return path.join(stateDir, 'profiles', String(owner));
}

async function togetherOnly({ selected, signal, api, onProgress, readOnly, launch }) {
  const request = api ?? runtime.createApi({ signal });
  let limited = false;
  const call = async (...args) => {
    signal.throwIfAborted();
    try {
      const response = await request(...args);
      if (runtime.isRateLimited(response)) throw new runtime.RateLimitError();
      return response;
    } catch (error) {
      if (runtime.isRateLimited(error)) limited = true;
      throw error;
    }
  };
  onProgress('preflight', { status: 'running', message: '正在核对一起听账号' });
  const accounts = await runtime.verifyAccounts({
    accounts: selected,
    accountIds: ['account1', 'account2'],
    api: call,
  });
  signal.throwIfAborted();
  onProgress('preflight', runtime.result('completed', '身份核验通过', { accounts: 2 }));
  onProgress('together', { status: 'running', message: '正在核对一起听状态' });
  const result = readOnly
    ? await checkPlayback('together', { accounts, signal, api: call })
    : await launch('together');
  if (limited) throw new runtime.RateLimitError();
  onProgress('together', result);
  return result;
}

function execute({ mode, profile, stateDir, accounts, selected, signal, onProgress, now, api }) {
  const readOnly = mode === 'check';
  const primary = selected.find((account) => account.id === 'account3');
  const ledgerDir = primary ? ledgerDirectory(stateDir, primary) : stateDir;
  const slots = {
    together: selected.filter((entry) => entry !== primary).map((entry) => entry.slot),
    a3: primary ? [primary.slot] : [],
  };
  if (!readOnly && slots.together.length) {
    for (const worker of workerStatus(stateDir)) {
      if (slots[worker.kind].length) assertWorkerSlots(worker, slots[worker.kind]);
      else if (worker.slots?.some((id) => slots.together.includes(id)))
        throw new PanelError(409, '所选搭档正在独立播放，请先停止该进程');
    }
  }
  const launch = (kind, options = {}) =>
    launchPlayback(kind, {
      stateDir,
      accountsFile: accounts.file,
      signal: options.signal ?? signal,
      slots: kind === 'together' ? slots.together : slots.a3,
      ledgerDir: kind === 'together' ? stateDir : ledgerDir,
    });
  if (profile === 'together')
    return togetherOnly({ selected, signal, api, onProgress, readOnly, launch });
  return runDaily({
    profile,
    readOnly,
    signal,
    stateDir: ledgerDir,
    accounts: selected,
    now,
    onProgress,
    api,
    observeAds: true,
    log: () => {},
    settle: {
      attempts: Number(process.env.DAILY_SETTLE_ATTEMPTS ?? 6),
      intervalMs: Number(process.env.DAILY_SETTLE_INTERVAL_MS ?? 25000),
    },
    ...(readOnly ? {} : { playback: launch }),
  });
}

module.exports = { execute, takeLock };
