const test = require('node:test');
const assert = require('node:assert/strict');
const { invoke } = require('../lib/ncm/routes');

test('内置适配器逐次执行同一账号及不同账号的任务，不跨请求缓存或复用身份', async () => {
  let calls = 0;
  const request = async (_uri, _payload, options) => ({
    status: 200,
    body: { code: 200, identity: options.cookie.FIXTURE_ACCOUNT, calls: ++calls },
    cookie: ['fixture-only'],
  });
  for (const route of ['/user/account', '/musician/tasks/new', '/yunbei/tasks']) {
    for (const identity of ['account1', 'account2', 'account3', 'account1']) {
      const before = calls;
      const body = await invoke(route, { cookie: 'FIXTURE_ACCOUNT=' + identity }, request);
      assert.deepEqual(body, { code: 200, identity, calls: before + 1 });
    }
  }
  assert.equal(calls, 12);
});

test('单次请求错误和格式错误不污染后续调用', async () => {
  for (const response of [{ status: 500, body: { code: 200 } }, { status: 200, body: [] }, null]) {
    await assert.rejects(invoke('/user/account', {}, async () => response));
  }
  assert.deepEqual(
    await invoke('/user/account', {}, async () => ({ status: 200, body: { code: 200 } })),
    { code: 200 },
  );
});
