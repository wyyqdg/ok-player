'use strict';

const { PROFILES } = require('../daily/state');
const { PanelError } = require('./errors');

const SLOTS = ['account3', 'account1', 'account2'];
const DEFAULT_ACCOUNT = SLOTS[0];
const DEFAULT_PAIR = SLOTS.slice(1);
const switchable = new Set(['solo', 'together', 'queue']);
const playbackProfiles = new Set(['full', ...switchable]);
const profiles = new Set([...Object.keys(PROFILES), ...switchable]);

function requireSlot(id) {
  if (typeof id !== 'string' || !/^account[1-9]\d{0,8}$/.test(id))
    throw new PanelError(400, '账号位置无效');
  return id;
}

function selection(profile, accountId, pair) {
  requireSlot(accountId);
  if (!profiles.has(profile)) throw new PanelError(400, '任务范围无效');
  if (profile === 'full' && pair === undefined) pair = DEFAULT_PAIR;
  if (pair === undefined) pair = [];
  if (
    !Array.isArray(pair) ||
    pair.length !== (profile === 'full' || profile === 'together' ? 2 : 0)
  )
    throw new PanelError(400, '请按任务范围选择一起听房主和成员');
  pair.forEach(requireSlot);
  if (profile === 'together' && pair[0] !== accountId)
    throw new PanelError(400, '单独一起听时执行账号须为房主');
  const ids = profile === 'together' ? pair : [...pair, accountId];
  if (new Set(ids).size !== ids.length) throw new PanelError(400, '各角色必须选择不同账号');
  return { accountId, pair: [...pair] };
}

function participants({ accountId, pair }) {
  return [...new Set([accountId, ...pair])];
}

function resolveRoles(entries, { accountId, pair, profile }) {
  const roles = {};
  if (pair.length) [roles.account1, roles.account2] = pair;
  if (profile !== 'together') roles.account3 = accountId;
  const missing = Object.values(roles).filter((id) => !entries.some((entry) => entry.id === id));
  if (missing.length)
    throw new PanelError(
      422,
      '请先绑定 ' + missing.map((id) => id.replace('account', 'A')).join('、'),
    );
  return Object.entries(roles).map(([role, id]) => ({
    ...entries.find((entry) => entry.id === id),
    id: role,
    slot: id,
  }));
}

module.exports = {
  SLOTS,
  DEFAULT_ACCOUNT,
  DEFAULT_PAIR,
  profiles,
  switchable,
  playbackProfiles,
  requireSlot,
  selection,
  participants,
  resolveRoles,
};
