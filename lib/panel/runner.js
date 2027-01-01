'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runDaily } = require('../daily');
const playback = require('../playback-launcher');
const { switchable } = require('./selection');
const { checkPlayback } = require('../playback-checks');
const runtime = require('../task-runtime');
const { PanelError } = require('./errors');
const { ledgerDirectory, roomDirectory } = require('../account-state');
const { playbackTarget } = require('../playback-target');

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

async function playbackOnly({
  selected,
  signal,
  api,
  onProgress,
  readOnly,
  launch,
  profile,
  ledgerDir,
  leaseDir,
  now,
}) {
  const solo = profile === 'solo';
  const mode = solo ? 'private-fm' : 'together';
  const accountIds = solo ? ['account3'] : ['account1', 'account2'];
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
  onProgress('preflight', { status: 'running', message: '正在核对播放账号' });
  const accounts = await runtime.verifyAccounts({
    accounts: selected,
    accountIds,
    api: call,
  });
  signal.throwIfAborted();
  onProgress(
    'preflight',
    runtime.result('completed', '身份核验通过', { accounts: accountIds.length }),
  );
  async function phase(stage) {
    signal.throwIfAborted();
    onProgress(stage, {
      status: 'running',
      message: readOnly ? '正在核对播放状态' : '正在准备后台播放',
    });
    const result = readOnly
      ? await checkPlayback(stage, {
          accounts,
          signal,
          api: call,
          stateDir: ledgerDir,
          leaseDir,
          now,
        })
      : await launch(stage);
    if (limited) throw new runtime.RateLimitError();
    onProgress(stage, result);
    return result;
  }
  const result = await phase(mode);
  if (solo && readOnly && result.status === 'completed') return phase('random');
  return result;
}

function checkWorkers(workers, slots, kind, expected) {
  const active = workers.filter((worker) => worker.running);
  const requested = kind ? slots[kind] : [...slots.together, ...slots.a3];
  const overlaps = active.filter((worker) => worker.slots.some((id) => requested.includes(id)));
  if (!kind) {
    for (const worker of overlaps) playback.assertWorkerSlots(worker, slots[worker.kind] ?? []);
    return;
  }
  if (overlaps.some((worker) => worker.kind !== kind))
    throw new PanelError(409, '所选账号正在另一种播放任务中，请先停止对应进程');
  if (overlaps.length > 1)
    throw new PanelError(409, '所选账号被多个播放进程占用，请逐一停止后重试');
  const chosen =
    expected === undefined ? overlaps[0] : active.find((worker) => worker.instance === expected);
  if (
    expected !== undefined &&
    (!chosen || chosen.kind !== kind || (overlaps[0] && overlaps[0] !== chosen))
  )
    throw new PanelError(409, '播放进程已变化，请刷新后重新确认');
  return chosen;
}

function execute({
  mode,
  profile,
  stateDir,
  accounts,
  selected,
  signal,
  onProgress,
  now = () => new Date(),
  api,
  replaceWorker,
  autoSwitch,
  workers = playback,
  target,
}) {
  const readOnly = mode === 'check';
  target = playbackTarget(target, profile === 'full' || profile === 'together');
  const primary = selected.find((account) => account.id === 'account3');
  const ledgerDir = primary ? ledgerDirectory(stateDir, primary) : stateDir;
  const slots = {
    together: selected.filter((entry) => entry !== primary).map((entry) => entry.slot),
    a3: primary ? [primary.slot] : [],
  };
  const roomDir = slots.together.length
    ? roomDirectory(
        stateDir,
        selected.filter((entry) => entry !== primary),
      )
    : stateDir;
  const kind = profile === 'solo' ? 'a3' : 'together';
  const day = runtime.getCnDate(now());
  if (!readOnly && profile === 'full') checkWorkers(workers.workerStatus(stateDir), slots);
  const launch = async (stage, options = {}) => {
    if (switchable.has(profile)) {
      const current = checkWorkers(workers.workerStatus(stateDir), slots, kind, replaceWorker);
      if (current && current.slots.join() !== slots[kind].join()) {
        if (!autoSwitch && !replaceWorker) playback.assertWorkerSlots(current, slots[kind]);
        if (day !== runtime.getCnDate(now())) throw new runtime.TaskError('已跨日，取消切换');
        onProgress(stage, { status: 'running', message: '正在等待原播放进程退出' });
        await workers.retireWorker(stateDir, current.id ?? kind, current.instance, signal);
        checkWorkers(workers.workerStatus(stateDir), slots);
      }
      signal.throwIfAborted();
      if (day !== runtime.getCnDate(now())) throw new runtime.TaskError('已跨日，取消启动');
    }
    return workers.launchPlayback(stage, {
      stateDir,
      accountsFile: accounts.file,
      signal: options.signal ?? signal,
      slots: stage === 'together' ? slots.together : slots.a3,
      ledgerDir: stage === 'together' ? roomDir : ledgerDir,
      ...(stage === 'together' ? { target } : {}),
    });
  };
  if (switchable.has(profile))
    return playbackOnly({
      selected,
      signal,
      api,
      onProgress,
      readOnly,
      launch,
      profile,
      ledgerDir,
      leaseDir: stateDir,
      now,
    });
  return runDaily({
    profile,
    readOnly,
    signal,
    stateDir: ledgerDir,
    leaseDir: stateDir,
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
