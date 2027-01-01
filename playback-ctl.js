'use strict';

const fs = require('node:fs');
const path = require('node:path');
const runtime = require('./lib/task-runtime');
const { ledgerDirectory } = require('./lib/account-state');
const { runSolo } = require('./lib/solo-playback');
const leases = require('./lib/playback-lease');
const { checkPlayback, verifyPlaybackAccounts } = require('./lib/playback-checks');

function parseArgs(args) {
  const selection = { readOnly: true };
  const seen = new Set();
  for (const argument of args) {
    const key = argument.split('=')[0];
    if (seen.has(key)) throw new runtime.TaskError('播放参数不能重复');
    seen.add(key);
    if (/^--account=account[1-9]\d{0,8}$/.test(argument))
      selection.accountId = argument.slice('--account='.length);
    else if (/^--mode=(private-fm|random)$/.test(argument))
      selection.mode = argument.slice('--mode='.length);
    else if (argument === '--check' || argument === '--run')
      selection.readOnly = argument === '--check';
    else
      throw new runtime.TaskError(
        '播放参数无效，请指定 --account=accountN --mode=private-fm|random [--check|--run]',
      );
  }
  if (!selection.accountId || !selection.mode || (seen.has('--check') && seen.has('--run')))
    throw new runtime.TaskError('必须指定一个播放账号和模式，--check 与 --run 不能同时使用');
  return selection;
}

async function runSelected(selection, { signal, stateDir }) {
  const api = runtime.createApi({ signal, timeoutMs: 15000 });
  const accounts = await verifyPlaybackAccounts({
    accounts: runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE),
    api,
    accountIds: [selection.accountId],
    signal,
  });
  const account = accounts[selection.accountId];
  const directory = ledgerDirectory(stateDir, account);
  if (selection.mode === 'random') {
    const legacy = runtime.readJson(path.join(stateDir, 'daily-state.json'));
    const legacyOwner = runtime.parseUserId(legacy?.accountIds?.account3);
    if (
      !legacyOwner &&
      ['a3-daily-count.json', 'a3-played-songs.json', 'a3-playback.lock'].some((name) =>
        fs.existsSync(path.join(stateDir, name)),
      )
    )
      throw new runtime.TaskError('旧播放账本缺少可核对的账号归属，请先核对并迁移原账本');
  }
  const options = {
    api,
    account,
    signal,
    stateDir: directory,
    leaseDir: stateDir,
    log: console.log,
  };
  if (selection.readOnly) return checkPlayback(selection.mode, options);
  const release = leases.acquirePlayback(stateDir, [account]);
  try {
    return await runSolo(selection.mode, options);
  } finally {
    release();
  }
}

if (require.main === module) {
  let selection;
  try {
    selection = parseArgs(process.argv.slice(2).filter((argument) => argument !== '--lock-held'));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  if (selection) {
    const stateDir = runtime.cliStateDir();
    runtime.runCli(({ signal }) => runSelected(selection, { signal, stateDir }), {
      lockName: selection.readOnly ? undefined : 'solo-' + selection.accountId,
      stateDir,
    });
  }
}

module.exports = { checkPlayback, parseArgs, runSelected };
