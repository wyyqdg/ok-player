'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

const filename = path.join(__dirname, '..', 'lib', 'service-processes.cjs');
const source = fs.readFileSync(filename, 'utf8');

function extract(name, globals) {
  const declaration = source.match(new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, 'm'));
  assert.ok(declaration, `Missing function: ${name}`);
  return vm.runInNewContext(`(${declaration[0]})`, globals, { filename, timeout: 1000 });
}

test('run succeeds when immediate exit is followed by cleanup beyond the command timeout', async () => {
  const timeout = 10;
  const grace = 25;
  const timers = new Map();
  let now = 0;
  let nextTimer = 0;
  let captured = false;
  let cleaned = false;
  let updated = false;
  const stdout = new EventEmitter();
  const stderr = new EventEmitter();
  const job = {
    child: { stdout, stderr },
    exit: Promise.resolve(),
    failure: new Promise(() => {}),
    closed: true,
    code: 0,
    capture() {
      captured = true;
      stdout.emit('data', Buffer.from('success\n'));
      stderr.emit('data', Buffer.from('diagnostic\n'));
    },
  };
  const jobs = new Set([job]);
  const run = extract('run', {
    abort: new AbortController(),
    settings: { stop: grace },
    path,
    jobs,
    spawnOwned(command, argv, cwd) {
      assert.equal(command, '/fixture/command');
      assert.deepEqual(argv, ['--fixture']);
      assert.equal(cwd, '/fixture/project');
      return job;
    },
    setTimeout(callback, delay) {
      const timer = ++nextTimer;
      timers.set(timer, { callback, at: now + delay });
      return timer;
    },
    clearTimeout(timer) {
      timers.delete(timer);
    },
    async terminateJob(actual, actualGrace) {
      assert.equal(actual, job);
      assert.equal(actualGrace, grace);
      assert.equal(captured, true);
      // Advance virtual time during cleanup so the deadline race is deterministic.
      now += actualGrace;
      for (const [timer, pending] of timers) {
        if (pending.at <= now) {
          timers.delete(timer);
          pending.callback();
        }
      }
      await Promise.resolve();
      cleaned = true;
    },
    fail(code, message) {
      throw Object.assign(new Error(message), { code });
    },
    updateRecord() {
      updated = true;
    },
  });

  const result = await run('/fixture/command', ['--fixture'], '/fixture/project', timeout);

  assert.equal(result.code, 0);
  assert.equal(result.stdout, 'success');
  assert.equal(result.stderr, 'diagnostic');
  assert.ok(now > timeout);
  assert.equal(cleaned, true);
  assert.equal(updated, true);
  assert.equal(jobs.size, 0);
  assert.equal(timers.size, 0);
});

test('jobRoot accepts the child session after birth and preserves identity fallbacks', () => {
  const root = path.resolve('fixture', 'project');
  const anchor = { pid: 420, sid: 100, start: '1234', cwd: root };
  const saved = { ...anchor, command: 'saved-command' };
  const current = {
    ...anchor,
    sid: anchor.pid,
    cwd: path.join(root, 'child'),
    command: 'current-command',
  };
  let observed = current;
  const jobRoot = extract('jobRoot', {
    identity(pid) {
      assert.equal(pid, anchor.pid);
      return observed;
    },
    withinProject(cwd) {
      return cwd === root || cwd.startsWith(`${root}${path.sep}`);
    },
  });

  observed = { ...current, sid: anchor.sid };
  assert.equal(jobRoot({ anchor, saved }), observed);

  for (const invalid of [
    { ...current, start: '1235' },
    { ...current, cwd: `${root}-outside` },
    { ...current, sid: 999 },
    null,
  ]) {
    observed = invalid;
    assert.equal(jobRoot({ anchor, saved }), saved);
    assert.equal(jobRoot({ anchor }), anchor);
  }
  assert.equal(jobRoot({ saved }), saved);
  observed = current;
  assert.equal(jobRoot({ anchor, saved }), current);
});
