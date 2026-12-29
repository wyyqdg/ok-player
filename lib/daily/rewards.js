'use strict';

const runtime = require('../task-runtime');
const { taskList, integer, object, taskName, combined } = require('./state');
const ONE_TIME_TASKS = new Set(['设置播放器样式', '设置音效', '设置双人关系', '完善个人资料']);
const AD_LIMIT = 10;

function musicianRewards({ request, reconcileClaims, settleClaim, claim, pollSettlement }) {
  let musicianBalanceBefore;
  return pollSettlement(async () => {
    const before = await request('/musician/cloudbean');
    const cloudBean = integer(before.data?.cloudBean, '云豆余额');
    reconcileClaims(cloudBean);
    if (musicianBalanceBefore === undefined) musicianBalanceBefore = cloudBean;
    const lists = [
      { source: 'cycle', tasks: taskList(await request('/musician/tasks'), true) },
      { source: 'stages', tasks: taskList(await request('/musician/tasks/new'), true) },
    ];
    const items = [];
    for (const { source, tasks } of lists) {
      for (const task of tasks) {
        const label = taskName(task);
        const received = task.hasSendWorth === true || task.hasSendWorth === 1;
        const stages = source === 'cycle' ? [task] : task.userStageTargetList;
        if (!Array.isArray(stages) || stages.some((stage) => !object(stage))) {
          items.push({
            label,
            status: received ? 'completed' : 'pending',
            reason: received ? '平台已明确标记奖励发放' : '缺少明确的奖励阶段，待客户端核验',
          });
          continue;
        }
        let ready = false;
        for (const stage of stages) {
          const stageReceived = received || stage.hasSendWorth === true || stage.hasSendWorth === 1;
          const eligible =
            source === 'cycle'
              ? [20, '20'].includes(stage.status)
              : [100, '100'].includes(stage.status) && Boolean(stage.rewardType);
          if (!eligible && !stageReceived) continue;
          ready = true;
          const suppliedPeriod = stage.period ?? task.period;
          const period =
            suppliedPeriod === 'DAY'
              ? 1
              : suppliedPeriod === 'ONCE'
                ? 0
                : suppliedPeriod === undefined && source === 'cycle'
                  ? 1
                  : suppliedPeriod;
          if (stageReceived) {
            if ([0, 1, '0', '1'].includes(period) && stage.userMissionId !== undefined) {
              settleClaim(
                'musician',
                integer(stage.userMissionId, '音乐人奖励userMissionId', 1),
                Number(period),
              );
            }
            items.push({ label, status: 'completed', reason: '平台已明确标记奖励发放' });
            continue;
          }
          const id = integer(stage.userMissionId, '音乐人奖励userMissionId', 1);
          if (![0, 1, '0', '1'].includes(period)) {
            items.push({ label, status: 'pending', id, reason: '奖励周期需要平台确认' });
            continue;
          }
          items.push(
            await claim(
              'musician',
              id,
              Number(period),
              label,
              '/musician/cloudbean/obtain',
              {
                id,
                period: Number(period),
              },
              cloudBean,
            ),
          );
        }
        if (!ready)
          items.push({
            label,
            status: received ? 'completed' : 'pending',
            reason: received ? '平台已明确标记奖励发放' : '任务完成或奖励状态待平台明确确认',
          });
      }
    }
    const after = await request('/musician/cloudbean');
    const outcome = combined(items, '音乐人任务和可领取奖励已核验，领取回执与余额分别记录');
    outcome.details.balanceBefore = musicianBalanceBefore;
    outcome.details.balanceAfter = integer(after.data?.cloudBean, '云豆余额');
    return outcome;
  });
}

async function advertisements({ request, readOnly, settlement, wait, checkDay, signal }) {
  const response = await request('/yunbei/task/list/v1');
  let times = integer(response.data?.times, '今日广告完成次数');
  const singleAmount = integer(response.data?.singleAmount, '单次广告云贝');
  if (singleAmount === 0) throw new runtime.TaskError('单次广告云贝必须大于零');
  const initialTimes = times;
  const before = await request('/yunbei/info');
  const balanceBefore = integer(before.userPoint?.balance, '云贝余额');
  const attempts = [];
  if (!readOnly) {
    const remaining = Math.max(0, AD_LIMIT - times);
    for (let index = 0; index < remaining; index += 1) {
      if (index > 0) {
        const interval = 5000 + Math.floor(Math.random() * 7001);
        await wait(interval, signal);
      }
      checkDay();
      try {
        const receipt = await request('/yunbei/task/finish/v1', { yunbeiAmount: singleAmount });
        attempts.push({ status: 'accepted', code: Number(receipt.code) });
      } catch (error) {
        attempts.push({
          status: 'failed',
          reason: error instanceof runtime.TaskError ? error.message : '广告领取请求失败',
        });
        break;
      }
    }
    const confirmed = await request('/yunbei/task/list/v1');
    times = integer(confirmed.data?.times, '领取后广告完成次数');
  }
  const after = await request('/yunbei/info');
  let balanceAfter = integer(after.userPoint?.balance, '云贝余额');
  const confirmedCount = Math.max(0, times - initialTimes);
  const expectedGain = confirmedCount * singleAmount;
  let balancePolls = 0;
  if (!readOnly && settlement.attempts > 0 && expectedGain > 0)
    while (balancePolls < settlement.attempts && balanceAfter - balanceBefore < expectedGain) {
      await wait(settlement.intervalMs, signal);
      checkDay();
      balancePolls += 1;
      const settled = await request('/yunbei/info');
      balanceAfter = integer(settled.userPoint?.balance, '云贝余额');
    }
  const balanceConfirmed = balanceAfter - balanceBefore >= expectedGain;
  const status = attempts.some((attempt) => attempt.status === 'failed')
    ? 'failed'
    : times >= AD_LIMIT
      ? expectedGain > 0 && settlement.attempts > 0 && !balanceConfirmed
        ? 'pending'
        : 'completed'
      : 'pending';
  return runtime.result(
    status,
    status === 'completed'
      ? '平台确认广告任务今日次数已达上限'
      : times >= AD_LIMIT && !balanceConfirmed
        ? '平台已确认广告次数，云贝余额仍在结算'
        : attempts.some((attempt) => attempt.status === 'failed')
          ? '广告领取接口失败，停止后续领取'
          : readOnly
            ? '检查模式仅读取广告任务状态'
            : '广告请求已执行，等待平台计数结算',
    {
      times,
      initialTimes,
      target: AD_LIMIT,
      singleAmount,
      attempts,
      confirmedCount,
      balanceBefore,
      balanceAfter,
      expectedGain,
      balanceConfirmed,
      balancePolls,
    },
  );
}

async function yunbeiRewards({ request, claim, settleClaim }) {
  const tasks = taskList(await request('/yunbei/tasks'));
  const items = [];
  for (const task of tasks) {
    const label = taskName(task);
    if (task.completed !== undefined && typeof task.completed !== 'boolean')
      throw new runtime.TaskError('云贝任务完成标志格式错误');
    const oneTime = task.period === 0 || task.period === '0' || ONE_TIME_TASKS.has(label);
    if (task.hasSendWorth === true || task.hasSendWorth === 1) {
      if (task.userTaskId !== undefined)
        settleClaim('yunbei', integer(task.userTaskId, '云贝奖励userTaskId', 1), oneTime ? 0 : 1);
      items.push({ label, status: 'completed', reason: '平台已明确标记奖励发放' });
      continue;
    }
    if (task.completed === true && oneTime) {
      items.push({ label, status: 'completed', reason: '一次性任务已完成，保留既有领取状态' });
      continue;
    }
    if (task.completed !== true || !task.userTaskId) {
      items.push({ label, status: 'pending', reason: '等待真实客户端完成任务' });
      continue;
    }
    const id = integer(task.userTaskId, '云贝奖励userTaskId', 1);
    if (task.status === 100 || task.status === '100') {
      items.push({
        label,
        status: 'pending',
        id,
        reason: '任务已完成，奖励发放状态待平台明确确认',
      });
      continue;
    }
    items.push(await claim('yunbei', id, 1, label, '/yunbei/task/finish', { userTaskId: id }));
  }
  return combined(items, '云贝任务与奖励发放状态已逐项核验');
}

module.exports = { musicianRewards, advertisements, yunbeiRewards };
