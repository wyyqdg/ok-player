'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/task-runtime');
const { supervise, workerAccounts } = require('../lib/playback-worker');
const { assertWorkerSlots } = require('../lib/playback-launcher');
const leases = require('../lib/playback-lease');

test('后台按选择而非账号文件顺序解析角色，拒绝错配和重复搭档', () => {
  const entries = [1, 2, 3, 4].map((userId) => ({ id: 'account' + userId, userId }));
  const roles = ['account1', 'account2'];
  const slots = ['account4', 'account1'];
  assert.deepEqual(workerAccounts(entries, roles, slots), [
    { id: 'account1', userId: 4 },
    { id: 'account2', userId: 1 },
  ]);
  assert.deepEqual(workerAccounts(entries, ['account3'], ['account2']), [
    { id: 'account3', userId: 2 },
  ]);
  assert.throws(() => workerAccounts(entries, roles, ['account2', 'account2']));
  assert.throws(() => workerAccounts(entries, roles, ['account1', 'account8']));
  assert.throws(() => assertWorkerSlots({ running: true, slots }, roles), /其他账号/);
  assert.doesNotThrow(() => assertWorkerSlots({ running: true, slots }, slots));
});

for (const limitedAt of ['/user/account', '/yunbei/tasks']) {
  test('后台播放在 ' + limitedAt + ' 限流后退出，不进入恢复重试', async (context) => {
    context.mock.method(leases, 'acquirePlayback', () => () => {});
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

test('后台独立播放把所选 A6 显式交给通用核心，不使用 A3 登录信息', async (context) => {
  const acquired = [];
  let released = 0;
  context.mock.method(leases, 'acquirePlayback', (directory, accounts) => {
    acquired.push({ directory, owners: accounts.map((account) => account.userId) });
    return () => {
      released++;
    };
  });
  const readdir = fs.readdirSync;
  context.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readdir.call(fs, directory, ...args),
  );
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'selected-worker-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const logs = [];
  context.mock.method(runtime, 'loadAccounts', () => [
    { id: 'account3', userId: 303, cookie: 'unselected-fixture' },
    { id: 'account6', userId: 606, cookie: 'selected-fixture' },
  ]);
  context.mock.method(runtime, 'createApi', () => async (endpoint, parameters) => {
    calls.push(endpoint);
    assert.equal(parameters.cookie, 'selected-fixture');
    if (endpoint === '/user/account') return { code: 200, profile: { userId: 606 } };
    assert.equal(endpoint, '/yunbei/tasks');
    return { code: 429 };
  });
  await supervise('a3', {
    signal: AbortSignal.timeout(2000),
    stateDir,
    leaseDir: path.join(stateDir, 'shared-root'),
    slots: ['account6'],
    log: (message) => logs.push(message),
  });
  assert.deepEqual(calls, ['/user/account', '/yunbei/tasks']);
  const report = logs.find((message) => message.startsWith('[private-fm] '));
  assert.deepEqual(JSON.parse(report.slice('[private-fm] '.length)).details.accounts, {
    account6: 606,
  });
  assert.ok(logs.every((message) => !message.includes('fixture')));
  assert.deepEqual(acquired, [{ directory: path.join(stateDir, 'shared-root'), owners: [606] }]);
  assert.equal(released, 1);
});

test('账号锁冲突时结束工作进程，不取流、不继续任务或恢复重试', async (context) => {
  const calls = [];
  const logs = [];
  context.mock.method(runtime, 'loadAccounts', () => [
    { id: 'account6', userId: 606, cookie: 'selected-fixture' },
  ]);
  context.mock.method(runtime, 'createApi', () => async (endpoint) => {
    calls.push(endpoint);
    assert.equal(endpoint, '/user/account');
    return { code: 200, profile: { userId: 606 } };
  });
  context.mock.method(leases, 'acquirePlayback', () => {
    throw new runtime.TaskError('所选账号正在播放，请先停止对应任务');
  });
  const result = await supervise('a3', {
    signal: new AbortController().signal,
    stateDir: 'fixture-state',
    slots: ['account6'],
    log: (message) => logs.push(message),
  });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /正在播放/);
  assert.deepEqual(calls, ['/user/account']);
  assert.deepEqual(logs, []);
});
