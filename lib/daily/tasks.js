'use strict';

const runtime = require('../task-runtime');
const { integer, object, taskName, rewardPeriod } = require('./state');

const ONE_TIME_TASKS = new Set(['设置播放器样式', '设置音效', '设置双人关系', '完善个人资料']);
const sent = (task) => [true, 1, '1'].includes(task.hasSendWorth);
const statusIs = (task, code) => task.status === code || task.status === String(code);

function progressValue(value) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)))
    return null;
  const number = Number(value);
  return number >= 0 && number <= Number.MAX_SAFE_INTEGER ? number : null;
}

function yunbeiProgress(task) {
  const points = task.taskPointDetail;
  if (!Array.isArray(points) || points.length !== 1) return null;
  const current = progressValue(points[0]?.progressRate);
  const target = progressValue(points[0]?.sumTarget);
  if (current === null || !target) return null;
  return { current, target, reached: current >= target };
}

function pendingReason(task, source = 'yunbei') {
  if (/发[^。]{0,15}笔记|图文笔记|图片笔记/.test(taskName(task) + ' ' + task.description))
    return '请在网易云音乐 App 按要求发布笔记，分享接口不支持图片';
  if (source === 'musician')
    return statusIs(task, 10) ? '任务进行中，尚未达到领取条件' : '尚未开始，请在 App 查看活动要求';
  const progress = yunbeiProgress(task);
  if (progress) return '平台进度 ' + progress.current + ' / ' + progress.target + '，尚未标记完成';
  return '平台尚未标记完成，请在 App 查看任务要求';
}

function musicianTasks(task, source) {
  const label = taskName(task);
  const stages = source === 'stages' ? task.userStageTargetList : undefined;
  if (stages != null && (!Array.isArray(stages) || stages.some((stage) => !object(stage))))
    throw new runtime.TaskError('音乐人奖励阶段格式错误');
  const nested = Boolean(stages?.length);
  const rows = (nested ? stages : [task]).map((stage, index) => {
    const stageName = taskName(stage);
    const title = nested
      ? label +
        ' · ' +
        (stageName !== '未命名任务' && stageName !== label ? stageName : '阶段 ' + (index + 1))
      : label;
    const period = rewardPeriod(stage.period === undefined ? task.period : stage.period);
    const id = stage.userMissionId;
    const entry = { label: title, id, period };
    const unissued = [false, 0, '0'].includes(stage.hasSendWorth);
    if (!nested && statusIs(task, 100) && unissued)
      return {
        ...entry,
        state: 'pending',
        reason: '任务已领取与未发放标记冲突，未重复领取',
      };
    if (sent(stage)) return { ...entry, state: 'sent', reason: '平台已明确标记奖励发放' };
    if (!nested && statusIs(task, 100))
      return { ...entry, state: 'sent', reason: '平台标记为已领取，不代表本次新增云豆' };
    const rewardType = stage.rewardType;
    const hasReward =
      (typeof rewardType === 'string' && rewardType.trim() !== '' && rewardType !== '0') ||
      (Number.isSafeInteger(rewardType) && rewardType > 0);
    if (nested && (statusIs(task, 100) || sent(task))) {
      if ([false, 0, '0'].includes(task.hasSendWorth))
        return {
          ...entry,
          state: 'pending',
          reason: '主任务领取状态与发放标记冲突，未重复领取',
        };
      if (statusIs(stage, 20) || (unissued && hasReward))
        return {
          ...entry,
          state: 'pending',
          reason: '主任务已领取，但子阶段显示未发放，请在音乐人中心核对',
        };
      return {
        ...entry,
        state: 'covered',
        reason: '主任务已领取，未单独确认子阶段发放，不重复领取',
      };
    }
    const progress = nested && stage.status == null ? task : stage;
    if (statusIs(progress, 0) || statusIs(progress, 10))
      return {
        ...entry,
        state: 'client',
        reason: pendingReason(
          { taskName: title, description: task.description, status: progress.status },
          'musician',
        ),
      };
    if (nested && statusIs(stage, 100))
      return {
        ...entry,
        state: 'pending',
        reason: '阶段已完成，但没有明确的可领取状态，未提交领取，请在音乐人中心核对',
      };
    const ready = nested
      ? hasReward && statusIs(stage, 20)
      : statusIs(task, 20) && stages === undefined;
    if (!ready)
      return {
        ...entry,
        state: 'pending',
        reason: '平台未提供明确的可领取状态或阶段奖励，未提交领取',
      };
    if (period === null || id == null)
      return {
        label: title,
        state: 'pending',
        reason: period === null ? '奖励周期缺失或不支持，未提交领取' : '缺少任务标识，未提交领取',
      };
    return { ...entry, state: 'ready', id: integer(id, '音乐人奖励userMissionId', 1), unissued };
  });
  if (nested && statusIs(task, 20) && rows.every((row) => row.state === 'client'))
    rows.unshift({
      label,
      state: 'pending',
      reason: '主任务显示可领取，但没有达标子阶段，未提交领取',
    });
  return rows;
}

function yunbeiTask(task) {
  const label = taskName(task);
  if (task.completed !== undefined && typeof task.completed !== 'boolean')
    throw new runtime.TaskError('云贝任务完成标志格式错误');
  const period =
    ONE_TIME_TASKS.has(label) || ONE_TIME_TASKS.has(task.description)
      ? 0
      : rewardPeriod(task.period, 1);
  const entry = { label, id: task.userTaskId, period };
  const progress = yunbeiProgress(task);
  const points = task.taskPointDetail;
  const pointDone = Array.isArray(points) && points.length === 1 ? points[0]?.completed : undefined;
  if (
    pointDone !== undefined &&
    (typeof pointDone !== 'boolean' ||
      (task.completed !== undefined && pointDone !== task.completed) ||
      (progress && progress.reached !== pointDone))
  )
    return { ...entry, state: 'pending', reason: '云贝任务与进度明细不一致，未提交领取' };
  if ((task.completed === false || pointDone === false) && sent(task))
    return { ...entry, state: 'pending', reason: '云贝任务未完成与已发放标记冲突，未重复领取' };
  if (sent(task)) return { ...entry, state: 'sent', reason: '平台已明确标记奖励发放' };
  if (progress && task.completed !== undefined && progress.reached !== task.completed)
    return {
      ...entry,
      state: 'pending',
      reason:
        '平台进度 ' + progress.current + ' / ' + progress.target + ' 与完成标记不一致，未提交领取',
    };
  if (task.completed !== true) {
    if (statusIs(task, 20) || statusIs(task, 100))
      return { ...entry, state: 'pending', reason: '云贝任务缺少一致的完成标记，未提交领取' };
    if (task.completed === false || pointDone === false || progress?.reached === false)
      return { ...entry, state: 'client', reason: pendingReason(task) };
    return { ...entry, state: 'pending', reason: '平台未提供云贝任务完成状态，未提交领取' };
  }
  if (period === null) return { label, state: 'pending', reason: '奖励周期需要平台确认' };
  if (period === 0) return { label, state: 'done', reason: '一次性任务已完成，保留既有领取状态' };
  if (statusIs(task, 100))
    return { ...entry, state: 'pending', reason: '任务已完成，奖励发放状态待平台明确确认' };
  if (!task.userTaskId)
    return { label, state: 'pending', reason: '任务已完成，缺少领取标识，未提交领取' };
  const id = integer(task.userTaskId, '云贝奖励userTaskId', 1);
  const depositCode = task.depositCode;
  if (
    depositCode != null &&
    !(
      (typeof depositCode === 'string' && /^\d{1,32}$/.test(depositCode)) ||
      (Number.isSafeInteger(depositCode) && depositCode >= 0)
    )
  )
    return { ...entry, state: 'pending', reason: '云贝领取参数待平台确认' };
  return { label, state: 'ready', id, period, depositCode };
}

function resolveSent(tasks) {
  const key = (task) => Number(task.id) + ':' + task.period;
  const blocked = new Map();
  for (const task of tasks) {
    if (task.id == null || task.period == null || task.state === 'ready') continue;
    if (task.state === 'sent' || !blocked.has(key(task))) blocked.set(key(task), task.state);
  }
  return (task) => {
    if (task.state !== 'ready') return task;
    const existing = blocked.get(key(task));
    if (!existing) return task;
    if (existing === 'sent')
      return { ...task, state: 'sent', reason: '相同奖励已标记发放，不重复领取' };
    return { ...task, state: 'pending', reason: '相同奖励的领取状态不一致，未重复领取' };
  };
}

module.exports = { musicianTasks, yunbeiTask, pendingReason, resolveSent };
