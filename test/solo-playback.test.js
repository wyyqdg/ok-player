'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runSolo } = require('../lib/solo-playback');
const runtime = require('../lib/task-runtime');

const DATE = '2026-08-22';
const instant = () => new Date('2026-08-22T04:00:00Z');
const progress = (seconds, extra = {}) => ({
  code: 200,
  data: [
    { actionType: 618, taskPointDetail: [{ progressRate: seconds, sumTarget: 1800 }], ...extra },
  ],
});

function fixture(t, options = {}) {
  const readDirectory = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (directory, ...args) =>
    directory === '/proc' ? [] : readDirectory.call(fs, directory, ...args),
  );
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solo-playback-test-'));
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const calls = [];
  const events = [];
  const waits = [];
  const mediaCalls = [];
  const logs = [];
  let checks = 0;
  let queues = 0;
  const save = (name, value) => fs.writeFileSync(path.join(stateDir, name), JSON.stringify(value));
  const read = (name) => JSON.parse(fs.readFileSync(path.join(stateDir, name), 'utf8'));
  if (options.daily) save('a3-daily-count.json', options.daily);
  if (options.songs) save('a3-played-songs.json', options.songs);
  const api = async (endpoint, parameters) => {
    calls.push({ endpoint, ...parameters });
    events.push(endpoint);
    assert.equal(parameters.cookie, 'only-selected-account');
    assert.ok(
      ['/radio/fm/personal', '/song/url', '/scrobble/v1', '/yunbei/tasks'].includes(endpoint),
    );
    const override = options.respond?.(endpoint, parameters);
    if (override !== undefined) return override;
    if (endpoint === '/yunbei/tasks') return progress(checks++ ? (options.after ?? 1800) : 0);
    if (endpoint === '/radio/fm/personal') {
      const data = options.queues?.[queues++] ?? [{ id: 101 }, { id: 102 }];
      return { code: 200, data };
    }
    if (endpoint === '/song/url')
      return {
        code: 200,
        data: [{ id: parameters.id, url: `https://audio.example/${parameters.id}` }],
      };
    return { code: 200, data: 'scrobble_v1 上报成功' };
  };
  const run = (mode = 'random', overrides = {}) =>
    runSolo(mode, {
      api,
      account: { id: 'account6', userId: 66, cookie: 'only-selected-account' },
      stateDir,
      now: instant,
      playMedia: async (parameters) => {
        mediaCalls.push(parameters);
        events.push('media');
        return options.media ? options.media(parameters) : { seconds: 17.25, completed: true };
      },
      wait: async (ms) => {
        waits.push(ms);
      },
      log: (entry) => logs.push(entry),
      ...overrides,
    });
  return { stateDir, calls, events, waits, mediaCalls, logs, save, read, run };
}

test('private FM already complete uses existing platform progress checks and never plays', async (t) => {
  const f = fixture(t, {
    respond: (endpoint) => (endpoint === '/yunbei/tasks' ? progress(1800) : undefined),
  });
  const result = await f.run('private-fm');
  assert.equal(result.status, 'completed');
  assert.deepEqual(f.events, ['/yunbei/tasks']);
  assert.equal(result.details.progress.seconds, 1800);
  assert.deepEqual(fs.readdirSync(f.stateDir), []);
});

test('private FM sequential real media precedes scrobble with exact measured seconds and source', async (t) => {
  let polls = 0;
  const f = fixture(t, {
    respond: (endpoint) =>
      endpoint === '/yunbei/tasks' ? progress(++polls === 3 ? 1800 : 0) : undefined,
  });
  const result = await f.run('private-fm');
  assert.equal(result.status, 'completed');
  assert.equal(result.details.totalPlayed, 2);
  assert.deepEqual(f.events, [
    '/yunbei/tasks',
    '/radio/fm/personal',
    '/song/url',
    'media',
    '/scrobble/v1',
    '/yunbei/tasks',
    '/song/url',
    'media',
    '/scrobble/v1',
    '/yunbei/tasks',
  ]);
  assert.deepEqual(
    f.calls.filter((call) => call.endpoint === '/scrobble/v1'),
    [101, 102].map((id) => ({
      endpoint: '/scrobble/v1',
      id,
      sourceid: id,
      source: 'personal_fm',
      time: 17.25,
      cookie: 'only-selected-account',
    })),
  );
  assert.equal(result.details.seconds, 34.5);
  assert.ok(!JSON.stringify(result).includes('only-selected-account'));
});

test('private FM never substitutes locally accumulated seconds for confirmation and caps at 40', async (t) => {
  const f = fixture(t, { after: 0, media: async () => ({ seconds: 1801, completed: true }) });
  const result = await f.run('private-fm');
  assert.equal(result.status, 'pending');
  assert.equal(f.mediaCalls.length, 40);
  assert.equal(f.calls.filter((call) => call.endpoint === '/yunbei/tasks').length, 41);
});

test('missing private FM task remains pending and an empty queue has bounded retries', async (t) => {
  const f = fixture(t, {
    respond: (endpoint) =>
      endpoint === '/yunbei/tasks'
        ? { code: 200, data: [] }
        : endpoint === '/radio/fm/personal'
          ? { code: 200, data: [] }
          : undefined,
  });
  assert.equal((await f.run('private-fm')).status, 'pending');
  assert.equal(f.calls.filter((call) => call.endpoint === '/radio/fm/personal').length, 5);
  assert.equal(f.mediaCalls.length, 0);
});

test('random skips ledger songs and queue duplicates and stops strictly at daily 200', async (t) => {
  const f = fixture(t, {
    daily: { date: DATE, count: 198 },
    songs: ['100'],
    queues: [[{ id: 100 }, { id: 101 }, { id: '101' }, { id: 102 }, { id: 103 }]],
  });
  const result = await f.run();
  assert.equal(result.status, 'completed');
  assert.equal(result.details.totalPlayed, 2);
  assert.deepEqual(f.read('a3-played-songs.json'), [100, 101, 102]);
  assert.deepEqual(f.read('a3-daily-count.json'), { date: DATE, count: 200 });
  assert.equal(f.mediaCalls.length, 2);
  assert.ok(!fs.existsSync(path.join(f.stateDir, 'a3-playback.lock')));
});

test('daily cap including legacy counts above 200 does no API or media work', async (t) => {
  for (const count of [200, 203]) {
    const f = fixture(t, { daily: { date: '2026/8/22', count }, songs: [] });
    assert.equal((await f.run()).status, 'completed');
    assert.equal(f.calls.length, 0);
    assert.equal(f.read('a3-daily-count.json').count, count);
  }
});

test('new Shanghai day resets daily budget and preserves lifetime unheard ledger', async (t) => {
  const f = fixture(t, { daily: { date: DATE, count: 200 }, songs: [101] });
  const result = await f.run('random', { now: () => new Date('2026-08-22T16:00:00Z') });
  assert.equal(result.status, 'pending');
  assert.deepEqual(f.read('a3-daily-count.json'), { date: '2026-08-23', count: 1 });
  assert.deepEqual(f.read('a3-played-songs.json'), [101, 102]);
  assert.equal(f.mediaCalls.length, 1);
});

test('only previously unheard songs are played; repeated queues terminate after five misses', async (t) => {
  const f = fixture(t, { songs: [101, 102] });
  assert.equal((await f.run()).status, 'pending');
  assert.equal(f.calls.length, 5);
  assert.equal(f.mediaCalls.length, 0);
  assert.deepEqual(fs.readdirSync(f.stateDir), ['a3-played-songs.json']);
});

test('ledger remains untouched during playback and until scrobble is accepted', async (t) => {
  let f;
  f = fixture(t, {
    daily: { date: DATE, count: 199 },
    songs: [100],
    media: async () => {
      assert.deepEqual(f.read('a3-played-songs.json'), [100]);
      assert.equal(f.read('a3-daily-count.json').count, 199);
      return { seconds: 2.125, completed: true };
    },
    respond: (endpoint) => {
      if (endpoint === '/scrobble/v1') {
        assert.equal(f.read('a3-daily-count.json').count, 199);
        return { code: 200, data: { success: false } };
      }
    },
  });
  assert.equal((await f.run()).status, 'failed');
  assert.deepEqual(f.read('a3-played-songs.json'), [100]);
  assert.equal(f.read('a3-daily-count.json').count, 199);
});

test('incomplete, invalid, and failed media never scrobble or save a ledger', async (t) => {
  for (const media of [
    async () => ({ seconds: 12, completed: false }),
    async () => ({ seconds: 0, completed: true }),
    async () => ({ seconds: NaN, completed: true }),
    async () => ({ seconds: '20', completed: true }),
    async () => {
      throw new Error('secret URL');
    },
  ]) {
    const f = fixture(t, { media });
    const result = await f.run();
    assert.notEqual(result.status, 'completed');
    assert.ok(!f.calls.some((call) => call.endpoint === '/scrobble/v1'));
    assert.deepEqual(fs.readdirSync(f.stateDir), []);
    assert.ok(!JSON.stringify(result).includes('secret'));
  }
});

test('unavailable, trial and invalid protocol URLs never start media', async (t) => {
  for (const data of [
    [],
    [{ id: 101, url: null }],
    [{ id: 101, url: 'https://audio.example', freeTrialInfo: {} }],
    [{ id: 101, url: 'file:///audio' }],
  ]) {
    const f = fixture(t, {
      respond: (endpoint) => (endpoint === '/song/url' ? { code: 200, data } : undefined),
    });
    assert.equal((await f.run()).status, 'failed');
    assert.equal(f.mediaCalls.length, 0);
  }
});

test('abort before starting and during a media adapter that ignores signal saves nothing', async (t) => {
  const controller = new AbortController();
  const f = fixture(t);
  controller.abort();
  assert.equal((await f.run('random', { signal: controller.signal })).status, 'failed');
  assert.equal(f.calls.length, 0);
  const active = new AbortController();
  const g = fixture(t, {
    media: () => {
      active.abort();
      return new Promise(() => {});
    },
  });
  const result = await g.run('random', { signal: active.signal });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /取消/);
  assert.deepEqual(fs.readdirSync(g.stateDir), []);
});

test('crossing midnight during media stops without scrobbling or counting the song', async (t) => {
  let date = instant();
  const f = fixture(t, {
    media: async () => {
      date = new Date('2026-08-22T16:00:00Z');
      return { seconds: 23, completed: true };
    },
  });
  assert.equal((await f.run('random', { now: () => date })).status, 'pending');
  assert.ok(!f.calls.some((call) => call.endpoint === '/scrobble/v1'));
  assert.deepEqual(fs.readdirSync(f.stateDir), []);
});

test('a scrobble accepted across midnight is saved to the reserved day then run stops', async (t) => {
  let date = instant();
  const f = fixture(t, {
    respond: (endpoint) => {
      if (endpoint === '/scrobble/v1') date = new Date('2026-08-22T16:00:00Z');
    },
  });
  assert.equal((await f.run('random', { now: () => date })).status, 'pending');
  assert.deepEqual(f.read('a3-daily-count.json'), { date: DATE, count: 1 });
  assert.deepEqual(f.read('a3-played-songs.json'), [101]);
});

test('corrupt and future ledgers fail closed without replacement', async (t) => {
  for (const daily of [
    { date: DATE, count: -1 },
    { date: DATE, count: 1.5 },
    { date: '2026-02-30', count: 1 },
    { date: '2026-08-23', count: 0 },
  ]) {
    const f = fixture(t, { daily });
    assert.equal((await f.run()).status, 'failed');
    assert.deepEqual(f.read('a3-daily-count.json'), daily);
    assert.equal(f.calls.length, 0);
  }
  const f = fixture(t, { songs: ['bad-id'] });
  assert.equal((await f.run()).status, 'failed');
  assert.deepEqual(f.read('a3-played-songs.json'), ['bad-id']);
});

test('concurrent random runs cannot share daily budget', async (t) => {
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const f = fixture(t, {
    daily: { date: DATE, count: 199 },
    media: () => {
      started();
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const first = f.run();
  await ready;
  assert.equal((await f.run()).status, 'pending');
  assert.equal(f.mediaCalls.length, 1);
  release({ seconds: 10, completed: true });
  assert.equal((await first).status, 'completed');
});

test('bad mode or missing selected account fails before API work', async (t) => {
  const f = fixture(t);
  assert.equal((await f.run('together')).status, 'failed');
  assert.equal((await f.run('random', { account: undefined })).status, 'failed');
  assert.equal(f.calls.length, 0);
});

test('显式选择的账号独立执行，缺失或无效时不回退到旧账号角色', async (context) => {
  const scenario = fixture(context, {
    respond: (endpoint) => (endpoint === '/yunbei/tasks' ? progress(1800) : undefined),
  });
  const unrelated = new Proxy(
    {},
    {
      get() {
        throw new Error('Unselected account accessed');
      },
    },
  );
  const outcome = await scenario.run('private-fm', { accounts: unrelated });
  assert.equal(outcome.status, 'completed');
  assert.deepEqual(outcome.details.accounts, { account6: 66 });
  for (const account of [undefined, null, {}, { id: 'account0', userId: 66, cookie: 'fixture' }]) {
    const calls = scenario.calls.length;
    const rejected = await scenario.run('private-fm', { account, accounts: unrelated });
    assert.equal(rejected.status, 'failed');
    assert.equal(scenario.calls.length, calls);
  }
});

test('backend PLV or PLD failure with code 200 never commits ledgers', async (t) => {
  for (const msg of ['PLV 上报失败 (rate=0)', 'PLV 成功但 PLD 失败', 'PLD error', undefined]) {
    const f = fixture(t, {
      respond: (endpoint) =>
        endpoint === '/scrobble/v1' ? { code: 200, msg, details: {} } : undefined,
    });
    assert.equal((await f.run()).status, 'failed');
    assert.deepEqual(fs.readdirSync(f.stateDir), []);
  }
});

for (const ledger of ['a3-daily-count.json', 'a3-played-songs.json']) {
  test('状态写入失败原样传播且释放随机播放锁：' + ledger, async (context) => {
    const current = fixture(context, { daily: { date: DATE, count: 199 } });
    const failure = new runtime.StateError('fixture disk failure');
    const write = runtime.writeJson;
    context.mock.method(runtime, 'writeJson', (file, value) => {
      if (file === path.join(current.stateDir, ledger)) throw failure;
      return write(file, value);
    });
    await assert.rejects(current.run(), (error) => error === failure);
    assert.equal(current.calls.filter((call) => call.endpoint === '/scrobble/v1').length, 1);
    assert.equal(fs.existsSync(path.join(current.stateDir, 'a3-playback.lock')), false);
    assert.equal(
      current.read('a3-daily-count.json').count,
      ledger === 'a3-daily-count.json' ? 199 : 200,
    );
  });
}

test('abort interrupts an injected API or retry wait that ignores signal', async (t) => {
  for (const stage of ['api', 'wait']) {
    const controller = new AbortController();
    const f = fixture(t, {
      songs: [101, 102],
      respond: (endpoint) => {
        if (stage === 'api' && endpoint === '/radio/fm/personal') {
          controller.abort();
          return new Promise(() => {});
        }
      },
    });
    const result = await f.run('random', {
      signal: controller.signal,
      wait: () => {
        controller.abort();
        return new Promise(() => {});
      },
    });
    assert.equal(result.status, 'failed');
    assert.match(result.message, /取消/);
    assert.deepEqual(f.read('a3-played-songs.json'), [101, 102]);
    assert.ok(!fs.existsSync(path.join(f.stateDir, 'a3-playback.lock')));
  }
});
