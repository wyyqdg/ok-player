'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const runtime = require('../lib/task-runtime');
const {
  parseDailyArgs,
  parseTogetherArgs,
  runDailySelected,
  runTogetherSelected,
} = require('../lib/cli-selection');
const { roomDirectory } = require('../lib/account-state');

function fixture(context) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-selection-'));
  context.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const accounts = [
    { id: 'account6', userId: 606, cookie: 'fixture-six' },
    { id: 'account1', userId: 101, cookie: 'fixture-one' },
    { id: 'account4', userId: 404, cookie: 'fixture-four' },
  ];
  const calls = [];
  context.mock.method(runtime, 'loadAccounts', () => accounts);
  context.mock.method(require('../lib/playback-lease'), 'acquirePlayback', () => () => {});
  context.mock.method(runtime, 'createApi', () => async (endpoint, parameters) => {
    calls.push({ endpoint, cookie: parameters.cookie });
    const account = accounts.find((entry) => entry.cookie === parameters.cookie);
    assert.ok(account);
    assert.equal(endpoint, '/user/account');
    return { code: 200, profile: { userId: account.userId } };
  });
  return { stateDir, accounts, calls, signal: new AbortController().signal };
}

test('总控必须显式选择账号与范围，默认只读且严格拒绝歧义参数', () => {
  const selected = parseDailyArgs(['--accounts=account6,account1', '--profile=musician']);
  assert.deepEqual(selected.accountIds, ['account6', 'account1']);
  assert.equal(selected.readOnly, true);
  assert.equal(selected.mode, 'check');
  assert.equal(parseDailyArgs(['--accounts=account6', '--profile=basic', '--run']).readOnly, false);
  for (const args of [
    [],
    ['--profile=signin'],
    ['--accounts=account1'],
    ['--accounts=account0', '--profile=basic'],
    ['--accounts=account1,account1', '--profile=basic'],
    ['--accounts=account1', '--profile=basic', '--profile=musician'],
    ['--accounts=account1', '--profile=basic', '--check', '--run'],
    ['--accounts=account1', '--profile=basic', '--artist=123'],
    ['--accounts=account1', '--profile=full'],
    ['--accounts=account1', '--profile=full', '--pair=account1,account6', '--artist=123'],
    ['--accounts=account1,account6', '--profile=full', '--pair=account4,account5', '--artist=123'],
    ['--help', '--run'],
  ])
    assert.throws(() => parseDailyArgs(args), runtime.TaskError);
  assert.deepEqual(parseDailyArgs(['--help']), { help: true, readOnly: true });
  assert.equal(
    parseDailyArgs([
      '--accounts=account1',
      '--profile=full',
      '--pair=account4,account6',
      '--artist=123',
    ]).target.artistId,
    123,
  );
});

test('一起听显式选择房主成员和作品歌手，默认只读且拒绝同号或猜测目标', () => {
  const selected = parseTogetherArgs(['--host=account6', '--member=account1', '--artist=123']);
  assert.deepEqual(selected.pair, ['account6', 'account1']);
  assert.equal(selected.readOnly, true);
  assert.deepEqual(selected.target, { artistId: 123 });
  for (const args of [
    [],
    ['--host=account1'],
    ['--host=account1', '--member=account1', '--artist=123'],
    ['--host=account1', '--member=account6'],
    ['--host=account1', '--member=account6', '--artist=0'],
    ['--host=account1', '--member=account6', '--artist=123', '--check', '--run'],
    ['--host=account1,account6', '--member=account4', '--artist=123'],
    ['--host=account1', '--member=account6', '--artist=123', '--status'],
  ])
    assert.throws(() => parseTogetherArgs(args), runtime.TaskError);
});

test('批量总控先核验所有真实身份，按UID隔离账本与所选角色', async (context) => {
  const scenario = fixture(context);
  const runs = [];
  const result = await runDailySelected(
    parseDailyArgs(['--accounts=account6,account1', '--profile=musician']),
    {
      ...scenario,
      run: async (options) => {
        assert.equal(scenario.calls.length, 2);
        runs.push(options);
        return runtime.result('completed', 'fixture');
      },
    },
  );
  assert.equal(result.status, 'completed');
  assert.deepEqual(
    runs.map((options) => options.accounts[0].slot),
    ['account6', 'account1'],
  );
  assert.deepEqual(
    runs.map((options) => options.accounts[0].id),
    ['account3', 'account3'],
  );
  assert.deepEqual(
    runs.map((options) => options.stateDir),
    [
      path.join(scenario.stateDir, 'profiles', '606'),
      path.join(scenario.stateDir, 'profiles', '101'),
    ],
  );
  assert.ok(runs.every((options) => options.readOnly && options.observeAds));
  assert.equal(JSON.stringify(result).includes('fixture-six'), false);
  assert.deepEqual(fs.readdirSync(scenario.stateDir), []);
});

test('任一账号错号或重复真实身份时整批在首个执行前拒绝', async (context) => {
  const scenario = fixture(context);
  let runs = 0;
  context.mock.method(runtime, 'createApi', () => async () => ({
    code: 200,
    profile: { userId: 606 },
  }));
  await assert.rejects(
    runDailySelected(parseDailyArgs(['--accounts=account6,account1', '--profile=basic', '--run']), {
      ...scenario,
      run: async () => {
        runs++;
      },
    }),
    /身份与配置/,
  );
  scenario.accounts[1].userId = 606;
  await assert.rejects(
    runDailySelected(parseDailyArgs(['--accounts=account6,account1', '--profile=basic', '--run']), {
      ...scenario,
      run: async () => {
        runs++;
      },
    }),
    /不同的账号身份/,
  );
  assert.equal(runs, 0);
});

test('完整总控按显式位置映射角色并传递歌手和各自账本', async (context) => {
  const scenario = fixture(context);
  const launcher = require('../lib/playback-launcher');
  const launches = [];
  context.mock.method(launcher, 'launchPlayback', async (mode, options) => {
    launches.push({ mode, ...options });
    return runtime.result('pending', 'fixture');
  });
  await runDailySelected(
    parseDailyArgs([
      '--accounts=account6',
      '--profile=full',
      '--pair=account4,account1',
      '--artist=123',
      '--run',
    ]),
    {
      ...scenario,
      run: async (options) => {
        assert.deepEqual(
          options.accounts.map((entry) => [entry.id, entry.slot]),
          [
            ['account1', 'account4'],
            ['account2', 'account1'],
            ['account3', 'account6'],
          ],
        );
        await options.playback('together');
        await options.playback('private-fm');
        return runtime.result('pending', 'fixture');
      },
    },
  );
  assert.deepEqual(
    launches.map((entry) => entry.slots),
    [['account4', 'account1'], ['account6']],
  );
  assert.deepEqual(
    launches.map((entry) => entry.target),
    [{ artistId: 123 }, undefined],
  );
  assert.equal(
    launches[0].ledgerDir,
    roomDirectory(scenario.stateDir, [scenario.accounts[2], scenario.accounts[1]]),
  );
  assert.equal(launches[1].ledgerDir, path.join(scenario.stateDir, 'profiles', '606'));
});

test('一起听将任意实际位置映射为角色并使用独立房间账本', async (context) => {
  const scenario = fixture(context);
  const together = require('../lib/together-playback');
  context.mock.method(together, 'runTogether', async (options) => {
    assert.equal(options.accounts.account1.slot, 'account6');
    assert.equal(options.accounts.account2.slot, 'account1');
    assert.equal(options.accounts.account1.cookie, 'fixture-six');
    assert.deepEqual(options.target, { artistId: 123 });
    assert.equal(
      options.stateDir,
      roomDirectory(scenario.stateDir, [scenario.accounts[0], scenario.accounts[1]]),
    );
    return runtime.result('completed', 'fixture');
  });
  const outcome = await runTogetherSelected(
    parseTogetherArgs(['--host=account6', '--member=account1', '--artist=123', '--run']),
    scenario,
  );
  assert.equal(outcome.status, 'completed');
});

test('真实总控引擎按所选A6和A1独立签到，反序重跑仍复用各自回执', async (context) => {
  const scenario = fixture(context);
  const submissions = [];
  context.mock.method(runtime, 'createApi', () => async (endpoint, parameters) => {
    const account = scenario.accounts.find((entry) => entry.cookie === parameters.cookie);
    assert.ok(account);
    if (endpoint === '/user/account') return { code: 200, profile: { userId: account.userId } };
    assert.ok(
      ['/daily_signin', '/vip/sign', '/yunbei/sign', '/vip/growthpoint/getall'].includes(endpoint),
    );
    submissions.push([account.id, endpoint]);
    return endpoint === '/vip/sign'
      ? { code: 200, signed: true, taskSign: { code: 200 }, checkinDetail: { code: 200 } }
      : { code: 200 };
  });
  const args = ['--accounts=account6,account1', '--profile=basic', '--run'];
  const outcome = await runDailySelected(parseDailyArgs(args), scenario);
  assert.equal(outcome.status, 'completed');
  assert.equal(submissions.length, 8);
  assert.deepEqual(
    submissions.map((entry) => entry[0]),
    [...Array(4).fill('account6'), ...Array(4).fill('account1')],
  );
  scenario.accounts.reverse();
  await runDailySelected(
    parseDailyArgs(['--accounts=account1,account6', '--profile=basic', '--run']),
    scenario,
  );
  assert.equal(submissions.length, 8);
  for (const owner of [606, 101]) {
    const state = runtime.readJson(
      path.join(scenario.stateDir, 'profiles', String(owner), 'daily-state.json'),
    );
    assert.equal(state.accountIds.account3, owner);
    assert.equal(state.finished, true);
  }
});

test('一起听执行失败仍释放共享身份锁，锁冲突时绝不启动播放器', async (context) => {
  const scenario = fixture(context);
  const leases = require('../lib/playback-lease');
  const together = require('../lib/together-playback');
  let released = 0;
  let started = 0;
  context.mock.method(leases, 'acquirePlayback', (directory, accounts) => {
    assert.equal(directory, scenario.stateDir);
    assert.deepEqual(
      accounts.map((entry) => entry.userId),
      [606, 101],
    );
    return () => released++;
  });
  context.mock.method(together, 'runTogether', async () => {
    started++;
    throw new runtime.TaskError('fixture failure');
  });
  const selected = parseTogetherArgs([
    '--host=account6',
    '--member=account1',
    '--artist=123',
    '--run',
  ]);
  await assert.rejects(runTogetherSelected(selected, scenario), /fixture failure/);
  assert.equal(released, 1);
  context.mock.method(leases, 'acquirePlayback', () => {
    throw new runtime.TaskError('fixture conflict');
  });
  await assert.rejects(runTogetherSelected(selected, scenario), /fixture conflict/);
  assert.equal(started, 1);
});

test('状态按所选账号隔离读取，无网络且拒绝账本错号', async (context) => {
  const scenario = fixture(context);
  context.mock.method(runtime, 'createApi', () => assert.fail('status不得创建网络接口'));
  const selected = parseDailyArgs(['--accounts=account6,account1', '--status']);
  const empty = await runDailySelected(selected, scenario);
  assert.equal(empty.status, 'pending');
  assert.deepEqual(
    empty.details.accounts.map((entry) => entry.accountId),
    ['account6', 'account1'],
  );
  assert.equal(scenario.calls.length, 0);
  fs.mkdirSync(path.join(scenario.stateDir, 'profiles', '606'), { recursive: true });
  fs.writeFileSync(
    path.join(scenario.stateDir, 'profiles', '606', 'daily-state.json'),
    JSON.stringify({
      version: 1,
      profile: 'basic',
      date: runtime.getCnDate(),
      accountIds: { account3: 101 },
      signinItems: {},
      claims: {},
      stages: {},
      finished: false,
    }),
  );
  await assert.rejects(runDailySelected(selected, scenario), /归属/);
});

for (const entry of ['daily-ctl.js', 'listen-loop.js']) {
  test(entry + ' 缺参或帮助不读取账号或创建接口，伪造内部锁不能执行', (context) => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-guard-'));
    context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const preload = path.join(directory, 'guard.cjs');
    fs.writeFileSync(
      preload,
      'const runtime=require(' +
        JSON.stringify(path.resolve(__dirname, '../lib/task-runtime')) +
        '); runtime.loadAccounts=()=>{throw new Error("ACCOUNT_READ");}; runtime.createApi=()=>{throw new Error("API_CREATED");};',
    );
    const valid =
      entry === 'daily-ctl.js'
        ? ['--accounts=account6', '--profile=basic']
        : ['--host=account6', '--member=account1', '--artist=123'];
    for (const [args, code] of [
      [[], 1],
      [['--help'], 0],
      [[...valid, '--run', '--lock-held'], 1],
    ]) {
      const result = spawnSync(
        process.execPath,
        ['--require', preload, path.resolve(__dirname, '..', entry), ...args],
        { encoding: 'utf8', env: { ...process.env, PROJECT_STATE_DIR: directory }, timeout: 5000 },
      );
      assert.equal(result.status, code, result.stderr);
      assert.doesNotMatch(result.stdout + result.stderr, /ACCOUNT_READ|API_CREATED/);
      if (args.includes('--lock-held')) assert.match(result.stderr, /实际继承/);
    }
    assert.deepEqual(fs.readdirSync(directory), ['guard.cjs']);
  });
}
