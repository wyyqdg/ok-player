import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import { build } from 'vite';

let bundle;
before(async () => {
  const result = await build({
    logLevel: 'silent',
    build: { write: false, rolldownOptions: { input: 'src/main.tsx', output: { format: 'iife' } } },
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
    supportsPlayback: true,
    history: [],
    latest: null,
    executed: null,
    routeCount: 22,
    upstreamCount: 21,
    apiVersion: '4.42.1',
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
    if (path === '/control/overview')
      return Response.json({ ...data, schedules: data.accounts.map((entry) => planFor(entry.id)) });
    if (path === '/control/schedule') {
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

test('首页计划与手动范围独立；轮询保留草稿；只绑定 A3 可启用定时签到', async (context) => {
  const view = mount(context);
  await until(() => view.button('保存计划'));
  view.find('input[value="full"]').click();
  await until(() => view.shown('请先绑定 A1、A2'));
  assert.equal(view.button('运行完整总控').disabled, true);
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
  view.go('schedule');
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

test('只读核验展示真实状态、历史筛选和按编号停止，不触发写入运行', async (context) => {
  const view = mount(context, {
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

test('切换独立播放需确认，取消不操作，房主和成员可以互换', async (context) => {
  const data = snapshot();
  data.accounts = [3, 1, 2, 4, 5, 6].map((number) => ({ id: 'account' + number, bound: true }));
  data.workers = [
    { kind: 'a3', running: true, instance: 'solo-first', slots: ['account3'] },
    { kind: 'together', running: true, instance: 'pair-first', slots: ['account1', 'account2'] },
  ];
  const view = mount(context, { data, reply: () => Response.json({ id: 1 }) });
  const choose = (id) =>
    view.find('input[name="manual-account"][value="account' + id + '"]').click();
  const requests = () => view.calls.filter((call) => call.path === '/control/runs');
  await until(() => view.find('input[value="solo"]'));
  view.find('input[value="solo"]').click();
  await until(() => view.shown('独立播放：A3'));
  assert.equal(view.find('[aria-label="一起听成员"]'), null);
  choose(2);
  await until(() => view.button('切换播放账号')?.disabled);
  choose(6);
  await until(() => view.shown('独立播放：A6'));
  view.button('切换播放账号').click();
  await until(() => view.shown('A3 → A6'));
  view.button('取消').click();
  await until(() => !view.button('确认切换'));
  assert.equal(requests().length, 0);
  view.button('切换播放账号').click();
  await until(() => view.button('确认切换'));
  view.button('确认切换').click();
  await until(
    () =>
      requests().length === 1 &&
      view.calls.filter((call) => call.path === '/control/overview').length > 1 &&
      !view.button('只读核验').disabled,
  );
  assert.deepEqual(requests()[0].body, {
    profile: 'solo',
    mode: 'run',
    accountIds: ['account6'],
    pair: [],
    accountsRevision: 'first',
    replaceWorker: 'solo-first',
  });
  choose(3);
  await until(() => view.shown('独立播放：A3'));
  view.find('input[value="together"]').click();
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
  });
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

test('手动批量勾选、搭档顺序和每个账号的定时草稿彼此独立', async (context) => {
  const data = snapshot();
  data.accounts.forEach((entry) => {
    entry.bound = true;
  });
  data.accounts.push({ id: 'account4', bound: true, remark: '通勤' });
  const view = mount(context, { data, reply: () => Response.json({ id: 1 }) });
  await until(() => view.shown('通勤'));
  const choose = (id) => view.find('input[name="manual-account"][value="' + id + '"]').click();
  const runs = () => view.calls.filter((call) => call.path === '/control/runs');
  choose('account4');
  await until(() => view.shown('A3 → A4'));
  view.button('立即签到').click();
  await until(() => view.calls.filter((call) => call.path === '/control/overview').length > 1);
  await until(() => runs().length === 1 && !view.button('立即签到').disabled);
  assert.deepEqual(runs()[0].body.accountIds, ['account3', 'account4']);
  view.button('全选账号').click();
  await until(() => view.button('清空选择'));
  view.button('清空选择').click();
  await until(() => view.button('立即签到').disabled);
  choose('account4');
  await until(() => !view.button('立即签到').disabled);
  view.find('input[value="full"]').click();
  await until(() => view.button('交换房主与成员'));
  view.button('交换房主与成员').click();
  await until(() => view.find('[aria-label="一起听房主"]').value === 'account1');
  view.button('只读核验').click();
  await until(() => view.calls.filter((call) => call.path === '/control/overview').length > 2);
  await until(() => runs().length === 2 && !view.button('只读核验').disabled);
  assert.deepEqual(runs()[1].body, {
    mode: 'check',
    profile: 'full',
    accountIds: ['account4'],
    accountsRevision: 'first',
    pair: ['account1', 'account3'],
  });
  view.find('input[value="together"]').click();
  await until(() => view.button('启动一起听'));
  view.input(view.find('[aria-label="一起听成员"]'), 'account2');
  await wait(20);
  view.button('只读核验').click();
  await until(() => runs().length === 3);
  assert.deepEqual(runs()[2].body.pair, ['account4', 'account2']);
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

test('其他窗口换号后阻止旧计划草稿和手动选择，需显式重新选择', async (context) => {
  const data = snapshot();
  const view = mount(context, { data });
  await until(() => view.button('保存计划'));
  view.find('input[role="switch"]').click();
  await until(() => !view.button('保存计划').disabled);
  data.accountsRevision = 'second';
  view.find('[aria-label="刷新状态"]').click();
  await until(() => view.button('重置并重新选择'));
  assert.equal(view.button('立即签到').disabled, true);
  assert.equal(view.button('保存计划').disabled, true);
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

test('添加第四个账号、编辑备注、按账号读取历史', async (context) => {
  const data = snapshot();
  data.accounts.forEach((entry) => {
    entry.bound = true;
  });
  const view = mount(context, {
    data,
    hash: '#accounts',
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
  await until(() => view.shown('A4 已通过身份核验并绑定'));
  await until(() => view.find('.account-card:last-child .link-button'));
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
  await until(() => view.button('绑定 A1'));
  view.button('绑定 A1').click();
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
  await until(() => view.button('绑定 A1'));
  view.button('绑定 A1').click();
  await until(() => view.button('扫码登录'));
  view.button('扫码登录').click();
  await until(() => view.find('dialog img'));
  view.button('取消绑定').click();
  await until(() => view.calls.some((call) => call.path === '/control/accounts/account1/cancel'));
  view.button('绑定 A3').click();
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
  await until(() => view.button('绑定 A1'));
  view.button('绑定 A1').click();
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
