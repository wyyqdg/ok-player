'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR } = require('../lib/task-runtime');
const { createPanel } = require('../lib/panel/server');

process.umask(0o077);
if (!fs.existsSync(path.join(ROOT_DIR, 'frontend/dist/index.html'))) {
  throw new Error('缺少管理面板构建产物，请先执行 npm run build');
}
const port = Number(process.env.PANEL_PORT ?? 8787);
const host = process.env.PANEL_HOST || '127.0.0.1';
const stateDir = path.resolve(process.env.PROJECT_STATE_DIR || path.join(ROOT_DIR, 'data'));
const sourceFile = path.resolve(
  process.env.PROJECT_ACCOUNTS_FILE || path.join(ROOT_DIR, 'accounts.js'),
);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PANEL_PORT 无效');
const secret = process.env.PANEL_SECRET_FILE
  ? fs.readFileSync(process.env.PANEL_SECRET_FILE, 'utf8').trim()
  : process.env.PANEL_SECRET;
const panel = createPanel({ stateDir, secret, sourceFile, origin: process.env.PANEL_ORIGIN });
const server = panel.app.listen(port, host, (error) => {
  if (error) {
    console.error('无法监听面板端口:', error.code);
    process.exitCode = 1;
    void panel.close();
    return;
  }
  panel.startScheduler();
  console.log(`OK Player 监听 ${host}:${port} · 定时任务使用北京时间`);
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
let closing = false;
async function stop() {
  if (closing) return;
  closing = true;
  const timeout = setTimeout(() => process.exit(1), 15000);
  timeout.unref();
  const done = new Promise((resolve) => server.close(resolve));
  await Promise.all([done, panel.controller.close()]);
  await panel.close();
  clearTimeout(timeout);
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
