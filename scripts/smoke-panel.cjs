'use strict';

const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

async function verify() {
  const base = new URL(process.env.PANEL_VERIFY_BASE);
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.pathname !== '/')
    throw new Error('冒烟测试只允许本机临时面板地址');
  const deadline = Date.now() + 60000;
  while (true) {
    try {
      const response = await fetch(new URL('healthz', base), { signal: AbortSignal.timeout(1500) });
      assert.deepEqual(await response.json(), { ok: true });
      break;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await wait(500);
    }
  }
  const home = await fetch(base);
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /网易云自动管理面板/);
  const assets = [...html.matchAll(/(?:src|href)="([^"]+[/]assets[/][^"]+|[/]assets[/][^"]+)"/g)];
  assert.ok(assets.length >= 2, '未找到生产 JS 和 CSS 资源');
  for (const match of assets) {
    const asset = new URL(match[1], base);
    assert.equal(asset.origin, base.origin);
    assert.equal((await fetch(asset)).status, 200);
  }
  assert.equal((await fetch(new URL('control/listening-lists', base))).status, 401);
  assert.equal((await fetch(new URL('control/overview', base))).status, 401);
  const request = async (route, options = {}, cookie) =>
    fetch(new URL('control/' + route, base), {
      ...options,
      signal: AbortSignal.timeout(5000),
      headers: {
        'Content-Type': 'application/json',
        'X-OK-Player': 'panel',
        Origin: base.origin,
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });
  const login = await request('login', {
    method: 'POST',
    body: JSON.stringify({ secret: process.env.PANEL_SECRET }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const overview = await (await request('overview', {}, cookie)).json();
  assert.equal(overview.accounts.filter((account) => account.bound).length, 0);
  assert.equal(overview.history.length, 0);
  assert.ok(overview.schedules.every((plan) => !plan.enabled));
  assert.deepEqual((await (await request('listening-lists', {}, cookie)).json()).lists, []);
  assert.equal((await request('logout', { method: 'POST' }, cookie)).status, 200);
  assert.equal((await request('overview', {}, cookie)).status, 401);
  console.log('临时面板的健康、构建资源、会话和空数据检查通过；未调用平台业务');
}

verify().catch(() => {
  console.error('面板冒烟测试失败，请检查临时容器与构建资源');
  process.exitCode = 1;
});
