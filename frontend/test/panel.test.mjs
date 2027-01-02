import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { build } from 'vite';

let bundle;
before(async () => {
  const result = await build({
    root: fileURLToPath(new URL('..', import.meta.url)),
    logLevel: 'silent',
    build: {
      write: false,
      rolldownOptions: {
        input: fileURLToPath(new URL('../src/main.tsx', import.meta.url)),
        output: { format: 'iife' },
      },
    },
  });
  bundle = result.output.find((item) => item.type === 'chunk' && item.isEntry).code;
});

function snapshot() {
  return {
    day: '2026-12-29',
    now: '2026-12-29T00:10:00.000Z',
    accounts: ['account3', 'account1', 'account2'].map((id) => ({ id, bound: id === 'account3' })),
    schedule: {
      accountId: 'account3',
      pair: [],
      enabled: false,
      time: '08:30',
      profile: 'signin',
      nextAt: null,
      revision: 0,
    },
    nextAccountId: 'account4',
    accountsRevision: 'first',
    historyAccountIds: [],
    queued: [],
    otherPlans: {},
    workers: [],
    queueSchedules: ['account3', 'account1', 'account2'].map((accountId) => ({
      accountId,
      pair: [],
      enabled: false,
      time: '08:30',
      profile: 'queue',
      revision: 0,
      nextAt: null,
    })),
    supportsPlayback: true,
    history: [],
    latest: null,
    executed: null,
    routeCount: 22,
    upstreamCount: 21,
    apiVersion: '4.42.1',
    apiMode: 'builtin',
    canImport: false,
  };
}
async function until(condition) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (condition()) return;
    await wait(15);
  }
  assert.fail('未等到界面状态：' + String(condition));
}
function mount(context, options = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: (options.origin ?? 'http://localhost:8787') + '/' + (options.hash ?? ''),
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const { document } = window;
  const calls = [];
  const data = options.data ?? snapshot();
  const errors = [];
  window.addEventListener('error', (event) => errors.push(event.message));
  context.after(() => {
    window.close();
    assert.deepEqual(errors, []);
  });
  Object.assign(window, { AbortSignal, AbortController });
  window.HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  window.HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  let authenticated = options.loggedIn ?? true;
  window.fetch = async (path, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({
      path,
      method: init.method,
      body,
      headers: init.headers,
      credentials: init.credentials,
    });
    if (path === '/control/login') {
      if (body.secret !== 'demo-for-ui-test-only')
        return Response.json({ error: '管理密钥有误' }, { status: 401 });
      authenticated = true;
      return Response.json({ ok: true });
    }
    if (!authenticated) return Response.json({ error: '请登录' }, { status: 401 });
    if (path === '/control/logout') {
      authenticated = false;
      return Response.json({ ok: true });
    }
    const planFor = (accountId) =>
      accountId === 'account3'
        ? data.schedule
        : (data.otherPlans[accountId] ?? {
            accountId,
            pair: [],
            enabled: false,
            profile: 'signin',
            revision: 0,
            time: '08:30',
            nextAt: null,
          });
    if (path === '/control/overview') {
      await options.beforeOverview?.();
      return Response.json({ ...data, schedules: data.accounts.map((entry) => planFor(entry.id)) });
    }
    if (path === '/control/listening-lists') {
      const override = await options.listsReply?.(init.method, body);
      if (override) return override;
      data.listeningLists ??= {};
      const savedFor = (id) => data.listeningLists[id] ?? { revision: 0, songs: [] };
      if (init.method === 'PUT') {
        if (
          body.accountsRevision !== data.accountsRevision ||
          body.accountIds.some((id) => body.revisions[id] !== savedFor(id).revision)
        )
          return Response.json(
            { error: '听众清单已在其他窗口更新，请重新读取后再修改' },
            { status: 409 },
          );
        for (const id of body.accountIds) {
          const previous = savedFor(id);
          const songs =
            body.operation === 'replace'
              ? body.songs
              : [
                  ...new Map(
                    [...previous.songs, ...body.songs].map((song) => [song.id, song]),
                  ).values(),
                ];
          data.listeningLists[id] = { revision: previous.revision + 1, songs };
        }
      }
      return Response.json({
        accountsRevision: data.accountsRevision,
        lists: data.accounts
          .filter((account) => account.bound)
          .map((account) => ({ accountId: account.id, ...savedFor(account.id) })),
      });
    }
    if (path === '/control/schedule' && body.profile === 'musician') {
      const index = data.musicianSchedules.findIndex((item) => item.accountId === body.accountId);
      const previous = data.musicianSchedules[index];
      if (body.revision !== previous.revision)
        return Response.json({ error: '计划已更新' }, { status: 409 });
      data.musicianSchedules[index] = { ...previous, ...body, revision: body.revision + 1 };
      return Response.json(data.musicianSchedules[index]);
    }
    if (path === '/control/schedule') {
      if (body.profile === 'queue') {
        const index = data.queueSchedules.findIndex((plan) => plan.accountId === body.accountId);
        const previous = data.queueSchedules[index];
        if (body.revision !== previous.revision)
          return Response.json({ error: '计划已更新' }, { status: 409 });
        const saved = {
          ...previous,
          ...body,
          revision: previous.revision + 1,
          nextAt: body.enabled ? '2026-12-29T01:45:00Z' : null,
        };
        data.queueSchedules[index] = saved;
        return Response.json(saved);
      }
      if (body.revision !== planFor(body.accountId).revision)
        return Response.json({ error: '计划已更新' }, { status: 409 });
      const saved = {
        ...body,
        revision: body.revision + 1,
        nextAt: body.enabled ? '2026-12-29T01:45:00Z' : null,
      };
      if (body.accountId === 'account3') data.schedule = saved;
      else data.otherPlans[body.accountId] = saved;
      return Response.json(saved);
    }
    if (path === '/control/routes')
      return Response.json([
        ...Array.from({ length: 21 }, (_, index) => ({
          name: 'test_' + index,
          title: '接口 ' + index,
          path: '/test/' + index,
        })),
        { title: '本地访问', name: 'test_visit', path: '/test/visit', local: true },
      ]);
    if (options.reply) return options.reply({ path, body, data });
    return Response.json({ error: '未预期的请求' }, { status: 400 });
  };
  window.eval(bundle);
  const find = (selector) => document.querySelector(selector);
  const button = (label) =>
    Array.from(document.querySelectorAll('button')).find(
      (item) => item.textContent.trim() === label || item.getAttribute('aria-label') === label,
    );
  const shown = (value) => document.body.textContent.includes(value);
  const input = (element, value) => {
    assert.ok(element);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(
      element,
      value,
    );
    element.dispatchEvent(
      new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }),
    );
  };
  const go = (page) => {
    window.location.hash = page;
  };
  return {
    find,
    button,
    input,
    shown,
    calls,
    go,
    window,
    expire() {
      authenticated = false;
    },
  };
}

test('未登录不展示总控，错误密钥、登录、退出及请求约束', async (context) => {
  const view = mount(context, { loggedIn: false });
  await until(() => view.button('登录面板'));
  assert.equal(view.button('立即签到'), undefined);
  const field = view.find('input');
  assert.equal(field.type, 'password');
  view.input(field, 'wrong');
  await until(() => !view.button('登录面板').disabled);
  view.button('登录面板').click();
  await until(() => view.shown('管理密钥有误'));
  view.input(field, 'demo-for-ui-test-only');
  await wait(10);
  view.button('登录面板').click();
  await until(() => view.find('a[href="#signin"]'));
  view.go('signin');
  await until(() => view.button('立即签到'));
  assert.equal(view.window.localStorage.length, 0);
  assert.equal(view.window.sessionStorage.length, 0);
  view.button('退出管理').click();
  await until(() => view.button('登录面板'));
  for (const call of view.calls.filter((item) => item.method !== 'GET')) {
    assert.equal(call.headers['X-OK-Player'], 'panel');
    assert.equal(call.credentials, 'same-origin');
    assert.equal(call.headers['Content-Type'], 'application/json');
  }
});

test('音乐人任务可多选、默认先检查，计划不覆盖普通签到', async (context) => {
  const data = snapshot();
  data.accounts.push({ id: 'account4', bound: true });
  data.musicianSchedules = ['account3', 'account4'].map((accountId) => ({
    ...data.schedule,
    accountId,
    profile: 'musician',
  }));
  const view = mount(context, { data, hash: '#musicians' });
  await until(() => view.button('任务'));
  view.button('任务').click();
  await until(() => view.button('只读核验'));
  assert.equal(view.button('只读核验').disabled, true);
  view.button('全选账号').click();
  await until(() => !view.button('只读核验').disabled);
  view.button('只读核验').click();
  await until(() => view.calls.some((call) => call.path === '/control/runs'));
  assert.deepEqual(view.calls.find((call) => call.path === '/control/runs').body, {
    profile: 'musician',
    mode: 'check',
    accountIds: ['account3', 'account4'],
    pair: [],
    accountsRevision: 'first',
  });
  view.button('音乐人列表').click();
  await until(() => view.find('form[aria-label="A4 音乐人定时"]'));
  const form = view.find('form[aria-label="A4 音乐人定时"]');
  view.input(form.querySelector('input[type="time"]'), '09:15');
  form.querySelector('input[type="checkbox"]').click();
  await until(() => !form.querySelector('button').disabled);
  form.querySelector('button').click();
  await until(() => data.musicianSchedules[1].enabled);
  assert.equal(data.musicianSchedules[1].time, '09:15');
  assert.equal(data.musicianSchedules[0].enabled, false);
  assert.equal(data.schedule.profile, 'signin');
  assert.equal(data.schedule.enabled, false);
  view.go('schedule');
  await until(() => view.shown('已启用计划 · 1') && view.shown('09:15'));
});

test('听众清单先核验再二次确认执行，只发送账号和版本，不发送客户端曲目', async (context) => {
  const data = snapshot();
  data.listeningLists = {
    account3: { revision: 2, songs: [{ id: 901, name: '离线作品', artists: [], album: '' }] },
  };
  const view = mount(context, { data, hash: '#playback' });
  await until(() => view.button('听众清单'));
  view.button('听众清单').click();
  await until(() => view.find('input[name="listener-account"]'));
  view.find('input[name="listener-account"]').click();
  await until(() => view.button('核验清单') && !view.button('核验清单').disabled);
  view.button('核验清单').click();
  await until(() => view.calls.some((call) => call.path === '/control/runs'));
  const checked = view.calls.find((call) => call.path === '/control/runs').body;
  assert.deepEqual(JSON.parse(JSON.stringify(checked)), {
    profile: 'queue',
    mode: 'check',
    accountIds: ['account3'],
    pair: [],
    accountsRevision: 'first',
    listRevisions: { account3: 2 },
  });
  await until(() => !view.button('启动清单播放').disabled);
  view.button('启动清单播放').click();
  await until(() => view.button('取消'));
  view.button('取消').click();
  assert.equal(view.calls.filter((call) => call.path === '/control/runs').length, 1);
  view.button('启动清单播放').click();
  await until(() => view.button('确认清单播放'));
  const button = view.button('确认清单播放');
  button.click();
  button.click();
  await until(() => view.calls.filter((call) => call.path === '/control/runs').length === 2);
  assert.equal(view.calls.filter((call) => call.path === '/control/runs').at(-1).body.mode, 'run');
});

test('清单计划与签到计划独立，切换类别不覆盖原计划', async (context) => {
  const data = snapshot();
  const view = mount(context, { data, hash: '#schedule' });
  await until(() => view.find('[aria-label="计划类别"]'));
  view.input(view.find('[aria-label="计划类别"]'), 'queue');
  await until(() => view.shown('清单快照') || view.shown('捕获当前账号'));
  const toggle = view.find('input[role="switch"]');
  toggle.click();
  await until(() => !view.button('保存计划').disabled);
  view.button('保存计划').click();
  await until(() => data.queueSchedules[0].enabled);
  assert.equal(data.schedule.enabled, false);
  assert.equal(data.schedule.profile, 'signin');
  assert.equal(data.queueSchedules[0].profile, 'queue');
  await until(() => !view.find('[aria-label="计划类别"]').disabled);
  view.input(view.find('[aria-label="计划类别"]'), 'main');
  await until(() => !view.find('input[role="switch"]').checked);
});

test('音乐人旧计划草稿和旧任务选择不能在其他窗口更新后提交', async (context) => {
  const data = snapshot();
  data.musicianSchedules = [{ ...data.schedule, profile: 'musician' }];
  const view = mount(context, { data, hash: '#musicians' });
  await until(() => view.find('form[aria-label="A3 音乐人定时"]'));
  const time = view.find('[aria-label="音乐人定时时间"]');
  view.input(time, '09:15');
  await until(() => !view.button('保存音乐人计划').disabled);
  data.musicianSchedules[0] = { ...data.musicianSchedules[0], revision: 2, time: '10:30' };
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.button('使用最新音乐人计划'));
  assert.equal(time.value, '09:15');
  assert.equal(time.closest('fieldset').disabled, true);
  view.button('使用最新音乐人计划').click();
  await until(() => time.value === '10:30');
  view.button('任务').click();
  const account = () => view.find('input[name="musician-account"][value="account3"]');
  await until(account);
  account().click();
  await until(() => !view.button('执行音乐人任务').disabled);
  data.accountsRevision = 'second';
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.button('清空并重新选择'));
  assert.ok(view.button('执行音乐人任务').disabled);
  view.button('清空并重新选择').click();
  await until(() => !view.button('清空并重新选择'));
  assert.ok(view.button('只读核验').disabled);
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('账号页显示两种计划，其他窗口启用音乐人计划时不能再确认解绑', async (context) => {
  const data = snapshot();
  const view = mount(context, { data, hash: '#accounts' });
  await until(() => view.button('解绑'));
  view.button('解绑').click();
  await until(() => view.button('确认解绑'));
  data.musicianSchedules = [
    { ...data.schedule, enabled: true, profile: 'musician', time: '09:15' },
  ];
  view.button('刷新状态').click();
  await until(() => view.shown('每天 09:15 · 音乐人任务'));
  assert.ok(view.button('确认解绑').disabled);
  view.button('取消').click();
  await until(() => !view.button('确认解绑'));
  assert.ok(view.button('解绑').disabled);
  assert.ok(view.find('.account-card a[href="#musicians"]'));
  data.schedule.enabled = true;
  view.button('刷新状态').click();
  await until(() => view.shown('每天 08:30 · 仅签到'));
  assert.ok(view.shown('每天 09:15 · 音乐人任务'));
  assert.ok(view.find('.account-card a[href="#schedule"]'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('音乐人清单在其他窗口换号后关闭，不沿用旧身份结果', async (context) => {
  const data = snapshot();
  const view = mount(context, {
    data,
    hash: '#musicians',
    reply: () => Response.json([{ title: '原账号任务', rows: [] }]),
  });
  await until(() => view.button('查看音乐人任务'));
  view.button('查看音乐人任务').click();
  await until(() => view.shown('原账号任务'));
  data.accountsRevision = 'second';
  view.button('刷新状态').click();
  await until(() => !view.find('dialog'));
  assert.ok(!view.shown('原账号任务'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('迟到的搜索响应不会覆盖手动选中的歌手，空结果不显示旧作品', async (context) => {
  const data = snapshot();
  data.accounts[0].artistId = 901;
  data.accounts[0].artistName = '手选歌手';
  const slow = Promise.withResolvers();
  const view = mount(context, {
    data,
    hash: '#playback',
    reply: ({ path }) => {
      if (path.endsWith('?q=slow')) return slow.promise;
      if (path.endsWith('?q=empty')) return Response.json([]);
      return Response.json({
        songs: [{ id: 902, name: '手选作品', artists: ['手选歌手'], album: '' }],
        nextOffset: null,
      });
    },
  });
  await until(() => view.button('手选歌手'));
  const input = view.find('input[aria-label="歌手名、ID 或主页"]');
  view.input(input, 'slow');
  await until(() => !view.button('查找歌手').disabled);
  view.button('查找歌手').click();
  await until(() => view.button('查询中…'));
  view.button('手选歌手').click();
  await until(() => view.shown('手选作品'));
  slow.resolve(Response.json([{ id: 905, name: '过期歌手' }]));
  await wait(25);
  assert.ok(!view.shown('过期歌手'));
  assert.ok(!view.calls.some((call) => call.path.includes('/905/songs')));
  view.input(input, 'empty');
  await until(() => input.value === 'empty');
  view.button('查找歌手').click();
  await until(() => view.shown('没有匹配的歌手'));
  assert.ok(!view.shown('手选作品'));
});

test('跨歌手选曲后把同一清单分配给六个听众，不提交播放或任务请求', async (context) => {
  const data = snapshot();
  data.accounts = Array.from({ length: 6 }, (_, index) => ({
    id: 'account' + (index + 1),
    bound: true,
  }));
  data.accounts[2].artistId = 901;
  data.accounts[2].artistName = '本人的歌手主页';
  const view = mount(context, {
    data,
    hash: '#playback',
    reply: ({ path }) => {
      if (path.startsWith('/control/artists?q='))
        return Response.json([{ id: 905, name: '另一位歌手' }]);
      if (path.endsWith('901/songs?offset=0'))
        return Response.json({
          songs: [{ id: 902, name: '第一首', artists: ['歌手一'], album: '专辑一' }],
          nextOffset: null,
        });
      if (path.endsWith('905/songs?offset=0'))
        return Response.json({
          songs: [{ id: 906, name: '第二首', artists: ['歌手二'], album: '专辑二' }],
          nextOffset: null,
        });
      return Response.json({ error: '未知读请求' }, { status: 404 });
    },
  });
  await until(() => view.button('本人的歌手主页'));
  view.button('本人的歌手主页').click();
  await until(() => view.shown('第一首'));
  view.button('选择本页全部作品').click();
  view.input(view.find('input[aria-label="歌手名、ID 或主页"]'), '另一位歌手');
  await until(() => !view.button('查找歌手').disabled);
  view.button('查找歌手').click();
  await until(() => view.shown('第二首'));
  view.button('选择本页全部作品').click();
  await until(() => view.shown('已选 2 首作品'));
  view.button('下一步：选择听众').click();
  await until(() => view.shown('分配听歌清单'));
  view.button('全选账号').click();
  await until(() => view.shown('听众账号 · 已选 6'));
  view.button('添加到听众清单').click();
  await until(() => view.shown('已为 A1、A2、A3、A4、A5、A6'));
  const queue = view.find('select[aria-label="查看听众清单"]');
  assert.equal(queue.options.length, 7);
  assert.ok([...queue.options].slice(1).every((entry) => entry.textContent.endsWith('2 首')));
  view.input(queue, 'account6');
  await until(() => view.find('a[href="https://music.163.com/#/song?id=902"]'));
  assert.ok(view.find('a[href="https://music.163.com/#/song?id=906"]'));
  view.button('移除 第一首').click();
  await until(() => queue.selectedOptions[0].textContent.endsWith('1 首'));
  assert.equal(queue.options[1].textContent.endsWith('2 首'), true);
  assert.deepEqual(
    view.calls.filter((call) => call.method !== 'GET').map((call) => [call.method, call.path]),
    [
      ['PUT', '/control/listening-lists'],
      ['PUT', '/control/listening-lists'],
    ],
  );
});

test('听众清单刷新恢复，冲突不自动重试或覆盖，重新读取后才允许移除', async (context) => {
  const data = snapshot();
  const song = (id) => ({ id, name: '已存作品 ' + id, artists: ['演示歌手'], album: '演示' });
  data.listeningLists = { account3: { revision: 2, songs: [song(901), song(902)] } };
  let conflict = true;
  const view = mount(context, {
    data,
    hash: '#playback',
    listsReply(method) {
      if (method === 'PUT' && conflict)
        return Response.json(
          { error: '听众清单已在其他窗口更新，请重新读取后再修改' },
          { status: 409 },
        );
    },
  });
  await until(() => view.button('听众清单'));
  view.button('听众清单').click();
  await until(() =>
    view.find('[aria-label="查看听众清单"] option[value="account3"]')?.textContent.endsWith('2 首'),
  );
  view.input(view.find('[aria-label="查看听众清单"]'), 'account3');
  await until(() => view.button('移除 已存作品 901'));
  view.button('移除 已存作品 901').click();
  await until(() => view.shown('听众清单已在其他窗口更新'));
  assert.equal(data.listeningLists.account3.songs.length, 2);
  assert.equal(view.calls.filter((call) => call.method === 'PUT').length, 1);
  conflict = false;
  data.listeningLists.account3 = { revision: 3, songs: [song(901), song(902), song(903)] };
  view.button('重新读取清单').click();
  await until(() => view.button('移除 已存作品 903'));
  view.button('移除 已存作品 901').click();
  await until(() => !view.button('移除 已存作品 901'));
  assert.equal(data.listeningLists.account3.revision, 4);
  view.go('home');
  await until(() => view.shown('已绑定账号'));
  view.go('playback');
  await until(() => view.button('听众清单'));
  view.button('听众清单').click();
  await until(() =>
    view.find('[aria-label="查看听众清单"] option[value="account3"]')?.textContent.endsWith('2 首'),
  );
  view.input(view.find('[aria-label="查看听众清单"]'), 'account3');
  await until(() => view.button('移除 已存作品 903'));
  assert.equal(view.button('移除 已存作品 901'), undefined);
  assert.equal(
    view.calls.some((call) => call.path === '/control/runs' && call.method !== 'GET'),
    false,
  );
});

test('首页区分清单播放，同账号三类计划刷新或停用后保持对应', async (context) => {
  const data = snapshot();
  data.schedule.enabled = true;
  data.musicianSchedules = [{ ...data.schedule, profile: 'musician', time: '09:30' }];
  data.queueSchedules = [{ ...data.schedule, profile: 'queue', time: '10:30' }];
  data.workers = [{ id: 'queue-account3', kind: 'queue', running: true }];
  const view = mount(context, { data });
  await until(() => view.shown('已启用计划'));
  const metric = () =>
    [...view.window.document.querySelectorAll('.metric')].find((item) =>
      item.textContent.includes('后台播放'),
    );
  const plans = () =>
    [...view.window.document.querySelectorAll('.dashboard-grid section')].find((item) =>
      item.querySelector('h2')?.textContent.includes('已启用计划'),
    );
  assert.match(metric().textContent, /清单播放/);
  assert.doesNotMatch(metric().textContent, /一起听/);
  assert.equal(plans().querySelectorAll('.record-line').length, 3);
  data.schedule.enabled = false;
  view.find('[aria-label="刷新状态"]').click();
  await until(() => plans().querySelectorAll('.record-line').length === 2);
  assert.match(plans().textContent, /09:30/);
  assert.match(plans().textContent, /10:30/);
  assert.doesNotMatch(plans().textContent, /08:30/);
  data.musicianSchedules[0].enabled = false;
  view.find('[aria-label="刷新状态"]').click();
  await until(() => plans().querySelectorAll('.record-line').length === 1);
  assert.match(plans().textContent, /10:30/);
  assert.doesNotMatch(plans().textContent, /09:30/);
});

test('空面板没有三账号占位或数量分母，添加默认从 A1 开始，签到和定时均有入口', async (context) => {
  const data = snapshot();
  data.accounts.forEach((entry) => {
    entry.bound = false;
  });
  const view = mount(context, { data });
  await until(() => view.find('.dashboard-hero a[href="#accounts"]'));
  assert.equal(view.find('.metric b').textContent, '0 个');
  assert.equal(view.find('.slot-row'), null);
  assert.ok(!view.shown('0 / 3'));
  view.go('signin');
  await until(() => view.shown('请先添加一个账号'));
  assert.ok(view.button('只读核验').disabled);
  assert.equal(view.find('input[name="signin-account"]'), null);
  view.go('schedule');
  await until(() => view.shown('先添加至少一个账号'));
  assert.ok(!view.find('select[aria-label="定时账号"]'));
  view.go('accounts');
  await until(() => view.button('添加账号'));
  assert.equal(view.find('.account-card'), null);
  assert.ok(!view.shown('绑定 A3'));
  view.button('添加账号').click();
  await until(() => view.find('dialog select'));
  assert.equal(view.find('dialog select').value, 'account1');
  assert.ok(view.button('扫码登录') && view.button('手机号登录') && view.button('导入本人 CK'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('单账号即可单独签到和设置定时，只有组合播放才要求其他账号', async (context) => {
  const data = snapshot();
  data.accounts.forEach((entry) => {
    entry.bound = entry.id === 'account1';
  });
  const view = mount(context, { data });
  await until(() => view.shown('打开签到管理'));
  assert.equal(view.find('.metric b').textContent, '1 个');
  assert.equal(view.window.document.querySelectorAll('.slot-row').length, 1);
  view.go('accounts');
  await until(() => view.button('重新登录 A1'));
  assert.equal(view.window.document.querySelectorAll('.account-card').length, 1);
  view.button('添加账号').click();
  await until(() => view.find('dialog select'));
  assert.equal(view.find('dialog select').value, 'account2');
  view.button('取消绑定').click();
  view.go('signin');
  await until(() => view.button('只读核验'));
  assert.equal(view.find('input[name="signin-account"]:checked').value, 'account1');
  assert.ok(!view.button('只读核验').disabled);
  view.go('schedule');
  await until(() => view.find('select[aria-label="定时账号"]'));
  const choices = view.find('select[aria-label="定时账号"]');
  assert.equal(choices.options.length, 1);
  assert.equal(choices.value, 'account1');
  view.find('input[role="switch"]').click();
  await until(() => !view.button('保存计划').disabled);
  view.go('playback/background');
  await until(() => view.find('input[name="playback-profile"][value="together"]'));
  assert.ok(!view.button('只读核验').disabled);
  view.find('input[name="playback-profile"][value="together"]').click();
  await until(() => view.shown('一起听需要两个不同账号'));
  assert.equal(view.find('select[aria-label="一起听成员"]').value, '');
  assert.ok(view.button('只读核验').disabled);
  view.find('input[name="playback-profile"][value="full"]').click();
  await until(() => view.shown('需要三个不同账号'));
  assert.ok(!view.shown('请先绑定 A'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('两个账号可以选择一起听，不出现第三个占位', async (context) => {
  const data = snapshot();
  data.accounts[1].bound = true;
  const view = mount(context, { data, hash: '#playback/background' });
  await until(() => view.find('input[name="playback-profile"][value="together"]'));
  view.find('input[name="playback-profile"][value="together"]').click();
  await until(() => view.find('select[aria-label="一起听成员"]'));
  view.input(view.find('[aria-label="一起听歌手 ID"]'), '901');
  assert.equal(view.find('select[aria-label="一起听成员"]').value, 'account1');
  assert.equal(view.find('select[aria-label="一起听成员"]').options.length, 1);
  assert.ok(!view.button('只读核验').disabled);
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('多账号首页显示实际数量、管理页可按备注查找并继续添加，编号按数字排序', async (context) => {
  const data = snapshot();
  data.accounts = [10, 2, 1, 4, 6, 7, 3].map((number) => ({
    id: 'account' + number,
    bound: true,
    remark: number === 10 ? '通勤' : '',
  }));
  data.nextAccountId = 'account11';
  const view = mount(context, { data });
  await until(() => view.shown('到账号管理查看全部'));
  assert.equal(view.find('.metric b').textContent, '7 个');
  assert.equal(view.window.document.querySelectorAll('.slot-row').length, 6);
  view.go('accounts');
  await until(() => view.find('input[type="search"]'));
  const symbols = () =>
    Array.from(
      view.window.document.querySelectorAll('.account-card .avatar'),
      (element) => element.textContent,
    );
  assert.deepEqual(symbols(), ['A1', 'A2', 'A3', 'A4', 'A6', 'A7', 'A10']);
  view.input(view.find('input[type="search"]'), '通勤');
  await until(() => view.shown('找到 1 个账号'));
  assert.deepEqual(symbols(), ['A10']);
  view.button('添加账号').click();
  await until(() => view.shown('绑定 A11'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('音乐人资料按需刷新后直接显示作品入口，任务清单展示权益和会员进度', async (context) => {
  const data = snapshot();
  const view = mount(context, {
    data,
    hash: '#musicians',
    reply: ({ path }) => {
      if (path.endsWith('/account3/verify')) {
        data.accounts[0].artistId = 901;
        data.accounts[0].artistName = '演示歌手';
        return Response.json({ verified: true });
      }
      if (path.endsWith('/tasks?group=musician'))
        return Response.json([{ title: '音乐人黑胶权益', rows: [], note: '音乐人黑胶权益已开通' }]);
      if (path.endsWith('/tasks?group=vip'))
        return Response.json([
          {
            title: '会员任务 · 新版',
            rows: [{ name: '浏览会员中心', state: 'manual', detail: '进度 0 / 1' }],
          },
        ]);
      return Response.json({}, { status: 404 });
    },
  });
  await until(() => view.button('刷新音乐人资料'));
  assert.ok(!view.calls.some((call) => call.method === 'POST'));
  view.button('刷新音乐人资料').click();
  await until(() => view.shown('平台关联歌手 · 演示歌手'));
  assert.ok(view.find('a[href="#playback/901"]'));
  view.button('查看音乐人任务').click();
  await until(() => view.shown('音乐人黑胶权益已开通'));
  assert.ok(!view.shown('平台未返回任务'));
  view.button('会员').click();
  await until(() => view.shown('浏览会员中心'));
  assert.ok(view.shown('进度 0 / 1'));
  assert.equal(view.window.document.querySelectorAll('.task-sections section').length, 1);
  assert.deepEqual(
    view.calls.filter((call) => call.method === 'POST').map((call) => call.path),
    ['/control/accounts/account3/verify'],
  );
});

test('音乐人任务、云豆和作品页都能主动刷新，区分未知身份、未关联和上次资料', async (context) => {
  const data = snapshot();
  const account = data.accounts[0];
  const states = [
    { artistStatus: 'unavailable' },
    { artistStatus: 'unlinked' },
    { artistStatus: 'cached', artistId: 902, artistName: '上次的歌手' },
  ];
  const view = mount(context, {
    data,
    hash: '#musicians',
    reply: ({ path }) => {
      if (path.endsWith('/account3/verify')) {
        Object.assign(account, states.shift());
        return Response.json({ verified: true, artistStatus: account.artistStatus });
      }
      return Response.json({}, { status: 404 });
    },
  });
  await until(() => view.button('任务'));
  for (const [tab, description] of [
    ['任务', '音乐人资料暂不可用'],
    ['云豆奖励', '不能据此判断音乐人权限'],
    ['作品', '上次关联 · 上次的歌手'],
  ]) {
    view.button(tab).click();
    await until(() => view.button(tab).getAttribute('aria-pressed') === 'true');
    view.button('刷新音乐人资料').click();
    await until(() => view.shown(description));
  }
  assert.ok(view.find('a[href="#playback/902"]'));
  assert.equal(view.calls.filter((call) => call.method === 'POST').length, 3);
});

test('手动核对歌手归属只发给所选账号，拒绝后可更正，显示资料来源与零作品数', async (context) => {
  const data = snapshot();
  data.accounts[1].bound = true;
  data.accounts[1].artistStatus = 'unlinked';
  const view = mount(context, {
    data,
    hash: '#musicians',
    reply: ({ path, body }) => {
      if (path.endsWith('/account1/verify')) {
        if (body.artist !== 'https://music.163.com/#/artist?id=342')
          return Response.json({ error: '该歌手主页没有确认属于当前账号' }, { status: 422 });
        Object.assign(data.accounts[1], {
          artistId: 342,
          artistName: '本人歌手',
          artistStatus: 'linked',
          artistSource: '/artist/detail',
          artistCounts: { musicSize: 5, albumSize: 0 },
        });
        return Response.json({ verified: true, artistStatus: 'linked' });
      }
      return Response.json({}, { status: 404 });
    },
  });
  await until(() => view.button('用歌手主页核对'));
  const headings = view.window.document.querySelectorAll('.artist-summary');
  assert.equal(headings.length, 2);
  headings[1].querySelector('button[aria-expanded]').click();
  await until(() => view.find('form[aria-label="A1 歌手归属核对"] input'));
  assert.ok(view.button('核对归属').disabled);
  view.input(view.find('.artist-check input'), '123');
  await until(() => !view.button('核对归属').disabled);
  view.button('核对归属').click();
  await until(
    () => view.shown('该歌手主页没有确认属于当前账号') && !view.button('核对归属').disabled,
  );
  assert.equal(view.find('a[href="#playback/123"]'), null);
  view.input(view.find('.artist-check input'), ' https://music.163.com/#/artist?id=342 ');
  await wait(10);
  view.button('核对归属').click();
  await until(() => view.shown('平台关联歌手 · 本人歌手'));
  assert.ok(view.shown('歌曲 5 · 专辑 0'));
  assert.ok(view.shown('资料来源 · /artist/detail'));
  assert.equal(view.find('.artist-check'), null);
  const writes = view.calls.filter((call) => call.method === 'POST');
  assert.deepEqual(
    writes.map((call) => call.path),
    Array(2).fill('/control/accounts/account1/verify'),
  );
  assert.deepEqual(writes[1].body, {
    accountsRevision: 'first',
    artist: 'https://music.163.com/#/artist?id=342',
  });
});

test('账号列表变化清空歌手核对输入，账号页区分登录核验与安全验证', async (context) => {
  const data = snapshot();
  const view = mount(context, {
    data,
    hash: '#musicians',
    reply: () => {
      const result = { artistStatus: 'unavailable', artistIssue: 'verification' };
      Object.assign(data.accounts[0], result);
      return Response.json({ verified: true, ...result });
    },
  });
  await until(() => view.button('用歌手主页核对'));
  view.button('用歌手主页核对').click();
  await until(() => view.find('.artist-check input'));
  view.input(view.find('.artist-check input'), '123');
  data.accountsRevision = 'changed';
  view.find('[aria-label="刷新状态"]').click();
  await until(() => !view.find('.artist-check input'));
  assert.ok(!view.calls.some((call) => call.method === 'POST'));
  view.go('accounts');
  await until(() => view.button('核验身份'));
  view.button('核验身份').click();
  await until(() => view.shown('身份核验通过。网易云要求安全验证'));
  assert.ok(view.shown('前往音乐人管理核对歌手'));
});

test('系统设置和接口目录区分实际接口来源、收录数与连通状态', async (context) => {
  const data = snapshot();
  const view = mount(context, { data, hash: '#settings' });
  await until(() => view.shown('内置模块'));
  assert.ok(view.shown('已收录接口') && !view.shown('可用接口'));
  data.apiMode = 'external';
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.shown('外接服务') && view.shown('PROJECT_API_URL'));
  view.go('routes');
  await until(() => view.shown('不是连通性测试结果'));
});

test('数据总览只读展示；定时任务轮询保留草稿并可启用', async (context) => {
  const view = mount(context);
  await until(() => view.shown('已绑定账号') && view.shown('打开签到管理'));
  assert.equal(view.button('保存计划'), undefined);
  assert.equal(view.button('立即签到'), undefined);
  view.go('schedule');
  await until(() => view.button('保存计划'));
  view.find('input[role="switch"]').click();
  view.input(view.find('input[type="time"]'), '09:45');
  await until(() => !view.button('保存计划').disabled);
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.calls.filter((call) => call.path === '/control/overview').length > 1);
  await wait(20);
  assert.equal(view.find('input[type="time"]').value, '09:45');
  view.button('保存计划').click();
  await until(() => view.shown('已保存，下次运行'));
  assert.deepEqual(view.calls.find((call) => call.method === 'PUT').body, {
    accountsRevision: 'first',
    accountId: 'account3',
    pair: [],
    revision: 0,
    enabled: true,
    time: '09:45',
    profile: 'signin',
  });
  await until(() => view.shown('按北京时间，每天一次'));
  assert.ok(view.shown('09:45'));
  assert.equal(
    view.calls.some((call) => call.path === '/control/runs'),
    false,
  );
  view.find('input[role="switch"]').click();
  await until(() => !view.button('保存计划').disabled);
  view.button('保存计划').click();
  await until(() => view.shown('自动运行已关闭'));
});

test('一起听定时必须明确指定歌手，保存目标且切换签到时不携带旧目标', async (context) => {
  const data = snapshot();
  data.accounts.forEach((entry) => {
    entry.bound = true;
  });
  const view = mount(context, { data, hash: '#schedule' });
  await until(() => view.button('保存计划'));
  view.input(view.find('select:not([aria-label])'), 'full');
  view.find('input[role="switch"]').click();
  await until(() => view.find('[aria-label="定时一起听歌手 ID"]'));
  assert.equal(view.button('保存计划').disabled, true);
  view.input(view.find('[aria-label="定时一起听歌手 ID"]'), '901');
  await until(() => !view.button('保存计划').disabled);
  view.button('保存计划').click();
  await until(() => view.shown('已保存，下次运行'));
  assert.deepEqual(view.calls.filter((call) => call.method === 'PUT').at(-1).body.target, {
    artistId: 901,
  });
  view.input(view.find('select:not([aria-label])'), 'basic');
  await until(() => !view.button('保存计划').disabled);
  view.button('保存计划').click();
  await until(() => view.calls.filter((call) => call.method === 'PUT').length === 2);
  assert.equal(view.calls.filter((call) => call.method === 'PUT').at(-1).body.target, undefined);
});

test('多窗口修改计划出现冲突，保留草稿直到手动采用最新配置', async (context) => {
  const data = snapshot();
  const view = mount(context, { data, hash: '#schedule' });
  await until(() => view.button('保存计划'));
  const field = view.find('input[type="time"]');
  view.input(field, '09:40');
  await until(() => view.button('撤销更改'));
  data.schedule = { ...data.schedule, time: '10:15', revision: 1 };
  view.button('保存计划').click();
  await until(() => view.button('放弃草稿并使用最新计划'));
  assert.equal(field.value, '09:40');
  assert.equal(view.button('保存计划').disabled, true);
  view.button('放弃草稿并使用最新计划').click();
  await until(() => field.value === '10:15');
  assert.equal(view.calls.filter((call) => call.method === 'PUT').length, 1);
});

test('目标歌手在计划、后台播放和运行详情分别可见，旧记录无需补造目标', async (context) => {
  const data = snapshot();
  data.schedule = {
    ...data.schedule,
    enabled: true,
    profile: 'full',
    pair: ['account1', 'account2'],
    target: { artistId: 901 },
  };
  data.workers = [
    {
      id: 'together-account1-account2',
      kind: 'together',
      running: true,
      instance: 'artist-display',
      slots: ['account1', 'account2'],
      target: { artistId: 902 },
    },
  ];
  data.latest = {
    id: 92,
    accountId: 'account3',
    pair: ['account1', 'account2'],
    target: { artistId: 903 },
    day: data.day,
    profile: 'full',
    mode: 'run',
    source: 'manual',
    status: 'completed',
    message: '完成',
    startedAt: data.now,
    endedAt: data.now,
    stages: {},
  };
  const view = mount(context, { data, hash: '#schedule' });
  await until(() => view.shown('目标歌手 ID：901'));
  view.go('playback/background');
  await until(() => view.shown('目标歌手 ID：902'));
  view.go('runs/92');
  await until(() => view.shown('目标歌手 ID：903'));
  assert.equal(view.calls.filter((call) => call.method !== 'GET').length, 0);
});

test('运行明细单列 App 任务，复用项不显示旧返回码，余额未变不判断发放', async (context) => {
  const data = snapshot();
  data.latest = {
    accountId: 'account1',
    pair: [],
    id: 2,
    mode: 'run',
    source: 'manual',
    day: data.day,
    profile: 'rewards',
    startedAt: data.now,
    endedAt: data.now,
    status: 'completed',
    message: '本次自动操作已完成',
    stages: {
      signin: {
        status: 'completed',
        message: '本次成功 4 项 · 复用当日回执 1 项',
        counters: {},
        items: [
          { label: '每日签到', status: 'completed', code: 200 },
          { label: '音乐人签到', status: 'skipped', reason: '复用当日成功回执，未重复提交' },
        ],
      },
      'musician-rewards': {
        status: 'completed',
        message: '奖励核验完成',
        counters: { balanceBefore: 106, balanceAfter: 106, clientTasks: 2, omitted: 1 },
        items: [
          { label: '音乐人中心签到', status: 'completed', reason: '平台已明确标记奖励发放' },
          { label: '发布一条歌曲MV', status: 'skipped', reason: '尚未开始', clientTask: true },
        ],
      },
    },
  };
  const view = mount(context, { hash: '#runs/2', data });
  await until(() => view.find('.client-tasks'));
  assert.ok(view.shown('本次成功 4 项 · 复用当日回执 1 项'));
  const signin = view.find('details.stage');
  assert.equal(signin.open, true);
  assert.match(signin.querySelector('li').textContent, /返回码 200/);
  assert.doesNotMatch(signin.querySelector('li:last-child').textContent, /返回码/);
  assert.ok(view.shown('云豆余额无净变化。余额变化不能单独证明某笔奖励已到账。'));
  const client = view.find('.client-tasks');
  assert.equal(client.open, false);
  assert.match(client.querySelector('summary').textContent, /2 项未达标.*仅展示 1 项/);
  assert.match(client.textContent, /发布一条歌曲MV/);
  assert.doesNotMatch(client.textContent, /音乐人中心签到/);
});

test('只读核验展示真实状态、历史筛选和按编号停止，不触发写入运行', async (context) => {
  const view = mount(context, {
    hash: '#signin',
    reply: ({ path, data }) => {
      if (path === '/control/runs') {
        data.latest = {
          accountId: 'account3',
          pair: [],
          id: 15,
          mode: 'check',
          source: 'manual',
          day: data.day,
          profile: 'signin',
          startedAt: data.now,
          endedAt: null,
          status: 'running',
          message: '核验进行中',
          stages: {
            signin: {
              status: 'pending',
              message: '待平台核对',
              items: [{ label: '云贝签到', status: 'pending', reason: '只读不发送签到' }],
              counters: {},
            },
          },
        };
        data.history = [data.latest];
        return Response.json({ id: 15 }, { status: 202 });
      }
      if (path === '/control/runs/15/stop') {
        data.latest.status = 'cancelled';
        data.latest.endedAt = data.now;
        return Response.json({ ok: true });
      }
      return Response.json({}, { status: 404 });
    },
  });
  await until(() => view.button('只读核验'));
  view.button('只读核验').click();
  await until(() => view.shown('核验进行中'));
  view.go('runs/15');
  await until(() => view.shown('返回全部记录') && view.shown('只读不发送签到'));
  assert.equal(view.find('details.stage').open, true);
  view.button('停止总控').click();
  await until(() => view.button('确认停止'));
  view.button('确认停止').click();
  await until(() => view.shown('已停止'));
  view.go('runs');
  await until(() => view.find('[aria-label="任务状态"]'));
  view.input(view.find('[aria-label="任务状态"]'), 'completed');
  await until(() => view.shown('没有符合条件的记录'));
  assert.deepEqual(
    view.calls.filter((call) => call.path === '/control/runs').map((call) => call.body),
    [
      {
        profile: 'signin',
        mode: 'check',
        accountIds: ['account3'],
        pair: [],
        accountsRevision: 'first',
      },
    ],
  );
});

test('后台完整总控保留手动入口，角色互换需确认且不接替其他组合', async (context) => {
  const data = snapshot();
  data.accounts = [3, 1, 2, 4].map((number) => ({ id: 'account' + number, bound: true }));
  const view = mount(context, {
    data,
    hash: '#playback/background',
    reply: () => Response.json({ id: 1 }),
  });
  const runs = () => view.calls.filter((call) => call.path === '/control/runs');
  await until(() => view.find('input[value="full"]'));
  view.find('input[value="full"]').click();
  await until(() => view.shown('主账号：A3 · 房主：A1 · 成员：A2'));
  assert.ok(view.button('只读核验').disabled);
  view.input(view.find('[aria-label="一起听歌手 ID"]'), '901');
  view.find('input[name="playback-account"][value="account1"]').click();
  await until(() => view.shown('主账号：A1 · 房主：A3 · 成员：A2'));
  view.button('只读核验').click();
  await until(
    () =>
      runs().length === 1 &&
      view.calls.filter((call) => call.path === '/control/overview').length > 1 &&
      !view.button('运行完整总控').disabled,
  );
  assert.equal(runs()[0].body.mode, 'check');
  view.button('运行完整总控').click();
  await until(() => view.button('确认运行总控'));
  view.button('取消').click();
  await until(() => !view.button('确认运行总控'));
  assert.equal(runs().length, 1);
  view.button('运行完整总控').click();
  await until(() => view.button('确认运行总控'));
  view.button('确认运行总控').click();
  await until(
    () =>
      runs().length === 2 &&
      view.calls.filter((call) => call.path === '/control/overview').length > 2 &&
      !view.button('运行完整总控').disabled,
  );
  assert.deepEqual(runs()[1].body, {
    profile: 'full',
    mode: 'run',
    accountIds: ['account1'],
    pair: ['account3', 'account2'],
    accountsRevision: 'first',
    target: { artistId: 901 },
  });
  data.workers = [{ kind: 'a3', running: true, instance: 'other', slots: ['account4'] }];
  view.button('刷新状态').click();
  await until(() => view.button('停止播放') && !view.button('运行完整总控').disabled);
  data.workers.push({
    kind: 'together',
    running: true,
    instance: 'conflict',
    slots: ['account2', 'account4'],
  });
  view.button('刷新状态').click();
  await until(() => view.shown('完整总控不能替换'));
  assert.ok(view.button('运行完整总控').disabled);
  assert.ok(!view.button('只读核验').disabled);
  assert.equal(runs().length, 2);
});

test('独立播放可批量选择不重叠账号，房主和成员互换才需确认', async (context) => {
  const data = snapshot();
  data.accounts = [3, 1, 2, 4, 5, 6].map((number) => ({ id: 'account' + number, bound: true }));
  data.workers = [
    { kind: 'a3', running: true, instance: 'solo-first', slots: ['account3'] },
    { kind: 'together', running: true, instance: 'pair-first', slots: ['account1', 'account2'] },
  ];
  const view = mount(context, { data, hash: '#playback', reply: () => Response.json({ id: 1 }) });
  const choose = (id) =>
    view.find('input[name="playback-account"][value="account' + id + '"]').click();
  const requests = () => view.calls.filter((call) => call.path === '/control/runs');
  await until(() => view.button('后台播放'));
  view.button('后台播放').click();
  await until(() => view.find('input[value="solo"]'));
  view.find('input[value="solo"]').click();
  await until(() => view.shown('独立播放：A3'));
  assert.equal(view.find('[aria-label="一起听成员"]'), null);
  choose(2);
  await until(() => view.button('启动独立播放')?.disabled);
  choose(2);
  choose(6);
  await until(() => view.shown('独立播放：A3、A6'));
  assert.ok(!view.button('切换播放账号'));
  view.button('启动独立播放').click();
  await until(
    () =>
      requests().length === 1 &&
      view.calls.filter((call) => call.path === '/control/overview').length > 1 &&
      !view.button('只读核验').disabled,
  );
  assert.deepEqual(requests()[0].body, {
    profile: 'solo',
    mode: 'run',
    accountIds: ['account3', 'account6'],
    pair: [],
    accountsRevision: 'first',
  });
  choose(6);
  await until(() => view.shown('独立播放：A3'));
  view.find('input[value="full"]').click();
  await until(() => view.find('[aria-label="一起听歌手 ID"]'));
  view.input(view.find('[aria-label="一起听歌手 ID"]'), '901');
  view.find('input[value="together"]').click();
  await until(() => view.find('input[name="playback-account"][value="account1"]'));
  choose(1);
  view.input(view.find('[aria-label="一起听成员"]'), 'account2');
  await until(() => view.shown('房主：A1 · 成员：A2'));
  view.button('交换房主与成员').click();
  await until(() => view.shown('房主：A2 · 成员：A1'));
  view.button('切换播放账号').click();
  await until(() => view.button('确认切换'));
  view.button('确认切换').click();
  await until(() => requests().length === 2);
  assert.deepEqual(requests()[1].body, {
    profile: 'together',
    mode: 'run',
    accountIds: ['account2'],
    pair: ['account2', 'account1'],
    accountsRevision: 'first',
    replaceWorker: 'pair-first',
    target: { artistId: 901 },
  });
});

test('同组合换歌手需明确确认，后台安全验证停止原因可见且不可误点停止', async (context) => {
  const data = snapshot();
  data.accounts = [1, 2, 6].map((number) => ({ id: 'account' + number, bound: true }));
  data.workers = [
    {
      id: 'together-account1-account2',
      kind: 'together',
      slots: ['account1', 'account2'],
      running: true,
      instance: 'pair-current',
      target: { artistId: 900 },
    },
    {
      id: 'solo-account6',
      kind: 'a3',
      slots: ['account6'],
      running: false,
      state: { phase: 'blocked', message: '平台要求安全验证，请先在网易云音乐 App 中确认' },
    },
  ];
  const view = mount(context, {
    data,
    hash: '#playback/background',
    reply: () => Response.json({ id: 1 }),
  });
  await until(() => view.find('input[value="together"]'));
  assert.ok(view.shown('平台要求安全验证'));
  assert.equal(
    [...view.window.document.querySelectorAll('button')].filter(
      (button) => button.textContent.trim() === '停止播放',
    ).length,
    1,
  );
  view.find('input[value="together"]').click();
  view.input(view.find('[aria-label="一起听歌手 ID"]'), '901');
  await until(() => view.button('切换播放账号'));
  view.button('切换播放账号').click();
  await until(() => view.shown('新目标歌手 ID：901'));
  assert.equal(view.calls.filter((call) => call.path === '/control/runs').length, 0);
  view.button('确认切换').click();
  await until(() => view.calls.some((call) => call.path === '/control/runs'));
  const body = view.calls.find((call) => call.path === '/control/runs').body;
  assert.equal(body.replaceWorker, 'pair-current');
  assert.deepEqual(body.target, { artistId: 901 });
});

test('多个后台进程按唯一 ID 停止，取消不请求，旧进程仍兼容 kind', async (context) => {
  const data = snapshot();
  data.accounts = [1, 4, 6].map((number) => ({ id: 'account' + number, bound: true }));
  data.workers = [
    { id: 'solo-account1', kind: 'a3', running: true, instance: 'one', slots: ['account1'] },
    { id: 'solo-account6', kind: 'a3', running: true, instance: 'six', slots: ['account6'] },
    { kind: 'a3', running: true, instance: 'legacy', slots: ['account4'] },
  ];
  const view = mount(context, {
    data,
    hash: '#playback/background',
    reply: () => Response.json({ ok: true }),
  });
  const buttons = () =>
    [...view.window.document.querySelectorAll('button')].filter(
      (element) => element.textContent === '停止播放',
    );
  await until(() => buttons().length === 3);
  buttons()[1].click();
  await until(() => view.button('确认停止'));
  assert.ok(view.shown('停止后台播放？'));
  view.button('取消').click();
  await until(() => !view.find('dialog'));
  assert.equal(view.calls.filter((call) => call.path.includes('/workers/')).length, 0);
  buttons()[1].click();
  await until(() => view.button('确认停止'));
  view.button('确认停止').click();
  await until(() => !view.find('dialog'));
  buttons()[2].click();
  await until(() => view.button('确认停止'));
  view.button('确认停止').click();
  await until(() => !view.find('dialog'));
  assert.deepEqual(
    view.calls
      .filter((call) => call.path.includes('/workers/'))
      .map((call) => [call.path, call.body]),
    [
      ['/control/workers/solo-account6/stop', { instance: 'six' }],
      ['/control/workers/a3/stop', { instance: 'legacy' }],
    ],
  );
});

test('不重叠一起听组合可并行启动，歌手必填且不能把其他组合当成替换目标', async (context) => {
  const data = snapshot();
  data.accounts = [4, 5, 1, 2, 6].map((number) => ({ id: 'account' + number, bound: true }));
  data.workers = [
    {
      id: 'together-account1-account2',
      kind: 'together',
      running: true,
      instance: 'old-pair',
      slots: ['account1', 'account2'],
    },
    { id: 'solo-account6', kind: 'a3', running: true, instance: 'other', slots: ['account6'] },
  ];
  const view = mount(context, {
    data,
    hash: '#playback/background',
    reply: () => Response.json({ id: 1 }),
  });
  await until(() => view.find('input[value="together"]'));
  view.find('input[value="together"]').click();
  await until(() => view.shown('房主：A4 · 成员：A5'));
  assert.ok(view.button('启动一起听').disabled);
  for (const value of ['-1', '0', '1e3', '12.5', '9007199254740992']) {
    view.input(view.find('[aria-label="一起听歌手 ID"]'), value);
    await wait(5);
    assert.ok(view.button('启动一起听').disabled);
  }
  view.input(view.find('[aria-label="一起听歌手 ID"]'), '905');
  await until(() => !view.button('启动一起听').disabled);
  assert.ok(!view.button('切换播放账号'));
  view.button('启动一起听').click();
  await until(() => view.calls.some((call) => call.path === '/control/runs'));
  assert.deepEqual(view.calls.find((call) => call.path === '/control/runs').body, {
    profile: 'together',
    mode: 'run',
    accountIds: ['account4'],
    pair: ['account4', 'account5'],
    accountsRevision: 'first',
    target: { artistId: 905 },
  });
});

test('多个相交后台任务禁止隐式替换，完全相同组合可复用', async (context) => {
  const data = snapshot();
  data.accounts = [1, 2, 4, 5].map((number) => ({ id: 'account' + number, bound: true }));
  data.workers = [
    {
      id: 'together-account1-account4',
      kind: 'together',
      running: true,
      instance: 'first',
      target: { artistId: 901 },
      slots: ['account1', 'account4'],
    },
    {
      id: 'together-account2-account5',
      kind: 'together',
      running: true,
      instance: 'second',
      slots: ['account2', 'account5'],
    },
  ];
  const view = mount(context, { data, hash: '#playback/background' });
  await until(() => view.find('input[value="together"]'));
  view.find('input[value="together"]').click();
  await until(() => view.shown('房主：A1 · 成员：A4'));
  view.input(view.find('[aria-label="一起听歌手 ID"]'), '901');
  await until(() => !view.button('启动一起听').disabled);
  view.input(view.find('[aria-label="一起听成员"]'), 'account2');
  await until(() => view.shown('所选账号与正在运行的播放任务冲突'));
  assert.ok(view.button('启动一起听').disabled);
  assert.ok(!view.button('只读核验').disabled);
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('定时独立播放需主动勾选换号；切换任务范围后取消原授权', async (context) => {
  const data = snapshot();
  data.accounts.push({ id: 'account4', bound: true });
  const view = mount(context, { data, hash: '#schedule' });
  await until(() => view.find('[aria-label="定时账号"]'));
  view.input(view.find('[aria-label="定时账号"]'), 'account4');
  await until(() => view.find('[aria-label="定时账号"]').value === 'account4');
  const profile = view.find('select:not([aria-label])');
  view.input(profile, 'solo');
  const toggle = () => view.find('input[type="checkbox"]:not([role])');
  await until(() => toggle());
  assert.equal(toggle().checked, false);
  toggle().click();
  await until(() => toggle().checked);
  view.find('input[role="switch"]').click();
  await until(() => !view.button('保存计划').disabled);
  view.button('保存计划').click();
  await until(() => view.shown('已保存，下次运行'));
  assert.equal(data.otherPlans.account4.autoSwitch, true);
  assert.deepEqual(data.otherPlans.account4.pair, []);
  view.input(profile, 'together');
  await until(() => !toggle().checked);
  assert.equal(data.otherPlans.account4.profile, 'solo');
});

test('签到管理支持批量勾选，且不覆盖每个账号的定时草稿', async (context) => {
  const data = snapshot();
  data.accounts.forEach((entry) => {
    entry.bound = true;
  });
  data.accounts.push({ id: 'account4', bound: true, remark: '通勤' });
  const view = mount(context, { data, hash: '#signin', reply: () => Response.json({ id: 1 }) });
  await until(() => view.shown('通勤'));
  const choose = (id) => view.find('input[name="signin-account"][value="' + id + '"]').click();
  const runs = () => view.calls.filter((call) => call.path === '/control/runs');
  choose('account4');
  await until(() => view.shown('A3 → A4'));
  view.button('立即签到').click();
  await until(() => view.button('确认执行'));
  view.button('确认执行').click();
  await until(() => view.calls.filter((call) => call.path === '/control/overview').length > 1);
  await until(() => runs().length === 1 && !view.button('立即签到').disabled);
  assert.deepEqual(runs()[0].body.accountIds, ['account3', 'account4']);
  view.button('全选账号').click();
  await until(() => view.button('清空选择'));
  view.button('清空选择').click();
  await until(() => view.button('立即签到').disabled);
  choose('account4');
  await until(() => !view.button('立即签到').disabled);
  view.go('schedule');
  await until(() => view.button('保存计划'));
  const target = view.find('[aria-label="定时账号"]');
  view.input(target, 'account4');
  await until(() => target.value === 'account4');
  view.find('input[role="switch"]').click();
  await until(() => target.disabled);
  view.input(view.find('input[type="time"]'), '09:45');
  await wait(20);
  view.button('保存计划').click();
  await until(() => view.shown('已保存，下次运行'));
  assert.equal(data.otherPlans.account4.time, '09:45');
  assert.equal(data.schedule.enabled, false);
  view.input(target, 'account3');
  await until(() => view.find('input[type="time"]').value === '08:30');
});

test('其他窗口换号后阻止旧签到选择，需显式重新选择', async (context) => {
  const data = snapshot();
  const view = mount(context, { data, hash: '#signin' });
  await until(() => view.button('立即签到'));
  data.accountsRevision = 'second';
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.button('重置并重新选择'));
  assert.equal(view.button('立即签到').disabled, true);
  view.button('重置并重新选择').click();
  await until(() => !view.button('立即签到').disabled);
  assert.equal(view.calls.filter((call) => call.method !== 'GET').length, 0);
});

test('按账号查看图文笔记和云贝任务，仅按需查询，切换分组清空旧结果', async (context) => {
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path }) => {
      if (path.endsWith('/account3/tasks?group=musician'))
        return Response.json([
          {
            title: '周期任务',
            rows: [{ name: '发布图片笔记', state: 'pending', detail: '在 App 内完成' }],
          },
          { title: '音乐人黑胶权益', rows: [], issue: '暂时无法读取' },
        ]);
      if (path.endsWith('/account3/tasks?group=yunbei'))
        return Response.json([
          {
            title: '全部任务',
            rows: [{ name: '听歌奖励', state: 'ready', detail: '复核领取回执' }],
          },
        ]);
      if (path.endsWith('/account3/tasks?group=editor'))
        return Response.json([
          {
            title: '云小编签到',
            rows: [{ name: '每日签到', state: 'done', detail: '今日已签到' }],
          },
        ]);
      return Response.json({}, { status: 429 });
    },
  });
  await until(() => view.button('查看任务清单'));
  assert.ok(!view.calls.some((call) => call.path.includes('/tasks')));
  view.button('查看任务清单').click();
  await until(() => view.shown('发布图片笔记'));
  assert.ok(view.shown('暂时无法读取'));
  view.button('云贝').click();
  await until(() => view.shown('听歌奖励'));
  assert.ok(!view.shown('发布图片笔记'));
  view.button('云小编').click();
  await until(() => view.shown('今日已签到'));
  assert.ok(!view.shown('听歌奖励'));
  view.button('关闭对话框').click();
  await until(() => !view.find('dialog'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('任务清单只在确认后提交当前账号单类领奖，取消、切换分类和重复点击不会误提交', async (context) => {
  const pending = Promise.withResolvers();
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path }) => {
      if (path === '/control/runs') return pending.promise;
      if (path.endsWith('/account3/tasks?group=musician'))
        return Response.json([
          {
            title: '周期任务',
            route: '/musician/tasks',
            rows: [
              {
                name: '学习创作指南',
                progress: '3 / 3',
                reward: '5 云豆',
                requirement: '阅读三篇文章',
                state: 'ready',
                detail: '复核领取回执',
              },
            ],
          },
          { title: '阶段任务', route: '/musician/tasks/new', rows: [] },
          {
            title: '音乐人黑胶权益',
            route: '/musician/vip/tasks',
            rows: [],
            issue: '无法识别',
            shape: 'data 对象',
          },
        ]);
      if (path.endsWith('/account3/tasks?group=yunbei'))
        return Response.json([
          {
            title: '全部任务',
            route: '/yunbei/tasks',
            rows: [{ name: '听歌奖励', state: 'ready', detail: '复核领取回执' }],
          },
        ]);
      return Response.json([], { status: 400 });
    },
  });
  const runs = () => view.calls.filter((call) => call.path === '/control/runs');
  await until(() => view.button('查看任务清单'));
  view.button('查看任务清单').click();
  await until(() => view.button('只领云豆'));
  for (const text of ['阅读三篇文章', '3 / 3', '5 云豆', '/musician/tasks/new', 'data 对象'])
    assert.ok(view.shown(text));
  view.button('只领云豆').click();
  await until(() => view.button('确认领取'));
  assert.ok(view.shown('A3 · 只领云豆'));
  view.button('取消').click();
  await until(() => view.button('只领云豆'));
  view.button('只领云豆').click();
  await until(() => view.button('确认领取'));
  view.button('云贝').click();
  await until(() => view.button('只领云贝'));
  assert.ok(!view.button('确认领取'));
  view.button('只领云贝').click();
  await until(() => view.shown('A3 · 只领云贝'));
  assert.equal(runs().length, 0);
  const confirm = view.button('确认领取');
  confirm.click();
  confirm.click();
  await until(() => view.button('正在提交…'));
  assert.ok(view.button('音乐人').disabled && view.button('重新查询').disabled);
  assert.deepEqual(
    runs().map((call) => call.body),
    [
      {
        profile: 'yunbei',
        mode: 'run',
        accountIds: ['account3'],
        pair: [],
        accountsRevision: 'first',
      },
    ],
  );
  pending.resolve(Response.json({ id: 93 }, { status: 202 }));
  await until(() => view.find('dialog a[href="#runs/93"]'));
  assert.ok(view.shown('不代表已到账'));
  assert.ok(!view.button('只领云贝'));
});

test('会员清单可单独确认成长值，不把进度当成已到账，不把请求错误当成功', async (context) => {
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path }) => {
      if (path === '/control/runs') return Response.json({ error: '账号已变更' }, { status: 409 });
      if (path.endsWith('group=vip'))
        return Response.json([
          {
            title: '会员任务 · 旧版',
            route: '/vip/tasks',
            rows: [
              {
                name: '会员任务示例',
                state: 'done',
                detail: '进度 1 / 1',
                progress: '1 / 1',
                hint: '请在 App 核对领取状态',
              },
            ],
          },
        ]);
      return Response.json([]);
    },
  });
  await until(() => view.button('查看任务清单'));
  view.button('查看任务清单').click();
  await until(() => view.button('会员'));
  view.button('会员').click();
  await until(() => view.button('只领成长值'));
  assert.ok(view.shown('请在 App 核对领取状态'));
  assert.ok(!view.shown('待核验领取'));
  view.button('只领成长值').click();
  await until(() => view.shown('由平台判断可领项目'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
  view.button('确认领取').click();
  await until(() => view.shown('先核对运行记录'));
  assert.ok(!view.button('只领成长值'));
  assert.ok(!view.find('dialog a[href^="#runs/"]'));
  assert.deepEqual(
    view.calls.filter((call) => call.method === 'POST').map((call) => call.body),
    [
      {
        profile: 'growth',
        mode: 'run',
        accountIds: ['account3'],
        pair: [],
        accountsRevision: 'first',
      },
    ],
  );
});

test('云豆清单缺阶段时禁止部分领取，重查后只按最新清单提交', async (context) => {
  let complete = false;
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path }) => {
      if (path === '/control/runs') return Response.json({ id: 94 }, { status: 202 });
      return Response.json([
        {
          title: '周期任务',
          route: '/musician/tasks',
          rows: [{ name: '创作', state: 'ready', detail: '复核领取回执' }],
        },
        {
          title: '阶段任务',
          route: '/musician/tasks/new',
          rows: [],
          issue: complete ? undefined : '平台拒绝访问',
        },
      ]);
    },
  });
  await until(() => view.button('查看任务清单'));
  view.button('查看任务清单').click();
  await until(() => view.shown('清单未读全'));
  assert.ok(!view.button('只领云豆'));
  complete = true;
  view.button('重新查询').click();
  await until(() => view.button('只领云豆'));
  view.button('只领云豆').click();
  await until(() => view.button('确认领取'));
  view.button('确认领取').click();
  await until(() => view.find('dialog a[href="#runs/94"]'));
  assert.deepEqual(
    view.calls.filter((call) => call.method === 'POST').map((call) => call.body),
    [
      {
        profile: 'cloudbean',
        mode: 'run',
        accountIds: ['account3'],
        pair: [],
        accountsRevision: 'first',
      },
    ],
  );
});

test('定时任务可选择只领云贝或只领云豆，不要求播放搭档', async (context) => {
  const view = mount(context, { hash: '#schedule' });
  await until(() => view.button('保存计划'));
  const select = view.find('option[value="cloudbean"]').parentElement;
  assert.ok(select.querySelector('option[value="yunbei"]'));
  view.input(select, 'cloudbean');
  await until(() => view.shown('重新读取音乐人周期和阶段任务'));
  view.find('input[role="switch"]').click();
  await until(() => !view.button('保存计划').disabled);
  view.button('保存计划').click();
  await until(() => view.shown('已保存，下次运行'));
  const saved = view.calls.find((call) => call.method === 'PUT').body;
  assert.equal(saved.profile, 'cloudbean');
  assert.deepEqual(saved.pair, []);
  assert.equal(saved.accountId, 'account3');
});

test('添加第四个账号后等待列表刷新再开放下一次绑定、编辑备注和历史查询', async (context) => {
  const data = snapshot();
  const refreshed = Promise.withResolvers();
  data.accounts.forEach((entry) => {
    entry.bound = true;
  });
  const view = mount(context, {
    data,
    hash: '#accounts',
    beforeOverview: () => (data.nextAccountId === 'account5' ? refreshed.promise : undefined),
    reply: ({ path, body }) => {
      if (path.endsWith('/account4/qr'))
        return Response.json({
          ticket: 'demo',
          ttlMs: 90000,
          image: 'data:image/png;base64,dGVzdA==',
        });
      if (path.endsWith('/account4/poll')) {
        data.accounts.push({ id: 'account4', bound: true });
        data.nextAccountId = 'account5';
        return Response.json({ status: 'bound' });
      }
      if (path.endsWith('/account4')) {
        data.accounts.at(-1).remark = body.remark;
        return Response.json({ ok: true });
      }
      if (path.endsWith('/runs?accountId=account4'))
        return Response.json([
          {
            id: 88,
            accountId: 'account4',
            mode: 'run',
            profile: 'signin',
            startedAt: data.now,
            endedAt: data.now,
            status: 'completed',
            source: 'manual',
          },
        ]);
      return Response.json({}, { status: 404 });
    },
  });
  await until(() => view.button('添加账号'));
  view.button('添加账号').click();
  await until(() => view.button('扫码登录'));
  view.button('扫码登录').click();
  await until(() => view.shown('绑定成功，正在同步账号列表'));
  try {
    assert.equal(view.button('添加账号').disabled, true);
    assert.equal(view.button('重新登录 A1').disabled, true);
    view.button('添加账号').click();
    assert.equal(view.find('dialog'), null);
  } finally {
    refreshed.resolve();
  }
  await until(() => view.shown('A4 已通过身份核验并绑定'));
  await until(() => view.find('.account-card:last-child .link-button'));
  await until(() => !view.button('添加账号').disabled);
  view.find('.account-card:last-child .link-button').click();
  await until(() => view.find('dialog input'));
  view.input(view.find('dialog input'), '通勤');
  await wait(20);
  view.button('保存备注').click();
  await until(() => view.shown('通勤'));
  view.go('runs');
  await until(() => view.find('[aria-label="执行账号"]'));
  view.input(view.find('[aria-label="执行账号"]'), 'account4');
  await until(() => view.shown('#88'));
  assert.ok(view.shown('A4 · 仅签到'));
});

test('短信登录保留区号与前导零，发送后锁定号码，确认前不会保存账号', async (context) => {
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path, data }) => {
      if (path.endsWith('/account1/sms'))
        return Response.json({ ticket: 'sms-demo', ttlMs: 300000, resendMs: 60000 });
      if (path.endsWith('/account1/sms/confirm')) {
        data.accounts[1].bound = true;
        return Response.json({ status: 'bound' });
      }
      return Response.json({}, { status: 400 });
    },
  });
  await until(() => view.button('添加账号'));
  view.button('添加账号').click();
  await until(() => view.button('手机号登录'));
  assert.ok(!view.calls.some((call) => call.path.includes('/accounts/')));
  view.button('手机号登录').click();
  await until(() => view.find('dialog input[type=tel]'));
  assert.ok(view.button('发送验证码').disabled);
  view.input(view.find('dialog input[aria-label="国际区号"]'), '+1');
  view.input(view.find('dialog input[type=tel]'), '2025550100');
  await until(() => !view.button('发送验证码').disabled);
  view.button('发送验证码').click();
  await until(() => view.button('验证并登录'));
  assert.ok(view.find('dialog input[type=tel]').disabled);
  assert.ok(view.button('验证并登录').disabled);
  assert.ok(view.shown('秒后可重发'));
  view.input(view.find('dialog input[autocomplete="one-time-code"]'), '001234');
  await until(() => !view.button('验证并登录').disabled);
  view.button('验证并登录').click();
  await until(() => view.shown('A1 已通过身份核验并绑定'));
  const sent = view.calls.filter((call) => call.path.includes('/accounts/'));
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].body, {
    accountsRevision: 'first',
    phone: '2025550100',
    countrycode: '1',
  });
  assert.deepEqual(sent[1].body, { ...sent[0].body, ticket: 'sms-demo', captcha: '001234' });
  assert.equal(view.window.localStorage.length, 0);
});

test('切换方式撤销短信票据，CK 需要本人确认且失败即清空', async (context) => {
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path }) => {
      if (path.endsWith('/sms'))
        return Response.json({ ticket: 'demo', ttlMs: 300000, resendMs: 60000 });
      if (path.endsWith('/cancel')) return Response.json({ ok: true });
      return Response.json({ error: '身份核验失败' }, { status: 422 });
    },
  });
  await until(() => view.button('重新登录 A3'));
  view.button('重新登录 A3').click();
  await until(() => view.button('手机号登录'));
  view.button('手机号登录').click();
  await until(() => view.find('dialog input[type=tel]'));
  view.input(view.find('dialog input[aria-label="国际区号"]'), '1');
  view.input(view.find('dialog input[type=tel]'), '2025550100');
  await until(() => !view.button('发送验证码').disabled);
  view.button('发送验证码').click();
  await until(() => view.button('验证并登录'));
  view.button('切换登录方式').click();
  await until(() => view.calls.some((call) => call.path.endsWith('/account3/cancel')));
  view.button('导入本人 CK').click();
  await until(() => view.button('核验并导入'));
  const field = view.find('dialog input[type="password"]');
  view.input(view.find('dialog input[inputmode="numeric"]'), '1000004');
  view.input(field, 'MUSIC_U=offline');
  assert.ok(view.button('核验并导入').disabled);
  view.find('dialog input[type=checkbox]').click();
  await until(() => !view.button('核验并导入').disabled);
  view.button('核验并导入').click();
  await until(() => view.shown('身份核验失败'));
  assert.equal(field.value, '');
  assert.ok(view.button('核验并导入').disabled);
  const submitted = view.calls.find((call) => call.path.endsWith('/account3/session'));
  assert.deepEqual(submitted.body, {
    accountsRevision: 'first',
    userId: '1000004',
    cookie: 'MUSIC_U=offline',
    ownAccount: true,
  });
  assert.equal(view.window.localStorage.length, 0);
  assert.equal(view.window.sessionStorage.length, 0);
});

test('非回环 HTTP 禁止输入手机或 CK，扫码仍可选择', async (context) => {
  const view = mount(context, { hash: '#accounts', origin: 'http://panel.example' });
  await until(() => view.button('添加账号'));
  view.button('添加账号').click();
  await until(() => view.button('扫码登录'));
  assert.ok(!view.button('扫码登录').disabled);
  assert.ok(view.button('手机号登录').disabled);
  assert.ok(view.button('导入本人 CK').disabled);
  assert.ok(!view.find('dialog input'));
});

test('扫码只使用所选位置，关闭撤销票据，确认后刷新绑定状态', async (context) => {
  const data = snapshot();
  data.accounts[0].bound = false;
  const view = mount(context, {
    hash: '#accounts',
    data,
    reply: ({ path }) => {
      if (path.endsWith('/qr'))
        return Response.json({
          ticket: 'ui-ticket',
          image: 'data:image/png;base64,AQ==',
          expires: Date.now() + 120000,
          ttlMs: 120000,
        });
      if (path.endsWith('/cancel')) return Response.json({ ok: true });
      if (path.endsWith('/poll')) {
        data.accounts[0].bound = true;
        return Response.json({ status: 'bound' });
      }
      return Response.json({}, { status: 404 });
    },
  });
  await until(() => view.button('添加账号'));
  view.button('添加账号').click();
  await until(() => view.button('扫码登录'));
  view.button('扫码登录').click();
  await until(() => view.find('dialog img'));
  view.button('取消绑定').click();
  await until(() => view.calls.some((call) => call.path === '/control/accounts/account1/cancel'));
  view.button('添加账号').click();
  await until(() => view.find('dialog select[aria-label="新账号编号"]'));
  view.input(view.find('dialog select[aria-label="新账号编号"]'), 'account3');
  await until(() => view.shown('绑定 A3'));
  await until(() => view.button('扫码登录'));
  view.button('扫码登录').click();
  await until(() => view.shown('A3 已通过身份核验并绑定'));
  assert.equal(view.find('dialog'), null);
  assert.deepEqual(
    view.calls.filter((call) => call.path.endsWith('/poll')).map((call) => call.path),
    ['/control/accounts/account3/poll'],
  );
});

test('二维码使用服务端剩余时间，到期移除图片并停止轮询，可重新获取', async (context) => {
  let issued = 0;
  const view = mount(context, {
    hash: '#accounts',
    reply: ({ path }) => {
      if (path.endsWith('/qr'))
        return Response.json({
          ticket: 'ticket-' + ++issued,
          image: 'data:image/png;base64,AQ==',
          ttlMs: issued === 1 ? 500 : 120000,
        });
      return Response.json({ ok: true });
    },
  });
  await until(() => view.button('添加账号'));
  view.button('添加账号').click();
  await until(() => view.button('扫码登录'));
  view.button('扫码登录').click();
  await until(() => view.shown('二维码剩余 1 秒'));
  await until(() => view.button('重新获取二维码'));
  assert.equal(view.find('dialog img'), null);
  assert.equal(
    view.calls.some(({ path }) => path.endsWith('/poll')),
    false,
  );
  view.button('重新获取二维码').click();
  await until(() => view.find('dialog img'));
  assert.equal(issued, 2);
  view.window.dispatchEvent(new view.window.Event('pagehide'));
  await until(() => view.button('扫码登录'));
  view.window.dispatchEvent(new view.window.Event('pageshow'));
  assert.equal(view.find('dialog img'), null);
  assert.equal(issued, 2);
  view.button('扫码登录').click();
  await until(() => view.find('dialog img'));
  assert.equal(issued, 3);
  view.button('取消绑定').click();
  await until(() => !view.find('dialog'));
});

test('导航按工作台、任务、播放、自动化、系统分组，设置页只读展示部署信息', async (context) => {
  const view = mount(context, { hash: '#settings' });
  await until(() => view.shown('部署与维护'));
  const groups = [...view.window.document.querySelectorAll('.nav-group')].map((group) =>
    group.querySelector('.side-caption').textContent.trim(),
  );
  assert.deepEqual(groups, ['工作台', '任务', '播放', '自动化', '系统']);
  for (const href of [
    '#home',
    '#accounts',
    '#signin',
    '#musicians',
    '#playback',
    '#schedule',
    '#runs',
    '#routes',
    '#settings',
  ])
    assert.ok(view.find('a[href="' + href + '"]'), href);
  assert.ok(view.shown('4.42.1'));
  assert.ok(view.shown('127.0.0.1:8787'));
  assert.ok(view.shown('Docker Compose'));
  assert.ok(view.shown('Linux 原生'));
  assert.ok(view.shown('bash deploy-native.sh --update'));
  assert.ok(view.calls.every((call) => call.method === 'GET'));
});

test('目录分页、模块名过滤和登录失效，目录不调用任何原始接口', async (context) => {
  const view = mount(context, { hash: '#routes' });
  await until(() => view.shown('/test/0'));
  view.find('[aria-label="下一页"]').click();
  await until(() => view.shown('/test/visit'));
  view.input(view.find('input[type="search"]'), 'test_visit');
  await until(() => view.shown('1 项 · 1 / 1 页'));
  assert.equal(view.shown('/test/20'), false);
  view.expire();
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.button('登录面板'));
  assert.ok(
    view.calls.every((call) => ['/control/overview', '/control/routes'].includes(call.path)),
  );
});
