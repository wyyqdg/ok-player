'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const runtime = require('../lib/task-runtime');

test('单次请求取消会传递到传输层，不取消共享 API 的后续请求', async () => {
  let calls = 0;
  const api = runtime.createApi({
    fetchImpl: async (_url, options) => {
      calls++;
      if (calls > 1) return Response.json({ code: 200 });
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(options.signal.reason), {
          once: true,
        });
      });
    },
  });
  const controller = new AbortController();
  const pending = api('/user/account', {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /已取消/);
  assert.deepEqual(await api('/user/account'), { code: 200 });
  await assert.rejects(api('/user/account', {}, { signal: AbortSignal.abort() }));
  assert.equal(calls, 2);
});

test('登录失效只识别明确的 301 或 401，外接错误不泄漏原始响应', async () => {
  for (const value of [
    { code: 301 },
    { data: { code: '401' } },
    { body: { code: 301 } },
    new runtime.SessionError(),
    new runtime.TaskError('/user/account: HTTP 401'),
  ])
    assert.equal(runtime.requiresLogin(value), true);
  for (const value of [
    { code: [301] },
    { code: '301extra' },
    { code: 403 },
    { data: { task: { code: 301 } } },
  ])
    assert.equal(runtime.requiresLogin(value), false);
  const api = runtime.createApi({
    fetchImpl: async () =>
      Response.json({ code: 301, message: 'PRIVATE_RESPONSE' }, { status: 400 }),
  });
  await assert.rejects(api('/user/account'), (error) => {
    assert.ok(error instanceof runtime.SessionError);
    assert.equal(runtime.requiresLogin(error), true);
    assert.equal(error.message.includes('PRIVATE_RESPONSE'), false);
    return true;
  });
});
