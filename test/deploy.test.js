'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function fixture(context) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-deploy-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  fs.copyFileSync(path.join(__dirname, '../deploy.sh'), file('deploy.sh'));
  fs.mkdirSync(file('backend-api'));
  for (const name of [
    '.gitmodules',
    'docker-compose.yml',
    'backend-api/package.json',
    'backend-api/.git',
  ]) {
    fs.writeFileSync(file(name), '');
  }
  const mocks = {
    git: `case "$*" in
      'status '*) echo "$DIRTY" ;;
      '-C backend-api status '*) echo "$API_DIRTY" ;;
      'pull '*) exit "$PULL_STATUS" ;;
    esac`,
    docker: `case "$*" in
      'compose up --help') echo '--wait' ;;
      'compose port ok-player 8787') echo '127.0.0.1:9444' ;;
      'compose config --quiet') test -s .env ;;
      'compose up -d --build --wait') exit "$UP_STATUS" ;;
      'info'|'compose version') exit 0 ;;
      *) exit 99 ;;
    esac`,
    openssl: 'printf "%064x\\n" 42',
    curl: 'echo "$HEALTH_RESPONSE"; exit "$CURL_STATUS"',
  };
  for (const [command, script] of Object.entries(mocks)) {
    fs.writeFileSync(
      file(command),
      `#!/usr/bin/env bash\necho "${command} $*" >> calls\n${script}\n`,
      { mode: 0o755 },
    );
  }
  function run(args = [], options = {}) {
    fs.writeFileSync(file('calls'), '');
    const result = spawnSync(
      'bash',
      ['-c', 'export PATH="$PWD:$PATH"; exec bash deploy.sh "$@"', 'test', ...args],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 20000,
        env: {
          ...process.env,
          BASH_ENV: '',
          DIRTY: '',
          API_DIRTY: '',
          UP_STATUS: '0',
          CURL_STATUS: '0',
          HEALTH_RESPONSE: '{"ok":true}',
          PULL_STATUS: '0',
          ...options,
        },
      },
    );
    if (result.error) throw result.error;
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      calls: fs.readFileSync(file('calls'), 'utf8'),
    };
  }
  return { file, run };
}

test('首次生成私有配置，按映射端口核验健康，重跑不改密钥', (context) => {
  const { file, run } = fixture(context);
  const first = run();
  assert.equal(first.status, 0, first.output);
  assert.match(first.calls, /git submodule update --init --recursive --checkout -- backend-api/);
  assert.match(first.calls, /curl .*127[.]0[.]0[.]1:9444[/]healthz/);
  assert.doesNotMatch(first.calls, /git pull/);
  const config = fs.readFileSync(file('.env'), 'utf8');
  assert.match(config, /^PANEL_SECRET=[0-9a-f]{64}\n$/);
  assert.ok(!first.output.includes(config.trim().split('=')[1]));
  if (process.platform !== 'win32') assert.equal(fs.statSync(file('.env')).mode & 0o777, 0o600);
  fs.appendFileSync(file('.env'), 'PANEL_PORT=9444\n');
  const second = run();
  assert.equal(second.status, 0, second.output);
  assert.doesNotMatch(second.calls, /openssl/);
  assert.equal(fs.readFileSync(file('.env'), 'utf8'), config + 'PANEL_PORT=9444\n');
});

test('只读状态检查不创建配置、不更新仓库、不启动服务，拒绝错误页面', (context) => {
  const { file, run } = fixture(context);
  const args = ['--status'];
  assert.equal(run(args).status, 1);
  assert.equal(fs.existsSync(file('.env')), false);
  const mockSecret = require('node:crypto').randomUUID();
  const config = 'PANEL_SECRET=' + mockSecret + '\n';
  fs.writeFileSync(file('.env'), config);
  const result = run(args);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /面板健康：http:\/\/127[.]0[.]0[.]1:9444/);
  assert.ok(!result.output.includes(mockSecret));
  assert.doesNotMatch(result.calls, /openssl|git pull|git submodule|docker compose up/);
  assert.equal(fs.readFileSync(file('.env'), 'utf8'), config);
  assert.equal(run(args, { HEALTH_RESPONSE: '<html>wrong service</html>' }).status, 1);
});

test('更新必须保留配置、工作区干净且能够快进', (context) => {
  const { file, run } = fixture(context);
  const update = ['--update'];
  assert.equal(run(update).status, 1);
  assert.ok(!fs.existsSync(file('.env')));
  fs.writeFileSync(file('.env'), 'PANEL_SECRET=mock-only-config\n');
  for (const options of [{ DIRTY: 'local' }, { API_DIRTY: 'local' }, { PULL_STATUS: '1' }]) {
    const result = run(update, options);
    assert.equal(result.status, 1, result.output);
    assert.doesNotMatch(result.calls, /git submodule update|docker compose up -d/);
  }
  const success = run(update);
  assert.equal(success.status, 0, success.output);
  assert.equal(success.calls.match(/git pull --ff-only --no-recurse-submodules/g)?.length, 1);
  assert.match(success.calls, /docker compose up -d --build --wait/);
});

test('未知参数、服务启动或健康检查失败时不报告成功', (context) => {
  const { run } = fixture(context);
  assert.equal(run(['--unknown']).status, 2);
  const failed = run([], { UP_STATUS: '1' });
  assert.equal(failed.status, 1);
  assert.doesNotMatch(failed.calls, /curl /);
  const unhealthy = run([], { CURL_STATUS: '7' });
  assert.equal(unhealthy.status, 1);
  assert.doesNotMatch(unhealthy.output, /部署成功/);
});
