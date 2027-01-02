'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

async function verify() {
  const mode = process.argv[2];
  assert.ok(['seed', 'verify'].includes(mode));
  const base = new URL(process.env.PANEL_VERIFY_BASE);
  assert.equal(base.protocol, 'http:');
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(base.pathname, '/');
  assert.ok(process.env.PANEL_VERIFY_STATE);
  const request = (route, options = {}, cookie) =>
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
  const saved =
    mode === 'verify'
      ? JSON.parse(fs.readFileSync(process.env.PANEL_VERIFY_STATE, 'utf8'))
      : undefined;
  if (saved) assert.equal((await request('overview', {}, saved.cookie)).status, 401);
  const login = await request('login', {
    method: 'POST',
    body: JSON.stringify({ secret: process.env.PANEL_SECRET }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const response = await request('overview', {}, cookie);
  assert.equal(response.status, 200);
  const overview = await response.json();
  assert.equal(overview.accounts.filter((account) => account.bound).length, 0);
  assert.equal(overview.history.length, 0);
  assert.ok(overview.schedules.every((plan) => !plan.enabled));
  if (mode === 'seed') {
    assert.equal(overview.schedule.revision, 0);
    const response = await request(
      'schedule',
      {
        method: 'PUT',
        body: JSON.stringify({
          enabled: false,
          profile: 'basic',
          time: '17:43',
          revision: overview.schedule.revision,
        }),
      },
      cookie,
    );
    assert.equal(response.status, 200);
    const schedule = await response.json();
    assert.equal(schedule.enabled, false);
    assert.equal(schedule.time, '17:43');
    assert.equal(schedule.profile, 'basic');
    assert.equal(schedule.revision, 1);
    fs.writeFileSync(
      process.env.PANEL_VERIFY_STATE,
      JSON.stringify({ cookie, revision: schedule.revision }),
      { mode: 0o600, flag: 'wx' },
    );
  } else {
    assert.equal(overview.schedule.revision, saved.revision);
    assert.equal(overview.schedule.time, '17:43');
    assert.equal(overview.schedule.profile, 'basic');
    assert.equal(overview.schedule.enabled, false);
    assert.equal((await request('logout', { method: 'POST' }, cookie)).status, 200);
    assert.equal((await request('overview', {}, cookie)).status, 401);
  }
  console.log('临时面板的关闭计划持久化与重建会话检查通过；未调用平台业务');
}

verify().catch(() => {
  console.error('Compose 持久化检查失败，请核对临时容器和独立数据卷');
  process.exitCode = 1;
});
