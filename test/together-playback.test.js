'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const runtime = require('../lib/task-runtime');
const { runTogether } = require('../lib/together-playback');

function fixture(options = {}) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'together-status-test-'));
  const calls = [];
  const waits = [];
  const mediaCalls = [];
  const logs = [];
  const accounts = {
    account1: { userId: 11, cookie: 'cookie-one' },
    account2: { userId: 22, cookie: 'cookie-two' },
    account3: { userId: 33, cookie: 'cookie-three' },
  };
  let created = false;
  let attempts = 0;
  const roomInfo = () => ({
    roomId: 'new-room',
    roomUsers: options.members ?? [{ userId: 11 }, { userId: 22 }],
  });
  const api = async (endpoint, parameters) => {
    calls.push({ endpoint, ...parameters });
    assert.notEqual(parameters.cookie, accounts.account3.cookie);
    const override = options.respond?.(endpoint, parameters, calls);
    if (override !== undefined) return override;
    switch (endpoint) {
      case '/user/account':
        return { code: 200, profile: { userId: parameters.cookie === 'cookie-one' ? 11 : 22 } };
      case '/artist/songs':
        return {
          code: 200,
          songs: options.pages?.[parameters.offset / 100] ?? [{ id: 101 }, { id: 102 }],
        };
      case '/listentogether/status':
        return {
          code: 200,
          data: {
            roomInfo: created
              ? { ...roomInfo(), roomId: options.statusRoom ?? 'new-room' }
              : (options.oldRooms?.[parameters.cookie] ?? null),
          },
        };
      case '/listentogether/room/check':
        return { code: 200, data: { status: 'NORMAL' } };
      case '/listentogether/room/create': {
        attempts++;
        const id = options.createIds?.[attempts - 1] ?? 'new-room';
        created = id === 'new-room';
        return { code: 200, data: { roomInfo: { roomId: id } } };
      }
      case '/song/url':
        return {
          code: 200,
          data: [
            {
              id: parameters.id,
              url: `https://media.example/${parameters.cookie}/${parameters.id}`,
            },
          ],
        };
      case '/scrobble/v1':
        return { code: 200, data: 'scrobble_v1 上报成功' };
      default:
        return { code: 200 };
    }
  };
  const wait = (ms, signal) => {
    waits.push(ms);
    if (ms === 60000) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort);
        reject(new Error('cancelled'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  };
  const playMedia = async (parameters) => {
    mediaCalls.push(parameters);
    return options.media
      ? options.media(parameters, mediaCalls.length)
      : { seconds: mediaCalls.length === 1 ? 12.25 : 13.75, completed: true };
  };
  const run = (overrides = {}) =>
    runTogether({
      api,
      accounts,
      target: { artistId: 606 },
      playMedia,
      wait,
      log: (event) => logs.push(event),
      random: () => 0.99,
      maxSongs: 1,
      stateDir,
      ...overrides,
    });
  return { calls, waits, mediaCalls, accounts, logs, run };
}

test('new room, same membership, separate URLs/cookies and actual completed seconds; A3 excluded', async () => {
  const f = fixture({
    oldRooms: { 'cookie-one': { roomId: 'old-one' }, 'cookie-two': { roomId: 'old-two' } },
  });
  const result = await f.run();
  assert.equal(result.status, 'completed');
  assert.equal(result.details.totalPlayed, 1);
  assert.equal(result.details.roomEnded, true);
  const ends = f.calls.filter((call) => call.endpoint === '/listentogether/end');
  assert.deepEqual(
    ends.map((call) => [call.roomId, call.cookie]),
    [
      ['old-one', 'cookie-one'],
      ['old-two', 'cookie-two'],
      ['new-room', 'cookie-one'],
    ],
  );
  assert.equal(
    f.calls.find((call) => call.endpoint === '/listentogether/room/create').refer,
    'search_music',
  );
  assert.deepEqual(
    f.calls.find((call) => call.endpoint === '/listentogether/accept'),
    { endpoint: '/listentogether/accept', roomId: 'new-room', inviterId: 11, cookie: 'cookie-two' },
  );
  assert.equal(
    f.calls.find((call) => call.endpoint === '/listentogether/sync/list/command').displayList,
    '101,102',
  );
  assert.deepEqual(
    f.calls.filter((call) => call.endpoint === '/song/url').map((call) => [call.id, call.cookie]),
    [
      [102, 'cookie-one'],
      [102, 'cookie-two'],
    ],
  );
  assert.equal(f.mediaCalls.length, 2);
  assert.match(f.mediaCalls[0].url, /cookie-one/);
  assert.match(f.mediaCalls[1].url, /cookie-two/);
  assert.ok(f.mediaCalls.every(({ signal }) => signal.aborted));
  assert.deepEqual(
    f.calls
      .filter((call) => call.endpoint === '/scrobble/v1')
      .map((call) => [call.cookie, call.time]),
    [
      ['cookie-one', 12.25],
      ['cookie-two', 13.75],
    ],
  );
  assert.ok(!JSON.stringify(result).includes('cookie-'));
  assert.ok(!f.calls.some((call) => /like|comment|relay/.test(call.endpoint)));
  assert.deepEqual(
    f.logs.map(({ event }) => event),
    ['room-created', 'room-ready', 'song-start', 'song-completed'],
  );
  assert.equal(f.logs[2].songId, 102);
  assert.equal(f.logs[2].roomId, 'new-room');
  assert.ok(!JSON.stringify(f.logs).includes('cookie-'));
});

test('media failure keeps original diagnostic when peer cancellation races it', async () => {
  const f = fixture({
    media: async (_parameters, index) => {
      if (index === 1) throw new runtime.TaskError('媒体下载连接失败，已停止');
      return new Promise(() => {});
    },
  });
  const result = await f.run();
  assert.equal(result.status, 'failed');
  assert.equal(result.message, '媒体下载连接失败，已停止');
  assert.equal(result.details.totalPlayed, 0);
});

test('all artist pages fetched and deduplicated before random selection', async () => {
  const f = fixture({
    pages: [
      Array.from({ length: 100 }, (_, index) => ({ id: index + 1 })),
      [{ id: 100 }, { id: 999 }],
    ],
  });
  const result = await f.run({ random: () => 0.99999 });
  assert.equal(result.status, 'completed');
  assert.equal(result.details.totalSongs, 101);
  assert.equal(result.details.playback[0].songId, 999);
  assert.deepEqual(
    f.calls
      .filter((call) => call.endpoint === '/artist/songs')
      .map((call) => [call.id, call.limit, call.offset]),
    [
      [606, 100, 0],
      [606, 100, 100],
    ],
  );
});

test('explicit more=true continues short pages; pagination failure never silently truncates', async () => {
  const f = fixture({
    respond: (endpoint, parameters) =>
      endpoint === '/artist/songs'
        ? { code: 200, songs: [{ id: parameters.offset + 1 }], more: parameters.offset === 0 }
        : undefined,
  });
  assert.equal((await f.run()).details.totalSongs, 2);
  const broken = fixture({
    respond: (endpoint, parameters) =>
      endpoint === '/artist/songs'
        ? parameters.offset === 0
          ? { code: 200, songs: [{ id: 1 }], more: true }
          : { code: 500 }
        : undefined,
  });
  assert.equal((await broken.run()).status, 'failed');
  assert.ok(!broken.calls.some((call) => call.endpoint === '/listentogether/room/create'));
});

test('rejects either old room ID with bounded retries and 60 second waits', async () => {
  const f = fixture({
    oldRooms: { 'cookie-one': { roomId: 'old-one' }, 'cookie-two': { roomId: 'old-two' } },
    createIds: ['old-two', 'old-one', 'new-room'],
  });
  assert.equal((await f.run()).status, 'completed');
  assert.deepEqual(
    f.waits.filter((ms) => ms === 60000),
    [60000, 60000],
  );
  const exhausted = fixture({
    oldRooms: { 'cookie-one': { roomId: 'old-one' } },
    createIds: Array(5).fill('old-one'),
  });
  assert.equal((await exhausted.run()).status, 'failed');
  assert.equal(
    exhausted.calls.filter((call) => call.endpoint === '/listentogether/room/create').length,
    5,
  );
  assert.equal(exhausted.waits.length, 4);
  assert.equal(exhausted.mediaCalls.length, 0);
});

test('rejects different rooms, missing members, A3 and expired checks; ends owned room', async (t) => {
  for (const options of [
    { statusRoom: 'wrong-room' },
    { members: [{ userId: 11 }] },
    { members: [{ userId: 11 }, { userId: 22 }, { userId: 33 }] },
    {
      respond: (endpoint) =>
        endpoint === '/listentogether/room/check'
          ? { code: 200, data: { status: 'EXPIRED' } }
          : undefined,
    },
  ]) {
    await t.test(JSON.stringify(options), async () => {
      const f = fixture(options);
      const result = await f.run();
      assert.equal(result.status, 'failed');
      assert.equal(result.details.roomEnded, true);
      assert.equal(f.mediaCalls.length, 0);
    });
  }
});

test('incomplete playback only reports the completed account using measured seconds', async () => {
  const f = fixture({
    media: async (_, index) => ({ seconds: index * 7.5, completed: index === 1 }),
  });
  const result = await f.run();
  assert.equal(result.status, 'pending');
  assert.equal(result.details.totalPlayed, 0);
  assert.deepEqual(
    f.calls
      .filter((call) => call.endpoint === '/scrobble/v1')
      .map((call) => [call.cookie, call.time]),
    [['cookie-one', 7.5]],
  );
});

test('media failure aborts peer, cleans sleep and room, and never scrobbles', async () => {
  const f = fixture({
    media: async (_, index) => {
      if (index === 1) throw new Error('secret media URL');
      return new Promise(() => {});
    },
  });
  const result = await f.run();
  assert.equal(result.status, 'failed');
  assert.equal(result.details.roomEnded, true);
  assert.ok(f.mediaCalls.every(({ signal }) => signal.aborted));
  assert.ok(!f.calls.some((call) => call.endpoint === '/scrobble/v1'));
  assert.ok(!JSON.stringify(result).includes('secret'));
});

test('both streams start concurrently; heartbeat uses each active account cookie then stops on abort', async () => {
  const controller = new AbortController();
  let sleeping = 0;
  const f = fixture({
    media: ({ onProgress }, index) => {
      onProgress(index === 1 ? 12.345 : 9.875);
      return new Promise(() => {});
    },
  });
  const result = await f.run({
    signal: controller.signal,
    wait: async (ms, signal) => {
      await nextTurn();
      assert.equal(ms, 15000);
      assert.equal(f.mediaCalls.length, 2);
      if (++sleeping === 1) return;
      assert.equal(sleeping, 2);
      assert.equal(signal.aborted, false);
      controller.abort();
    },
  });
  assert.equal(result.status, 'failed');
  assert.match(result.message, /取消/);
  assert.equal(result.details.roomEnded, true);
  assert.deepEqual(
    f.calls
      .filter((call) => call.endpoint === '/listentogether/heatbeat')
      .map((call) => [call.cookie, call.progress]),
    [
      ['cookie-one', 12345],
      ['cookie-two', 9875],
    ],
  );
  assert.ok(f.mediaCalls.every(({ signal }) => signal.aborted));
});

test('heartbeat API failure cancels both players and closes the room', async () => {
  const f = fixture({
    media: () => new Promise(() => {}),
    respond: (endpoint) =>
      endpoint === '/listentogether/heatbeat' ? { code: 200, data: { code: 500 } } : undefined,
  });
  let ticks = 0;
  const result = await f.run({
    wait: async () => {
      assert.equal(++ticks, 1);
      await nextTurn();
    },
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.details.roomEnded, true);
  assert.ok(f.mediaCalls.every(({ signal }) => signal.aborted));
});

test('heartbeat request timeout retries with backoff before failing the playback', async () => {
  let attempts = 0;
  const f = fixture({
    media: () => new Promise(() => {}),
    respond: (endpoint) => {
      if (endpoint !== '/listentogether/heatbeat') return undefined;
      attempts++;
      if (attempts < 4) throw new runtime.TaskError('/listentogether/heatbeat: 请求超时');
      return { code: 200, data: { code: 500 } };
    },
  });
  const result = await f.run({
    wait: async (ms) => {
      assert.ok([15000, 3000, 6000, 9000].includes(ms));
      await nextTurn();
    },
  });
  assert.equal(result.status, 'failed');
  assert.equal(attempts, 4);
  assert.equal(result.details.roomEnded, true);
  assert.ok(f.mediaCalls.every(({ signal }) => signal.aborted));
});

test('heartbeat HTTP 502 is retried inside the same room', async () => {
  let failures = 0;
  let release;
  const media = new Promise((resolve) => {
    release = resolve;
  });
  const f = fixture({
    media: async () => {
      await media;
      return { seconds: 10, completed: true };
    },
    respond: (endpoint) => {
      if (endpoint !== '/listentogether/heatbeat') return undefined;
      failures += 1;
      if (failures <= 2) throw new runtime.TaskError('/listentogether/heatbeat: HTTP 502');
      release();
      return { code: 200, data: { code: 200 } };
    },
  });
  const result = await f.run({ wait: async () => nextTurn() });
  assert.equal(result.status, 'completed');
  assert.equal(result.details.roomEnded, true);
  assert.ok(failures >= 3);
  assert.equal(f.calls.filter((call) => call.endpoint === '/listentogether/room/create').length, 1);
});

test('FULL is valid only with the same room and exact account1/account2 membership', async () => {
  for (const members of [
    [{ userId: 11 }, { userId: 22 }],
    [{ userId: 11 }, { userId: 33 }],
  ]) {
    const f = fixture({
      members,
      respond: (endpoint) =>
        endpoint === '/listentogether/room/check'
          ? { code: 200, data: { status: 'FULL' } }
          : undefined,
    });
    const result = await f.run();
    assert.equal(result.status, members[1].userId === 22 ? 'completed' : 'failed');
    assert.equal(result.details.roomEnded, true);
  }
});

test('heartbeat progress stays per account, ignores invalid/regressing callbacks and stops for finished media', async () => {
  let finishFirst;
  const controller = new AbortController();
  const f = fixture({
    media: ({ onProgress }, index) => {
      onProgress(index === 1 ? 3.25 : 8.125);
      for (const value of [NaN, Infinity, -1, '999', 1, Number.MAX_VALUE]) onProgress(value);
      return new Promise((resolve) => {
        if (index === 1) finishFirst = resolve;
      });
    },
  });
  let ticks = 0;
  const result = await f.run({
    signal: controller.signal,
    wait: async () => {
      await nextTurn();
      ticks++;
      if (ticks === 1) return;
      if (ticks === 2) {
        finishFirst({ seconds: 3.25, completed: true });
        await nextTurn();
        f.mediaCalls[0].onProgress(1000);
        return;
      }
      assert.equal(ticks, 3);
      controller.abort();
    },
  });
  assert.equal(result.status, 'failed');
  assert.deepEqual(
    f.calls
      .filter(({ endpoint }) => endpoint === '/listentogether/heatbeat')
      .map(({ cookie, progress }) => [cookie, progress]),
    [
      ['cookie-one', 3250],
      ['cookie-two', 8125],
      ['cookie-two', 8125],
    ],
  );
});

test('scrobble requires actual success receipt despite code 200 PLV/PLD errors', async (t) => {
  for (const receipt of [
    { code: 200, msg: 'PLV 上报失败 (rate=0)', details: { code: 200 } },
    { code: 200, msg: 'PLV 成功但 PLD 失败', details: { plv: { code: 200 }, pld: { code: 200 } } },
    { code: 200, data: { PLV: false, PLD: false } },
    { code: 200 },
    { code: 200, data: 'scrobble_v1 上报成功', msg: 'PLD 失败' },
  ]) {
    await t.test(JSON.stringify(receipt), async () => {
      const f = fixture({
        respond: (endpoint) => (endpoint === '/scrobble/v1' ? receipt : undefined),
      });
      const result = await f.run();
      assert.equal(result.status, 'failed');
      assert.match(result.message, /PLV\/PLD/);
      assert.equal(result.details.totalPlayed, 1); // Real media completion is retained.
      assert.equal(result.details.roomEnded, true);
      assert.ok(!f.logs.some(({ event }) => event === 'song-completed'));
    });
  }
});

test('transport bound to aborted signal can reject cleanup; failed closure is explicit', async () => {
  const controller = new AbortController();
  const f = fixture({
    media: () => new Promise(() => {}),
    respond: (endpoint) => {
      if (endpoint === '/listentogether/end') controller.signal.throwIfAborted();
    },
  });
  const result = await f.run({
    signal: controller.signal,
    wait: async () => {
      await nextTurn();
      controller.abort();
    },
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.details.roomEnded, false);
  assert.match(result.message, /房间关闭失败/);
  assert.equal(f.calls.filter(({ endpoint }) => endpoint === '/listentogether/end').length, 1);
  assert.ok(f.mediaCalls.every(({ signal }) => signal.aborted));
});

test('abort before run does no work and invalid media never reports completion', async () => {
  const controller = new AbortController();
  controller.abort();
  const f = fixture();
  assert.equal((await f.run({ signal: controller.signal })).status, 'failed');
  assert.equal(f.calls.length, 0);
  const invalid = fixture({ media: async () => ({ completed: true, seconds: NaN }) });
  assert.equal((await invalid.run()).status, 'failed');
  assert.ok(!invalid.calls.some((call) => call.endpoint === '/scrobble/v1'));
});

test('cleanup failure returns failed even after media completion', async () => {
  const f = fixture({
    respond: (endpoint) => (endpoint === '/listentogether/end' ? { code: 500 } : undefined),
  });
  const result = await f.run();
  assert.equal(result.status, 'failed');
  assert.equal(result.details.roomEnded, false);
});
