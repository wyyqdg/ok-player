'use strict';

const runtime = require('../task-runtime');
const { integer, object, taskName, rewardPeriod } = require('./state');

const ONE_TIME_TASKS = new Set(['设置播放器样式', '设置音效', '设置双人关系', '完善个人资料']);
const sent = (task) => [true, 1, '1'].includes(task.hasSendWorth);
const statusIs = (task, code) => task.status === code || task.status === String(code);

function pendingReason(task) {
  if (/发[^。]{0,15}笔记|图文笔记|图片笔记/.test(taskName(task) + ' ' + task.description))
    return '请在网易云音乐 App 按要求发布笔记，分享接口不支持图片';
  if (statusIs(task, 0)) return '尚未开始，请在客户端查看要求';
  if (statusIs(task, 10)) return '任务进行中，等待平台确认';
  return '等待客户端完成任务或平台明确奖励状态';
}

function musicianTasks(task, source) {
  const label = taskName(task);
  const stages = source === 'stages' ? task.userStageTargetList : undefined;
  if (stages != null && (!Array.isArray(stages) || stages.some((stage) => !object(stage))))
    throw new runtime.TaskError('音乐人奖励阶段格式错误');
  const nested = Boolean(stages?.length);
  return (nested ? stages : [task]).map((stage, index) => {
    const stageName = taskName(stage);
    const title = nested
      ? label +
        ' · ' +
        (stageName !== '未命名任务' && stageName !== label ? stageName : '阶段 ' + (index + 1))
      : label;
    const period = rewardPeriod(
      nested ? (stage.period ?? task.period) : task.period,
      source === 'cycle' ? 1 : null,
    );
    const id = stage.userMissionId;
    if (sent(task) || sent(stage) || (!nested && statusIs(task, 100)))
      return { label: title, state: 'sent', id, period, reason: '平台已明确标记奖励发放' };
    if (nested && statusIs(task, 100))
      return { label: title, state: 'pending', reason: '主任务已领取，子阶段发放状态待核验' };
    const unissued = [false, 0, '0'].includes(stage.hasSendWorth);
    if (nested && statusIs(stage, 100) && !unissued)
      return {
        label: title,
        state: 'pending',
        reason: '阶段已完成，未确认奖励是否发放，请在音乐人中心核对',
      };
    const rewardType = stage.rewardType;
    const hasReward =
      (typeof rewardType === 'string' && rewardType.trim() !== '' && rewardType !== '0') ||
      (Number.isSafeInteger(rewardType) && rewardType > 0);
    const ready = nested
      ? hasReward && (statusIs(stage, 20) || (statusIs(stage, 100) && unissued))
      : statusIs(task, 20) && stages === undefined;
    if (!ready)
      return {
        label: title,
        state: 'pending',
        reason: pendingReason({
          taskName: title,
          description: task.description,
          status: stage.status,
        }),
      };
    if (period === null || id == null)
      return { label: title, state: 'pending', reason: '任务标识或奖励周期需要平台确认' };
    return { label: title, state: 'ready', id: integer(id, '音乐人奖励userMissionId', 1), period };
  });
}

function yunbeiTask(task) {
  const label = taskName(task);
  if (task.completed !== undefined && typeof task.completed !== 'boolean')
    throw new runtime.TaskError('云贝任务完成标志格式错误');
  const period =
    ONE_TIME_TASKS.has(label) || ONE_TIME_TASKS.has(task.description)
      ? 0
      : rewardPeriod(task.period, 1);
  if (sent(task))
    return { label, state: 'sent', id: task.userTaskId, period, reason: '平台已明确标记奖励发放' };
  if (period === null) return { label, state: 'pending', reason: '奖励周期需要平台确认' };
  if (task.completed === true && period === 0)
    return { label, state: 'done', reason: '一次性任务已完成，保留既有领取状态' };
  if (task.completed !== true || !task.userTaskId)
    return { label, state: 'pending', reason: pendingReason(task) };
  if (statusIs(task, 100))
    return { label, state: 'pending', reason: '任务已完成，奖励发放状态待平台明确确认' };
  const id = integer(task.userTaskId, '云贝奖励userTaskId', 1);
  const depositCode = task.depositCode;
  if (
    depositCode != null &&
    !(
      (typeof depositCode === 'string' && /^\d{1,32}$/.test(depositCode)) ||
      (Number.isSafeInteger(depositCode) && depositCode >= 0)
    )
  )
    return { label, state: 'pending', reason: '云贝领取参数待平台确认' };
  return { label, state: 'ready', id, period, depositCode };
}

function resolveSent(tasks) {
  const key = (task) => Number(task.id) + ':' + task.period;
  const sentKeys = new Set(
    tasks
      .filter((task) => task.state === 'sent' && task.id != null && task.period !== null)
      .map(key),
  );
  return (task) =>
    task.state === 'ready' && sentKeys.has(key(task))
      ? { ...task, state: 'sent', reason: '相同奖励已标记发放，不重复领取' }
      : task;
}

module.exports = { musicianTasks, yunbeiTask, pendingReason, resolveSent };
