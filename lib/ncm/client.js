'use strict';

const { Worker } = require('node:worker_threads');
const { TaskError, RateLimitError, SessionError } = require('../task-runtime');

let worker;
let sequence = 0;
const pending = new Map();

function connect() {
  const env = { ...process.env };
  delete env.PANEL_SECRET;
  delete env.PANEL_SECRET_FILE;
  delete env.NETEASE_COOKIE;
  const instance = new Worker(require.resolve('./worker'), { env, stdout: true, stderr: true });
  instance.stdout.resume();
  instance.stderr.resume();
  instance.on('message', ({ id, data, status, verificationRequired, loginRequired }) =>
    pending.get(id)?.(data, status, verificationRequired, loginRequired),
  );
  const disconnected = () => {
    if (instance !== worker) return;
    worker = undefined;
    for (const finish of pending.values()) finish();
  };
  instance.once('error', disconnected);
  instance.once('exit', disconnected);
  return instance;
}

function callLocal(route, params, signal, timeoutMs) {
  signal.throwIfAborted();
  worker ??= connect();
  worker.ref();
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const abort = () => finish();
    const finish = (data, status, verificationRequired, loginRequired) => {
      pending.delete(id);
      signal.removeEventListener('abort', abort);
      if (!pending.size) worker?.unref();
      if (data) return resolve(data);
      if (status === 429) return reject(new RateLimitError());
      if (verificationRequired) return reject(new TaskError(route + ': code=-460'));
      if (loginRequired) return reject(new SessionError());
      const message = signal.aborted
        ? signal.reason?.name === 'TimeoutError'
          ? '请求超时'
          : '已取消'
        : status
          ? 'HTTP ' + status
          : '上游请求失败';
      reject(new TaskError(route + ': ' + message));
    };
    signal.addEventListener('abort', abort, { once: true });
    pending.set(id, finish);
    try {
      worker.postMessage({ id, route, params, expires: Date.now() + timeoutMs });
    } catch {
      finish();
    }
  });
}

module.exports = { callLocal };
