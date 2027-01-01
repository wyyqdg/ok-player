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

function roomDirectory(stateDir, accounts) {
  const owners = accounts.map((account) => runtime.parseUserId(account?.userId));
  if (owners.length !== 2 || owners.some((owner) => !owner) || owners[0] === owners[1])
    throw new runtime.TaskError('一起听账号身份无效或重复');
  const legacy = runtime.readJson(path.join(stateDir, 'listen-status.json'));
  if (
    Array.isArray(legacy?.members) &&
    legacy.members.length === 2 &&
    legacy.members.every((owner, index) => runtime.parseUserId(owner) === owners[index])
  )
    return stateDir;
  return path.join(stateDir, 'rooms', owners.join('-'));
}

module.exports = { ledgerDirectory, roomDirectory };
