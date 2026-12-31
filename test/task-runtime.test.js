const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const runtime = require('../lib/task-runtime');

test('CLI 默认账本与面板隔离，并允许显式指定原账本路径', (context) => {
  const previous = process.env.PROJECT_STATE_DIR;
  context.after(() => {
    if (previous === undefined) delete process.env.PROJECT_STATE_DIR;
    else process.env.PROJECT_STATE_DIR = previous;
  });
  delete process.env.PROJECT_STATE_DIR;
  assert.equal(runtime.cliStateDir(), path.resolve(__dirname, '..', 'cli-data'));
  process.env.PROJECT_STATE_DIR = path.join(os.tmpdir(), 'alternate-cli');
  assert.equal(runtime.cliStateDir(), process.env.PROJECT_STATE_DIR);
});

test('北京时间在UTC16点跨日', () => {
  assert.equal(runtime.getCnDate(new Date('2026-11-14T15:59:59.999Z')), '2026-11-14');
  assert.equal(runtime.getCnDate(new Date('2026-11-14T16:00:00.000Z')), '2026-11-15');
});

for (const response of [
  { code: 500 },
  { code: [200] },
  { code: { value: 200 } },
  {},
  { code: 200, data: false },
  { code: 200, success: false },
  { code: 200, success: 'false' },
  { code: 200, data: { success: 0 } },
  { code: 200, data: { code: 500 } },
]) {
  test(`API成功判定拒绝 ${JSON.stringify(response)}`, () => {
    assert.throws(() => runtime.assertSuccess(response, 'fixture'), runtime.TaskError);
  });
}

test('API成功判定允许明确的200及字符串200', () => {
  for (const code of [200, '200'])
    assert.equal(runtime.assertSuccess({ code, success: true }, 'fixture').code, code);
});

test('明确的 HTTP 或业务 429 使用脱敏的限流错误，不读取错误正文或自动重试', async () => {
  for (const response of [{ code: 429 }, { code: '429' }, { code: 200, data: { code: 429 } }]) {
    assert.throws(() => runtime.assertSuccess(response, 'fixture'), runtime.RateLimitError);
    let requests = 0;
    const api = runtime.createApi({
      fetchImpl: async () => {
        requests++;
        return { ok: true, json: async () => response };
      },
    });
    await assert.rejects(api('/fixture'), runtime.RateLimitError);
    assert.equal(requests, 1);
  }
  const api = runtime.createApi({
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      json: async () => {
        throw new Error('must not parse response');
      },
    }),
  });
  await assert.rejects(api('/fixture'), (error) => {
    assert.equal(error.status, 429);
    assert.doesNotMatch(error.message, /must not parse/);
    return error instanceof runtime.RateLimitError;
  });
  for (const response of [
    { code: [429] },
    { code: 200, data: { task: { code: 429 } } },
    { code: '429extra' },
  ])
    assert.equal(runtime.isRateLimited(response), false);
});

test('外接 API 仅还原每日签到的明确重复回执，拒绝其他 400、冲突标志及错误正文', async () => {
  const duplicate = { code: -2, msg: '重复签到' };
  const api = (body, status = 400) =>
    runtime.createApi({
      fetchImpl: async () => Response.json(body, { status }),
    });
  assert.deepEqual(await api(duplicate)('/daily_signin'), duplicate);
  for (const bad of [
    { code: -2, msg: 'other private message' },
    { code: 200, msg: '重复签到' },
    { ...duplicate, success: false },
    { ...duplicate, data: { code: 500 } },
    { code: [-2], msg: '重复签到' },
  ])
    await assert.rejects(api(bad)('/daily_signin'), runtime.TaskError);
  await assert.rejects(api(duplicate)('/vip/sign'), /HTTP 400/);
  await assert.rejects(api(duplicate, 502)('/daily_signin'), /HTTP 502/);
  await assert.rejects(api({ code: 429 })('/daily_signin'), runtime.RateLimitError);
  await assert.rejects(
    api({ code: -460, message: 'private' })('/vip/tasks/v1'),
    (error) => error.message === '/vip/tasks/v1: code=-460',
  );
  const malformed = runtime.createApi({
    fetchImpl: async () => new Response('private', { status: 400 }),
  });
  await assert.rejects(
    malformed('/daily_signin'),
    (error) => error.message === '/daily_signin: HTTP 400',
  );
});

test('API只把参数放POST body，保留部署前缀', async () => {
  let observed;
  const api = runtime.createApi({
    baseUrl: 'http://localhost:3000/api',
    fetchImpl: async (url, options) => {
      observed = { url: String(url), ...options };
      return { ok: true, json: async () => ({ code: 200 }) };
    },
  });
  await api('/daily_signin', { cookie: 'fixture-cookie', type: 1 });
  const observedUrl = new URL(observed.url);
  assert.equal(
    `${observedUrl.origin}${observedUrl.pathname}`,
    'http://localhost:3000/api/daily_signin',
  );
  assert.equal(observedUrl.searchParams.has('_nocache'), true);
  assert.equal(observed.method, 'POST');
  assert.equal(observed.redirect, 'error');
  assert.deepEqual(JSON.parse(observed.body), { cookie: 'fixture-cookie', type: 1 });
});

test('网络和响应解析错误信息隔离参数内容', async () => {
  const api = runtime.createApi({
    fetchImpl: async () => {
      throw new Error('fixture-cookie');
    },
  });
  await assert.rejects(api('/daily_signin', { cookie: 'fixture-cookie' }), (error) => {
    assert.equal(error.message.includes('fixture-cookie'), false);
    return error instanceof runtime.TaskError;
  });
});

test('不合法响应形状作为失败', async () => {
  for (const body of [null, [], 'string']) {
    const api = runtime.createApi({
      fetchImpl: async () => ({ ok: true, json: async () => body }),
    });
    await assert.rejects(api('/fixture'), runtime.TaskError);
  }
});

test('状态缺失使用默认，损坏和读取错误均显式失败', (context) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-runtime-test-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.json');
  assert.deepEqual(runtime.readJson(file, { missing: true }), { missing: true });
  fs.writeFileSync(file, '{');
  assert.throws(() => runtime.readJson(file), runtime.TaskError);
  assert.throws(() => runtime.readJson(dir), runtime.TaskError);
});

test('状态原子写入且更新可重读，目录目标写失败时清理临时文件', (context) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'task-runtime-test-'));
  context.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'state.json');
  const open = context.mock.method(fs, 'openSync');
  runtime.writeJson(file, { count: 199 });
  assert.deepEqual(open.mock.calls[0].arguments.slice(1), ['wx', 0o600]);
  runtime.writeJson(file, { count: 200 });
  assert.deepEqual(runtime.readJson(file), { count: 200 });
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const invalid = path.join(dir, 'invalid');
  fs.mkdirSync(invalid);
  assert.throws(() => runtime.writeJson(invalid, {}), runtime.StateError);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['invalid', 'state.json']);
});

for (const value of [null, true, [1], '1e0', 1.1, -1]) {
  test(`身份核验拒绝非法UID ${JSON.stringify(value)}`, async () => {
    await assert.rejects(
      runtime.verifyAccounts({
        accounts: [{ id: 'account3', userId: 1, cookie: 'fixture' }],
        accountIds: ['account3'],
        api: async () => ({ code: 200, profile: { userId: value } }),
      }),
      runtime.TaskError,
    );
  });
}

test('外接 HTTP 按实际路径查询会员任务，遇 400 安全验证不降级，重复签到独立判定', async (context) => {
  const { readTasks, taskSources } = require('../lib/panel/tasks');
  const calls = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    let json = '';
    for await (const chunk of request) json += chunk;
    calls.push([
      request.method,
      url.pathname,
      Object.keys(Object.fromEntries(url.searchParams)),
      JSON.parse(json),
    ]);
    response.writeHead(400, { 'Content-Type': 'application/json' });
    response.end(
      JSON.stringify(
        url.pathname === '/api/daily_signin'
          ? { code: -2, msg: '重复签到' }
          : { code: -460, message: 'not for display' },
      ),
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const api = runtime.createApi({ baseUrl: 'http://127.0.0.1:' + server.address().port + '/api' });
  const fixture = { cookie: 'fixture=offline' };
  await assert.rejects(
    readTasks(
      taskSources('vip'),
      (route) => api(route, { ...fixture, id: 104 }),
      () => {},
      104,
    ),
    { status: 422, message: /安全验证/ },
  );
  const daily = await api('/daily_signin', { ...fixture, type: 1 });
  assert.equal(runtime.isDailyDuplicate('/daily_signin', daily), true);
  assert.deepEqual(calls, [
    ['POST', '/api/vip/tasks/v1', ['_nocache'], { ...fixture, id: 104 }],
    ['POST', '/api/daily_signin', ['_nocache'], { ...fixture, type: 1 }],
  ]);
});

test('请求超时与取消都终止本地替身请求', async (t) => {
  const server = http.createServer(() => {});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  await assert.rejects(runtime.createApi({ baseUrl, timeoutMs: 30 })('/fixture'), /请求超时/);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30);
  try {
    await assert.rejects(
      runtime.createApi({ baseUrl, signal: controller.signal })('/fixture'),
      /已取消/,
    );
  } finally {
    clearTimeout(timer);
  }
});
