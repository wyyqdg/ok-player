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

test('Compose 持久化探针在真实 HTTP 面板重启后验证关闭计划且绝不调用上游', async (context) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-compose-probe-'));
  const secret = randomUUID();
  let panel;
  let server;
  const close = async () => {
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await panel.close();
    server = undefined;
  };
  context.after(async () => {
    await close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const start = async () => {
    panel = createPanel({
      secret,
      stateDir: path.join(root, 'state'),
      sourceFile: path.join(root, 'absent.json'),
      api: () => assert.fail('持久化探针不允许任何上游请求'),
    });
    server = panel.app.listen(0, '127.0.0.1');
    await once(server, 'listening');
  };
  const run = async (mode, expected = 0) => {
    const child = spawn(
      process.execPath,
      [path.join(__dirname, 'fixtures/compose-persistence.cjs'), mode],
      {
        env: {
          ...process.env,
          PANEL_SECRET: secret,
          PANEL_VERIFY_STATE: path.join(root, 'probe.json'),
          PANEL_VERIFY_BASE: 'http://127.0.0.1:' + server.address().port,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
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
    assert.equal(status, expected, output);
    assert.ok(!output.includes(secret));
  };
  await start();
  await run('seed');
  await run('verify', 1);
  await close();
  await start();
  await run('verify');
  await close();
  fs.rmSync(path.join(root, 'state'), { recursive: true });
  await start();
  await run('verify', 1);
});
