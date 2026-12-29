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

async function playbackOnly({
  selected,
  signal,
  api,
  onProgress,
  readOnly,
  launch,
  profile,
  ledgerDir,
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
      ? await checkPlayback(stage, { accounts, signal, api: call, stateDir: ledgerDir, now })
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
  let current;
  for (const worker of workers) {
    if (!worker.running) continue;
    if (worker.kind === kind) {
      current = worker;
      continue;
    }
    if (slots[worker.kind].length) playback.assertWorkerSlots(worker, slots[worker.kind]);
    else if (worker.slots.some((id) => slots.together.includes(id) || slots.a3.includes(id)))
      throw new PanelError(409, '所选账号正在另一种播放任务中，请先停止对应进程');
  }
  if (expected !== undefined && current?.instance !== expected)
    throw new PanelError(409, '播放进程已变化，请刷新后重新确认');
  return current;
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
}) {
  const readOnly = mode === 'check';
  const primary = selected.find((account) => account.id === 'account3');
  const ledgerDir = primary ? ledgerDirectory(stateDir, primary) : stateDir;
  const slots = {
    together: selected.filter((entry) => entry !== primary).map((entry) => entry.slot),
    a3: primary ? [primary.slot] : [],
  };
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
        await workers.retireWorker(stateDir, kind, current.instance, signal);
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
      ledgerDir: stage === 'together' ? stateDir : ledgerDir,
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
      now,
    });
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
