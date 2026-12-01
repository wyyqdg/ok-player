'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

const source = path.resolve(__dirname, '..');
const OFFICIAL = 'https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced.git';
const REF = 'refs/service-scripts/upstream-main';
const gitEnv = {
  ...process.env,
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_COUNT: '0',
  GIT_ALLOW_PROTOCOL: 'file',
  GIT_AUTHOR_NAME: 'Offline Test',
  GIT_AUTHOR_EMAIL: 'offline@example.invalid',
  GIT_COMMITTER_NAME: 'Offline Test',
  GIT_COMMITTER_EMAIL: 'offline@example.invalid',
};

function git(cwd, ...args) {
  return execFileSync(
    '/usr/bin/git',
    [
      '--no-optional-locks',
      '-c',
      'init.defaultBranch=main',
      '-c',
      'protocol.file.allow=always',
      '-C',
      cwd,
      ...args,
    ],
    { env: gitEnv, encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
}

function put(file, contents, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, { mode });
}

function pidIdentity(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
    if (['Z', 'X'].includes(fields[0])) return null;
    return {
      pid,
      start: fields[19],
      cwd: fs.readlinkSync(`/proc/${pid}/cwd`),
      command: crypto
        .createHash('sha256')
        .update(fs.readFileSync(`/proc/${pid}/cmdline`))
        .digest('hex'),
    };
  } catch {
    return null;
  }
}

function samePID(saved) {
  const now = saved && pidIdentity(saved.pid);
  return now && ['start', 'cwd', 'command'].every((key) => now[key] === saved[key]);
}

async function eventually(check, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail('Bounded condition timed out.');
}

async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const fixtureService = String.raw`
const fs = require('node:fs');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const role = __filename.includes('vite.js') ? 'frontend' : __filename.includes('musician-server') ? 'musician' : 'backend';
function save() {
  const fields = fs.readFileSync('/proc/self/stat', 'utf8').split(') ')[1].split(' ');
  fs.appendFileSync(process.env.OFFLINE_SERVICE_PIDS, JSON.stringify({ pid: process.pid, start: fields[19], cwd: process.cwd(),
    command: crypto.createHash('sha256').update(fs.readFileSync('/proc/self/cmdline')).digest('hex') }) + '\n');
}
save();
if (role === 'frontend' && process.env.OFFLINE_FRONTEND_EXIT === '1') process.exit(23);
if (role === 'backend' && process.env.OFFLINE_GRANDCHILD === '1') {
  spawn(process.execPath, ['-e', "const fs=require('node:fs'),crypto=require('node:crypto');const f=fs.readFileSync('/proc/self/stat','utf8').split(') ')[1].split(' ');fs.appendFileSync(process.env.OFFLINE_SERVICE_PIDS,JSON.stringify({pid:process.pid,start:f[19],cwd:process.cwd(),command:crypto.createHash('sha256').update(fs.readFileSync('/proc/self/cmdline')).digest('hex')})+'\\n');process.on('SIGTERM',()=>{});setTimeout(()=>{},30000);"], { stdio: 'inherit' });
}
const server = http.createServer((request, response) => {
  fs.appendFileSync(process.env.OFFLINE_HTTP_HITS, role + ' ' + request.url + '\n');
  if (process.env.OFFLINE_STALL === role) return;
  if (process.env.OFFLINE_REDIRECT === role) {
    response.writeHead(302, { Location: 'http://127.0.0.1:' + process.env.OFFLINE_REDIRECT_PORT + '/' });
    response.end();
    return;
  }
  response.end('offline fixture');
});
const port = role === 'musician' ? FIXED_MUSICIAN_PORT : role === 'frontend'
  ? Number(process.argv[process.argv.indexOf('--port') + 1]) : Number(process.env.PORT || FIXED_BACKEND_PORT);
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => {
  if (process.env.OFFLINE_IGNORE_TERM === role) return;
  server.close(() => process.exit(0));
});
`;

const gitStub = String.raw`#!/usr/bin/env node
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const argv = process.argv.slice(2);
const command = argv[argv.indexOf('-C') + 2];
const allowed = ['rev-parse', 'ls-files', 'ls-tree', 'status', 'merge-base', 'diff', 'merge', 'config', 'fetch'];
if (!allowed.includes(command)) { console.error('OFFLINE_GIT_COMMAND_BLOCKED'); process.exit(91); }
fs.appendFileSync(process.env.OFFLINE_GIT_LOG, JSON.stringify(argv) + '\n');
if (command === 'fetch') {
  const url = 'https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced.git';
  if (argv.at(-2) !== url || argv.at(-1) !== '+refs/heads/main:refs/service-scripts/upstream-main' || !argv.includes('--no-write-fetch-head')) {
    console.error('OFFLINE_NETWORK_BLOCKED'); process.exit(92);
  }
  argv[argv.length - 2] = 'file://' + process.env.OFFLINE_UPSTREAM;
  if (process.env.OFFLINE_FETCH_FAIL === '1') { console.error('OFFLINE_FETCH_FAILED'); process.exit(41); }
  if (process.env.OFFLINE_FETCH_HANG === '1' || (process.env.OFFLINE_FETCH_HANG_ONCE === '1' && !fs.existsSync(process.env.OFFLINE_FETCH_ONCE_MARKER))) {
    if (process.env.OFFLINE_FETCH_HANG_ONCE === '1') fs.writeFileSync(process.env.OFFLINE_FETCH_ONCE_MARKER, 'hung once');
    const f = fs.readFileSync('/proc/self/stat', 'utf8').split(') ')[1].split(' ');
    fs.appendFileSync(process.env.OFFLINE_FETCH_PIDS, JSON.stringify({pid:process.pid,start:f[19],cwd:process.cwd(),command:crypto.createHash('sha256').update(fs.readFileSync('/proc/self/cmdline')).digest('hex')})+'\n');
    spawn(process.execPath, ['-e', "const fs=require('node:fs'),crypto=require('node:crypto');const f=fs.readFileSync('/proc/self/stat','utf8').split(') ')[1].split(' ');fs.appendFileSync(process.env.OFFLINE_FETCH_PIDS,JSON.stringify({pid:process.pid,start:f[19],cwd:process.cwd(),command:crypto.createHash('sha256').update(fs.readFileSync('/proc/self/cmdline')).digest('hex')})+'\\n');process.on('SIGTERM',()=>{});setTimeout(()=>{},30000);"], { stdio: 'inherit' });
    process.on('SIGTERM', () => {});
    setTimeout(() => {}, 30000);
    return;
  }
}
const child = spawn('/usr/bin/git', ['-c', 'protocol.file.allow=always', ...argv], { stdio: 'inherit' });
child.on('error', () => process.exit(93));
child.on('exit', (code) => process.exit(code ?? 94));
`;

const quietGitStub = String.raw`#!/usr/bin/env node
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const fields = fs.readFileSync('/proc/self/stat', 'utf8').split(') ')[1].split(' ');
fs.appendFileSync(process.env.OFFLINE_FETCH_PIDS, JSON.stringify({ pid: process.pid, start: fields[19], cwd: process.cwd(),
  command: crypto.createHash('sha256').update(fs.readFileSync('/proc/self/cmdline')).digest('hex') }) + '\n');
if (process.argv[2] !== 'child') spawn(process.execPath, [__filename, 'child'], { stdio: 'inherit' });
process.on('SIGTERM', () => {});
setTimeout(() => {}, 30000);
`;

async function fixture(t, options = {}) {
  const directory = fs.mkdtempSync('/tmp/opencode/service-scripts-test-');
  const project = path.join(directory, 'project space');
  const upstream = path.join(directory, 'upstream');
  const ports = await Promise.all([freePort(), freePort(), freePort()]);
  const service = fixtureService
    .replace('FIXED_BACKEND_PORT', String(ports[0]))
    .replace('FIXED_MUSICIAN_PORT', String(ports[2]));
  fs.mkdirSync(project);
  fs.mkdirSync(upstream);
  git(upstream, 'init');
  put(path.join(upstream, 'version.txt'), 'base\n');
  put(
    path.join(upstream, 'package.json'),
    '{"name":"offline-api","private":true,"version":"1.0.0"}\n',
  );
  put(path.join(upstream, 'app.js'), service);
  git(upstream, 'add', '.');
  git(upstream, 'commit', '-m', 'offline base');
  git(project, 'init');
  git(
    project,
    'clone',
    ...(options.shallow ? ['--depth=1'] : ['--no-hardlinks']),
    `file://${upstream}`,
    'backend-api',
  );
  put(
    path.join(project, '.gitmodules'),
    `[submodule "backend-api"]\n\tpath = backend-api\n\turl = file://${upstream}\n\tbranch = main\n`,
  );
  put(path.join(project, 'sentinel.txt'), 'original\n');
  git(project, 'add', '.gitmodules', 'backend-api', 'sentinel.txt');
  git(project, 'commit', '-m', 'offline parent');
  for (const file of [
    'start.sh',
    'stop.sh',
    'auto-update-backend-api.sh',
    'auto-update-backend-api-watcher.sh',
    'lib/service-processes.sh',
    'lib/service-processes.cjs',
  ]) {
    let contents = fs.readFileSync(path.join(source, file), 'utf8');
    if (file.endsWith('.cjs') && !options.productionPorts) {
      // Only the isolated copy gets a virtual fixed-port contract; production exposes no bypass.
      const contract = 'const FIXED_PORTS = { backend: 3000, musician: 8002 };';
      assert.ok(contents.includes(contract));
      contents = contents.replace(
        contract,
        `const FIXED_PORTS = { backend: ${ports[0]}, musician: ${ports[2]} };`,
      );
    }
    put(path.join(project, file), contents, file.endsWith('.sh') ? 0o700 : 0o600);
  }
  put(
    path.join(project, 'frontend', 'package.json'),
    '{"name":"offline-frontend","private":true}\n',
  );
  put(path.join(project, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), service);
  put(path.join(project, 'musician-server.js'), service);
  put(path.join(project, 'musician-page.html'), '<!doctype html><title>Offline</title>');
  put(path.join(directory, 'bin', 'git'), gitStub, 0o700);
  const env = {
    ...gitEnv,
    PATH: `${path.join(directory, 'bin')}:${process.env.PATH}`,
    OFFLINE_UPSTREAM: upstream,
    OFFLINE_GIT_LOG: path.join(directory, 'git.log'),
    OFFLINE_SERVICE_PIDS: path.join(directory, 'services.jsonl'),
    OFFLINE_FETCH_PIDS: path.join(directory, 'fetch.jsonl'),
    OFFLINE_HTTP_HITS: path.join(directory, 'http.log'),
    OFFLINE_FETCH_ONCE_MARKER: path.join(directory, 'fetch-once'),
    SERVICE_BACKEND_PORT: String(ports[0]),
    SERVICE_FRONTEND_PORT: String(ports[1]),
    SERVICE_MUSICIAN_PORT: String(ports[2]),
    SERVICE_STOP_TIMEOUT_MS: '200',
    SERVICE_LOCK_TIMEOUT_MS: '1000',
    SERVICE_START_TIMEOUT_MS: '2000',
    SERVICE_GIT_TIMEOUT_MS: '12000',
    SERVICE_FETCH_TIMEOUT_MS: '4000',
    AUTO_UPDATE_INTERVAL: '1',
    AUTO_UPDATE_MAX_CHECKS: '1',
  };
  const result = {
    directory,
    project,
    upstream,
    backend: path.join(project, 'backend-api'),
    env,
    ports,
    state: path.join(project, 'logs', 'service-processes'),
    supervisors: new Map(),
  };
  t.after(async () => {
    await cli(result, 'stop.sh');
    for (const file of [env.OFFLINE_SERVICE_PIDS, env.OFFLINE_FETCH_PIDS]) {
      for (const saved of readLines(file)) {
        if (samePID(saved) && (saved.cwd === project || saved.cwd.startsWith(`${project}/`))) {
          process.kill(saved.pid, 'SIGTERM');
          await new Promise((resolve) => setTimeout(resolve, 250));
          if (samePID(saved)) process.kill(saved.pid, 'SIGKILL');
        }
      }
    }
    for (const saved of result.supervisors.values()) {
      if (samePID(saved)) {
        process.kill(saved.pid, 'SIGTERM');
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (samePID(saved)) process.kill(saved.pid, 'SIGKILL');
      }
    }
  });
  return result;
}

function readLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function begin(fixture, script, args = [], extra = {}) {
  const child = spawn('bash', [path.join(fixture.project, script), ...args], {
    cwd: fixture.directory,
    env: { ...fixture.env, ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => {
    stdout += data;
  });
  child.stderr.on('data', (data) => {
    stderr += data;
  });
  const handle = { child, fixture, script, output: () => stdout + stderr };
  handle.done = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signalCLI(handle, 'SIGTERM');
      reject(new Error(`Offline CLI exceeded 20s: ${script}\n${stdout}\n${stderr}`));
    }, 20000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr, output: stdout + stderr });
    });
  });
  return handle;
}

function signalCLI(handle, signal) {
  const saved = pidIdentity(handle.child.pid);
  if (!saved || saved.cwd !== handle.fixture.project) return;
  const command = fs.readFileSync(`/proc/${saved.pid}/cmdline`, 'utf8').split('\0');
  if (command[1] !== path.join(handle.fixture.project, 'lib', 'service-processes.cjs')) return;
  if (samePID(saved)) process.kill(saved.pid, signal);
}

async function cli(fixture, script, args = [], extra = {}) {
  return begin(fixture, script, args, extra).done;
}

function fetches(fixture) {
  return readLines(fixture.env.OFFLINE_GIT_LOG).filter((argv) => argv.includes('fetch'));
}
function indexBytes(fixture) {
  return fs.readFileSync(
    path.join(fixture.project, git(fixture.project, 'rev-parse', '--git-path', 'index')),
  );
}
function serviceRecord(fixture, role = 'backend') {
  const file = path.join(fixture.state, `service-${role}.json`);
  if (!fs.existsSync(file) || !fs.readFileSync(file, 'utf8').trim()) return null;
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (samePID(value.self)) fixture.supervisors.set(value.self.pid, { ...value.self });
  return value;
}

function assertLocksFree(fixture) {
  for (const name of ['gate', 'lifecycle', 'sync', 'watch']) {
    execFileSync('flock', ['-n', path.join(fixture.state, `${name}.lock`), '/usr/bin/true'], {
      timeout: 2000,
    });
  }
}

async function assertNoFixtureProcesses(fixture) {
  await eventually(() =>
    [
      ...readLines(fixture.env.OFFLINE_SERVICE_PIDS),
      ...readLines(fixture.env.OFFLINE_FETCH_PIDS),
    ].every((saved) => !samePID(saved)),
  );
  const active = fs
    .readdirSync(fixture.state)
    .filter((name) => /^(control-|service-).*\.json$/.test(name))
    .filter((name) => fs.readFileSync(path.join(fixture.state, name), 'utf8').trim());
  assert.deepEqual(active, []);
  assertLocksFree(fixture);
}

function enhance(fixture) {
  put(path.join(fixture.backend, 'enhancement.txt'), 'local enhancement\n');
  git(fixture.backend, 'add', 'enhancement.txt');
  git(fixture.backend, 'commit', '-m', 'offline enhancement');
  return git(fixture.backend, 'rev-parse', 'HEAD');
}

function advance(fixture, dependencies = false) {
  put(path.join(fixture.upstream, 'version.txt'), 'upstream advance\n');
  if (dependencies)
    put(
      path.join(fixture.upstream, 'package.json'),
      '{"name":"offline-api","private":true,"version":"2.0.0"}\n',
    );
  git(fixture.upstream, 'add', '.');
  git(fixture.upstream, 'commit', '-m', 'offline upstream advance');
  return git(fixture.upstream, 'rev-parse', 'HEAD');
}

test('ancestor/no-update retains enhancement and reports parent gitlink without touching staged index', async (t) => {
  const f = await fixture(t);
  const head = enhance(f);
  put(path.join(f.project, 'sentinel.txt'), 'staged content\n');
  git(f.project, 'add', 'sentinel.txt');
  const before = indexBytes(f);
  const parentHead = git(f.project, 'rev-parse', 'HEAD');
  const origin = git(f.backend, 'remote', 'get-url', 'origin');
  put(path.join(f.backend, '.git', 'FETCH_HEAD'), 'retained FETCH_HEAD\n');
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /UP_TO_DATE/);
  assert.match(result.output, /PARENT_GITLINK_PENDING/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), head);
  assert.equal(git(f.project, 'rev-parse', 'HEAD'), parentHead);
  assert.deepEqual(indexBytes(f), before);
  assert.equal(git(f.backend, 'remote', 'get-url', 'origin'), origin);
  assert.equal(
    fs.readFileSync(path.join(f.backend, '.git', 'FETCH_HEAD'), 'utf8'),
    'retained FETCH_HEAD\n',
  );
  assert.equal(fetches(f)[0].at(-2), OFFICIAL);
  assert.equal(fetches(f)[0].at(-1), `+refs/heads/main:${REF}`);
});

test('fast-forward advances only submodule HEAD and leaves the parent index and commits intact', async (t) => {
  const f = await fixture(t);
  const target = advance(f);
  const before = indexBytes(f);
  const parent = git(f.project, 'rev-parse', 'HEAD');
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /FAST_FORWARD_APPLIED/);
  assert.match(result.output, /PARENT_GITLINK_PENDING/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), target);
  assert.equal(git(f.project, 'rev-parse', 'HEAD'), parent);
  assert.deepEqual(indexBytes(f), before);
});

test('check-only updates the dedicated ref and leaves HEAD/worktree/index unchanged', async (t) => {
  const f = await fixture(t);
  const initial = git(f.backend, 'rev-parse', 'HEAD');
  const target = advance(f);
  const before = indexBytes(f);
  const result = await cli(f, 'auto-update-backend-api.sh', ['--check']);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /CHECK_ONLY/);
  assert.equal(git(f.backend, 'rev-parse', REF), target);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), initial);
  assert.equal(fs.readFileSync(path.join(f.backend, 'version.txt'), 'utf8'), 'base\n');
  assert.deepEqual(indexBytes(f), before);
});

test('diverged local enhancement is retained and explicit merge is required', async (t) => {
  const f = await fixture(t);
  const head = enhance(f);
  advance(f);
  const before = indexBytes(f);
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /DIVERGED_HISTORY/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), head);
  assert.equal(
    fs.readFileSync(path.join(f.backend, 'enhancement.txt'), 'utf8'),
    'local enhancement\n',
  );
  assert.deepEqual(indexBytes(f), before);
});

for (const kind of ['tracked', 'untracked']) {
  test(`dirty ${kind} submodule refuses fetch and retains contents`, async (t) => {
    const f = await fixture(t);
    const file = path.join(f.backend, kind === 'tracked' ? 'version.txt' : 'untracked.txt');
    put(file, 'dirty content\n');
    const result = await cli(f, 'auto-update-backend-api.sh');
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /DIRTY_SUBMODULE/);
    assert.equal(fetches(f).length, 0);
    assert.equal(fs.readFileSync(file, 'utf8'), 'dirty content\n');
  });
}

for (const directory of ['project', 'backend']) {
  test(`${directory} index lock is retained and blocks synchronization`, async (t) => {
    const f = await fixture(t);
    const lock = path.join(f[directory], '.git', 'index.lock');
    put(lock, 'foreign lock\n');
    const result = await cli(f, 'auto-update-backend-api.sh');
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /GIT_STATE_BLOCKED/);
    assert.equal(fetches(f).length, 0);
    assert.equal(fs.readFileSync(lock, 'utf8'), 'foreign lock\n');
  });
}

test('existing merge conflict and MERGE_HEAD remain untouched', async (t) => {
  const f = await fixture(t);
  git(f.backend, 'checkout', '-b', 'side');
  put(path.join(f.backend, 'version.txt'), 'side\n');
  git(f.backend, 'add', '.');
  git(f.backend, 'commit', '-m', 'offline side');
  git(f.backend, 'checkout', 'main');
  put(path.join(f.backend, 'version.txt'), 'main\n');
  git(f.backend, 'add', '.');
  git(f.backend, 'commit', '-m', 'offline main');
  assert.throws(() => git(f.backend, 'merge', 'side'));
  const merge = fs.readFileSync(path.join(f.backend, '.git', 'MERGE_HEAD'));
  const contents = fs.readFileSync(path.join(f.backend, 'version.txt'));
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /GIT_STATE_BLOCKED/);
  assert.deepEqual(fs.readFileSync(path.join(f.backend, '.git', 'MERGE_HEAD')), merge);
  assert.deepEqual(fs.readFileSync(path.join(f.backend, 'version.txt')), contents);
  assert.equal(fetches(f).length, 0);
});

test('fetch failure never applies an older dedicated ref', async (t) => {
  const f = await fixture(t);
  const initial = git(f.backend, 'rev-parse', 'HEAD');
  advance(f);
  assert.equal((await cli(f, 'auto-update-backend-api.sh', ['--check'])).code, 0);
  const result = await cli(f, 'auto-update-backend-api.sh', [], { OFFLINE_FETCH_FAIL: '1' });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /OFFLINE_FETCH_FAILED/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), initial);
});

test('shallow repository fetch is bounded and can fast-forward', async (t) => {
  const f = await fixture(t, { shallow: true });
  const target = advance(f);
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 0, result.output);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), target);
  assert.ok(fetches(f).length <= 6);
  assert.ok(fetches(f)[0].includes('--depth=128'));
});

test('incomplete shallow fork ancestry stops after depth 4096 and retains enhancement', async (t) => {
  const f = await fixture(t);
  const head = enhance(f);
  put(path.join(f.backend, '.git', 'shallow'), `${head}\n`);
  advance(f);
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /SHALLOW_HISTORY_INCOMPLETE/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), head);
  assert.equal(fetches(f).length, 6);
  assert.ok(fetches(f).at(-1).includes('--depth=4096'));
});

test('dependency changes warn, block startup until explicit acknowledgement and never install', async (t) => {
  const f = await fixture(t);
  advance(f, true);
  const sync = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(sync.code, 0, sync.output);
  assert.match(sync.output, /DEPENDENCIES_CHANGED/);
  const blocked = await cli(f, 'start.sh', ['backend']);
  assert.equal(blocked.code, 1, blocked.output);
  assert.match(blocked.output, /DEPENDENCIES_UNACKNOWLEDGED/);
  const started = await cli(f, 'start.sh', ['backend', '--ack-dependencies']);
  assert.equal(started.code, 0, started.output);
  assert.match(started.output, /DEPENDENCIES_ACKNOWLEDGED/);
});

test('start reuses only owned healthy instances and stop retires their child processes and FDs', async (t) => {
  const f = await fixture(t);
  const started = await cli(f, 'start.sh');
  assert.equal(started.code, 0, started.output);
  const backend = serviceRecord(f);
  const frontend = serviceRecord(f, 'frontend');
  assert.ok(backend && frontend);
  const reused = await cli(f, 'start.sh');
  assert.equal(reused.code, 0, reused.output);
  assert.match(reused.output, /REUSED_HEALTHY/);
  assert.equal(serviceRecord(f).self.pid, backend.self.pid);
  assert.equal(serviceRecord(f, 'frontend').self.pid, frontend.self.pid);
  assert.equal(fetches(f).length, 0);
  const stopped = await cli(f, 'stop.sh');
  assert.equal(stopped.code, 0, stopped.output);
  assert.equal(pidIdentity(backend.self.pid), null);
  assert.equal(pidIdentity(frontend.self.pid), null);
  await assertNoFixtureProcesses(f);
});

test('startup failure rolls back only newly created instances including grandchildren', async (t) => {
  const f = await fixture(t);
  const result = await cli(f, 'start.sh', [], {
    OFFLINE_FRONTEND_EXIT: '1',
    OFFLINE_GRANDCHILD: '1',
  });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /SERVICE_EXITED/);
  await assertNoFixtureProcesses(f);
});

test('failed addition preserves a previously registered healthy backend', async (t) => {
  const f = await fixture(t);
  const started = await cli(f, 'start.sh', ['backend']);
  assert.equal(started.code, 0, started.output);
  const saved = serviceRecord(f).self;
  const result = await cli(f, 'start.sh', [], { OFFLINE_FRONTEND_EXIT: '1' });
  assert.equal(result.code, 1, result.output);
  assert.ok(samePID(saved));
  assert.equal(serviceRecord(f).self.pid, saved.pid);
});

test('unregistered occupied port receives no HTTP request or signal', async (t) => {
  const f = await fixture(t);
  let requests = 0;
  const foreign = http.createServer((request, response) => {
    requests++;
    response.end('foreign');
  });
  await new Promise((resolve) => foreign.listen(f.ports[0], '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => foreign.close(resolve)));
  const result = await cli(f, 'start.sh', ['backend']);
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /FOREIGN_PORT/);
  assert.equal(requests, 0);
  assert.equal((await cli(f, 'stop.sh')).code, 0);
  assert.ok(foreign.listening);
  assert.equal(requests, 0);
});

test('foreign PID record is retained and its process is never signaled', async (t) => {
  const f = await fixture(t);
  fs.mkdirSync(f.state, { recursive: true });
  const saved = pidIdentity(process.pid);
  const value = {
    schema: 1,
    project: f.project,
    kind: 'service',
    role: 'backend',
    nonce: crypto.randomUUID(),
    self: { ...saved, boot: fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() },
    children: [],
    ownerArgs: [
      path.join(f.project, 'lib', 'service-processes.cjs'),
      'serve',
      f.project,
      'backend',
      'wrong-nonce',
    ],
  };
  const file = path.join(f.state, 'service-backend.json');
  put(file, `${JSON.stringify(value)}\n`);
  const before = fs.readFileSync(file);
  const result = await cli(f, 'stop.sh');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /FOREIGN_RECORD_RETAINED/);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.ok(samePID(saved));
});

test('HTTP stall times out absolutely and rolls back the owned service', async (t) => {
  const f = await fixture(t);
  const result = await cli(f, 'start.sh', ['backend'], {
    SERVICE_START_TIMEOUT_MS: '500',
    OFFLINE_STALL: 'backend',
  });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /READY_TIMEOUT/);
  await assertNoFixtureProcesses(f);
});

test('readiness rejects redirects and never visits the redirect target', async (t) => {
  const f = await fixture(t);
  let requests = 0;
  const foreign = http.createServer((request, response) => {
    requests++;
    response.end('foreign');
  });
  await new Promise((resolve) => foreign.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => foreign.close(resolve)));
  const result = await cli(f, 'start.sh', ['backend'], {
    SERVICE_START_TIMEOUT_MS: '500',
    OFFLINE_REDIRECT: 'backend',
    OFFLINE_REDIRECT_PORT: String(foreign.address().port),
  });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /READY_TIMEOUT/);
  assert.equal(requests, 0);
  await assertNoFixtureProcesses(f);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`${signal} during readiness rolls back controlled children and releases locks`, async (t) => {
    const f = await fixture(t);
    const started = begin(f, 'start.sh', ['backend'], {
      OFFLINE_STALL: 'backend',
      OFFLINE_GRANDCHILD: '1',
    });
    await eventually(() => readLines(f.env.OFFLINE_SERVICE_PIDS).length >= 2);
    signalCLI(started, signal);
    const result = await started.done;
    assert.equal(result.code, signal === 'SIGINT' ? 130 : 143, result.output);
    await assertNoFixtureProcesses(f);
  });
}

test('concurrent synchronization waits a bounded lock and cancellation cleans fetch grandchildren', async (t) => {
  const f = await fixture(t);
  const initial = git(f.backend, 'rev-parse', 'HEAD');
  const first = begin(f, 'auto-update-backend-api.sh', [], { OFFLINE_FETCH_HANG: '1' });
  await eventually(() => readLines(f.env.OFFLINE_FETCH_PIDS).length >= 2);
  const second = await cli(f, 'auto-update-backend-api.sh', [], { SERVICE_LOCK_TIMEOUT_MS: '200' });
  assert.equal(second.code, 1, second.output);
  assert.match(second.output, /BUSY_LOCK/);
  signalCLI(first, 'SIGTERM');
  const cancelled = await first.done;
  assert.equal(cancelled.code, 143, cancelled.output);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), initial);
  await assertNoFixtureProcesses(f);
});

test('fetch timeout cleans its process tree and leaves HEAD intact', async (t) => {
  const f = await fixture(t);
  const initial = git(f.backend, 'rev-parse', 'HEAD');
  const result = await cli(f, 'auto-update-backend-api.sh', [], {
    OFFLINE_FETCH_HANG: '1',
    SERVICE_FETCH_TIMEOUT_MS: '300',
  });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /COMMAND_TIMEOUT/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), initial);
  await assertNoFixtureProcesses(f);
});

test('bounded watcher detects updates without applying them', async (t) => {
  const f = await fixture(t);
  const initial = git(f.backend, 'rev-parse', 'HEAD');
  advance(f);
  const result = await cli(f, 'auto-update-backend-api-watcher.sh', [], {
    AUTO_UPDATE_MAX_CHECKS: '2',
  });
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /UPDATE_AVAILABLE/);
  assert.equal((result.output.match(/WATCH_CHECK_COMPLETE/g) || []).length, 2);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), initial);
  await assertNoFixtureProcesses(f);
});

test('watcher explicitly defers fetch while owned services are running', async (t) => {
  const f = await fixture(t);
  assert.equal((await cli(f, 'start.sh', ['backend'])).code, 0);
  const saved = serviceRecord(f).self;
  const result = await cli(f, 'auto-update-backend-api-watcher.sh');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /WATCH_DEFERRED/);
  assert.equal(fetches(f).length, 0);
  assert.ok(samePID(saved));
  const refused = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /SERVICES_RUNNING/);
});

test('duplicate watcher is locked and stop cancels watcher plus active child synchronization', async (t) => {
  const f = await fixture(t);
  const first = begin(f, 'auto-update-backend-api-watcher.sh', [], {
    AUTO_UPDATE_MAX_CHECKS: '0',
    OFFLINE_FETCH_HANG: '1',
  });
  await eventually(() => readLines(f.env.OFFLINE_FETCH_PIDS).length >= 2);
  const second = await cli(f, 'auto-update-backend-api-watcher.sh');
  assert.equal(second.code, 1, second.output);
  assert.match(second.output, /BUSY_LOCK/);
  const stopped = await cli(f, 'stop.sh');
  assert.equal(stopped.code, 0, stopped.output);
  assert.equal((await first.done).code, 143);
  await assertNoFixtureProcesses(f);
});

test('invalid watcher interval and unsupported CLI options fail explicitly', async (t) => {
  const f = await fixture(t);
  const interval = await cli(f, 'auto-update-backend-api-watcher.sh', [], {
    AUTO_UPDATE_INTERVAL: '0',
  });
  assert.equal(interval.code, 1, interval.output);
  assert.match(interval.output, /INVALID_OPTION/);
  const options = await cli(f, 'start.sh', ['--reset']);
  assert.equal(options.code, 1, options.output);
  assert.match(options.output, /INVALID_OPTION/);
  assert.equal(fetches(f).length, 0);
  assertLocksFree(f);
});

test('optional watcher confirms its singleton handoff and stop retires it with services', async (t) => {
  const f = await fixture(t);
  const started = await cli(f, 'start.sh', ['backend', '--watcher'], {
    AUTO_UPDATE_MAX_CHECKS: '0',
    AUTO_UPDATE_INTERVAL: '1800',
  });
  assert.equal(started.code, 0, started.output);
  assert.match(started.output, /WATCHER_STARTED/);
  const saved = serviceRecord(f).self;
  await eventually(() =>
    fs
      .readdirSync(f.state)
      .some(
        (name) =>
          name.startsWith('control-watch-') &&
          fs.readFileSync(path.join(f.state, name), 'utf8').trim(),
      ),
  );
  const stopped = await cli(f, 'stop.sh');
  assert.equal(stopped.code, 0, stopped.output);
  assert.equal(samePID(saved), null);
  await assertNoFixtureProcesses(f);
});

test('default watcher interval is 1800 seconds with a bounded single-check test mode', async (t) => {
  const f = await fixture(t);
  delete f.env.AUTO_UPDATE_INTERVAL;
  const result = await cli(f, 'auto-update-backend-api-watcher.sh');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /WATCH_READY: interval=1800s; max_checks=1/);
  assert.match(result.output, /check_timeout=16000ms/);
  await assertNoFixtureProcesses(f);
});

test('SIGINT cancels an idle watcher interval and releases all lock FDs', async (t) => {
  const f = await fixture(t);
  const watcher = begin(f, 'auto-update-backend-api-watcher.sh', [], {
    SERVICE_WATCH_CHECK_TIMEOUT_MS: '15000',
    AUTO_UPDATE_MAX_CHECKS: '0',
    AUTO_UPDATE_INTERVAL: '1800',
  });
  await eventually(() => watcher.output().includes('WATCH_CHECK_COMPLETE'), 30000);
  signalCLI(watcher, 'SIGINT');
  const result = await watcher.done;
  assert.equal(result.code, 130, result.output);
  await assertNoFixtureProcesses(f);
});

test('missing dependencies fail preflight before any service or fetch starts', async (t) => {
  const f = await fixture(t);
  put(
    path.join(f.project, 'frontend', 'package.json'),
    '{"dependencies":{"offline-nonexistent-package":"1"}}\n',
  );
  const result = await cli(f, 'start.sh');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /MISSING_DEPENDENCY/);
  assert.equal(readLines(f.env.OFFLINE_SERVICE_PIDS).length, 0);
  assert.equal(fetches(f).length, 0);
  await assertNoFixtureProcesses(f);
});

test('installed type-only development dependencies pass preflight without importing them', async (t) => {
  const f = await fixture(t);
  put(
    path.join(f.project, 'frontend', 'package.json'),
    '{"devDependencies":{"@types/offline":"1"}}\n',
  );
  put(
    path.join(f.project, 'frontend', 'node_modules', '@types', 'offline', 'package.json'),
    '{"name":"@types/offline","types":"index.d.ts"}\n',
  );
  put(
    path.join(f.project, 'frontend', 'node_modules', '@types', 'offline', 'index.d.ts'),
    'export {};\n',
  );
  const result = await cli(f, 'start.sh', ['frontend']);
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /START_COMPLETE/);
});

test('cached musician page changes require an explicit owned restart', async (t) => {
  const f = await fixture(t);
  const started = await cli(f, 'start.sh', ['musician']);
  assert.equal(started.code, 0, started.output);
  const saved = serviceRecord(f, 'musician').self;
  put(path.join(f.project, 'musician-page.html'), '<!doctype html><title>Changed</title>');
  const changed = await cli(f, 'start.sh', ['musician']);
  assert.equal(changed.code, 1, changed.output);
  assert.match(changed.output, /SERVICE_VERSION_CHANGED/);
  assert.ok(samePID(saved));
});

for (const field of ['start', 'command', 'cwd']) {
  test(`mismatched ${field} ownership record is retained without signaling its live process`, async (t) => {
    const f = await fixture(t);
    const started = await cli(f, 'start.sh', ['backend']);
    assert.equal(started.code, 0, started.output);
    const value = serviceRecord(f);
    const original = { ...value.self };
    value.self[field] =
      field === 'start'
        ? String(Number(value.self.start) + 1)
        : field === 'command'
          ? '0'.repeat(64)
          : path.join(f.project, 'frontend');
    const file = path.join(f.state, 'service-backend.json');
    put(file, `${JSON.stringify(value)}\n`);
    const bytes = fs.readFileSync(file);
    const result = await cli(f, 'stop.sh');
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /FOREIGN_RECORD_RETAINED/);
    assert.ok(samePID(original));
    assert.deepEqual(fs.readFileSync(file), bytes);
  });
}

test('project-scoped stop preserves a second project service', async (t) => {
  const first = await fixture(t);
  const second = await fixture(t);
  assert.equal((await cli(first, 'start.sh', ['backend'])).code, 0);
  assert.equal((await cli(second, 'start.sh', ['backend'])).code, 0);
  const other = serviceRecord(second).self;
  const stopped = await cli(first, 'stop.sh');
  assert.equal(stopped.code, 0, stopped.output);
  assert.ok(samePID(other));
  assert.equal((await cli(second, 'start.sh', ['backend'])).code, 0);
  await assertNoFixtureProcesses(first);
});

test('executable merge hook is preserved and requires explicit review before fast-forward', async (t) => {
  const f = await fixture(t);
  const head = git(f.backend, 'rev-parse', 'HEAD');
  advance(f);
  const hook = path.join(f.backend, '.git', 'hooks', 'post-merge');
  const proof = path.join(f.directory, 'hook-ran');
  put(
    hook,
    `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(${JSON.stringify(proof)}, 'ran');\n`,
    0o700,
  );
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /MERGE_HOOK_REQUIRES_REVIEW/);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), head);
  assert.equal(fs.existsSync(proof), false);
  assert.ok(fs.existsSync(hook));
});

test('already staged gitlink still reports pending parent commit without changing the index', async (t) => {
  const f = await fixture(t);
  const head = enhance(f);
  git(f.project, 'add', 'backend-api');
  const before = indexBytes(f);
  const parent = git(f.project, 'rev-parse', 'HEAD');
  const result = await cli(f, 'auto-update-backend-api.sh');
  assert.equal(result.code, 0, result.output);
  assert.match(result.output, /UP_TO_DATE/);
  assert.match(result.output, /PARENT_GITLINK_PENDING/);
  assert.match(result.output, new RegExp(`index=${head}`));
  assert.equal(git(f.project, 'rev-parse', 'HEAD'), parent);
  assert.deepEqual(indexBytes(f), before);
});

test('dead owned supervisor is not reused and stop retires its registered orphan descendants', async (t) => {
  const f = await fixture(t);
  const started = await cli(f, 'start.sh', ['backend'], { OFFLINE_GRANDCHILD: '1' });
  assert.equal(started.code, 0, started.output);
  await eventually(() => serviceRecord(f)?.children.length >= 2);
  const saved = serviceRecord(f).self;
  assert.ok(samePID(saved));
  process.kill(saved.pid, 'SIGKILL');
  await eventually(() => !samePID(saved));
  const refused = await cli(f, 'start.sh', ['backend']);
  assert.equal(refused.code, 1, refused.output);
  assert.match(refused.output, /STALE_RECORD/);
  const stopped = await cli(f, 'stop.sh');
  assert.equal(stopped.code, 0, stopped.output);
  await assertNoFixtureProcesses(f);
});

test('corrupt startup record is retained while all newly created instances are rolled back', async (t) => {
  const f = await fixture(t);
  const started = begin(f, 'start.sh', [], { OFFLINE_STALL: 'frontend' });
  await eventually(() => started.output().includes('READY_OWNED: backend'));
  const file = path.join(f.state, 'service-backend.json');
  put(file, '{corrupt ownership record\n');
  const result = await started.done;
  assert.equal(result.code, 1, result.output);
  await eventually(() => readLines(f.env.OFFLINE_SERVICE_PIDS).every((saved) => !samePID(saved)));
  assert.equal(fs.readFileSync(file, 'utf8'), '{corrupt ownership record\n');
  assert.equal(serviceRecord(f, 'frontend'), null);
  assertLocksFree(f);
});

test('production musician contract rejects non-8002 before services, Git or HTTP', async (t) => {
  const f = await fixture(t, { productionPorts: true });
  assert.notEqual(f.ports[2], 8002);
  assert.match(
    fs.readFileSync(path.join(f.project, 'lib/service-processes.cjs'), 'utf8'),
    /const FIXED_PORTS = \{ backend: 3000, musician: 8002 \};/,
  );
  const result = await cli(f, 'start.sh', ['musician'], { SERVICE_BACKEND_PORT: '3000' });
  assert.equal(result.code, 1, result.output);
  assert.match(
    result.output,
    /SERVICE_PORT_CONTRACT: musician-server\.js listens on fixed port 8002/,
  );
  assert.match(result.output, /SERVICE_MUSICIAN_PORT must equal 8002/);
  assert.equal(readLines(f.env.OFFLINE_SERVICE_PIDS).length, 0);
  assert.equal(readLines(f.env.OFFLINE_GIT_LOG).length, 0);
  assert.equal(fs.existsSync(f.env.OFFLINE_HTTP_HITS), false);
  await assertNoFixtureProcesses(f);
});

for (const roles of [
  [],
  ['backend', 'frontend'],
  ['frontend'],
  ['backend', 'musician'],
  ['musician'],
]) {
  test(`production consumer contract rejects non-3000 backend for ${roles.join('+') || 'default start'}`, async (t) => {
    const f = await fixture(t, { productionPorts: true });
    assert.notEqual(f.ports[0], 3000);
    const result = await cli(f, 'start.sh', roles, { SERVICE_MUSICIAN_PORT: '8002' });
    assert.equal(result.code, 1, result.output);
    assert.match(
      result.output,
      /SERVICE_PORT_CONTRACT: frontend and musician target backend port 3000/,
    );
    assert.match(result.output, /SERVICE_BACKEND_PORT must equal 3000/);
    assert.equal(readLines(f.env.OFFLINE_SERVICE_PIDS).length, 0);
    assert.equal(readLines(f.env.OFFLINE_GIT_LOG).length, 0);
    assert.equal(fs.existsSync(f.env.OFFLINE_HTTP_HITS), false);
    await assertNoFixtureProcesses(f);
  });
}

test('production contract permits backend-only custom PORT with an isolated HTTP entry', async (t) => {
  const f = await fixture(t, { productionPorts: true });
  assert.notEqual(f.ports[0], 3000);
  const result = await cli(f, 'start.sh', ['backend']);
  assert.equal(result.code, 0, result.output);
  assert.equal(serviceRecord(f).port, f.ports[0]);
  assert.match(fs.readFileSync(f.env.OFFLINE_HTTP_HITS, 'utf8'), /backend \/\n/);
  assert.equal(fetches(f).length, 0);
});

test('consumer preflight also rejects a running custom backend after the configured port is restored', async (t) => {
  const f = await fixture(t);
  const custom = await freePort();
  assert.notEqual(custom, f.ports[0]);
  const started = await cli(f, 'start.sh', ['backend'], { SERVICE_BACKEND_PORT: String(custom) });
  assert.equal(started.code, 0, started.output);
  const saved = serviceRecord(f).self;
  const pids = readLines(f.env.OFFLINE_SERVICE_PIDS);
  for (const role of ['frontend', 'musician']) {
    const result = await cli(f, 'start.sh', [role]);
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /SERVICE_PORT_CONTRACT: Registered backend port/);
    assert.ok(samePID(saved));
    assert.deepEqual(readLines(f.env.OFFLINE_SERVICE_PIDS), pids);
  }
});

for (const shebang of ['#!/bin/sh', '#!/usr/bin/env bash']) {
  test(`quiet ${shebang} Git wrapper is rejected before it can spawn descendants`, async (t) => {
    const f = await fixture(t);
    const proof = path.join(f.directory, 'shell-wrapper-ran');
    const quiet = path.join(f.directory, 'quiet-git.cjs');
    put(quiet, quietGitStub);
    put(
      path.join(f.directory, 'bin/git'),
      `${shebang}\n: > "$OFFLINE_WRAPPER_RAN"\n"$OFFLINE_NODE" "$OFFLINE_QUIET_GIT" &\nwait\n`,
      0o700,
    );
    const before = indexBytes(f);
    const started = Date.now();
    const result = await cli(f, 'auto-update-backend-api.sh', [], {
      OFFLINE_WRAPPER_RAN: proof,
      OFFLINE_NODE: process.execPath,
      OFFLINE_QUIET_GIT: quiet,
    });
    assert.equal(result.code, 1, result.output);
    assert.match(result.output, /UNSUPPORTED_COMMAND_WRAPPER: git/);
    assert.ok(Date.now() - started < 3000, result.output);
    assert.equal(fs.existsSync(proof), false);
    assert.equal(readLines(f.env.OFFLINE_FETCH_PIDS).length, 0);
    assert.deepEqual(indexBytes(f), before);
    await assertNoFixtureProcesses(f);
  });
}

for (const outcome of ['capture failure', 'SIGTERM', 'SIGINT']) {
  test(`${outcome} cleans a command with no saved identity and preserves an unrelated same-cwd PID`, async (t) => {
    const f = await fixture(t);
    const file = path.join(f.project, 'lib/service-processes.cjs');
    const contents = fs.readFileSync(file, 'utf8');
    const capture = 'if (tailMatches && (native || nodeScript)) {';
    assert.ok(contents.includes(capture));
    // Fault injection is confined to the test copy, after the fresh-child birth anchor is captured.
    put(
      file,
      contents.replace(
        capture,
        "if (path.basename(command) !== 'git' && tailMatches && (native || nodeScript)) {",
      ),
    );
    put(path.join(f.directory, 'bin/git'), quietGitStub, 0o700);
    const foreign = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000);'], {
      cwd: f.backend,
      detached: true,
      stdio: 'ignore',
    });
    foreign.unref();
    const other = await eventually(() => pidIdentity(foreign.pid));
    t.after(() => {
      if (samePID(other)) process.kill(other.pid, 'SIGTERM');
    });
    const before = indexBytes(f);
    const head = git(f.backend, 'rev-parse', 'HEAD');
    const started = Date.now();
    const command = begin(f, 'auto-update-backend-api.sh');
    await eventually(() => readLines(f.env.OFFLINE_FETCH_PIDS).length >= 2);
    if (outcome !== 'capture failure') signalCLI(command, outcome);
    const result = await command.done;
    assert.equal(
      result.code,
      outcome === 'SIGINT' ? 130 : outcome === 'SIGTERM' ? 143 : 1,
      result.output,
    );
    assert.match(
      result.output,
      outcome === 'capture failure'
        ? /OWNERSHIP_UNAVAILABLE: Cannot register git within 500ms/
        : /CANCELLED/,
    );
    assert.ok(Date.now() - started < 3000, result.output);
    assert.ok(samePID(other));
    assert.equal(git(f.backend, 'rev-parse', 'HEAD'), head);
    assert.deepEqual(indexBytes(f), before);
    await assertNoFixtureProcesses(f);
  });
}

test('whole-check timeout cleans the failed round and watcher completes a subsequent successful check', async (t) => {
  const f = await fixture(t);
  const head = git(f.backend, 'rev-parse', 'HEAD');
  const before = indexBytes(f);
  const started = Date.now();
  const result = await cli(f, 'auto-update-backend-api-watcher.sh', [], {
    // Allow a healthy round several Node/Git startups while the outer deadline still wins the hang.
    SERVICE_WATCH_CHECK_TIMEOUT_MS: '12000',
    SERVICE_FETCH_TIMEOUT_MS: '30000',
    AUTO_UPDATE_MAX_CHECKS: '2',
    OFFLINE_FETCH_HANG_ONCE: '1',
  });
  assert.equal(result.code, 1, result.output);
  assert.match(result.output, /WATCH_CHECK_FAILED: COMMAND_TIMEOUT: .* exceeded 12000ms/);
  assert.match(result.output, /UP_TO_DATE/);
  assert.equal((result.output.match(/WATCH_CHECK_COMPLETE/g) || []).length, 2);
  assert.equal((result.output.match(/WATCH_CHECK_FAILED/g) || []).length, 1);
  assert.equal(fetches(f).length, 2);
  assert.ok(Date.now() - started < 30000, result.output);
  assert.equal(git(f.backend, 'rev-parse', 'HEAD'), head);
  assert.deepEqual(indexBytes(f), before);
  await assertNoFixtureProcesses(f);
});

test('SIGINT after a recovered whole-check timeout cancels the long interval with code 130', async (t) => {
  const f = await fixture(t);
  const watcher = begin(f, 'auto-update-backend-api-watcher.sh', [], {
    SERVICE_WATCH_CHECK_TIMEOUT_MS: '3000',
    AUTO_UPDATE_MAX_CHECKS: '0',
    AUTO_UPDATE_INTERVAL: '1800',
    OFFLINE_FETCH_HANG: '1',
  });
  await eventually(() => watcher.output().includes('WATCH_CHECK_COMPLETE: 1'), 7000);
  assert.match(watcher.output(), /WATCH_CHECK_FAILED: COMMAND_TIMEOUT/);
  signalCLI(watcher, 'SIGINT');
  const result = await watcher.done;
  assert.equal(result.code, 130, result.output);
  assert.equal((result.output.match(/WATCH_CHECK_COMPLETE/g) || []).length, 1);
  await assertNoFixtureProcesses(f);
});

test('whole-check timeout configuration enforces finite integer bounds and accepts both endpoints', async (t) => {
  const f = await fixture(t);
  for (const value of ['0', '300001', 'invalid', '1.5']) {
    const result = await cli(f, 'auto-update-backend-api-watcher.sh', [], {
      SERVICE_WATCH_CHECK_TIMEOUT_MS: value,
    });
    assert.equal(result.code, 1, result.output);
    assert.match(
      result.output,
      /INVALID_OPTION: SERVICE_WATCH_CHECK_TIMEOUT_MS must be an integer in 100\.\.300000/,
    );
  }
  const minimum = await cli(f, 'auto-update-backend-api-watcher.sh', [], {
    SERVICE_WATCH_CHECK_TIMEOUT_MS: '100',
  });
  assert.equal(minimum.code, 1, minimum.output);
  assert.match(minimum.output, /WATCH_CHECK_FAILED: COMMAND_TIMEOUT/);
  const maximum = await cli(f, 'auto-update-backend-api-watcher.sh', [], {
    SERVICE_WATCH_CHECK_TIMEOUT_MS: '300000',
  });
  assert.equal(maximum.code, 0, maximum.output);
  assert.match(maximum.output, /check_timeout=300000ms/);
  await assertNoFixtureProcesses(f);
});
