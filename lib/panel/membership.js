'use strict';

const { TaskError, parseUserId } = require('../task-runtime');
const { object } = require('../daily/state');
const { PanelError } = require('./errors');
const { textOf, amount } = require('./task-facts');

function checkOwner(value, userId) {
  if (userId && value?.userId != null && parseUserId(value.userId) !== userId)
    throw new PanelError(422, '会员任务归属与当前账号不符，请重新核验该账号');
}

function firstList(...values) {
  return values.find((value) => Array.isArray(value) && value.length) ?? values.find(Array.isArray);
}

function schemaOf(value) {
  if (object(value)) return value;
  if (typeof value !== 'string' || value.length > 65536) return {};
  try {
    const parsed = JSON.parse(value);
    return object(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function displayFields(...sources) {
  const fields = Object.create(null);
  for (const source of sources) {
    if (!object(source)) continue;
    for (const [key, value] of Object.entries(source)) {
      if (typeof value !== 'string' || !value.trim() || value.trim() === '未命名任务') continue;
      if (!Object.hasOwn(fields, key)) fields[key] = value;
    }
  }
  return fields;
}

function membershipRow(item, userId) {
  const task = object(item.currentInfo) ? { ...item, ...item.currentInfo } : item;
  const metadata = [task.basicMissionDTO, task.missionInfo, task.mission, task.taskInfo].filter(
    object,
  );
  for (const entry of metadata) checkOwner(entry, userId);
  const titles = displayFields(item.currentInfo, item);
  const mission = displayFields(...metadata);
  const schema = displayFields(
    ...metadata.map((entry) => schemaOf(entry.schemaContent)),
    schemaOf(task.schemaContent),
  );
  const stages = Array.isArray(task.stageProgressDTOS) ? task.stageProgressDTOS : [];
  for (const candidate of stages) checkOwner(candidate, userId);
  const stage =
    stages.find((entry) => entry?.isCurrentStage === true) ??
    (stages.length === 1 ? stages[0] : null);
  const label = textOf(
    titles.taskName,
    titles.missionName,
    titles.taskTitle,
    schema.taskTitle,
    schema.missionTitle,
    schema.title,
    mission.taskTitle,
    mission.missionTitle,
    mission.title,
    mission.name,
    mission.missionName,
    mission.taskName,
    titles.name,
    titles.title,
    titles.displayName,
    titles.missionTitle,
    titles.description,
    titles.desc,
    stage?.stageDescription,
  );
  if (!label || label === '未命名任务') return null;

  const current = amount(task.currentProgress, task.progress);
  const target = amount(task.targetProgress, task.targetWorth, task.target);
  const count = amount(task.totalCompleteNum);
  const rate = amount(task.progressRate, stage?.progressRate);
  const measured = current !== null && target > 0;
  const markedDone = [100, '100'].includes(task.missionStatus);
  const explicit = task.completed === true || markedDone;
  const conflict =
    (task.completed === false && markedDone) || (explicit && measured && current < target);
  const done =
    !conflict &&
    (explicit ||
      (task.completed == null && task.missionStatus == null && measured && current >= target));
  let progress = textOf(task.taskProgressText, task.progressText);
  if (measured) progress = '进度 ' + current + ' / ' + target;
  else if (!progress && rate !== null && rate <= 100) progress = '进度 ' + rate + '%';
  else if (!progress && count !== null) progress = '已完成 ' + count + ' 次';
  else if (!progress && current !== null) progress = '当前进度 ' + current;
  const description = textOf(
    done ? schema.finishedTaskSubTitle : schema.unfinishTaskSubTitle,
    stage?.stageDescription,
    task.description,
    task.desc,
  );
  const growth = amount(task.growthPoint, task.rewardType === 'growth' ? task.rewardValue : null);
  const reward =
    growth > 0
      ? '奖励 ' + growth + ' 成长值'
      : textOf(stage?.rewardName, titles.rewardName, mission.rewardName, schema.rewardName);
  const needsClaim =
    task.needReceive === true || metadata.some((entry) => entry.needToReceive === true);
  const details = [progress, description, reward];
  if (conflict) details.push('完成标记与任务进度不一致，请在 App 核对');
  if (done && needsClaim) details.push('请在 App 核对领取状态');
  const reason = [...new Set(details.filter((part) => part && part !== label))].join(' · ');
  const requirement = textOf(
    schema.unfinishTaskSubTitle,
    schema.taskDesc,
    titles.taskDesc,
    mission.taskDesc,
    titles.description,
    stage?.stageDescription,
    task.desc,
  );
  const action = conflict
    ? '完成标记与任务进度不一致，请在 App 核对'
    : done
      ? needsClaim
        ? '请在 App 核对领取状态'
        : '任务已完成，不代表奖励已领取'
      : '请在 App 内核对任务要求和完成状态';
  return {
    label,
    progress: progress.replace(/^进度 /, ''),
    requirement,
    hint:
      description && description !== requirement && description !== label
        ? description + ' · ' + action
        : action,
    reward: reward.replace(/^奖励 /, ''),
    state: conflict ? 'pending' : done ? 'done' : 'manual',
    reason: reason || (done ? '任务已完成，不代表奖励已领取' : '平台未提供进度'),
  };
}

function membershipList(list, { status = '', userId } = {}) {
  const rows = [];
  let unknown = 0;
  function visit(items, depth) {
    if (depth > 8) throw new TaskError('会员任务层级格式错误');
    for (const item of items) {
      if (!object(item)) {
        unknown++;
        continue;
      }
      checkOwner(item, userId);
      checkOwner(item.currentInfo, userId);
      const nested = firstList(item.taskItems, item.taskList);
      if (nested?.length) {
        visit(nested, depth + 1);
        continue;
      }
      const row = membershipRow(item, userId);
      const children = firstList(item.children, item.subList);
      if (row) rows.push(row);
      else if (!nested && !children?.length) unknown++;
      if (children?.length) visit(children, depth + 1);
    }
  }
  visit(list, 0);
  const note = unknown ? unknown + ' 项未返回可识别的名称，已合并隐藏，请在 App 核对' : '';
  return { rows, note: [status, note].filter(Boolean).join(' · ') };
}

function listOf(data) {
  if (Array.isArray(data)) return data;
  if (!object(data)) return undefined;
  return firstList(data.userMissionProgressList, data.taskList, data.list, data.tasks);
}

function vipTasks(response, userId) {
  checkOwner(response, userId);
  checkOwner(response.data, userId);
  const list = listOf(response.data);
  if (!list) throw new TaskError('会员任务格式错误');
  return membershipList(list, { userId });
}

function musicianRights(response, userId) {
  checkOwner(response, userId);
  const { data } = response;
  checkOwner(data, userId);
  const list = listOf(data);
  if (data?.isMusician === false) return { rows: [], note: '本次权益查询未检测到音乐人身份' };
  const status =
    data?.hasOpen === true
      ? '音乐人黑胶权益已开通'
      : data?.canOpen === true
        ? '平台显示可开通音乐人黑胶权益'
        : data?.hasOpen === false
          ? '音乐人黑胶权益未开通'
          : '';
  if (object(data?.furtherTask)) return membershipList([data.furtherTask], { status, userId });
  if (list) return membershipList(list, { status, userId });
  if (data?.hasFurtherTask === true) throw new TaskError('音乐人黑胶任务格式错误');
  if (!status && data?.hasFurtherTask !== false && data?.furtherTask !== null)
    throw new TaskError('音乐人黑胶权益格式错误');
  return { rows: [], note: [status, '平台未附进阶任务'].filter(Boolean).join(' · ') };
}

module.exports = { vipTasks, musicianRights };
