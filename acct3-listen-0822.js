'use strict';

const runtime = require('./lib/task-runtime');
const path = require('node:path');
const { runA3 } = require('./lib/a3-playback');
const { checkPlayback, verifyPlaybackAccounts } = require('./lib/playback-checks');

module.exports = { checkPlayback };

if (require.main === module) {
  const stateDir = process.env.PROJECT_STATE_DIR || path.join(runtime.ROOT_DIR, '.monkeycode');
  const args = process.argv.slice(2).filter((arg) => arg !== '--lock-held');
  runtime.runCli(
    async ({ signal }) => {
      if (args.length > 1 || args.some((arg) => arg !== '--check'))
        throw new runtime.TaskError('参数格式错误，请使用 node acct3-listen-0822.js [--check]');
      const api = runtime.createApi({ signal, timeoutMs: 15000 });
      const accounts = await verifyPlaybackAccounts({
        accounts: runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE),
        api,
        accountIds: ['account3'],
        signal,
      });
      const options = { api, accounts, signal, stateDir, log: console.log };
      return args.includes('--check')
        ? checkPlayback('private-fm', options)
        : runA3('private-fm', options);
    },
    { lockName: args.includes('--check') ? undefined : 'acct3-listen-0822', stateDir },
  );
}
