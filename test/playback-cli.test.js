'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const runtime = require('../lib/task-runtime');
const { parseArgs, runSelected } = require('../playback-ctl');

function fixture(context) {
  context.mock.method(require('../lib/playback-lease'), 'acquirePlayback', () => () => {});
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playback-cli-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const entries = [
    { id: 'account6', userId: 606, cookie: 'fixture-six' },
    { id: 'account1', userId: 101, cookie: 'fixture-one' },
  ];
  const calls = [];
  const readdir = fs.readdirSync;
  context.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readdir.call(fs, directory, ...args),
  );
  context.mock.method(runtime, 'loadAccounts', () => entries);
  context.mock.method(runtime, 'createApi', () => async (endpoint, parameters) => {
    calls.push({ endpoint, ...parameters });
    const account = entries.find((entry) => entry.cookie === parameters.cookie);
    assert.ok(account, '每次请求都使用所选账号的登录信息');
    if (endpoint === '/user/account') return { code: 200, profile: { userId: account.userId } };
    if (endpoint === '/user/record') {
      assert.equal(parameters.uid, account.userId);
      assert.equal(parameters.type, 1);
      return { code: 200, weekData: [] };
    }
    if (endpoint === '/yunbei/tasks')
      return {
        code: 200,
        data: [
          {
            actionType: 618,
            taskPointDetail: [{ progressRate: account.userId, sumTarget: 1800 }],
          },
        ],
      };
    assert.fail('离线测试禁止取流、上报或其他请求：' + endpoint);
  });
  const save = (directory, name, content) => {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, name), JSON.stringify(content));
  };
  const budget = (directory, count) => {
    save(directory, 'a3-daily-count.json', { date: runtime.getCnDate(), count });
    save(directory, 'a3-played-songs.json', [11, 22]);
  };
  const run = (accountId, mode = 'random', readOnly = true) =>
    runSelected({ accountId, mode, readOnly }, { stateDir, signal: new AbortController().signal });
  return { stateDir, entries, calls, save, budget, run };
}

test('通用播放 CLI 必须显式指定账号和模式，默认只读，执行需要 --run', () => {
  assert.deepEqual(parseArgs(['--mode=random', '--account=account6']), {
    readOnly: true,
    accountId: 'account6',
    mode: 'random',
  });
  assert.equal(parseArgs(['--account=account1', '--mode=private-fm', '--check']).readOnly, true);
  assert.equal(parseArgs(['--account=account6', '--mode=random', '--run']).readOnly, false);
  for (const args of [
    [],
    ['--account=account1'],
    ['--mode=random'],
    ['--account=account1', '--mode=random', '--account=account6'],
    ['--account=account1', '--mode=random', '--mode=private-fm'],
    ['--account=account1', '--mode=random', '--check', '--check'],
    ['--account=account1', '--mode=random', '--run', '--run'],
    ['--account=account1', '--mode=random', '--run', '--check'],
    ['--account=account1', '--mode=random', '--unexpected'],
    ['--account=account1', '--mode=shuffle'],
    ['--account=account0', '--mode=random'],
    ['--account=account01', '--mode=random'],
    ['--account=account-1', '--mode=random'],
    ['--account=account1/../account6', '--mode=random'],
  ])
    assert.throws(() => parseArgs(args), runtime.TaskError, JSON.stringify(args));
});

test('缺少账号时在加载账号配置和创建 API 之前退出', (context) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playback-cli-guard-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const preload = path.join(stateDir, 'preload.cjs');
  fs.writeFileSync(
    preload,
    'const runtime = require(' +
      JSON.stringify(require.resolve('../lib/task-runtime')) +
      ');\n' +
      "const blocked = () => { console.error('PRIVATE_ACCESS_BLOCKED'); process.exit(91); };\n" +
      'runtime.loadAccounts = blocked; runtime.createApi = blocked;\n' +
      'globalThis.fetch = blocked;\n',
  );
  const child = spawnSync(
    process.execPath,
    ['--require', preload, require.resolve('../playback-ctl'), '--mode=random', '--run'],
    { cwd: stateDir, env: { TZ: 'UTC' }, encoding: 'utf8', timeout: 4000 },
  );
  assert.equal(child.error, undefined);
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /必须指定/);
  assert.doesNotMatch(child.stderr, /PRIVATE_ACCESS_BLOCKED/);
  assert.deepEqual(fs.readdirSync(stateDir), ['preload.cjs']);
});

test('伪造内部锁交接参数时实际入口在访问账号或 API 前拒绝执行', (context) => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'playback-cli-lock-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const preload = path.join(stateDir, 'preload.cjs');
  fs.writeFileSync(
    preload,
    'const runtime = require(' +
      JSON.stringify(require.resolve('../lib/task-runtime')) +
      ');\n' +
      "const blocked = () => { console.error('PRIVATE_ACCESS_BLOCKED'); process.exit(91); };\n" +
      'runtime.loadAccounts = blocked; runtime.createApi = blocked;\n' +
      'globalThis.fetch = blocked;\n',
  );
  const child = spawnSync(
    process.execPath,
    [
      '--require',
      preload,
      require.resolve('../playback-ctl'),
      '--account=account6',
      '--mode=random',
      '--run',
      '--lock-held',
    ],
    {
      cwd: stateDir,
      env: { TZ: 'UTC', PROJECT_STATE_DIR: stateDir },
      encoding: 'utf8',
      timeout: 4000,
    },
  );
  assert.equal(child.error, undefined);
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /需要实际继承的总控文件锁/);
  assert.doesNotMatch(child.stderr, /PRIVATE_ACCESS_BLOCKED|播放参数无效/);
  assert.deepEqual(fs.readdirSync(stateDir), ['preload.cjs']);
});

test('A1 和 A6 的身份、私人 FM 任务及请求 Cookie 随选择变化，数组重排不影响', async (context) => {
  const data = fixture(context);
  for (const accountId of ['account1', 'account6', 'account1']) {
    data.entries.reverse();
    data.calls.length = 0;
    const account = data.entries.find((entry) => entry.id === accountId);
    const result = await data.run(accountId, 'private-fm');
    assert.equal(result.status, 'pending');
    assert.equal(result.details.progress.seconds, account.userId);
    assert.deepEqual(result.details.accounts, { [accountId]: account.userId });
    assert.deepEqual(data.calls, [
      { endpoint: '/user/account', cookie: account.cookie },
      { endpoint: '/yunbei/tasks', cookie: account.cookie },
    ]);
  }
  assert.deepEqual(fs.readdirSync(data.stateDir), []);
});

test('不同账号读取各自 UID 目录的随机预算和历史，核验不会写入账本', async (context) => {
  const data = fixture(context);
  data.budget(path.join(data.stateDir, 'profiles', '101'), 24);
  data.budget(path.join(data.stateDir, 'profiles', '606'), 179);
  for (const [accountId, userId, count, cookie] of [
    ['account1', 101, 24, 'fixture-one'],
    ['account6', 606, 179, 'fixture-six'],
  ]) {
    data.entries.reverse();
    data.calls.length = 0;
    const file = path.join(data.stateDir, 'profiles', String(userId), 'a3-daily-count.json');
    const before = fs.readFileSync(file, 'utf8');
    const result = await data.run(accountId);
    assert.equal(result.status, 'pending');
    assert.equal(result.details.budget.count, count);
    assert.deepEqual(result.details.accounts, { [accountId]: userId });
    assert.deepEqual(data.calls, [
      { endpoint: '/user/account', cookie },
      { endpoint: '/user/record', uid: userId, type: 1, cookie },
    ]);
    assert.equal(fs.readFileSync(file, 'utf8'), before);
  }
});

test('匹配根旧快照归属时继承 200 首预算，实际执行不会取流、上报或清空账本', async (context) => {
  const data = fixture(context);
  data.save(data.stateDir, 'daily-state.json', { accountIds: { account3: 606 } });
  data.budget(data.stateDir, 200);
  const before = fs
    .readdirSync(data.stateDir)
    .map((name) => [name, fs.readFileSync(path.join(data.stateDir, name), 'utf8')]);
  const checked = await data.run('account6');
  assert.equal(checked.status, 'pending');
  assert.equal(checked.details.budget.count, 200);
  data.calls.length = 0;
  const executed = await data.run('account6', 'random', false);
  assert.equal(executed.status, 'completed');
  assert.equal(executed.details.budget.count, 200);
  assert.equal(executed.details.totalPlayed, 0);
  assert.deepEqual(data.calls, [{ endpoint: '/user/account', cookie: 'fixture-six' }]);
  assert.deepEqual(
    fs
      .readdirSync(data.stateDir)
      .map((name) => [name, fs.readFileSync(path.join(data.stateDir, name), 'utf8')]),
    before,
  );
});

test('旧根快照属于另一个账号时使用本账号预算，不复用或覆盖旧账号历史', async (context) => {
  const data = fixture(context);
  data.save(data.stateDir, 'daily-state.json', { accountIds: { account3: 101 } });
  data.budget(data.stateDir, 83);
  data.budget(path.join(data.stateDir, 'profiles', '606'), 200);
  const file = path.join(data.stateDir, 'a3-daily-count.json');
  const before = fs.readFileSync(file, 'utf8');
  const checked = await data.run('account6');
  assert.equal(checked.details.budget.count, 200);
  const executed = await data.run('account6', 'random', false);
  assert.equal(executed.status, 'completed');
  assert.equal(executed.details.totalPlayed, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(
    data.calls.some((call) => call.cookie === 'fixture-one'),
    false,
  );
});

for (const legacyFile of ['a3-daily-count.json', 'a3-played-songs.json', 'a3-playback.lock']) {
  test('旧 ' + legacyFile + ' 无可核对归属时拒绝随机模式且保留原文件', async (context) => {
    const data = fixture(context);
    const file = path.join(data.stateDir, legacyFile);
    fs.writeFileSync(file, 'private-fixture-content');
    for (const readOnly of [true, false]) {
      data.calls.length = 0;
      await assert.rejects(data.run('account6', 'random', readOnly), /账号归属/);
      assert.deepEqual(data.calls, [{ endpoint: '/user/account', cookie: 'fixture-six' }]);
      assert.equal(fs.readFileSync(file, 'utf8'), 'private-fixture-content');
      assert.deepEqual(fs.readdirSync(data.stateDir), [legacyFile]);
    }
  });
}

test('不存在的账号和服务端身份不匹配均在读取任务和预算前拒绝', async (context) => {
  const data = fixture(context);
  await assert.rejects(data.run('account9'), /需要唯一账号/);
  assert.deepEqual(data.calls, []);
  context.mock.method(runtime, 'createApi', () => async (endpoint) => {
    assert.equal(endpoint, '/user/account');
    return { code: 200, profile: { userId: 999 } };
  });
  await assert.rejects(data.run('account6'), /身份与配置 userId 不一致/);
  assert.deepEqual(fs.readdirSync(data.stateDir), []);
});
