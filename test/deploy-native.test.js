'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const net = require('node:net');
const { once } = require('node:events');

function fixture(context) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-native-'));
  context.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = (name) => path.join(root, name);
  for (const dir of ['bin', 'backend-api/.git', 'scripts', 'lib/panel', 'data']) {
    fs.mkdirSync(file(dir), { recursive: true });
  }
  for (const name of ['deploy-native.sh', 'scripts/native.cjs']) {
    fs.copyFileSync(path.join(__dirname, '..', name), file(name));
  }
  fs.writeFileSync(file('.gitmodules'), '');
  fs.writeFileSync(file('lib/panel/server.js'), '');
  fs.writeFileSync(file('backend-api/package.json'), '{}');
  fs.writeFileSync(file('data/marker'), 'keep');
  const mocks = {
    uname: 'echo Linux',
    id: 'echo "$MOCK_UID"',
    loginctl: 'echo "$LINGER"',
    flock: 'exit "$LOCK_STATUS"',
    node: `if [[ $1 == -e && $2 == *process.versions.node* ]]; then exit 0; fi
      if [[ $2 == --check-port ]]; then exit "$PORT_STATUS"; fi
      exec "$REAL_NODE" "$@"`,
    ffmpeg: 'exit 99',
    docker: 'exit 99',
    git: `case "$*" in
      'status '*) echo "$DIRTY" ;;
      '-C backend-api status '*) echo "$API_DIRTY" ;;
      'pull '*) exit "$PULL_STATUS" ;;
      'archive HEAD '*) tar -cf - scripts lib ;;
      '-C backend-api archive HEAD '*) tar -C backend-api -cf - package.json ;;
      'submodule '*) exit 0 ;;
      *) exit 99 ;;
    esac`,
    npm: `case "$*" in
      'run build') mkdir -p frontend/dist; echo built > frontend/dist/index.html; exit "$BUILD_STATUS" ;;
      'exec '*|'ci '*|'--prefix frontend ci '*) exit 0 ;;
      *) exit 99 ;;
    esac`,
    systemctl: `case "$*" in
      '--user restart ok-player.service') exit "$START_STATUS" ;;
      '--user is-active --quiet ok-player.service') exit "$ACTIVE_STATUS" ;;
      '--user '*) exit 0 ;;
      *) exit 99 ;;
    esac`,
    sleep: 'exit 0',
    curl: 'echo "$HEALTH_RESPONSE"',
  };
  for (const [command, script] of Object.entries(mocks)) {
    fs.writeFileSync(
      file('bin/' + command),
      `#!/usr/bin/env bash\necho "${command} $*" >> "$CALLS"\n${script}\n`,
      { mode: 0o755 },
    );
  }
  const run = (args = [], options = {}) => {
    fs.writeFileSync(file('calls'), '');
    const result = spawnSync(
      'bash',
      [
        '-c',
        'export REAL_NODE="$(type -P node)" CALLS="$PWD/calls" PATH="$PWD/bin:$PATH" XDG_CONFIG_HOME="$PWD/config"; exec bash deploy-native.sh "$@"',
        'test',
        ...args,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 30000,
        env: {
          ...process.env,
          BASH_ENV: '',
          MOCK_UID: '1001',
          LINGER: 'yes',
          DIRTY: '',
          API_DIRTY: '',
          BUILD_STATUS: '0',
          PULL_STATUS: '0',
          START_STATUS: '0',
          PORT_STATUS: '0',
          ACTIVE_STATUS: '0',
          LOCK_STATUS: '0',
          HEALTH_RESPONSE: '{"ok":true}',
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
  };
  const unit = file('config/systemd/user/ok-player.service');
  return { root, file, run, unit };
}

test('原生部署无需 Docker，生成私有配置，按锁文件构建并启用用户服务', (context) => {
  const { file, run, unit } = fixture(context);
  const result = run();
  assert.equal(result.status, 0, result.output);
  const config = fs.readFileSync(file('.env'), 'utf8');
  assert.match(config, /^PANEL_SECRET=[0-9a-f]{64}\n$/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(file('.env')).mode & 0o777, 0o600);
  assert.match(result.calls, /git submodule update --init --recursive --checkout -- backend-api/);
  assert.match(result.calls, /npm ci --omit=dev --ignore-scripts/);
  assert.match(result.calls, /npm --prefix frontend ci --include=dev/);
  assert.match(
    result.calls,
    /pnpm@12\.31\.0 -- pnpm install --prod --frozen-lockfile --ignore-scripts/,
  );
  assert.match(result.calls, /systemctl --user enable ok-player.service/);
  assert.match(result.calls, /curl .*127\.0\.0\.1:8787\/healthz/);
  assert.doesNotMatch(result.calls, /docker|git pull/);
  const service = fs.readFileSync(unit, 'utf8');
  assert.match(service, /ExecStart=.+ \.native\/release\.\w+\/scripts\/native.cjs/);
  assert.match(service, /Restart=on-failure/);
  assert.match(service, /Environment=PROJECT_FFMPEG_PATH=.+ffmpeg/);
  assert.ok(!(result.output + result.calls + service).includes(config.trim().split('=')[1]));
});

test('原生更新只快进一次，保留配置与数据，构建失败不重启或替换旧服务', (context) => {
  const { file, run, unit } = fixture(context);
  const update = ['--update'];
  assert.notEqual(run(update).status, 0);
  const config = 'PANEL_SECRET=' + randomUUID() + '\nPANEL_PORT=9494\n';
  fs.writeFileSync(file('.env'), config);
  const first = run();
  assert.equal(first.status, 0, first.output);
  const original = fs.readFileSync(unit, 'utf8');
  for (const options of [
    { DIRTY: 'edited' },
    { API_DIRTY: 'edited' },
    { PULL_STATUS: '1' },
    { BUILD_STATUS: '1' },
  ]) {
    const failed = run(update, options);
    assert.notEqual(failed.status, 0);
    assert.doesNotMatch(failed.calls, /systemctl --user restart/);
    assert.equal(fs.readFileSync(unit, 'utf8'), original);
  }
  const success = run(update);
  assert.equal(success.status, 0, success.output);
  assert.equal(success.calls.match(/git pull --ff-only --no-recurse-submodules/g)?.length, 1);
  assert.match(success.calls, /127\.0\.0\.1:9494\/healthz/);
  assert.notEqual(fs.readFileSync(unit, 'utf8'), original);
  assert.equal(
    fs.readdirSync(file('.native')).filter((name) => name.startsWith('release.')).length,
    1,
  );
  assert.equal(fs.readFileSync(file('.env'), 'utf8'), config);
  assert.equal(fs.readFileSync(file('data/marker'), 'utf8'), 'keep');
});

test('原生状态只读；无服务、端口异常和错误健康响应不会报成功', (context) => {
  const { run, file, unit } = fixture(context);
  const args = ['--status'];
  assert.notEqual(run(args).status, 0);
  assert.equal(fs.existsSync(file('.env')), false);
  assert.equal(fs.existsSync(unit), false);
  const first = run();
  assert.equal(first.status, 0, first.output);
  const status = run(args);
  assert.equal(status.status, 0, status.output);
  assert.doesNotMatch(status.calls, /git |npm |docker |enable |restart |daemon-reload/);
  for (const options of [{ ACTIVE_STATUS: '1' }, { HEALTH_RESPONSE: 'wrong' }]) {
    assert.notEqual(run(args, options).status, 0);
  }
  const secret = randomUUID();
  fs.writeFileSync(file('.env'), 'PANEL_SECRET=' + secret + '\nPANEL_PORT=65536\n');
  const bad = run(args);
  assert.notEqual(bad.status, 0);
  assert.doesNotMatch(bad.calls, /curl /);
  assert.ok(!bad.output.includes(secret));
});

test('拒绝管理员、缺少驻留、重复部署、冲突的服务与未知参数', (context) => {
  const { run, file, unit } = fixture(context);
  assert.equal(run(['--unknown']).status, 2);
  for (const options of [{ MOCK_UID: '0' }, { LINGER: 'no' }, { LOCK_STATUS: '1' }]) {
    assert.notEqual(run([], options).status, 0);
  }
  assert.equal(fs.existsSync(file('.env')), false);
  fs.mkdirSync(path.dirname(unit), { recursive: true });
  fs.writeFileSync(unit, 'WorkingDirectory=/unrelated\n');
  assert.notEqual(run().status, 0);
  assert.equal(fs.readFileSync(unit, 'utf8'), 'WorkingDirectory=/unrelated\n');
});

test('原生部署检测回环端口占用；端口冲突不构建，重启失败不报告成功', async (context) => {
  const { file, root, run, unit } = fixture(context);
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const probe = () =>
    spawnSync(process.execPath, ['scripts/native.cjs', '--check-port'], {
      cwd: root,
      timeout: 5000,
    });
  try {
    fs.writeFileSync(
      file('.env'),
      'PANEL_SECRET=' + randomUUID() + '\nPANEL_PORT=' + listener.address().port + '\n',
    );
    assert.equal(probe().status, 1);
  } finally {
    listener.close();
    await once(listener, 'close');
  }
  assert.equal(probe().status, 0);
  const conflict = run([], { PORT_STATUS: '1' });
  assert.notEqual(conflict.status, 0);
  assert.doesNotMatch(conflict.calls, /npm |systemctl --user restart/);
  assert.equal(fs.existsSync(unit), false);
  const failed = run([], { START_STATUS: '1' });
  assert.notEqual(failed.status, 0);
  assert.doesNotMatch(failed.output, /部署成功/);
  assert.doesNotMatch(failed.calls, /curl /);
});

test('原生启动器固定回环和独立数据路径，不执行配置或继承外接接口', (context) => {
  const { root, file } = fixture(context);
  fs.writeFileSync(
    file('scripts/server.cjs'),
    `const {PANEL_HOST,PANEL_PORT,PROJECT_STATE_DIR,PROJECT_API_URL,PANEL_SECRET_FILE}=process.env;
    console.log(JSON.stringify({PANEL_HOST,PANEL_PORT,PROJECT_STATE_DIR,PROJECT_API_URL,PANEL_SECRET_FILE}));`,
  );
  const launch = (input) => {
    fs.writeFileSync(file('.env'), input);
    return spawnSync(process.execPath, ['scripts/native.cjs'], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...process.env,
        PANEL_HOST: '0.0.0.0',
        PROJECT_API_URL: 'http://invalid',
        PANEL_SECRET_FILE: 'bad',
      },
    });
  };
  const secret = randomUUID();
  const config = 'PANEL_SECRET=' + secret + '\n';
  const valid = launch(config + 'PANEL_PORT=9090\nPANEL_ORIGIN=https://panel.example.org\n');
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), {
    PANEL_HOST: '127.0.0.1',
    PANEL_PORT: '9090',
    PROJECT_STATE_DIR: file('data'),
  });
  for (const input of [
    'PANEL_SECRET=short',
    config + 'PANEL_HOST=0.0.0.0',
    config + 'PANEL_ORIGIN=https://host/path',
    config + 'NODE_OPTIONS=--invalid',
  ]) {
    const result = launch(input);
    assert.notEqual(result.status, 0);
    assert.ok(!result.stderr.includes(secret));
  }
});
