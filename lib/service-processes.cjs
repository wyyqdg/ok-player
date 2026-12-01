'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const { spawn } = require('node:child_process');

const UPSTREAM = 'https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced.git';
const UPSTREAM_REF = 'refs/service-scripts/upstream-main';
const DEPENDENCY_FILES = [
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'npm-shrinkwrap.json',
];
const FIXED_PORTS = { backend: 3000, musician: 8002 };
const [action, rootArg, ...args] = process.argv.slice(2);
const root = fs.realpathSync(rootArg || '.');
const stateDir = path.join(root, 'logs', 'service-processes');
const boot = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
const abort = new AbortController();
const jobs = new Set();
const locks = new Set();
const created = [];
const nonce = crypto.randomUUID();
let record;
let recordFile;
let receivedSignal;
let tracker;

function fail(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
}

function integer(name, fallback, min, max) {
  const raw = process.env[name] ?? String(fallback);
  if (
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(Number(raw)) ||
    Number(raw) < min ||
    Number(raw) > max
  ) {
    fail('INVALID_OPTION', `${name} must be an integer in ${min}..${max}.`);
  }
  return Number(raw);
}

const settings = {
  start: integer('SERVICE_START_TIMEOUT_MS', 15000, 100, 120000),
  stop: integer('SERVICE_STOP_TIMEOUT_MS', 2000, 100, 10000),
  lock: integer('SERVICE_LOCK_TIMEOUT_MS', 5000, 100, 10000),
  git: integer('SERVICE_GIT_TIMEOUT_MS', 60000, 100, 120000),
  fetch: integer('SERVICE_FETCH_TIMEOUT_MS', 30000, 100, 120000),
  ports: {
    backend: integer('SERVICE_BACKEND_PORT', FIXED_PORTS.backend, 1, 65535),
    frontend: integer('SERVICE_FRONTEND_PORT', 5173, 1, 65535),
    musician: integer('SERVICE_MUSICIAN_PORT', FIXED_PORTS.musician, 1, 65535),
  },
};
settings.check = integer(
  'SERVICE_WATCH_CHECK_TIMEOUT_MS',
  settings.git + settings.lock + 3000,
  100,
  300000,
);

process.chdir(root);
process.umask(0o077);
Object.assign(process.env, {
  GIT_OPTIONAL_LOCKS: '0',
  GIT_TERMINAL_PROMPT: '0',
  GIT_MERGE_AUTOEDIT: 'no',
});

function ensureState() {
  for (const directory of [path.join(root, 'logs'), stateDir]) {
    if (fs.existsSync(directory)) {
      const stat = fs.lstatSync(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) fail('UNSAFE_STATE_PATH', directory);
    } else {
      fs.mkdirSync(directory, { mode: 0o700 });
    }
  }
}

function readJSON(file) {
  try {
    if (fs.lstatSync(file).isSymbolicLink()) fail('UNSAFE_STATE_PATH', file);
    const text = fs.readFileSync(file, 'utf8');
    return text.trim() ? JSON.parse(text) : null;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function writeJSON(file, value) {
  const temporary = `${file}.next-${process.pid}`;
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) fail('UNSAFE_STATE_PATH', file);
  const fd = fs.openSync(
    temporary,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW,
    0o600,
  );
  try {
    fs.writeFileSync(fd, value ? `${JSON.stringify(value)}\n` : '');
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(temporary, file);
}

function statPID(pid) {
  try {
    const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
    return {
      pid,
      state: fields[0],
      ppid: Number(fields[1]),
      sid: Number(fields[3]),
      start: fields[19],
    };
  } catch {
    return null;
  }
}

function identity(pid) {
  const stat = statPID(pid);
  if (!stat || ['Z', 'X'].includes(stat.state)) return null;
  try {
    const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
    const command = fs.readFileSync(`/proc/${pid}/cmdline`);
    const after = statPID(pid);
    if (!command.length || !after || stat.start !== after.start) return null;
    return {
      pid,
      start: stat.start,
      sid: stat.sid,
      cwd,
      boot,
      command: crypto.createHash('sha256').update(command).digest('hex'),
    };
  } catch {
    return null;
  }
}

function withinProject(cwd) {
  return cwd === root || cwd.startsWith(`${root}${path.sep}`);
}

function matches(saved) {
  if (
    !saved ||
    saved.boot !== boot ||
    !Number.isInteger(saved.pid) ||
    saved.pid <= 1 ||
    !withinProject(saved.cwd)
  )
    return false;
  const current = identity(saved.pid);
  return current && ['start', 'cwd', 'command', 'sid'].every((key) => current[key] === saved[key]);
}

function validRecord(value) {
  if (
    !value ||
    value.schema !== 1 ||
    value.project !== root ||
    !/^[a-z0-9-]{36}$/.test(value.nonce || '') ||
    !value.self
  )
    return false;
  if (
    !['controller', 'service'].includes(value.kind) ||
    value.self.cwd !== root ||
    value.self.boot !== boot
  )
    return false;
  if (
    !Array.isArray(value.children) ||
    !/^\d+$/.test(value.self.start || '') ||
    !/^[a-f0-9]{64}$/.test(value.self.command || '')
  )
    return false;
  if (
    !(
      value.kind === 'service' ? ['backend', 'frontend', 'musician'] : ['start', 'sync', 'watch']
    ).includes(value.role)
  )
    return false;
  const expected = value.kind === 'service' ? 'serve' : value.role;
  const owner = value.ownerArgs;
  if (
    !Array.isArray(owner) ||
    owner[0] !== __filename ||
    owner[1] !== expected ||
    owner[2] !== root
  )
    return false;
  if (value.kind === 'service' && (owner[3] !== value.role || owner[4] !== value.nonce))
    return false;
  if (matches(value.self)) {
    const actual = fs
      .readFileSync(`/proc/${value.self.pid}/cmdline`, 'utf8')
      .split('\0')
      .slice(1, -1);
    return JSON.stringify(actual) === JSON.stringify(owner);
  }
  // A dead supervisor can leave registered children behind; a reused PID cannot be adopted.
  return !identity(value.self.pid);
}

function descendants(saved, known = []) {
  const found = new Map(known.filter(matches).map((entry) => [entry.pid, entry]));
  if (matches(saved)) found.set(saved.pid, saved);
  const sessions = new Set();
  for (const entry of [saved, ...known]) {
    if (entry.boot !== boot || entry.sid !== entry.pid || !withinProject(entry.cwd)) continue;
    const stat = statPID(entry.pid);
    const now = identity(entry.pid);
    if (!stat || (stat.start === entry.start && (!now || matches(entry)))) sessions.add(entry.sid);
  }
  if (!sessions.size) return [...found.values()];
  const entries = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name));
  if (entries.length > 16384) fail('PROCESS_LIMIT', 'Process inspection limit reached.');
  for (const name of entries) {
    const stat = statPID(Number(name));
    if (!stat || !sessions.has(stat.sid) || ['Z', 'X'].includes(stat.state)) continue;
    const current = identity(stat.pid);
    if (current && withinProject(current.cwd)) found.set(current.pid, current);
  }
  return [...found.values()];
}

function send(saved, signal) {
  if (matches(saved)) {
    try {
      process.kill(saved.pid, signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
}

function pause(ms, signal = abort.signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('CANCELLED'));
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      resolve();
    };
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(new Error('CANCELLED'));
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

async function terminate(saved, known = [], grace = settings.stop) {
  if (!saved) return;
  const all = new Map(known.map((entry) => [entry.pid, entry]));
  const signaled = new Set();
  const deadline = Date.now() + grace;
  do {
    for (const entry of descendants(saved, [...all.values()])) all.set(entry.pid, entry);
    const live = [...all.values()].filter(matches);
    if (!live.length) return;
    for (const entry of live.sort(
      (a, b) => Number(a.pid === saved.pid) - Number(b.pid === saved.pid),
    )) {
      const key = `${entry.pid}:${entry.start}`;
      if (!signaled.has(key)) {
        send(entry, 'SIGTERM');
        signaled.add(key);
      }
    }
    await pause(25, null);
  } while (Date.now() < deadline);
  for (const entry of descendants(saved, [...all.values()])) all.set(entry.pid, entry);
  for (const entry of all.values()) send(entry, 'SIGKILL');
  const killDeadline = Date.now() + 1000;
  while ([...all.values()].some(matches) && Date.now() < killDeadline) await pause(25, null);
  if ([...all.values()].some(matches))
    fail('STOP_TIMEOUT', `Registered PID ${saved.pid} remains alive.`);
}

function register(kind, role, extra = {}) {
  recordFile = path.join(
    stateDir,
    kind === 'service' ? `service-${role}.json` : `control-${role}-${process.pid}-${nonce}.json`,
  );
  const previous = readJSON(recordFile);
  if (previous) fail('RECORD_EXISTS', recordFile);
  record = {
    schema: 1,
    project: root,
    nonce: kind === 'service' ? args[1] : nonce,
    kind,
    role,
    ownerArgs: process.argv.slice(1),
    self: identity(process.pid),
    children: [],
    ...extra,
  };
  if (!record.self) fail('OWNERSHIP_UNAVAILABLE', 'Cannot register this process.');
  writeJSON(recordFile, record);
  tracker = setInterval(() => {
    try {
      updateRecord();
    } catch (error) {
      console.error(error.message);
      if (error.code === 'RECORD_CHANGED' && record.kind === 'service' && record.phase === 'active')
        clearInterval(tracker);
      else abort.abort();
    }
  }, 100);
  tracker.unref();
}

function updateRecord() {
  if (!record) return;
  const current = readJSON(recordFile);
  if (
    !current ||
    current.nonce !== record.nonce ||
    current.kind !== record.kind ||
    current.role !== record.role ||
    !['pid', 'start', 'cwd', 'command', 'boot', 'sid'].every(
      (key) => current.self?.[key] === record.self[key],
    ) ||
    JSON.stringify(current.ownerArgs) !== JSON.stringify(record.ownerArgs)
  )
    fail('RECORD_CHANGED', recordFile);
  record.children = [...jobs].flatMap((job) => {
    if (!job.saved) return [];
    job.saved = jobRoot(job);
    const service = created.find((item) => item.job === job);
    if (service?.file) {
      const owned = readJSON(service.file);
      if (owned?.nonce === nonce && validRecord(owned)) job.known.push(...(owned.children || []));
    }
    for (const name of fs
      .readdirSync(stateDir)
      .filter((name) =>
        new RegExp(`^control-(start|sync|watch)-${job.saved.pid}-.*\\.json$`).test(name),
      )) {
      const owned = readJSON(path.join(stateDir, name));
      if (owned && validRecord(owned) && owned.self.start === job.saved.start)
        job.known.push(...(owned.children || []));
    }
    job.known = descendants(job.saved, job.known);
    return job.known;
  });
  writeJSON(recordFile, record);
}

function retire(file, value) {
  const current = readJSON(file);
  if (
    current?.nonce === value.nonce &&
    ['pid', 'start', 'cwd', 'command', 'boot', 'sid'].every(
      (key) => current.self?.[key] === value.self[key],
    )
  )
    writeJSON(file, null);
}

function spawnOwned(command, argv, cwd, options = {}) {
  const resolveExecutable = (name) =>
    path.isAbsolute(name)
      ? name
      : (process.env.PATH || '')
          .split(path.delimiter)
          .map((directory) => path.resolve(cwd, directory || '.', name))
          .find((file) => {
            try {
              fs.accessSync(file, fs.constants.X_OK);
              return fs.statSync(file).isFile();
            } catch {
              return false;
            }
          });
  const executable = resolveExecutable(command);
  if (!executable) fail('MISSING_TOOL', command);
  const fd = fs.openSync(executable, 'r');
  const header = Buffer.alloc(256);
  let bytes;
  try {
    bytes = fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const binary = header.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]));
  if (!binary) {
    const shebang = /^#!\s*(\S+)(?:\s+([^\r\n]+))?/.exec(
      header.subarray(0, bytes).toString().split('\n')[0],
    );
    const interpreter =
      shebang &&
      (['/usr/bin/env', '/bin/env'].includes(shebang[1]) && shebang[2]?.trim() === 'node'
        ? resolveExecutable('node')
        : !shebang[2] && shebang[1]);
    if (!interpreter || fs.realpathSync(interpreter) !== fs.realpathSync(process.execPath)) {
      fail(
        'UNSUPPORTED_COMMAND_WRAPPER',
        `${command}: use a native executable or a wrapper with #!/usr/bin/env node or #!${process.execPath}.`,
      );
    }
  }
  const child = spawn(executable, argv, {
    cwd,
    env: process.env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
  // Snapshot the fresh child before yielding; this birth anchor also covers exec and orphaned descendants.
  const birth = child.pid && statPID(child.pid);
  const job = {
    child,
    saved: null,
    anchor: birth && { pid: child.pid, start: birth.start, sid: birth.sid, cwd, boot, command: '' },
    known: [],
    closed: false,
    error: null,
    code: null,
  };
  let captureFailed;
  job.failure = new Promise((resolve) => {
    captureFailed = resolve;
  });
  const wanted = argv.map(String);
  let captureTimer;
  job.capture = () => {
    if (job.saved || !job.anchor || job.closed) return;
    const current = identity(child.pid);
    if (
      !current ||
      current.start !== job.anchor.start ||
      current.sid !== child.pid ||
      current.cwd !== cwd
    )
      return;
    try {
      const actual = fs.readFileSync(`/proc/${child.pid}/cmdline`, 'utf8').split('\0').slice(0, -1);
      const exe = fs.readlinkSync(`/proc/${child.pid}/exe`);
      const tailMatches = JSON.stringify(actual.slice(-wanted.length)) === JSON.stringify(wanted);
      const native = executable && exe === fs.realpathSync(executable);
      const nodeScript = actual[1] === executable && exe === fs.realpathSync(process.execPath);
      if (tailMatches && (native || nodeScript)) {
        job.saved = current;
        clearInterval(captureTimer);
        updateRecord();
      }
    } catch (error) {
      if (error.code === 'RECORD_CHANGED') {
        console.error(error.message);
        abort.abort();
      }
    }
  };
  jobs.add(job);
  job.exit = new Promise((resolve) => {
    child.once('error', (error) => {
      job.error = error;
    });
    child.once('close', (code, signal) => {
      clearInterval(captureTimer);
      job.closed = true;
      job.code = code;
      job.signal = signal;
      resolve();
    });
  });
  child.once('spawn', () => {
    job.capture();
    if (!job.saved && !job.closed) {
      const deadline = Date.now() + 500;
      captureTimer = setInterval(() => {
        job.capture();
        if (Date.now() >= deadline || job.saved || job.closed) {
          clearInterval(captureTimer);
          if (!job.saved && !job.closed) {
            job.error = Object.assign(
              new Error(
                `OWNERSHIP_UNAVAILABLE: Cannot register ${path.basename(command)} within 500ms.`,
              ),
              { code: 'OWNERSHIP_UNAVAILABLE' },
            );
            captureFailed();
          }
        }
      }, 10);
      captureTimer.unref();
    }
  });
  return job;
}

function jobRoot(job) {
  const current = job.anchor && identity(job.anchor.pid);
  if (
    current &&
    current.start === job.anchor.start &&
    (current.sid === job.anchor.sid || current.sid === job.anchor.pid) &&
    withinProject(current.cwd)
  )
    return current;
  return job.saved || job.anchor;
}

async function terminateJob(job, grace = settings.stop) {
  await terminate(jobRoot(job), job.known, grace);
}

async function run(command, argv, cwd, timeout, allowFailure = false, grace = settings.stop) {
  abort.signal.throwIfAborted();
  const job = spawnOwned(command, argv, cwd);
  let stdout = '';
  let stderr = '';
  let timedOut = false;
  let overflow = false;
  const append = (target, chunk) => {
    if (stdout.length + stderr.length + chunk.length > 1024 * 1024) {
      overflow = true;
      job.child.stdout.destroy();
      job.child.stderr.destroy();
    } else if (target === 'stdout') stdout += chunk.toString();
    else stderr += chunk.toString();
  };
  job.child.stdout.on('data', (chunk) => append('stdout', chunk));
  job.child.stderr.on('data', (chunk) => append('stderr', chunk));
  let cancel;
  const interrupted = new Promise((resolve) => {
    cancel = resolve;
    abort.signal.addEventListener('abort', cancel, { once: true });
  });
  let timer;
  const elapsed = new Promise((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      resolve();
    }, timeout);
  });
  try {
    await Promise.race([job.exit, job.failure, interrupted, elapsed]);
    clearTimeout(timer);
    job.capture();
    await terminateJob(job, grace);
    if (abort.signal.aborted) fail('CANCELLED', receivedSignal || 'Operation cancelled.');
    if (timedOut) fail('COMMAND_TIMEOUT', `${path.basename(command)} exceeded ${timeout}ms.`);
    if (overflow) fail('OUTPUT_LIMIT', path.basename(command));
    if (job.error) throw job.error;
    if (job.code !== 0 && !allowFailure)
      fail('COMMAND_FAILED', `${path.basename(command)} exited ${job.code}: ${stderr.trim()}`);
    return { code: job.code, stdout: stdout.trim(), stderr: stderr.trim() };
  } finally {
    clearTimeout(timer);
    abort.signal.removeEventListener('abort', cancel);
    if (job.closed) jobs.delete(job);
    updateRecord();
  }
}

async function acquire(name, shared = false, immediate = false) {
  abort.signal.throwIfAborted();
  const file = path.join(stateDir, `${name}.lock`);
  if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) fail('UNSAFE_STATE_PATH', file);
  const argv = [
    shared ? '-s' : '-x',
    ...(immediate ? ['-n'] : ['-w', String(settings.lock / 1000)]),
    '--no-fork',
    file,
    process.execPath,
    __filename,
    'lock-holder',
    root,
  ];
  const job = spawnOwned('flock', argv, root, { stdio: ['pipe', 'pipe', 'pipe'] });
  let text = '';
  const ready = new Promise((resolve) => {
    job.child.stdout.on('data', (chunk) => {
      text += chunk;
      if (text.includes('LOCKED\n')) resolve();
    });
  });
  job.child.stderr.resume();
  let timer;
  let cancel;
  const interrupted = new Promise((resolve) => {
    cancel = resolve;
    abort.signal.addEventListener('abort', cancel, { once: true });
  });
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, settings.lock + 1000);
  });
  await Promise.race([ready, job.exit, job.failure, interrupted, deadline]);
  clearTimeout(timer);
  abort.signal.removeEventListener('abort', cancel);
  job.saved = jobRoot(job);
  if (
    !text.includes('LOCKED\n') ||
    job.closed ||
    job.error ||
    abort.signal.aborted ||
    !matches(job.saved)
  ) {
    job.child.stdin.end();
    await terminateJob(job);
    jobs.delete(job);
    if (job.error && !abort.signal.aborted) throw job.error;
    fail(abort.signal.aborted ? 'CANCELLED' : 'BUSY_LOCK', `${name} lock is held or unavailable.`);
  }
  locks.add(job);
  updateRecord();
  return async () => {
    locks.delete(job);
    job.child.stdin.end();
    let timer;
    try {
      await Promise.race([
        job.exit,
        new Promise((resolve) => {
          timer = setTimeout(resolve, 300);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (!job.closed) await terminateJob(job);
    jobs.delete(job);
    updateRecord();
  };
}

function serviceRecords() {
  return fs
    .readdirSync(stateDir)
    .filter((name) => /^service-(backend|frontend|musician)\.json$/.test(name))
    .map((name) => ({
      file: path.join(stateDir, name),
      value: readJSON(path.join(stateDir, name)),
    }))
    .filter(({ value }) => value);
}

function listening(port) {
  const result = [];
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n').slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields[3] === '0A' && parseInt(fields[1].split(':')[1], 16) === port)
        result.push(fields[9]);
    }
  }
  return result;
}

function ownsPort(value) {
  if (!validRecord(value) || !matches(value.self)) return false;
  const inodes = listening(value.port);
  if (!inodes.length) return false;
  const owned = new Set();
  for (const saved of value.children || []) {
    if (!matches(saved)) continue;
    try {
      for (const fd of fs.readdirSync(`/proc/${saved.pid}/fd`)) {
        try {
          const link = fs.readlinkSync(`/proc/${saved.pid}/fd/${fd}`);
          const match = /^socket:\[(\d+)\]$/.exec(link);
          if (match) owned.add(match[1]);
        } catch {
          /* An FD can close during inspection. */
        }
      }
    } catch {
      /* A registered child can exit during inspection. */
    }
  }
  return inodes.every((inode) => owned.has(inode));
}

function localHealth(value, timeout) {
  if (!ownsPort(value)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let complete = false;
    const finish = (healthy) => {
      if (!complete) {
        complete = true;
        clearTimeout(timer);
        resolve(healthy);
      }
    };
    const request = http.get(
      {
        hostname: '127.0.0.1',
        port: value.port,
        path: '/',
        agent: false,
        headers: { Connection: 'close' },
        signal: abort.signal,
      },
      (response) => {
        let bytes = 0;
        response.on('data', (chunk) => {
          bytes += chunk.length;
          if (bytes > 8 * 1024 * 1024) request.destroy();
        });
        response.on('error', () => finish(false));
        response.on('end', () => finish(response.statusCode === 200 && ownsPort(value)));
      },
    );
    const timer = setTimeout(() => {
      request.destroy();
      finish(false);
    }, timeout);
    request.on('error', () => finish(false));
  });
}

function servicesRunning() {
  if (
    serviceRecords().some(
      ({ value }) =>
        validRecord(value) && (matches(value.self) || (value.children || []).some(matches)),
    )
  )
    return true;
  return Object.values(settings.ports).some((port) => listening(port).length);
}

async function git(cwd, argv, options = {}) {
  return run(
    'git',
    [
      '--no-optional-locks',
      '-c',
      'gc.auto=0',
      '-c',
      'maintenance.auto=false',
      '-c',
      'submodule.recurse=false',
      '-C',
      cwd,
      ...argv,
    ],
    cwd,
    options.timeout || settings.git,
    options.allowFailure || false,
  );
}

async function gitState(cwd) {
  for (const name of [
    'index.lock',
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'rebase-merge',
    'rebase-apply',
    'sequencer',
  ]) {
    const result = await git(cwd, ['rev-parse', '--git-path', name]);
    if (fs.existsSync(path.resolve(cwd, result.stdout)))
      fail('GIT_STATE_BLOCKED', `${cwd}: ${name}; existing state retained.`);
  }
  const conflict = await git(cwd, ['ls-files', '--unmerged']);
  if (conflict.stdout) fail('GIT_CONFLICT', `${cwd}: resolve the existing conflict explicitly.`);
}

async function parentLink(head) {
  const index = await git(root, ['ls-files', '--stage', '--', 'backend-api']);
  if (!/^160000 [0-9a-f]+ 0\tbackend-api$/.test(index.stdout))
    fail('SUBMODULE_REQUIRED', 'backend-api must be an initialized, tracked submodule.');
  const tree = await git(root, ['ls-tree', 'HEAD', '--', 'backend-api']);
  const indexSHA = index.stdout.split(' ')[1];
  const headSHA = tree.stdout.split(/\s+/)[2];
  if (indexSHA !== head || headSHA !== head) {
    console.log(
      `PARENT_GITLINK_PENDING: backend-api=${head}; HEAD=${headSHA || '(absent)'}; index=${indexSHA}. Review and stage/commit the gitlink explicitly; the parent index is untouched.`,
    );
  } else console.log(`PARENT_GITLINK_CURRENT: ${head}; parent index untouched.`);
}

async function cleanBackend(backend) {
  await gitState(root);
  await gitState(backend);
  const dirty = await git(backend, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (dirty.stdout)
    fail(
      'DIRTY_SUBMODULE',
      'backend-api has tracked or untracked changes; existing state retained.',
    );
}

async function relation(backend, head, upstream) {
  if (head === upstream) return 'current';
  const ancestor = await git(backend, ['merge-base', '--is-ancestor', upstream, head], {
    allowFailure: true,
  });
  if (ancestor.code === 0) return 'current';
  if (ancestor.code !== 1) fail('ANCESTRY_FAILED', ancestor.stderr);
  const forward = await git(backend, ['merge-base', '--is-ancestor', head, upstream], {
    allowFailure: true,
  });
  if (forward.code === 0) return 'forward';
  if (forward.code !== 1) fail('ANCESTRY_FAILED', forward.stderr);
  return 'diverged';
}

async function syncBackend(checkOnly) {
  const backend = path.join(root, 'backend-api');
  if (
    !fs.existsSync(backend) ||
    fs.lstatSync(backend).isSymbolicLink() ||
    fs.realpathSync((await git(backend, ['rev-parse', '--show-toplevel'])).stdout) !== backend
  ) {
    fail(
      'SUBMODULE_REQUIRED',
      'backend-api must be its own initialized worktree inside this project.',
    );
  }
  await cleanBackend(backend);
  const initial = (await git(backend, ['rev-parse', '--verify', 'HEAD'])).stdout;
  await parentLink(initial);
  if (servicesRunning()) {
    if (checkOnly) {
      console.log(
        'WATCH_DEFERRED: services are running; fetch and application deferred until an explicit stop/sync/start.',
      );
      return;
    }
    fail(
      'SERVICES_RUNNING',
      'Run stop.sh, auto-update-backend-api.sh, then start.sh; platform-owned services require their own terminal owner to stop them.',
    );
  }
  const wasShallow =
    (await git(backend, ['rev-parse', '--is-shallow-repository'])).stdout === 'true';
  const deadline = Date.now() + settings.git;
  let depth = 128;
  let target;
  let state;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0)
      fail('FETCH_TIMEOUT', 'Bounded history fetch exhausted; no checkout was performed.');
    await git(
      backend,
      [
        'fetch',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-recurse-submodules',
        '--no-auto-maintenance',
        ...(wasShallow ? [`--depth=${depth}`] : []),
        UPSTREAM,
        `+refs/heads/main:${UPSTREAM_REF}`,
      ],
      { timeout: Math.min(settings.fetch, remaining) },
    );
    target = (await git(backend, ['rev-parse', '--verify', `${UPSTREAM_REF}^{commit}`])).stdout;
    state = await relation(backend, initial, target);
    if (
      state !== 'diverged' ||
      !wasShallow ||
      (await git(backend, ['rev-parse', '--is-shallow-repository'])).stdout !== 'true'
    )
      break;
    if (depth >= 4096)
      fail(
        'SHALLOW_HISTORY_INCOMPLETE',
        'Ancestry remains uncertain after depth 4096; inspect and deepen history explicitly.',
      );
    depth *= 2;
  }
  await cleanBackend(backend);
  if ((await git(backend, ['rev-parse', 'HEAD'])).stdout !== initial)
    fail('HEAD_CHANGED', 'Another process changed backend-api HEAD; checkout deferred.');
  if (servicesRunning())
    fail('SERVICES_RUNNING', 'A service started during detection; application deferred.');
  if (state === 'current') {
    console.log(
      `UP_TO_DATE: official main ${target} is already contained in local HEAD ${initial}; local enhancements retained.`,
    );
    await parentLink(initial);
    return;
  }
  if (state === 'diverged')
    fail(
      'DIVERGED_HISTORY',
      'Local enhancements and official main diverge; merge explicitly and review the resulting gitlink. No automatic commit or checkout.',
    );
  const dependencies = (
    await git(backend, ['diff', '--name-only', initial, target, '--', ...DEPENDENCY_FILES])
  ).stdout;
  console.log(
    `UPDATE_AVAILABLE: ${initial} -> ${target}${dependencies ? `; dependency files changed: ${dependencies.split('\n').join(', ')}` : ''}.`,
  );
  if (checkOnly) {
    console.log(
      'CHECK_ONLY: dedicated fetch ref updated; HEAD, worktree and parent index retained.',
    );
    return;
  }
  const hook = (await git(backend, ['rev-parse', '--git-path', 'hooks/post-merge'])).stdout;
  const hookPath = path.resolve(backend, hook);
  const configured = await git(backend, ['config', '--get', 'core.hooksPath'], {
    allowFailure: true,
  });
  const effectiveHook =
    configured.code === 0 ? path.resolve(backend, configured.stdout, 'post-merge') : hookPath;
  if (fs.existsSync(effectiveHook) && fs.statSync(effectiveHook).mode & 0o111)
    fail(
      'MERGE_HOOK_REQUIRES_REVIEW',
      'An executable post-merge hook requires explicit review; automatic fast-forward deferred.',
    );
  await git(backend, ['merge', '--ff-only', '--no-edit', '--no-autostash', target]);
  if ((await git(backend, ['rev-parse', 'HEAD'])).stdout !== target)
    fail('HEAD_CHANGED', 'Unexpected HEAD after fast-forward; review explicitly.');
  if (dependencies) {
    writeJSON(path.join(stateDir, 'dependencies.json'), {
      head: target,
      hash: dependencyHash(backend),
      acknowledged: false,
    });
    console.log(
      'DEPENDENCIES_CHANGED: verify/install dependencies explicitly, then use start.sh --ack-dependencies. No dependency installation was performed.',
    );
  }
  console.log(`FAST_FORWARD_APPLIED: ${target}; no commit was created.`);
  await parentLink(target);
}

function hashFiles(directory, names) {
  const hash = crypto.createHash('sha256');
  for (const name of names) {
    const file = path.join(directory, name);
    hash.update(`${name}\0`);
    if (fs.existsSync(file)) {
      if (fs.statSync(file).size > 64 * 1024 * 1024) fail('FILE_LIMIT', name);
      hash.update(fs.readFileSync(file));
    } else hash.update('(absent)');
  }
  return hash.digest('hex');
}

function dependencyHash(directory) {
  return hashFiles(directory, DEPENDENCY_FILES);
}

async function plan(role) {
  const cwd =
    role === 'musician' ? root : path.join(root, role === 'backend' ? 'backend-api' : 'frontend');
  const entry =
    role === 'backend'
      ? 'app.js'
      : role === 'frontend'
        ? 'node_modules/vite/bin/vite.js'
        : 'musician-server.js';
  if (!fs.existsSync(path.join(cwd, entry)))
    fail('MISSING_ENTRY', `${role}: ${entry}; install dependencies explicitly.`);
  const manifest = readJSON(path.join(cwd, 'package.json'));
  const required = {
    ...manifest?.dependencies,
    ...(role === 'frontend' ? manifest?.devDependencies : {}),
  };
  for (const dependency of Object.keys(required)) {
    try {
      require.resolve(dependency, { paths: [cwd] });
    } catch {
      try {
        require.resolve(`${dependency}/package.json`, { paths: [cwd] });
      } catch {
        fail('MISSING_DEPENDENCY', `${role}: ${dependency}; install dependencies explicitly.`);
      }
    }
  }
  const revision = role === 'backend' ? (await git(cwd, ['rev-parse', 'HEAD'])).stdout : '';
  const dirty =
    role === 'backend' &&
    (await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])).stdout;
  const fingerprint = crypto
    .createHash('sha256')
    .update(
      `${revision}:${dependencyHash(cwd)}:${hashFiles(cwd, [entry, ...(role === 'musician' ? ['musician-page.html'] : [])])}`,
    )
    .digest('hex');
  return {
    role,
    cwd,
    entry: path.join(cwd, entry),
    port: settings.ports[role],
    fingerprint,
    dirty: Boolean(dirty),
  };
}

async function serve() {
  const [role, batch, fingerprint] = args;
  if (
    !['backend', 'frontend', 'musician'].includes(role) ||
    !/^[a-z0-9-]{36}$/.test(batch || '') ||
    !/^[a-f0-9]{64}$/.test(fingerprint || '') ||
    !process.send
  )
    fail('INTERNAL_ONLY', 'A service supervisor must be launched by start.sh over IPC.');
  register('service', role, { port: settings.ports[role], fingerprint, phase: 'preparing' });
  let committed = false;
  process.on('disconnect', () => {
    if (!committed) abort.abort();
  });
  process.on('message', (message) => {
    if (message?.commit === batch) {
      committed = true;
      record.phase = 'active';
      updateRecord();
      reply({ committed: batch }, true);
    }
  });
  const cwd =
    role === 'musician' ? root : path.join(root, role === 'backend' ? 'backend-api' : 'frontend');
  const entry =
    role === 'backend'
      ? path.join(cwd, 'app.js')
      : role === 'frontend'
        ? path.join(cwd, 'node_modules/vite/bin/vite.js')
        : path.join(root, 'musician-server.js');
  const argv =
    role === 'frontend'
      ? [entry, '--host', '0.0.0.0', '--port', String(settings.ports[role]), '--strictPort']
      : [entry];
  const log = fs.openSync(
    path.join(stateDir, `${role}.log`),
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW,
    0o600,
  );
  let child;
  try {
    child = spawnOwned(process.execPath, argv, cwd, {
      stdio: ['ignore', log, log],
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(settings.ports[role]),
        __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: '.monkeycode-ai.online',
      },
    });
  } finally {
    fs.closeSync(log);
  }
  await pause(25);
  if (child.error) throw child.error;
  if (child.closed) fail('SERVICE_EXITED', `${role} exited during startup.`);
  child.capture();
  if (!child.saved) fail('OWNERSHIP_UNAVAILABLE', `Cannot register ${role}.`);
  updateRecord();
  reply({ spawned: role });
  await Promise.race([
    child.exit,
    new Promise((resolve) => abort.signal.addEventListener('abort', resolve, { once: true })),
  ]);
  if (!abort.signal.aborted)
    fail('SERVICE_EXITED', `${role} exited ${child.code}; inspect ${role}.log.`);
}

async function startServices() {
  const selected = args.filter((arg) => !arg.startsWith('--'));
  const roles = selected.length ? [...new Set(selected)] : ['backend', 'frontend'];
  if (
    roles.some((role) => !['backend', 'frontend', 'musician'].includes(role)) ||
    args.some((arg) => arg.startsWith('--') && !['--watcher', '--ack-dependencies'].includes(arg))
  )
    fail('INVALID_OPTION', 'start.sh [backend frontend musician] [--watcher] [--ack-dependencies]');
  if (roles.includes('musician') && settings.ports.musician !== FIXED_PORTS.musician) {
    fail(
      'SERVICE_PORT_CONTRACT',
      `musician-server.js listens on fixed port ${FIXED_PORTS.musician}; SERVICE_MUSICIAN_PORT must equal ${FIXED_PORTS.musician}.`,
    );
  }
  if (roles.includes('frontend') || roles.includes('musician')) {
    if (settings.ports.backend !== FIXED_PORTS.backend) {
      fail(
        'SERVICE_PORT_CONTRACT',
        `frontend and musician target backend port ${FIXED_PORTS.backend}; SERVICE_BACKEND_PORT must equal ${FIXED_PORTS.backend} when starting either consumer. Custom backend ports are supported by backend-only starts via PORT.`,
      );
    }
    const backend = readJSON(path.join(stateDir, 'service-backend.json'));
    if (
      backend &&
      validRecord(backend) &&
      backend.port !== FIXED_PORTS.backend &&
      (matches(backend.self) || backend.children.some(matches))
    ) {
      fail(
        'SERVICE_PORT_CONTRACT',
        `Registered backend port ${backend.port} differs from the fixed consumer target ${FIXED_PORTS.backend}; stop/restart that backend on ${FIXED_PORTS.backend} before starting frontend or musician.`,
      );
    }
  }
  const release = await acquire('lifecycle');
  try {
    const pending = readJSON(path.join(stateDir, 'dependencies.json'));
    if (
      roles.includes('backend') &&
      pending &&
      (!pending.acknowledged || pending.hash !== dependencyHash(path.join(root, 'backend-api'))) &&
      !args.includes('--ack-dependencies')
    )
      fail(
        'DEPENDENCIES_UNACKNOWLEDGED',
        'Verify dependencies explicitly, then use start.sh --ack-dependencies.',
      );
    const plans = [];
    for (const role of roles) plans.push(await plan(role));
    for (const item of plans) {
      const file = path.join(stateDir, `service-${item.role}.json`);
      const previous = readJSON(file);
      if (previous) {
        if (!validRecord(previous))
          fail('FOREIGN_RECORD', `${item.role}: ownership record retained; no signal sent.`);
        if (!matches(previous.self))
          fail(
            'STALE_RECORD',
            `${item.role}: run stop.sh to retire verified stale ownership first.`,
          );
        if (item.dirty)
          fail(
            'SERVICE_VERSION_UNCERTAIN',
            `${item.role}: worktree changes require an explicit stop/start before reusing cached code.`,
          );
        if (
          previous.port !== item.port ||
          previous.fingerprint !== item.fingerprint ||
          previous.phase !== 'active'
        )
          fail(
            'SERVICE_VERSION_CHANGED',
            `${item.role}: run stop.sh, then start.sh to restart this owned instance.`,
          );
        if (!(await localHealth(previous, Math.min(1000, settings.start))))
          fail(
            'OWNED_SERVICE_UNHEALTHY',
            `${item.role}: existing instance retained; run stop.sh then start.sh explicitly.`,
          );
        console.log(`REUSED_HEALTHY: ${item.role} PID ${previous.self.pid} port ${item.port}.`);
        continue;
      }
      if (listening(item.port).length)
        fail(
          'FOREIGN_PORT',
          `${item.role}: port ${item.port} belongs to an unregistered instance; no HTTP request or signal sent.`,
        );
      const log = fs.openSync(
        path.join(stateDir, `${item.role}-supervisor.log`),
        fs.constants.O_WRONLY |
          fs.constants.O_CREAT |
          fs.constants.O_APPEND |
          fs.constants.O_NOFOLLOW,
        0o600,
      );
      let job;
      try {
        job = spawnOwned(
          process.execPath,
          [__filename, 'serve', root, item.role, nonce, item.fingerprint],
          root,
          { stdio: ['ignore', log, log, 'ipc'] },
        );
      } finally {
        fs.closeSync(log);
      }
      created.push({ job, file, role: item.role });
      const deadline = Date.now() + settings.start;
      let healthy = false;
      while (Date.now() < deadline) {
        abort.signal.throwIfAborted();
        if (job.closed || job.error)
          fail('SERVICE_EXITED', `${item.role}: inspect ${item.role}-supervisor.log.`);
        const value = readJSON(file);
        if (
          value?.nonce === nonce &&
          (await localHealth(value, Math.min(500, deadline - Date.now())))
        ) {
          healthy = true;
          break;
        }
        await pause(Math.min(50, Math.max(1, deadline - Date.now())));
      }
      if (!healthy)
        fail(
          'READY_TIMEOUT',
          `${item.role} failed local owned HTTP readiness within ${settings.start}ms.`,
        );
      console.log(`READY_OWNED: ${item.role} port ${item.port}.`);
    }
    abort.signal.throwIfAborted();
    if (args.includes('--watcher')) {
      const log = fs.openSync(
        path.join(stateDir, 'watcher.log'),
        fs.constants.O_WRONLY |
          fs.constants.O_CREAT |
          fs.constants.O_APPEND |
          fs.constants.O_NOFOLLOW,
        0o600,
      );
      let job;
      try {
        job = spawnOwned(process.execPath, [__filename, 'watch', root], root, {
          stdio: ['ignore', log, log, 'ipc'],
        });
      } finally {
        fs.closeSync(log);
      }
      created.push({ job, file: null, role: 'watcher' });
      let ready = false;
      job.child.on('message', (message) => {
        if (message?.watching) ready = true;
      });
      const deadline = Date.now() + settings.lock + 1000;
      while (!ready && Date.now() < deadline) {
        if (job.closed || job.error)
          fail(
            'WATCHER_FAILED',
            'Watcher failed to acquire its singleton lock; inspect watcher.log.',
          );
        await pause(25);
      }
      if (!ready) fail('WATCHER_FAILED', 'Watcher startup handshake timed out.');
      console.log('WATCHER_STARTED: detection only; services running means updates are deferred.');
    }
    abort.signal.throwIfAborted();
    if (roles.includes('backend') && pending && args.includes('--ack-dependencies')) {
      writeJSON(path.join(stateDir, 'dependencies.json'), {
        ...pending,
        hash: dependencyHash(path.join(root, 'backend-api')),
        acknowledged: true,
      });
      console.log('DEPENDENCIES_ACKNOWLEDGED: no installation performed.');
    }
    for (const item of created) {
      item.committed = false;
      item.job.child.on('message', (message) => {
        if (message?.committed === nonce) item.committed = true;
      });
      item.job.child.send({ commit: nonce }, (error) => {
        if (error) {
          item.job.error = error;
          abort.abort();
        }
      });
    }
    const commitDeadline = Date.now() + Math.min(settings.start, 2000);
    while (created.some((item) => !item.committed) && Date.now() < commitDeadline) {
      if (created.some((item) => item.job.closed || item.job.error))
        fail('HANDOFF_FAILED', 'A new supervisor exited before confirming ownership handoff.');
      await pause(25);
    }
    if (created.some((item) => !item.committed))
      fail(
        'HANDOFF_TIMEOUT',
        'Supervisor ownership handoff was not confirmed; new instances will be rolled back.',
      );
    for (const item of created) {
      if (item.job.child.connected) item.job.child.disconnect();
      item.job.child.unref();
      jobs.delete(item.job);
    }
    created.length = 0;
    console.log(
      'START_COMPLETE: all selected services passed owned local HTTP readiness; no synchronization performed.',
    );
  } finally {
    await release();
  }
}

async function stopServices() {
  if (args.length) fail('INVALID_OPTION', 'stop.sh accepts no arguments.');
  const releaseGate = await acquire('gate');
  let badRecord = false;
  try {
    for (const name of fs
      .readdirSync(stateDir)
      .filter((name) => /^control-(start|sync|watch)-.*\.json$/.test(name))) {
      const file = path.join(stateDir, name);
      let value;
      try {
        value = readJSON(file);
      } catch {
        console.error(`FOREIGN_RECORD_RETAINED: ${name}`);
        badRecord = true;
        continue;
      }
      if (!value) continue;
      if (!validRecord(value)) {
        console.error(`FOREIGN_RECORD_RETAINED: ${name}`);
        badRecord = true;
        continue;
      }
      await terminate(value.self, value.children, settings.stop + 2000);
      retire(file, value);
    }
    const release = await acquire('lifecycle');
    try {
      for (const name of ['frontend', 'musician', 'backend']) {
        const file = path.join(stateDir, `service-${name}.json`);
        let value;
        try {
          value = readJSON(file);
        } catch {
          console.error(`FOREIGN_RECORD_RETAINED: ${name}`);
          badRecord = true;
          continue;
        }
        if (!value) continue;
        if (!validRecord(value)) {
          console.error(`FOREIGN_RECORD_RETAINED: ${name}; no signal sent.`);
          badRecord = true;
          continue;
        }
        await terminate(value.self, value.children, settings.stop + 1000);
        retire(file, value);
        console.log(`STOPPED_OWNED: ${name}; registered supervisor/children retired.`);
      }
    } finally {
      await release();
    }
    console.log(
      'STOP_COMPLETE: only verified registered processes were considered; platform/unregistered instances retained.',
    );
    if (badRecord)
      fail('FOREIGN_RECORD', 'Unverifiable records were retained for explicit review.');
  } finally {
    await releaseGate();
  }
}

async function watch() {
  if (args.length)
    fail(
      'INVALID_OPTION',
      'Use AUTO_UPDATE_INTERVAL and AUTO_UPDATE_MAX_CHECKS for watcher settings.',
    );
  const interval = integer('AUTO_UPDATE_INTERVAL', 1800, 1, 86400);
  const maximum = integer('AUTO_UPDATE_MAX_CHECKS', 0, 0, 1000000);
  let committed = !process.send;
  if (process.send) {
    process.on('disconnect', () => {
      if (!committed) abort.abort();
    });
    process.on('message', (message) => {
      if (/^[a-z0-9-]{36}$/.test(message?.commit || '')) {
        committed = true;
        reply({ committed: message.commit }, true);
      }
    });
  }
  const release = await acquire('watch', false, true);
  record.phase = 'watching';
  updateRecord();
  console.log(
    `WATCH_READY: interval=${interval}s; max_checks=${maximum || 'unbounded'}; check_timeout=${settings.check}ms.`,
  );
  if (process.send) reply({ watching: true });
  try {
    for (let count = 0; !maximum || count < maximum; count++) {
      try {
        const result = await run(
          process.execPath,
          [__filename, 'sync', root, '--check'],
          root,
          settings.check,
          true,
          settings.stop + 2000,
        );
        if (result.stdout) console.log(result.stdout);
        if (result.code !== 0) {
          console.error(`WATCH_CHECK_FAILED: ${result.stderr}`);
          process.exitCode = 1;
        }
      } catch (error) {
        if (
          abort.signal.aborted ||
          !['COMMAND_TIMEOUT', 'OUTPUT_LIMIT', 'OWNERSHIP_UNAVAILABLE'].includes(error.code)
        )
          throw error;
        console.error(`WATCH_CHECK_FAILED: ${error.message}`);
        process.exitCode = 1;
      }
      console.log(`WATCH_CHECK_COMPLETE: ${count + 1}; detection only.`);
      if (maximum && count + 1 >= maximum) break;
      await pause(interval * 1000);
    }
  } finally {
    await release();
  }
}

function reply(message, disconnect = false) {
  if (!process.connected) {
    abort.abort();
    return;
  }
  process.send(message, (error) => {
    if (error) abort.abort();
    else if (disconnect && process.connected) process.disconnect();
  });
}

async function main() {
  if (process.platform !== 'linux' || Number(process.versions.node.split('.')[0]) < 22)
    fail('UNSUPPORTED_RUNTIME', 'Linux, Node.js 22+ and flock are required.');
  if (action === 'lock-holder') {
    process.stdout.write('LOCKED\n');
    process.stdin.resume();
    await new Promise((resolve) => process.stdin.once('end', resolve));
    return;
  }
  ensureState();
  if (action === 'serve') return serve();
  if (!['start', 'stop', 'sync', 'watch'].includes(action)) fail('INVALID_ACTION', String(action));
  if (action === 'stop') return stopServices();
  if (action === 'sync' && (args.length > 1 || (args.length === 1 && args[0] !== '--check')))
    fail('INVALID_OPTION', 'auto-update-backend-api.sh [--check]');
  const gate = await acquire('gate', true);
  try {
    register('controller', action);
  } finally {
    await gate();
  }
  if (action === 'start') return startServices();
  if (action === 'watch') return watch();
  const releaseLifecycle = await acquire('lifecycle');
  try {
    const releaseSync = await acquire('sync');
    try {
      await syncBackend(args.includes('--check'));
    } finally {
      await releaseSync();
    }
  } finally {
    await releaseLifecycle();
  }
}

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (receivedSignal) return;
    receivedSignal = signal;
    abort.abort();
    const emergency = setTimeout(() => {
      for (const job of jobs) {
        const saved = jobRoot(job);
        if (saved) for (const owned of descendants(saved, job.known)) send(owned, 'SIGKILL');
        if (locks.has(job)) job.child.stdin.end();
      }
      process.exit(signal === 'SIGINT' ? 130 : 143);
    }, settings.stop + 2500);
    emergency.unref();
  });
}

main()
  .catch((error) => {
    console.error(receivedSignal ? `CANCELLED: ${receivedSignal}` : error.message);
    process.exitCode = receivedSignal === 'SIGINT' ? 130 : receivedSignal ? 143 : 1;
  })
  .finally(async () => {
    clearInterval(tracker);
    if (receivedSignal) process.exitCode = receivedSignal === 'SIGINT' ? 130 : 143;
    const safely = async (operation) => {
      try {
        await operation();
      } catch (error) {
        console.error(`CLEANUP_FAILED: ${error.message}`);
        process.exitCode ||= 1;
      }
    };
    for (const item of created) {
      await safely(async () => {
        if (item.job.child.connected) item.job.child.disconnect();
        const owned = item.file && readJSON(item.file);
        if (owned?.nonce === nonce && validRecord(owned))
          item.job.known.push(...(owned.children || []));
        await terminateJob(item.job);
        const value = item.file && readJSON(item.file);
        if (value?.nonce === nonce && validRecord(value)) retire(item.file, value);
      });
    }
    for (const job of locks)
      await safely(async () => {
        job.child.stdin.end();
      });
    for (const job of [...jobs]) {
      await safely(async () => {
        job.capture();
        await terminateJob(job);
      });
      job.child.stdin?.destroy();
      job.child.stdout?.destroy();
      job.child.stderr?.destroy();
      job.child.unref();
    }
    if (record)
      await safely(async () => {
        retire(recordFile, record);
      });
    if (process.connected) process.disconnect();
  });
