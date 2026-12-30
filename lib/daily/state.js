'use strict';

const runtime = require('../task-runtime');

const ACCOUNT_IDS = ['account1', 'account2', 'account3'];
const STAGE_IDS = [
  'signin',
  'musician-rewards',
  'advertisements',
  'yunbei-rewards',
  'together',
  'private-fm',
  'random',
];
const PROFILES = {
  signin: ['signin'],
  basic: ['signin'],
  musician: ['signin', 'musician-rewards'],
  rewards: ['signin', 'musician-rewards', 'yunbei-rewards'],
  full: STAGE_IDS,
};

function accountIdsFor(profile = 'full') {
  if (typeof profile !== 'string' || !Object.hasOwn(PROFILES, profile))
    throw new runtime.TaskError('总控执行范围无效');
  return profile === 'full' ? ACCOUNT_IDS : ['account3'];
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function integer(value, label, minimum = 0) {
  const valid = typeof value === 'number' || (typeof value === 'string' && /^-?\d+$/.test(value));
  if (!valid || !Number.isSafeInteger(Number(value)) || Number(value) < minimum) {
    throw new runtime.TaskError(`${label}格式错误`);
  }
  return Number(value);
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function rewardPeriod(value, fallback = null) {
  if (value === undefined) return fallback;
  if ([1, '1', 'DAY'].includes(value)) return 1;
  if ([0, '0', 'ONCE'].includes(value)) return 0;
  return null;
}

function taskName(task) {
  const value =
    task.taskName ||
    task.taskTitle ||
    task.missionName ||
    task.title ||
    task.name ||
    task.description ||
    '未命名任务';
  return typeof value === 'string' ? value.replace(/[\r\n]/g, ' ').slice(0, 120) : '未命名任务';
}

function taskList(response, nested = false) {
  runtime.assertSuccess(response, '任务列表');
  const data = response.data;
  const list = nested && !Array.isArray(data) ? (data?.list ?? data?.tasks) : data;
  if (!Array.isArray(list) || list.some((task) => !object(task)))
    throw new runtime.TaskError('任务列表格式错误');
  return list;
}

function savedState(value) {
  if (value === null) return null;
  if (
    !object(value) ||
    value.version !== 1 ||
    !validDate(value.date) ||
    !object(value.accountIds) ||
    !object(value.signinItems) ||
    !object(value.claims) ||
    !object(value.stages)
  ) {
    throw new runtime.TaskError('总控状态格式错误，请保留原文件并检查');
  }
  for (const flag of ['finished', 'interrupted']) {
    if (Object.hasOwn(value, flag) && typeof value[flag] !== 'boolean')
      throw new runtime.TaskError('总控结束或中断标志格式错误');
  }
  for (const id of accountIdsFor(value.profile)) integer(value.accountIds[id], '已记录账号UID', 1);
  for (const item of Object.values(value.signinItems)) {
    if (!object(item) || !Object.hasOwn(runtime.EXIT_CODES, item.status))
      throw new runtime.TaskError('签到阶段状态格式错误');
  }
  for (const [key, receipt] of Object.entries(value.claims)) {
    if (
      !object(receipt) ||
      !['uncertain', 'accepted', 'settled'].includes(receipt.status) ||
      !['musician', 'yunbei'].includes(receipt.source) ||
      ![0, 1].includes(receipt.period) ||
      !validDate(receipt.requestDate)
    ) {
      throw new runtime.TaskError('奖励回执格式错误');
    }
    const id = integer(receipt.id, '奖励回执ID', 1);
    if (
      key !==
      `${receipt.source}:${receipt.period === 1 ? `${receipt.requestDate}:` : ''}${id}:${receipt.period}`
    ) {
      throw new runtime.TaskError('奖励回执键与内容不一致，请保留原文件并检查');
    }
  }
  for (const stage of Object.values(value.stages)) {
    if (!object(stage) || !Object.hasOwn(runtime.EXIT_CODES, stage.status))
      throw new runtime.TaskError('总控阶段状态格式错误');
  }
  return value;
}

function combined(items, message) {
  const status = items.some((item) => item.status === 'failed')
    ? 'failed'
    : items.some((item) => item.status === 'pending')
      ? 'pending'
      : 'completed';
  return runtime.result(status, message, { items });
}

function snapshotStatus(state) {
  const stages = Object.values(state.stages);
  if (stages.some((stage) => stage.status === 'failed')) return 'failed';
  const selected = PROFILES[state.profile ?? 'full'];
  const required =
    state.stages['private-fm']?.status === 'completed'
      ? [...selected, 'yunbei-rewards-after-fm']
      : selected;
  return state.finished === true &&
    !state.interrupted &&
    required.every((key) => ['completed', 'skipped'].includes(state.stages[key]?.status)) &&
    stages.every((stage) => ['completed', 'skipped'].includes(stage.status))
    ? 'completed'
    : 'pending';
}

module.exports = {
  accountIdsFor,
  PROFILES,
  object,
  integer,
  validDate,
  rewardPeriod,
  taskName,
  taskList,
  savedState,
  combined,
  snapshotStatus,
};
