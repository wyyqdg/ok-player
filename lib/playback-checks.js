'use strict';

const fs = require('node:fs');
const path = require('node:path');
const runtime = require('./task-runtime');
const { registeredPlayback } = require('./playback-lease');

const MODES = ['together', 'private-fm', 'random'];
const ENTRIES = ['listen-loop.js', 'playback-ctl.js', 'acct3-listen-0822.js', 'a3-random-play.js'];
const CLIENT = '请使用网易云官方客户端或具有可靠真实媒体完成信号的客户端实际听歌。';

class PlaybackError extends runtime.TaskError {}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function positiveId(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) {
    throw new PlaybackError('账号、成员或历史记录的 UID/歌曲 ID 格式错误');
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new PlaybackError('账号、成员或历史记录的 UID/歌曲 ID 格式错误');
  }
  return id;
}

function checkCancelled(signal) {
  if (signal?.aborted) throw new PlaybackError('只读状态核验已取消');
}

async function observe(api, endpoint, parameters, signal) {
  checkCancelled(signal);
  let onAbort;
  try {
    const request = Promise.resolve().then(() => {
      checkCancelled(signal);
      return api(endpoint, parameters);
    });
    const response = signal
      ? await Promise.race([
          request,
          new Promise((resolve, reject) => {
            onAbort = () => reject(new PlaybackError('只读状态核验已取消'));
            signal.addEventListener('abort', onAbort, { once: true });
            if (signal.aborted) onAbort();
          }),
        ])
      : await request;
    checkCancelled(signal);
    if (!isObject(response) || ![200, '200'].includes(response.code)) {
      throw new PlaybackError(`${endpoint} 缺少明确的成功响应`);
    }
    runtime.assertSuccess(response, endpoint);
    if (
      response.data === false ||
      (Object.hasOwn(response, 'success') && response.success !== true) ||
      (isObject(response.data) &&
        Object.hasOwn(response.data, 'success') &&
        response.data.success !== true) ||
      (isObject(response.data) &&
        Object.hasOwn(response.data, 'code') &&
        ![200, '200'].includes(response.data.code))
    ) {
      throw new PlaybackError(`${endpoint} 返回了失败标志`);
    }
    return response;
  } catch (error) {
    checkCancelled(signal);
    if (error instanceof PlaybackError) throw error;
    throw new PlaybackError(`${endpoint} 读取失败，请检查官方状态接口`);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

async function verifyPlaybackAccounts({ accounts, api, accountIds, signal }) {
  return runtime.verifyAccounts({
    accounts,
    accountIds,
    api: async (endpoint, parameters) => {
      const response = await observe(api, endpoint, parameters, signal);
      const profile = response.profile || response.data?.profile;
      if (!isObject(profile)) throw new PlaybackError('账号身份响应缺少有效资料');
      positiveId(profile.userId);
      return response;
    },
  });
}

function existingProcesses(signal, leaseDir) {
  const found = [];
  try {
    for (const item of fs.readdirSync('/proc')) {
      checkCancelled(signal);
      if (!/^\d+$/.test(item) || Number(item) === process.pid) continue;
      let fd;
      try {
        if (!['node', 'nodejs'].includes(path.basename(fs.readlinkSync(`/proc/${item}/exe`))))
          continue;
        fd = fs.openSync(`/proc/${item}/cmdline`, 'r');
        const argumentsPrefix = [];
        const byte = Buffer.alloc(1);
        // Read only executable and entry; later arguments may contain credentials.
        for (let index = 0; index < 2; index++) {
          const bytes = [];
          for (let length = 0; length < 4096; length++) {
            if (fs.readSync(fd, byte, 0, 1, null) === 0 || byte[0] === 0) break;
            bytes.push(byte[0]);
          }
          argumentsPrefix.push(Buffer.from(bytes).toString('utf8'));
        }
        const entry = path.basename(argumentsPrefix[1]);
        if (
          ENTRIES.includes(entry) &&
          !(
            ['playback-ctl.js', 'listen-loop.js'].includes(entry) &&
            registeredPlayback(Number(item), leaseDir)
          )
        )
          found.push({ pid: Number(item), entry });
      } catch (error) {
        if (
          ['EACCES', 'EPERM'].includes(error.code) &&
          typeof process.getuid === 'function' &&
          fs.statSync(`/proc/${item}`).uid !== process.getuid()
        )
          continue;
        if (!['ENOENT', 'ESRCH'].includes(error.code)) {
          throw new PlaybackError('进程预检读取失败，请核对遗留进程 PID');
        }
      } finally {
        if (fd !== undefined) fs.closeSync(fd);
      }
    }
  } catch (error) {
    if (error instanceof PlaybackError) throw error;
    throw new PlaybackError('进程预检不可用，请核对遗留进程 PID');
  }
  return found.sort((left, right) => left.pid - right.pid);
}

function memberLists(data) {
  const lists = [];
  for (const source of [data, data.roomInfo]) {
    if (!isObject(source)) continue;
    for (const key of ['roomUsers', 'userList']) {
      if (!Object.hasOwn(source, key)) continue;
      if (!Array.isArray(source[key])) throw new PlaybackError('房间成员列表格式错误');
      lists.push(
        source[key].map((member) => {
          if (!isObject(member)) throw new PlaybackError('房间成员格式错误');
          return positiveId(member.userId);
        }),
      );
    }
  }
  return lists;
}

function inspectMembers(lists, expected) {
  if (lists.length === 0) return { status: 'members-unconfirmed', membersVerified: false };
  for (const members of lists) {
    if (members.some((uid) => !expected.includes(uid))) {
      return { status: 'unexpected-members', members, membersVerified: false };
    }
    if (new Set(members).size !== members.length) {
      return { status: 'duplicate-members', members, membersVerified: false };
    }
    if (members.length !== expected.length) {
      return { status: 'missing-members', members, membersVerified: false };
    }
  }
  return { status: 'confirmed', members: expected, membersVerified: true };
}

function roomId(value) {
  if (typeof value === 'number') return String(positiveId(value));
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value) || value === '0') {
    throw new PlaybackError('房间标识格式错误');
  }
  return value;
}

function roomState(data) {
  if (!isObject(data)) throw new PlaybackError('房间状态响应格式错误');
  if (data.status !== undefined && (typeof data.status !== 'string' || !data.status.trim())) {
    throw new PlaybackError('房间状态字段格式错误');
  }
  if (data.status === 'EXPIRED') return 'expired';
  if (['INVALID', 'CLOSED', 'NOT_IN_ROOM', 'NONE'].includes(data.status)) return 'unavailable';
  return null;
}

async function checkTogether(api, accounts, signal, details) {
  details.budget = { limit: 300, unit: 'songs', source: 'legacy-limit-only' };
  details.fullPlaybackVerified = false;
  details.room = { status: 'unconfirmed', membersVerified: false };
  const snapshots = [];
  const lists = [];
  for (const id of ['account1', 'account2']) {
    const response = await observe(
      api,
      '/listentogether/status',
      { cookie: accounts[id].cookie },
      signal,
    );
    const state = roomState(response.data);
    if (state) snapshots.push({ state });
    else if (response.data.roomInfo === null) snapshots.push({ state: 'absent' });
    else if (isObject(response.data.roomInfo)) {
      snapshots.push({ id: roomId(response.data.roomInfo.roomId) });
      lists.push(...memberLists(response.data));
    } else if (typeof response.data.status === 'string') snapshots.push({ state: 'unconfirmed' });
    else throw new PlaybackError('一起听状态缺少房间信息');
  }
  const unavailable = snapshots.find((snapshot) => snapshot.state);
  if (unavailable) {
    details.room = { status: unavailable.state, membersVerified: false };
    return runtime.result('pending', `一起听房间缺失、过期或状态待确认。${CLIENT}`, details);
  }
  if (snapshots[0].id !== snapshots[1].id) {
    details.room = { status: 'different-rooms', membersVerified: false };
    return runtime.result(
      'pending',
      `房主和成员当前处于不同房间，请在官方客户端核对成员。${CLIENT}`,
      details,
    );
  }
  const expected = [accounts.account1.userId, accounts.account2.userId];
  if (lists.length) {
    const members = inspectMembers(lists, expected);
    if (!members.membersVerified) {
      details.room = members;
      return runtime.result(
        'pending',
        `一起听成员异常或尚未齐全，请核对所选搭档。${CLIENT}`,
        details,
      );
    }
  }
  for (const id of ['account1', 'account2']) {
    const response = await observe(
      api,
      '/listentogether/room/check',
      {
        roomId: snapshots[0].id,
        cookie: accounts[id].cookie,
      },
      signal,
    );
    const state = roomState(response.data);
    if (typeof response.data.status !== 'string')
      throw new PlaybackError('房间核验缺少明确的状态字段');
    if (state || !['NORMAL', 'ACTIVE', 'VALID', 'IN_ROOM'].includes(response.data.status)) {
      details.room = { status: state || 'unconfirmed', membersVerified: false };
      return runtime.result(
        'pending',
        `一起听房间过期、无效或有效性待官方客户端确认。${CLIENT}`,
        details,
      );
    }
    if (response.data.roomInfo !== undefined) {
      if (!isObject(response.data.roomInfo)) throw new PlaybackError('房间核验信息格式错误');
      if (
        response.data.roomInfo.roomId !== undefined &&
        roomId(response.data.roomInfo.roomId) !== snapshots[0].id
      ) {
        details.room = { status: 'different-rooms', membersVerified: false };
        return runtime.result(
          'pending',
          `一起听房间核验结果已变化，请在官方客户端重新检查。${CLIENT}`,
          details,
        );
      }
    }
    lists.push(...memberLists(response.data));
  }
  details.room = inspectMembers(lists, expected);
  const message = details.room.membersVerified
    ? '一起听房间及成员已核验，完整听歌进度待真实客户端确认；300首仅作为单轮预算约束。'
    : '一起听成员异常或缺少可核验的成员信息，请核对所选搭档。';
  return runtime.result('pending', `${message}${CLIENT}`, details);
}

function progressNumber(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(\.\d+)?$/.test(value))) {
    throw new PlaybackError('私人FM任务进度格式错误');
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > Number.MAX_SAFE_INTEGER) {
    throw new PlaybackError('私人FM任务进度格式错误');
  }
  return number;
}

async function checkPrivateFm(api, account, signal, details) {
  const response = await observe(api, '/yunbei/tasks', { cookie: account.cookie }, signal);
  if (!Array.isArray(response.data) || response.data.some((task) => !isObject(task))) {
    throw new PlaybackError('云贝任务列表格式错误');
  }
  const tasks = response.data.filter(
    (task) =>
      [618, '618'].includes(task.actionType) ||
      (task.actionType === undefined && task.taskName === '听音乐30分钟'),
  );
  if (tasks.length === 0) {
    details.progress = { taskFound: false, requiredSeconds: 1800 };
    return runtime.result('pending', `服务端缺少私人FM的1800秒任务进度。${CLIENT}`, details);
  }
  if (tasks.length !== 1) throw new PlaybackError('私人FM任务重复，无法确定官方进度');
  const task = tasks[0];
  if (
    !Array.isArray(task.taskPointDetail) ||
    task.taskPointDetail.length !== 1 ||
    !isObject(task.taskPointDetail[0])
  ) {
    throw new PlaybackError('私人FM任务缺少明确的进度明细');
  }
  const point = task.taskPointDetail[0];
  for (const source of [task, point]) {
    if (source.completed !== undefined && typeof source.completed !== 'boolean') {
      throw new PlaybackError('私人FM任务完成标志格式错误');
    }
  }
  const seconds = progressNumber(point.progressRate);
  const serverTarget = progressNumber(point.sumTarget);
  if (serverTarget === 0) throw new PlaybackError('私人FM任务目标需要为正数');
  const completed =
    seconds >= 1800 &&
    serverTarget >= 1800 &&
    seconds >= serverTarget &&
    task.completed !== false &&
    point.completed !== false;
  details.progress = { taskFound: true, seconds, serverTarget, requiredSeconds: 1800, completed };
  return runtime.result(
    completed ? 'completed' : 'pending',
    completed
      ? '所选账号私人FM服务端任务进度已明确完成。'
      : `私人FM服务端任务尚未明确完成1800秒目标。${CLIENT}`,
    details,
  );
}

function readLedger(stateDir, name, fallback) {
  const missing = Symbol('missing');
  try {
    const data = runtime.readJson(path.join(stateDir, name), missing);
    return data === missing ? { missing: true, data: fallback } : { missing: false, data };
  } catch {
    throw new PlaybackError(`${name} 损坏或读取失败，请保留原文件并检查`);
  }
}

function legacyDate(value) {
  if (typeof value !== 'string') throw new PlaybackError('遗留每日账本日期格式错误');
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const slash = value.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  const fields = iso || slash;
  if (!fields) throw new PlaybackError('遗留每日账本日期格式错误');
  const normalized = `${fields[1]}-${fields[2].padStart(2, '0')}-${fields[3].padStart(2, '0')}`;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== normalized) {
    throw new PlaybackError('遗留每日账本日期无效');
  }
  return normalized;
}

function dailyBudget(daily, now) {
  let date;
  try {
    const instant = now();
    if (!(instant instanceof Date) || !Number.isFinite(instant.getTime())) throw new Error();
    date = runtime.getCnDate(instant);
  } catch {
    throw new PlaybackError('北京时间观察时刻无效');
  }
  const count = daily.date === date ? daily.count : 0;
  return {
    date,
    legacyDate: daily.date,
    legacyCount: daily.count,
    count,
    limit: 200,
    remaining: Math.max(0, 200 - count),
    exhausted: count >= 200,
    source: 'legacy-unverified',
  };
}

async function checkRandom(api, account, stateDir, now, signal, details) {
  if (typeof stateDir !== 'string' || !stateDir.trim()) throw new PlaybackError('状态目录格式错误');
  const saved = readLedger(stateDir, 'a3-daily-count.json', { date: null, count: 0 });
  if (!isObject(saved.data) || !Number.isSafeInteger(saved.data.count) || saved.data.count < 0) {
    throw new PlaybackError('遗留每日账本 count 必须为非负整数');
  }
  const daily = {
    date: saved.missing ? null : legacyDate(saved.data.date),
    count: saved.data.count,
  };
  const played = readLedger(stateDir, 'a3-played-songs.json', []);
  if (!Array.isArray(played.data)) throw new PlaybackError('遗留歌曲账本需要为歌曲ID数组');
  const ids = new Set(played.data.map(positiveId));
  details.ledgers = {
    dailyMissing: saved.missing,
    songsMissing: played.missing,
    entries: played.data.length,
    uniqueSongs: ids.size,
  };
  details.budget = dailyBudget(daily, now);
  details.fullPlaybackVerified = false;
  let response;
  try {
    response = await observe(
      api,
      '/user/record',
      { uid: account.userId, type: 1, cookie: account.cookie },
      signal,
    );
  } finally {
    details.budget = dailyBudget(daily, now);
  }
  if (!Array.isArray(response.weekData)) throw new PlaybackError('官方最近一周历史记录格式错误');
  const observedIds = new Set(
    response.weekData.map((item) => {
      if (!isObject(item)) throw new PlaybackError('官方历史记录条目格式错误');
      return positiveId(item.song?.id ?? item.resourceId);
    }),
  );
  details.history = {
    entries: response.weekData.length,
    uniqueSongs: observedIds.size,
    legacyMatches: [...observedIds].filter((id) => ids.has(id)).length,
  };
  return runtime.result(
    'pending',
    details.budget.exhausted
      ? `北京时间今日遗留预算已达200首上限，请待下一日并在官方客户端核对真实收听进度；遗留计数仅供预算约束。${CLIENT}`
      : `随机模式的官方历史与遗留账本已只读核验，完整听歌完成信号待真实客户端确认；遗留计数仅供预算约束。${CLIENT}`,
    details,
  );
}

// Callers supply verified accounts and an API transport bound to signal and timeout.
async function checkPlayback(
  mode,
  {
    api,
    accounts,
    account,
    stateDir = runtime.cliStateDir(),
    leaseDir = stateDir,
    now = () => new Date(),
    signal,
  } = {},
) {
  const details = {};
  try {
    if (!MODES.includes(mode)) throw new PlaybackError('播放核验模式无效');
    details.mode = mode;
    checkCancelled(signal);
    if (account !== undefined) {
      if (
        mode === 'together' ||
        !isObject(account) ||
        typeof account.id !== 'string' ||
        !/^account[1-9]\d{0,8}$/.test(account.id)
      )
        throw new PlaybackError('播放账号位置无效');
      accounts = { [account.id]: account };
    }
    if (typeof api !== 'function' || !isObject(accounts) || typeof now !== 'function') {
      throw new PlaybackError('需要注入 API、已核验账号 map 和观察时钟');
    }
    const accountIds = mode === 'together' ? ['account1', 'account2'] : [account?.id ?? 'account3'];
    const selected = {};
    details.accounts = {};
    for (const id of accountIds) {
      const account = accounts[id];
      if (!isObject(account) || typeof account.cookie !== 'string' || !account.cookie.trim()) {
        throw new PlaybackError(`${id} 缺少已核验的本地身份配置`);
      }
      selected[id] = { userId: positiveId(account.userId), cookie: account.cookie };
      details.accounts[id] = selected[id].userId;
    }
    if (new Set(Object.values(details.accounts)).size !== accountIds.length) {
      throw new PlaybackError('一起听房主和成员需要不同的真实 UID');
    }
    const processes = existingProcesses(signal, leaseDir).filter(({ entry }) =>
      mode === 'together' ? entry === 'listen-loop.js' : entry !== 'listen-loop.js',
    );
    if (processes.length) {
      details.existingProcesses = processes;
      return runtime.result(
        'pending',
        `发现同名疑似遗留或并发进程 PID=${processes.map(({ pid }) => pid).join(',')}；请核对后按 PID 停止这些进程，再进行状态核验。${CLIENT}`,
        details,
      );
    }
    if (mode === 'together') return await checkTogether(api, selected, signal, details);
    const solo = selected[accountIds[0]];
    if (mode === 'private-fm') return await checkPrivateFm(api, solo, signal, details);
    return await checkRandom(api, solo, stateDir, now, signal, details);
  } catch (error) {
    return runtime.result(
      'failed',
      signal?.aborted
        ? '只读状态核验已取消'
        : error instanceof PlaybackError
          ? error.message
          : '只读状态核验失败，请检查本地配置和官方状态接口',
      details,
    );
  }
}

module.exports = { checkPlayback, verifyPlaybackAccounts };
