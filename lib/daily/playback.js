'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync, spawn } = require('node:child_process');
const runtime = require('../task-runtime');
const { runTogether } = require('../together-playback');
const { runSolo } = require('../solo-playback');

function scheduleAutoStop(minutes, stateDir, log) {
  if (!Number.isSafeInteger(minutes) || minutes < 1) return null;
  const child = spawn(
    process.execPath,
    [path.join(runtime.ROOT_DIR, 'scripts/stop-after-daily.cjs'), String(minutes)],
    {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PROJECT_STATE_DIR: stateDir },
    },
  );
  child.unref();
  log(`[finalization] 已安排 ${minutes} 分钟后停止播放与预览（pid ${child.pid}）`);
  return child.pid;
}

async function executePlayback(mode, options) {
  if (mode !== 'together') {
    const selected = options.accounts?.account3;
    return runSolo(mode, {
      ...options,
      account: { ...selected, id: selected?.slot ?? selected?.id ?? 'account3' },
    });
  }
  const lockDir = path.join(options.stateDir, 'runtime');
  fs.mkdirSync(lockDir, { recursive: true });
  const fd = fs.openSync(path.join(lockDir, 'listen-loop.lock'), 'a', 0o600);
  try {
    // flock locks the shared open file description; our descriptor holds it until close.
    const locked = spawnSync('flock', ['--nonblock', '--conflict-exit-code', '75', '3'], {
      stdio: ['ignore', 'ignore', 'pipe', fd],
    });
    if (locked.status === 75) return runtime.result('pending', '一起听已在运行，本次跳过');
    if (locked.error || locked.status !== 0)
      throw new runtime.TaskError('一起听任务锁启动失败，需要 flock');
    options.signal.throwIfAborted();
    return await runTogether(options);
  } finally {
    fs.closeSync(fd);
  }
}

async function runPlayback({
  call,
  verified,
  stateDir,
  now,
  signal,
  log,
  phase,
  playback,
  checkYunbeiRewards,
}) {
  const options = {
    api: call,
    accounts: { account3: verified.account3 },
    stateDir,
    now,
    signal,
    log,
  };
  const together = phase('together', () =>
    playback('together', {
      ...options,
      accounts: { account1: verified.account1, account2: verified.account2 },
    }),
  );
  // Attach a rejection handler immediately while the A3 sequence runs.
  const joined = Promise.allSettled([together]);
  try {
    const fm = await phase('private-fm', () => playback('private-fm', options));
    if (fm.status === 'completed') {
      await phase('yunbei-rewards-after-fm', checkYunbeiRewards);
      await phase('random', () => playback('random', options));
    } else {
      await phase('random', () =>
        runtime.result(
          fm.status === 'failed' ? 'failed' : 'pending',
          '私人FM服务端进度完成后再核验随机播放',
          { dependency: 'private-fm' },
        ),
      );
    }
  } finally {
    await joined;
  }
  await together;
}

module.exports = { executePlayback, scheduleAutoStop, runPlayback };
