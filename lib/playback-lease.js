'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const runtime = require('./task-runtime');

function processBirth(pid) {
  const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
}

function lockFile(descriptor) {
  const result = spawnSync('flock', ['--nonblock', '--conflict-exit-code', '75', '3'], {
    stdio: ['ignore', 'ignore', 'ignore', descriptor],
    timeout: 3000,
  });
  if (result.status === 75) throw new runtime.TaskError('所选账号正在播放，请先停止对应任务');
  if (result.error || result.status !== 0)
    throw new runtime.TaskError('播放账号锁不可用，需要 Linux 和 util-linux');
}

function acquirePlayback(stateDir, accounts, { lock = lockFile, birth = processBirth } = {}) {
  const owners = accounts.map((account) => runtime.parseUserId(account?.userId));
  if (!owners.length || owners.some((owner) => !owner) || new Set(owners).size !== owners.length)
    throw new runtime.TaskError('播放账号身份无效或重复');
  const directory = path.join(stateDir, 'playback-leases');
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const held = [];
  const instance = randomUUID();
  const previous = process.env.PROJECT_PLAYBACK_LEASE_ROOT;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    let failed = false;
    for (const { descriptor, file } of held.reverse()) {
      try {
        if (runtime.readJson(file)?.instance === instance) fs.unlinkSync(file);
      } catch {
        failed = true;
      } finally {
        fs.closeSync(descriptor);
      }
    }
    if (previous === undefined) delete process.env.PROJECT_PLAYBACK_LEASE_ROOT;
    else process.env.PROJECT_PLAYBACK_LEASE_ROOT = previous;
    if (failed) throw new runtime.TaskError('播放锁记录清理失败，文件锁已释放，请核对数据目录');
  };
  try {
    const started = birth(process.pid);
    if (typeof started !== 'string' || !/^\d+$/.test(started))
      throw new runtime.TaskError('无法核验播放进程身份');
    for (const owner of [...owners].sort((left, right) => left - right)) {
      const descriptor = fs.openSync(path.join(directory, owner + '.lock'), 'a', 0o600);
      try {
        lock(descriptor);
      } catch (error) {
        fs.closeSync(descriptor);
        throw error;
      }
      const file = path.join(directory, owner + '.json');
      held.push({ descriptor, file });
      runtime.writeJson(file, { pid: process.pid, birth: started, instance });
    }
    process.env.PROJECT_PLAYBACK_LEASE_ROOT = path.resolve(stateDir);
    return release;
  } catch (error) {
    try {
      release();
    } catch {}
    throw error;
  }
}

function registeredPlayback(pid, stateDir) {
  const root = stateDir ?? process.env.PROJECT_PLAYBACK_LEASE_ROOT;
  if (!root) return false;
  const directory = path.join(root, 'playback-leases');
  try {
    const birth = processBirth(pid);
    return fs.readdirSync(directory).some((name) => {
      if (!/^\d+\.json$/.test(name)) return false;
      const record = runtime.readJson(path.join(directory, name));
      return record?.pid === pid && record.birth === birth && typeof record.instance === 'string';
    });
  } catch (error) {
    if (['ENOENT', 'ESRCH'].includes(error.code)) return false;
    throw new runtime.TaskError('无法核验播放账号锁');
  }
}

module.exports = { acquirePlayback, registeredPlayback };
