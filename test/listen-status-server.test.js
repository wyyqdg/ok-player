const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { startStatusServer } = require('../lib/listen-status-server');

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'listen-status-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stateFile = path.join(dir, 'state.json');
  const server = await startStatusServer({ stateFile, port: 0, host: '127.0.0.1' });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    server,
    stateFile,
    write: (state) => fs.writeFileSync(stateFile, JSON.stringify(state)),
    get: (route = '/api/status', options) =>
      fetch(`http://127.0.0.1:${server.address().port}${route}`, options),
  };
}

test('导入不启动服务或读取配置', () => {
  const result = spawnSync(
    process.execPath,
    [
      '-e',
      `require('node:http').createServer = () => { throw Error('side effect'); };
       require('./lib/task-runtime').readJson = () => { throw Error('side effect'); };
       require('./lib/listen-status-server');`,
    ],
    { cwd: path.resolve(__dirname, '..'), timeout: 5000, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '');
});

test('缺失、损坏和非法状态安全回退，运行期间重新读取', async (t) => {
  const app = await fixture(t);
  assert.equal(app.server.listening, true);
  for (const content of [undefined, '{', 'null', '[]', '42']) {
    if (content !== undefined) fs.writeFileSync(app.stateFile, content);
    const response = await app.get();
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /application\/json/);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const state = await response.json();
    assert.equal(state.running, false);
    assert.equal(state.status, 'idle');
  }
  app.write({ running: true, status: 'playing', currentSongName: '新歌曲' });
  assert.equal((await (await app.get()).json()).currentSongName, '新歌曲');
});

test('仅返回白名单字段，嵌套账号、cookie及非法类型不泄露', async (t) => {
  const app = await fixture(t);
  const secret = 'SECRET-COOKIE';
  app.write({
    pid: 42,
    running: true,
    status: 'playing',
    updatedAt: new Date().toISOString(),
    roomId: 'room-1',
    members: [123, '456', { uid: 789, cookie: secret }],
    artistId: 7,
    totalSongs: 10,
    totalPlayed: 2,
    maxSongs: 5,
    currentSongId: 9,
    currentSongName: '歌名',
    progress: { account1: 30, account2: 28, cookie: secret, account3: secret },
    lastError: { cookie: secret },
    accounts: [{ cookie: secret }],
    cookie: secret,
    history: [
      {
        songId: 8,
        songName: '上一首',
        seconds: { account1: 60, account2: 59, cookie: secret },
        completedAt: '2026-01-01T00:00:00Z',
        cookie: secret,
      },
      null,
    ],
  });
  const response = await app.get();
  const raw = await response.text();
  assert.equal(raw.includes(secret), false);
  assert.equal(raw.includes('cookie'), false);
  assert.equal(raw.includes('accounts'), false);
  const state = JSON.parse(raw);
  assert.deepEqual(
    Object.keys(state).sort(),
    [
      'artistId',
      'currentSongId',
      'currentSongName',
      'history',
      'lastError',
      'maxSongs',
      'members',
      'pid',
      'progress',
      'roomId',
      'running',
      'stale',
      'status',
      'totalPlayed',
      'totalSongs',
      'updatedAt',
    ].sort(),
  );
  assert.deepEqual(state.members, [123, '456']);
  assert.deepEqual(state.progress, { account1: 30, account2: 28 });
  assert.equal(state.lastError, '');
  assert.deepEqual(state.history, [
    {
      songId: 8,
      songName: '上一首',
      seconds: { account1: 60, account2: 59 },
      completedAt: '2026-01-01T00:00:00Z',
    },
  ]);
  assert.equal((await (await app.get('/')).text()).includes(secret), false);
});

test('超过60秒的ISO及毫秒时间戳显示未知并停止运行', async (t) => {
  const app = await fixture(t);
  for (const updatedAt of [Date.now() - 61000, new Date(Date.now() - 61000).toISOString()]) {
    app.write({ running: true, status: 'playing', updatedAt });
    const state = await (await app.get()).json();
    assert.equal(state.stale, true);
    assert.equal(state.running, false);
    assert.equal(state.status, 'unknown');
    assert.match(await (await app.get('/')).text(), /已过期，状态未知/);
  }
  app.write({ running: true, status: 'playing', updatedAt: Date.now() });
  const state = await (await app.get()).json();
  assert.equal(state.stale, false);
  assert.equal(state.running, true);
  assert.equal(state.status, 'playing');
});

test('初始页面转义所有动态文本，轮询使用textContent安全更新', async (t) => {
  const app = await fixture(t);
  const attack = `<img src=x onerror="alert('x')">&</script>`;
  app.write({
    currentSongName: attack,
    roomId: attack,
    members: [1, 2],
    status: attack,
    lastError: attack,
    progress: { account1: 12, account2: 13 },
    history: [{ songId: attack, songName: attack, completedAt: attack }],
  });
  const html = await (await app.get('/')).text();
  assert.equal(html.includes(attack), false);
  assert.match(
    html,
    /&lt;img src=x onerror=&quot;alert\(&#39;x&#39;\)&quot;&gt;&amp;&lt;\/script&gt;/,
  );
  assert.match(html, /class="song-name big"/);
  assert.match(html, /房间用户\(2\)/);
  assert.match(html, /lang="zh-CN"/);
  assert.match(html, /role="status"/);
  assert.equal(html.includes('innerHTML'), false);
  const elements = new Map();
  const element = () => ({
    textContent: '',
    children: [],
    appendChild(child) {
      this.children.push(child);
    },
    replaceChildren(...children) {
      this.children = children;
    },
  });
  const intervals = [];
  const fetches = [];
  let state = await (await app.get()).json();
  let fail = false;
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], {
    document: {
      getElementById(name) {
        if (!elements.has(name)) elements.set(name, element());
        return elements.get(name);
      },
      createElement: element,
      addEventListener() {},
    },
    setInterval(callback, delay) {
      intervals.push({ callback, delay });
    },
    AbortController,
    setTimeout,
    clearTimeout,
    URL,
    location: { href: app.base || 'http://localhost/' },
    async fetch(url, options) {
      assert.equal(url.pathname, '/api/status');
      assert.ok(url.searchParams.has('_t'));
      assert.equal(options.cache, 'no-store');
      assert.equal(options.signal.aborted, false);
      fetches.push(options);
      if (fail) throw new Error('offline');
      return { ok: true, json: async () => state };
    },
  });
  assert.deepEqual(
    intervals.map(({ delay }) => delay),
    [3000, 1000],
  );
  assert.equal(fetches.length, 1);
  assert.match(elements.get('clock').textContent, /^北京时间 /);
  await new Promise((resolve) => setImmediate(resolve));
  const poll = intervals[0].callback;
  assert.equal(elements.get('song-name').textContent, attack);
  assert.equal(elements.get('history').children[0].children[0].textContent, attack);
  assert.equal(elements.get('account1').textContent, '12 秒');
  elements.get('clock').textContent = '';
  intervals[1].callback();
  assert.match(elements.get('clock').textContent, /^北京时间 /);
  assert.equal(fetches.length, 1);
  app.write({ currentSongName: '下一首' });
  state = await (await app.get()).json();
  await poll();
  assert.equal(fetches.length, 2);
  assert.equal(elements.get('song-name').textContent, '下一首');
  assert.equal(elements.get('history').children[0].children[0].textContent, '暂无播放历史');
  fail = true;
  await poll();
  assert.match(elements.get('connection').textContent, /更新失败/);
});

test('只允许GET，未知路由404，所有响应禁止缓存', async (t) => {
  const app = await fixture(t);
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']) {
    const response = await app.get('/api/status', { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.text();
  }
  for (const route of ['/missing', '/api/status/']) {
    const response = await app.get(route);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.text();
  }
  assert.equal((await app.get('/?view=status')).headers.get('cache-control'), 'no-store');
  assert.equal((await app.get('/api/status?refresh=1')).status, 200);
  await assert.rejects(
    startStatusServer({
      stateFile: app.stateFile,
      port: app.server.address().port,
      host: '127.0.0.1',
    }),
    { code: 'EADDRINUSE' },
  );
});
