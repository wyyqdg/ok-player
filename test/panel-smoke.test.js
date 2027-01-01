'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createPanel } = require('../lib/panel/server');

test('CI 冒烟脚本读取真实 HTTP 面板，核验静态资源和会话且绝不调用上游', async (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-smoke-'));
  fs.mkdirSync(path.join(root, 'assets'));
  fs.writeFileSync(
    path.join(root, 'index.html'),
    '<title>网易云自动管理面板</title><script src="/assets/test.js"></script><link href="/assets/test.css" rel="stylesheet">',
  );
  fs.writeFileSync(path.join(root, 'assets/test.js'), 'void 0;');
  fs.writeFileSync(path.join(root, 'assets/test.css'), 'body{}');
  const secret = randomUUID();
  const panel = createPanel({
    secret,
    dist: root,
    stateDir: path.join(root, 'state'),
    sourceFile: path.join(root, 'absent.json'),
    api: () => assert.fail('冒烟测试不允许任何上游请求'),
  });
  const server = panel.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await panel.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const child = spawn(process.execPath, [path.join(__dirname, '../scripts/smoke-panel.cjs')], {
    env: {
      ...process.env,
      PANEL_SECRET: secret,
      PANEL_VERIFY_BASE: 'http://127.0.0.1:' + server.address().port,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  context.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  let output = '';
  child.stdout.on('data', (value) => {
    output += value;
  });
  child.stderr.on('data', (value) => {
    output += value;
  });
  const [status] = await once(child, 'exit');
  assert.equal(status, 0, output);
  assert.match(output, /检查通过/);
  assert.ok(!output.includes(secret));
});
