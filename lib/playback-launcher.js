'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const runtime = require('./task-runtime');

async function launchPlayback(mode, { stateDir } = {}) {
  const kind = mode === 'together' ? 'together' : 'a3';
  const recordFile = path.join(stateDir, `${kind}-worker.json`);
  const previous = runtime.readJson(recordFile);
  if (previous?.pid) {
    try {
      const command = fs.readFileSync(`/proc/${previous.pid}/cmdline`, 'utf8');
      const stat = fs.readFileSync(`/proc/${previous.pid}/stat`, 'utf8');
      const birth = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
      if (birth === previous.birth && command.includes(__dirname + '/playback-worker.js'))
        return runtime.result('pending', '独立后台播放运行健康，保留现有任务', {
          kind,
          pid: previous.pid,
        });
    } catch {
      // A missing process must be restarted; never signal an unverified PID.
    }
  }
  const logName = kind === 'together' ? 'listen-loop.log' : 'a3-random-play.log';
  const logfile =
    path.resolve(stateDir) === path.join(runtime.ROOT_DIR, '.monkeycode')
      ? path.join('/tmp', logName)
      : path.join(stateDir, logName);
  const output = fs.openSync(logfile, 'a', 0o600);
  try {
    const child = spawn(process.execPath, [path.join(__dirname, 'playback-worker.js'), kind], {
      detached: true,
      stdio: ['ignore', output, output],
      env: { ...process.env, PROJECT_STATE_DIR: stateDir },
    });
    await new Promise((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    const stat = fs.readFileSync(`/proc/${child.pid}/stat`, 'utf8');
    const birth = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    runtime.writeJson(recordFile, { pid: child.pid, birth, kind, logfile });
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

module.exports = { launchPlayback };
