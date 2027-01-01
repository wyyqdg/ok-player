'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { registeredPlayback } = require('../lib/playback-lease');

test(
  'Linux 真实文件锁允许不同身份并存，重叠账号拒绝，退出后释放且不联网',
  { skip: process.platform !== 'linux', timeout: 30000 },
  async (context) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-linux-lease-'));
    const children = [];
    const completed = (child) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : once(child, 'exit');
    context.after(async () => {
      for (const child of children)
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      await Promise.all(children.map(completed));
      fs.rmSync(directory, { recursive: true, force: true });
    });
    const script = `
    const { acquirePlayback } = require(${JSON.stringify(require.resolve('../lib/playback-lease'))});
    let release;
    try { release = acquirePlayback(process.argv[1], JSON.parse(process.argv[2]).map(userId => ({ userId }))); }
    catch { console.log('conflict'); process.exit(75); }
    const timeout = setTimeout(() => { release(); process.exit(1); }, 20000);
    process.on('SIGTERM', () => { clearTimeout(timeout); release(); process.exit(0); });
    console.log('ready');
  `;
    async function start(owners) {
      const child = spawn(process.execPath, ['-e', script, directory, JSON.stringify(owners)], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      children.push(child);
      let message = '';
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('文件锁子进程未就绪')), 5000);
        const finish = (error) => {
          clearTimeout(timeout);
          error ? reject(error) : resolve();
        };
        child.once('error', finish);
        child.stdout.on('data', (chunk) => {
          message += chunk;
          if (message.includes('ready') || message.includes('conflict')) finish();
        });
        child.once('exit', () =>
          finish(message.includes('conflict') ? undefined : new Error('文件锁子进程提前退出')),
        );
      });
      return { child, message };
    }
    const first = await start([101]);
    const second = await start([106]);
    assert.match(first.message, /ready/);
    assert.match(second.message, /ready/);
    assert.equal(registeredPlayback(first.child.pid, directory), true);
    const conflict = await start([99, 101]);
    await completed(conflict.child);
    assert.equal(conflict.child.exitCode, 75);
    assert.equal(fs.existsSync(path.join(directory, 'playback-leases/99.json')), false);
    const independent = await start([99]);
    assert.match(independent.message, /ready/);
    first.child.kill('SIGTERM');
    await completed(first.child);
    const replacement = await start([101]);
    assert.match(replacement.message, /ready/);
    assert.equal(second.child.exitCode, null);
  },
);
