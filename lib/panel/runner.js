'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runDaily } = require('../daily');
const { launchPlayback } = require('../playback-launcher');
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

function execute({ mode, profile, stateDir, accounts, signal, onProgress, now, api }) {
  const readOnly = mode === 'check';
  return runDaily({
    profile,
    readOnly,
    signal,
    stateDir,
    accounts: accounts.get(),
    now,
    onProgress,
    api,
    observeAds: true,
    log: () => {},
    settle: {
      attempts: Number(process.env.DAILY_SETTLE_ATTEMPTS ?? 6),
      intervalMs: Number(process.env.DAILY_SETTLE_INTERVAL_MS ?? 25000),
    },
    ...(readOnly
      ? {}
      : {
          playback: (kind, options) =>
            launchPlayback(kind, { ...options, accountsFile: accounts.file }),
        }),
  });
}

module.exports = { execute, takeLock };
