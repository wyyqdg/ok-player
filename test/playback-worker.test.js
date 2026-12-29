'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/task-runtime');
const { supervise } = require('../lib/playback-worker');

for (const limitedAt of ['/user/account', '/yunbei/tasks']) {
  test('后台播放在 ' + limitedAt + ' 限流后退出，不进入恢复重试', async (context) => {
    const readdir = fs.readdirSync;
    context.mock.method(fs, 'readdirSync', (directory, ...args) =>
      directory === '/proc' ? [] : readdir.call(fs, directory, ...args),
    );
    const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-worker-'));
    context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
    const calls = [];
    const logs = [];
    context.mock.method(runtime, 'loadAccounts', () => [
      { id: 'account3', userId: 3, cookie: 'offline-fixture' },
    ]);
    context.mock.method(runtime, 'createApi', () => async (endpoint) => {
      calls.push(endpoint);
      if (endpoint === limitedAt) return { code: 429 };
      if (endpoint === '/user/account') return { code: 200, profile: { userId: 3 } };
      throw new Error('Unexpected request');
    });
    const result = await supervise('a3', {
      signal: AbortSignal.timeout(2000),
      stateDir,
      log: (line) => logs.push(line),
    });
    assert.equal(result.status, 'pending');
    assert.match(result.message, /平台限制请求频率/);
    assert.deepEqual(
      calls,
      limitedAt === '/user/account' ? [limitedAt] : ['/user/account', limitedAt],
    );
    assert.equal(
      logs.some((line) => line.includes('后重新预检')),
      false,
    );
    assert.equal(
      logs.some((line) => line.includes('offline-fixture')),
      false,
    );
  });
}
