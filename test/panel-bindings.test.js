'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = require('../lib/task-runtime');
const { createAccounts } = require('../lib/panel/bindings');

function fixture(context, api) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-bindings-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  return createAccounts({ stateDir, api, now: () => new Date('2026-12-06T00:00:00Z') });
}

test('同一位置生成二维码期间拒绝重复请求，取消不能绕过并发保护', async (context) => {
  const gate = Promise.withResolvers();
  let requests = 0;
  const accounts = fixture(context, async (endpoint) => {
    if (endpoint === '/login/qr/key') {
      requests++;
      await gate.promise;
      return { code: 200, data: { unikey: 'offline-qr-key' } };
    }
    return { code: 200, data: { qrimg: 'data:image/png;base64,dGVzdA==' } };
  });
  const first = accounts.begin('account3', 'manager');
  await assert.rejects(accounts.begin('account3', 'manager'), { status: 409 });
  accounts.cancel('manager', undefined, 'account3');
  await assert.rejects(accounts.begin('account3', 'other-manager'), { status: 409 });
  assert.equal(requests, 1);
  gate.resolve();
  await assert.rejects(first, { status: 502 });
  const next = await accounts.begin('account3', 'manager');
  assert.ok(next.ticket);
  assert.equal(requests, 2);
});

test('二维码生成或查询限流不自动重试，失效票据不再请求上游', async (context) => {
  const calls = [];
  let limited = '/login/qr/key';
  const accounts = fixture(context, async (endpoint) => {
    calls.push(endpoint);
    if (endpoint === limited) return { code: 429 };
    if (endpoint === '/login/qr/key') return { code: 200, data: { unikey: 'offline-qr-key' } };
    return { code: 200, data: { qrimg: 'data:image/png;base64,dGVzdA==' } };
  });
  await assert.rejects(accounts.begin('account3', 'manager'), runtime.RateLimitError);
  assert.deepEqual(calls, ['/login/qr/key']);
  limited = '/login/qr/check';
  const { ticket } = await accounts.begin('account3', 'manager');
  await assert.rejects(accounts.poll('account3', 'manager', ticket), runtime.RateLimitError);
  const count = calls.length;
  assert.deepEqual(await accounts.poll('account3', 'manager', ticket), { status: 'expired' });
  assert.equal(calls.length, count);
  assert.equal(
    accounts.summary().some((entry) => entry.bound),
    false,
  );
});
