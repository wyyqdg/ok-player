'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseEnv } = require('node:util');

function settings() {
  const config = parseEnv(fs.readFileSync('.env', 'utf8'));
  const { PANEL_SECRET: secret, PANEL_PORT: port = '8787', PANEL_ORIGIN: origin = '' } = config;
  if (
    Object.keys(config).some((key) => !['PANEL_SECRET', 'PANEL_PORT', 'PANEL_ORIGIN'].includes(key))
  )
    throw new Error();
  if (!secret || secret.trim().length < 16 || secret.length > 512) throw new Error();
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw new Error();
  if (origin && (!/^https?:\/\//.test(origin) || new URL(origin).origin !== origin))
    throw new Error();
  return { PANEL_SECRET: secret, PANEL_PORT: port, PANEL_ORIGIN: origin };
}

let config;
try {
  config = settings();
} catch {
  console.error('请检查 .env，仅支持 PANEL_SECRET（16–512 字符）、PANEL_PORT 和 PANEL_ORIGIN。');
  process.exit(1);
}

if (process.argv[2] === '--port') {
  console.log(config.PANEL_PORT);
} else if (process.argv[2] === '--check-port') {
  const probe = require('node:net').createServer();
  probe.once('error', () => {
    process.exitCode = 1;
  });
  probe.listen(Number(config.PANEL_PORT), '127.0.0.1', () => probe.close());
} else if (process.argv.length === 2) {
  delete process.env.PANEL_SECRET_FILE;
  delete process.env.PROJECT_API_URL;
  delete process.env.PROJECT_ACCOUNTS_FILE;
  Object.assign(process.env, config, {
    NODE_ENV: 'production',
    PANEL_HOST: '127.0.0.1',
    PROJECT_STATE_DIR: path.resolve('data'),
  });
  require('./server.cjs');
} else {
  process.exitCode = 2;
}
