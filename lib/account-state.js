'use strict';

const path = require('node:path');
const runtime = require('./task-runtime');

function ledgerDirectory(stateDir, account) {
  const owner = runtime.parseUserId(account?.userId);
  if (!owner) throw new runtime.TaskError('账号身份无效');
  const legacy = runtime.readJson(path.join(stateDir, 'daily-state.json'));
  if (legacy && runtime.parseUserId(legacy.accountIds?.account3) === owner) return stateDir;
  return path.join(stateDir, 'profiles', String(owner));
}

module.exports = { ledgerDirectory };
