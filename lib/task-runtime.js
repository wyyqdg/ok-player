const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const ROOT_DIR = path.resolve(__dirname, '..');
const CLI_STATE_DIR = path.join(ROOT_DIR, 'cli-data');

function cliStateDir() {
  return process.env.PROJECT_STATE_DIR || CLI_STATE_DIR;
}

const EXIT_CODES = { completed: 0, skipped: 0, pending: 2, failed: 1 };

class TaskError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TaskError';
  }
}

class StateError extends TaskError {}

class RateLimitError extends TaskError {
  constructor() {
    super('平台限制请求频率，本次操作已停止，请稍后人工核验，不会自动重试');
    this.name = 'RateLimitError';
    this.status = 429;
  }
}

class VerificationError extends TaskError {
  constructor() {
    super('平台要求安全验证，本批已停止，请在网易云音乐 App 内确认');
    this.name = 'VerificationError';
    this.code = -460;
  }
}

class SessionError extends TaskError {
  constructor() {
    super('账号登录状态已失效，后台任务已停止，请重新登录后手动启动');
    this.name = 'SessionError';
    this.code = 301;
  }
}

function hasBusinessCode(value, expected) {
  return [value?.code, value?.data?.code, value?.body?.code, value?.body?.data?.code].some(
    (code) => code === expected || code === String(expected),
  );
}

function isRateLimited(value) {
  return [429, '429'].includes(value?.status) || hasBusinessCode(value, 429);
}

function requiresVerification(value) {
  return (
    hasBusinessCode(value, -460) ||
    (value instanceof TaskError && value.message.endsWith('code=-460'))
  );
}

function requiresLogin(value) {
  return (
    [301, 401].some((code) => hasBusinessCode(value, code)) ||
    [401, '401'].includes(value?.status) ||
    (value instanceof TaskError && /(?:code=|HTTP )(?:301|401)$/.test(value.message))
  );
}

function getCnDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${fields.year}-${fields.month}-${fields.day}`;
}

function readText(file, fallback = null) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw new TaskError(`读取状态失败: ${file} (${error.code || 'error'})`);
  }
}

function readJson(file, fallback = null) {
  const text = readText(file);
  if (text === null) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    throw new TaskError(`状态文件格式错误: ${file}`);
  }
}

function writeText(file, text) {
  let pending;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, 'wx', 0o600);
    pending = temporary;
    try {
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, file);
  } catch (error) {
    if (pending) {
      try {
        fs.unlinkSync(pending);
      } catch (cleanupError) {
        if (cleanupError.code !== 'ENOENT') throw new StateError('写入状态失败，无法清理临时文件');
      }
    }
    throw new StateError(`写入状态失败: ${file} (${error.code || 'error'})`);
  }
}

function writeJson(file, value) {
  writeText(file, `${JSON.stringify(value, null, 2)}\n`);
}

function result(status, message, details = {}) {
  if (!Object.hasOwn(EXIT_CODES, status)) {
    throw new TaskError('任务返回了未知状态');
  }
  return { status, message, details };
}

function assertSuccess(response, label, accepted = [200]) {
  if (isRateLimited(response)) throw new RateLimitError();
  const code = response?.code;
  const valid = typeof code === 'number' || (typeof code === 'string' && /^-?\d+$/.test(code));
  if (!valid || !Number.isSafeInteger(Number(code)) || !accepted.includes(Number(code))) {
    throw new TaskError(`${label}: code=${valid ? code : 'missing-or-invalid'}`);
  }
  if (
    response.data === false ||
    (Object.hasOwn(response, 'success') && response.success !== true) ||
    (response.data &&
      typeof response.data === 'object' &&
      Object.hasOwn(response.data, 'success') &&
      response.data.success !== true)
  ) {
    throw new TaskError(`${label}: 接口返回失败标志`);
  }
  if (
    response.data &&
    typeof response.data === 'object' &&
    Object.hasOwn(response.data, 'code') &&
    ![200, '200'].includes(response.data.code)
  ) {
    throw new TaskError(`${label}: 接口返回内部失败码`);
  }
  return response;
}

function isDailyDuplicate(endpoint, body) {
  return (
    endpoint === '/daily_signin' &&
    (body?.code === -2 || body?.code === '-2') &&
    body.msg === '重复签到'
  );
}

let requestSeq = 0;

function assertScrobble(response) {
  assertSuccess(response, '播放回执');
  if (
    response.data !== 'scrobble_v1 上报成功' ||
    [response.msg, response.message].some(
      (message) => typeof message === 'string' && /失败|fail|error/i.test(message),
    )
  )
    throw new TaskError('歌曲 PLV/PLD 上报未被接受');
  return response;
}

function createApi({
  baseUrl = process.env.PROJECT_API_URL,
  fetchImpl,
  signal,
  timeoutMs = 15000,
} = {}) {
  const local = !baseUrl && !fetchImpl;
  let base;
  try {
    base = new URL(baseUrl ?? 'http://127.0.0.1:3000');
  } catch {
    throw new TaskError('PROJECT_API_URL 地址格式错误');
  }
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  ) {
    throw new TaskError('PROJECT_API_URL 需要使用无凭据的 HTTP(S) 地址');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 120000) {
    throw new TaskError('请求超时需要在1至120000毫秒之间');
  }
  return async (endpoint, parameters = {}, requestOptions = {}) => {
    if (!/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(endpoint)) {
      throw new TaskError('接口路径需要使用独立参数对象');
    }
    const callerSignal = requestOptions.signal;
    callerSignal?.throwIfAborted();
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    const requestSignal = AbortSignal.any([signal, callerSignal, timeout].filter(Boolean));
    if (local) {
      const body = await require('./ncm/client').callLocal(
        endpoint,
        parameters,
        requestSignal,
        timeoutMs,
      );
      if (isRateLimited(body)) throw new RateLimitError();
      return body;
    }
    const url = new URL(endpoint.slice(1), `${base.href.replace(/\/$/, '')}/`);
    url.searchParams.set('_nocache', `${Date.now()}-${process.pid}-${requestSeq++}`);
    let response;
    try {
      response = await (fetchImpl || globalThis.fetch)(url, {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parameters),
        signal: requestSignal,
      });
      if (!response.ok) {
        if (response.status === 429) throw new RateLimitError();
        if (response.status === 400) {
          let failure;
          try {
            failure = await response.json();
          } catch {
            requestSignal.throwIfAborted();
          }
          if (isRateLimited(failure)) throw new RateLimitError();
          if (requiresVerification(failure)) throw new TaskError(endpoint + ': code=-460');
          if (requiresLogin(failure)) throw new SessionError();
          if (isDailyDuplicate(endpoint, failure)) return assertSuccess(failure, endpoint, [-2]);
        }
        throw new TaskError(`${endpoint}: HTTP ${response.status}`);
      }
      const body = await response.json();
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw new TaskError(`${endpoint}: 响应格式错误`);
      }
      if (isRateLimited(body)) throw new RateLimitError();
      return body;
    } catch (error) {
      if (error instanceof TaskError) throw error;
      if (requestSignal.aborted) {
        throw new TaskError(
          `${endpoint}: ${signal?.aborted || callerSignal?.aborted ? '已取消' : '请求超时'}`,
        );
      }
      throw new TaskError(`${endpoint}: 请求或响应解析失败`);
    }
  };
}

function loadAccounts(file = path.join(ROOT_DIR, 'accounts.js')) {
  let configured;
  try {
    configured = file.endsWith('.json')
      ? readJson(file)?.accounts
      : require(path.resolve(file)).accounts;
  } catch {
    throw new TaskError('账号配置加载失败，请检查本地账号文件');
  }
  if (!Array.isArray(configured)) throw new TaskError('账号配置需要导出 accounts 数组');
  return configured;
}

function parseUserId(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function verifyAccounts({ accounts, api, accountIds }) {
  if (!Array.isArray(accounts)) throw new TaskError('账号配置需要 accounts 数组');
  const verified = {};
  const userIds = new Set();
  for (const id of accountIds) {
    const matches = accounts.filter((account) => account?.id === id);
    const account = matches[0];
    const userId = parseUserId(account?.userId);
    if (matches.length !== 1 || userId === null) {
      throw new TaskError(`${id}: 需要唯一账号和有效 userId`);
    }
    if (typeof account.cookie !== 'string' || !account.cookie.trim()) {
      throw new TaskError(`${id}: 需要有效的本地登录配置`);
    }
    if (userIds.has(userId)) throw new TaskError('各账号需要使用不同 userId');
    userIds.add(userId);
    const response = assertSuccess(
      await api('/user/account', { cookie: account.cookie }),
      `${id} 身份核验`,
    );
    const profile = response.profile || response.data?.profile;
    const accountId = response.account?.id ?? response.data?.account?.id;
    if (
      parseUserId(profile?.userId) !== userId ||
      (accountId != null && parseUserId(accountId) !== userId)
    ) {
      throw new TaskError(`${id}: 服务端身份与配置 userId 不一致`);
    }
    verified[id] = { ...account, userId, nickname: profile.nickname || id };
  }
  return verified;
}

async function runCli(run, { lockName, stateDir = cliStateDir() } = {}) {
  const controller = new AbortController();
  let signalExit;
  let child;
  const cancel = (signal) => {
    signalExit = signal === 'SIGINT' ? 130 : 143;
    controller.abort();
    if (child && child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  const onInterrupt = () => cancel('SIGINT');
  const onTerminate = () => cancel('SIGTERM');
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  try {
    if (lockName && process.argv.includes('--lock-held')) {
      const lockFile = path.join(stateDir, 'runtime', `${lockName}.lock`);
      let inherited = false;
      try {
        const expected = fs.statSync(lockFile);
        for (const descriptor of fs.readdirSync('/proc/self/fd')) {
          if (!/^\d+$/.test(descriptor)) continue;
          try {
            const actual = fs.fstatSync(Number(descriptor));
            if (actual.dev !== expected.dev || actual.ino !== expected.ino) continue;
            const info = fs.readFileSync(`/proc/self/fdinfo/${descriptor}`, 'utf8');
            if (/^lock:\s+.*\bFLOCK\s+ADVISORY\s+WRITE\b/m.test(info)) inherited = true;
          } catch (error) {
            if (!['EBADF', 'ENOENT'].includes(error.code)) throw error;
          }
        }
      } catch {
        inherited = false;
      }
      if (!inherited) throw new TaskError('内部锁交接参数需要实际继承的总控文件锁');
    }
    if (lockName && !process.argv.includes('--lock-held')) {
      const lockDir = path.join(stateDir, 'runtime');
      fs.mkdirSync(lockDir, { recursive: true });
      child = spawn(
        'flock',
        [
          '--no-fork',
          '--nonblock',
          '--conflict-exit-code',
          '75',
          path.join(lockDir, `${lockName}.lock`),
          process.execPath,
          ...process.argv.slice(1),
          '--lock-held',
        ],
        { stdio: 'inherit' },
      );
      process.exitCode = await new Promise((resolve, reject) => {
        child.once('error', () => reject(new TaskError('任务锁启动失败，需要 flock')));
        child.once('close', (code) => resolve(signalExit ?? code ?? 1));
      });
      if (process.exitCode === 75) console.error('总控已在运行，本次退出');
    } else {
      const outcome = await run({ signal: controller.signal });
      console.log(JSON.stringify(outcome));
      process.exitCode = signalExit ?? EXIT_CODES[outcome.status] ?? 1;
    }
  } catch (error) {
    console.error(
      error instanceof TaskError ? error.message : '任务执行失败，请检查配置和状态文件',
    );
    process.exitCode = signalExit ?? 1;
  } finally {
    process.removeListener('SIGINT', onInterrupt);
    process.removeListener('SIGTERM', onTerminate);
  }
}

module.exports = {
  ROOT_DIR,
  CLI_STATE_DIR,
  cliStateDir,
  EXIT_CODES,
  TaskError,
  StateError,
  RateLimitError,
  VerificationError,
  SessionError,
  requiresVerification,
  requiresLogin,
  isRateLimited,
  isDailyDuplicate,
  getCnDate,
  readText,
  readJson,
  writeText,
  writeJson,
  result,
  assertSuccess,
  assertScrobble,
  createApi,
  loadAccounts,
  parseUserId,
  verifyAccounts,
  runCli,
};
