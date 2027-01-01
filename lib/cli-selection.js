'use strict';

const path = require('node:path');
const runtime = require('./task-runtime');
const { PROFILES, savedState, snapshotStatus } = require('./daily/state');
const { ledgerDirectory, roomDirectory } = require('./account-state');
const { verifyPlaybackAccounts } = require('./playback-checks');

const DAILY_HELP =
  'node daily-ctl.js --accounts=accountN[,accountM] --profile=basic|signin|musician|cloudbean|yunbei|growth|rewards|full [--check|--run|--status]；默认只读，full 需要单个主账号、--pair=accountN,accountM 和 --artist=歌手ID；退出码0=完成，2=待完成，1=失败，75=总控占用';
const TOGETHER_HELP =
  'node listen-loop.js --host=accountN --member=accountM --artist=歌手ID [--check|--run]；默认只读，两个账号必须不同';

function slotList(value) {
  const ids = value.split(',');
  if (
    !ids.length ||
    ids.some((id) => !/^account[1-9]\d{0,8}$/.test(id)) ||
    new Set(ids).size !== ids.length
  )
    throw new runtime.TaskError('请选择不重复的有效账号位置');
  return ids;
}

function parseArguments(args, type) {
  if (!Array.isArray(args)) throw new runtime.TaskError('参数格式错误');
  if (args.length === 1 && args[0] === '--help') return { help: true, readOnly: true };
  const parsed = { readOnly: true };
  const seen = new Set();
  for (const argument of args) {
    if (typeof argument !== 'string') throw new runtime.TaskError('参数格式错误');
    const separator = argument.indexOf('=');
    const key = separator < 0 ? argument : argument.slice(0, separator);
    const value = separator < 0 ? null : argument.slice(separator + 1);
    if (seen.has(key)) throw new runtime.TaskError('参数不能重复');
    seen.add(key);
    if (['--check', '--run', '--status'].includes(key) && value === null) {
      if (parsed.mode) throw new runtime.TaskError('--check、--run 与 --status 不能同时使用');
      if (type === 'together' && key === '--status') throw new runtime.TaskError(TOGETHER_HELP);
      parsed.mode = key.slice(2);
      parsed.readOnly = key !== '--run';
    } else if (type === 'daily' && key === '--accounts' && value !== null)
      parsed.accountIds = slotList(value);
    else if (type === 'daily' && key === '--pair' && value !== null) parsed.pair = slotList(value);
    else if (type === 'daily' && key === '--profile' && Object.hasOwn(PROFILES, value))
      parsed.profile = value;
    else if (key === '--artist' && value !== null && runtime.parseUserId(value))
      parsed.target = { artistId: runtime.parseUserId(value) };
    else if (type === 'together' && ['--host', '--member'].includes(key) && value !== null) {
      const ids = slotList(value);
      if (ids.length !== 1) throw new runtime.TaskError(TOGETHER_HELP);
      parsed[key.slice(2)] = ids[0];
    } else throw new runtime.TaskError(type === 'daily' ? DAILY_HELP : TOGETHER_HELP);
  }
  parsed.mode ??= 'check';
  if (type === 'together') {
    if (!parsed.host || !parsed.member || parsed.host === parsed.member || !parsed.target)
      throw new runtime.TaskError(TOGETHER_HELP);
    parsed.pair = [parsed.host, parsed.member];
  } else {
    if (!parsed.accountIds?.length || (!parsed.profile && parsed.mode !== 'status'))
      throw new runtime.TaskError(DAILY_HELP);
    if (parsed.profile === 'full') {
      if (
        parsed.accountIds.length !== 1 ||
        parsed.pair?.length !== 2 ||
        parsed.pair.includes(parsed.accountIds[0]) ||
        (parsed.mode !== 'status' && !parsed.target)
      )
        throw new runtime.TaskError('full 需要一个主账号、两个不同的一起听账号和目标歌手');
    } else if (parsed.pair || parsed.target)
      throw new runtime.TaskError('只有 full 范围可以指定 --pair 或 --artist');
    parsed.pair ??= [];
  }
  return parsed;
}

function localAccount(entries, id) {
  if (!Array.isArray(entries)) throw new runtime.TaskError('账号配置需要 accounts 数组');
  const matches = entries.filter((entry) => entry?.id === id);
  if (matches.length !== 1 || !runtime.parseUserId(matches[0]?.userId))
    throw new runtime.TaskError(id + ': 需要唯一账号和有效身份');
  return matches[0];
}

function rolesFor(entries, primary, pair) {
  const roles = pair.map((id, index) => ({
    ...localAccount(entries, id),
    id: 'account' + (index + 1),
    slot: id,
  }));
  if (primary) roles.push({ ...localAccount(entries, primary), id: 'account3', slot: primary });
  return roles;
}

function statusFor(accountId, account, stateDir) {
  const directory = ledgerDirectory(stateDir, account);
  const state = savedState(runtime.readJson(path.join(directory, 'daily-state.json')));
  if (
    state &&
    runtime.parseUserId(state.accountIds?.account3) !== runtime.parseUserId(account.userId)
  )
    throw new runtime.TaskError('总控记录归属与所选账号不符');
  const historical = Boolean(state && state.date !== runtime.getCnDate());
  return runtime.result(
    historical ? 'pending' : state ? snapshotStatus(state) : 'pending',
    state ? '最近一次总控记录' : '尚无总控记录',
    {
      accountId,
      ...(state
        ? {
            date: state.date,
            historical,
            finished: Boolean(state.finished),
            updatedAt: state.updatedAt,
            stages: state.stages,
          }
        : {}),
    },
  );
}

function batchResult(results, readOnly) {
  if (results.length === 1) return results[0].outcome;
  const statuses = results.map((entry) => entry.outcome.status);
  const status = statuses.includes('failed')
    ? 'failed'
    : statuses.includes('pending')
      ? 'pending'
      : 'completed';
  return runtime.result(status, readOnly ? '所选账号只读核验结束' : '所选账号执行结束', {
    accounts: results,
  });
}

async function runDailySelected(
  selection,
  { stateDir, signal, run = require('./daily').runDaily } = {},
) {
  if (selection.help) return runtime.result('completed', DAILY_HELP);
  const entries = runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE);
  const ids = [...selection.accountIds, ...selection.pair];
  const selected = ids.map((id) => localAccount(entries, id));
  if (new Set(selected.map((entry) => runtime.parseUserId(entry.userId))).size !== selected.length)
    throw new runtime.TaskError('各位置必须使用不同的账号身份');
  if (selection.mode === 'status')
    return batchResult(
      selection.accountIds.map((accountId) => ({
        accountId,
        outcome: statusFor(accountId, localAccount(entries, accountId), stateDir),
      })),
      true,
    );
  const api = runtime.createApi({ signal, timeoutMs: 15000 });
  await verifyPlaybackAccounts({ accounts: entries, accountIds: ids, api, signal });
  const results = [];
  for (const accountId of selection.accountIds) {
    signal?.throwIfAborted();
    const account = localAccount(entries, accountId);
    const directory = ledgerDirectory(stateDir, account);
    const options = {
      stateDir: directory,
      leaseDir: stateDir,
      signal,
      api,
      accounts: rolesFor(entries, accountId, selection.pair),
      readOnly: selection.readOnly,
      profile: selection.profile,
      target: selection.target,
      observeAds: true,
      settle: {
        attempts: Number(process.env.DAILY_SETTLE_ATTEMPTS ?? 6),
        intervalMs: Number(process.env.DAILY_SETTLE_INTERVAL_MS ?? 25000),
      },
    };
    if (!selection.readOnly)
      options.playback = (mode, playbackOptions = {}) =>
        require('./playback-launcher').launchPlayback(mode, {
          stateDir,
          accountsFile: process.env.PROJECT_ACCOUNTS_FILE,
          signal: playbackOptions.signal ?? signal,
          slots: mode === 'together' ? selection.pair : [accountId],
          ...(mode === 'together' ? { target: selection.target } : {}),
          ledgerDir:
            mode === 'together'
              ? roomDirectory(
                  stateDir,
                  selection.pair.map((id) => localAccount(entries, id)),
                )
              : directory,
        });
    const outcome = await run(options);
    results.push({ accountId, outcome });
    if (outcome.status === 'failed') break;
  }
  if (!selection.readOnly && selection.profile === 'full' && !signal?.aborted)
    require('./daily/playback').scheduleAutoStop(
      Number(process.env.DAILY_STOP_AFTER_MINUTES || 0),
      stateDir,
      console.log,
      [...selection.accountIds, ...selection.pair],
    );
  return batchResult(results, selection.readOnly);
}

async function runTogetherSelected(selection, { stateDir, signal } = {}) {
  if (selection.help) return runtime.result('completed', TOGETHER_HELP);
  const api = runtime.createApi({ signal, timeoutMs: 15000 });
  const entries = runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE);
  const verified = await verifyPlaybackAccounts({
    accounts: entries,
    accountIds: selection.pair,
    api,
    signal,
  });
  const roles = rolesFor(entries, null, selection.pair);
  const accounts = Object.fromEntries(roles.map((entry) => [entry.id, entry]));
  const options = {
    api,
    accounts,
    signal,
    leaseDir: stateDir,
    stateDir: roomDirectory(
      stateDir,
      selection.pair.map((id) => verified[id]),
    ),
    log: console.log,
    target: selection.target,
  };
  if (selection.readOnly) return require('./playback-checks').checkPlayback('together', options);
  const release = require('./playback-lease').acquirePlayback(stateDir, Object.values(verified));
  try {
    return await require('./together-playback').runTogether(options);
  } finally {
    release();
  }
}

module.exports = {
  DAILY_HELP,
  TOGETHER_HELP,
  parseDailyArgs: (args) => parseArguments(args, 'daily'),
  parseTogetherArgs: (args) => parseArguments(args, 'together'),
  runDailySelected,
  runTogetherSelected,
};
