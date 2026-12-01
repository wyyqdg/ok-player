'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const minutes = Number(process.argv[2] || 15);
if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 24 * 60)
  throw new Error('停止等待分钟数需在1至1440之间');

const stateDir = process.env.PROJECT_STATE_DIR || path.join(__dirname, '..', '.monkeycode');
const stateFile = path.join(stateDir, 'daily-state.json');
const recordFile = path.join(stateDir, 'auto-stop.json');
const logFile = '/tmp/opencode/stop-after-daily.log';

const log = (entry) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...entry });
  fs.appendFileSync(logFile, `${line}\n`);
  console.log(line);
};

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function cmdline(pid) {
  try {
    return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim();
  } catch {
    return '';
  }
}

function scan(pattern) {
  const found = [];
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    const command = cmdline(Number(entry));
    if (pattern.test(command)) found.push({ pid: Number(entry), command });
  }
  return found;
}

function stop(pids, reason) {
  const stopped = [];
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
      stopped.push(pid);
      log({ event: 'sigterm', pid, reason });
    } catch {}
  }
  return stopped;
}

async function main() {
  const state = readJson(stateFile);
  const base = state?.updatedAt ? Date.parse(state.updatedAt) : Date.now();
  const deadline = base + minutes * 60000;
  const waitMs = Math.max(0, deadline - Date.now());
  log({
    event: 'scheduled',
    minutes,
    deadline: new Date(deadline).toISOString(),
    waitSeconds: Math.round(waitMs / 1000),
    stateDate: state?.date,
  });
  fs.writeFileSync(
    recordFile,
    JSON.stringify(
      { pid: process.pid, minutes, deadline: new Date(deadline).toISOString() },
      null,
      2,
    ),
  );
  await sleep(waitMs);

  const workerPids = new Set();
  for (const kind of ['together', 'a3']) {
    const record = readJson(path.join(stateDir, `${kind}-worker.json`));
    if (Number.isInteger(record?.pid) && /playback-worker\.js/.test(cmdline(record.pid)))
      workerPids.add(record.pid);
  }
  for (const { pid } of scan(/playback-worker\.js/)) workerPids.add(pid);
  const previewPids = scan(/listen-status-server\.js|vite/).map(({ pid }) => pid);

  const terminated = stop([...workerPids], 'playback');
  stop(previewPids, 'preview');
  await sleep(5000);

  const killed = [];
  for (const pid of [...workerPids, ...previewPids]) {
    if (cmdline(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
        killed.push(pid);
        log({ event: 'sigkill', pid });
      } catch {}
    }
  }
  const survivors = [...workerPids, ...previewPids].filter((pid) => cmdline(pid));
  log({
    event: 'finished',
    terminated,
    killed,
    survivors,
    previews: previewPids.length,
  });
  fs.writeFileSync(
    recordFile,
    JSON.stringify(
      {
        pid: process.pid,
        minutes,
        deadline: new Date(deadline).toISOString(),
        finishedAt: new Date().toISOString(),
        terminated,
        killed,
        survivors,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  log({ event: 'error', message: error.message });
  process.exitCode = 1;
});
