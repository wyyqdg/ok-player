'use strict';

const runtime = require('../task-runtime');
const { taskList, integer, combined } = require('./state');
const { musicianTasks, yunbeiTask, resolveSent } = require('./tasks');
const AD_LIMIT = 10;

function unclaimedItem(task, source, settleClaim) {
  const { label, reason, id, period, state } = task;
  if (state === 'sent' && period !== null && id != null)
    settleClaim(source, integer(id, '奖励任务ID', 1), period);
  return { label, reason, status: state === 'pending' ? 'pending' : 'completed' };
}

function musicianRewards({ request, reconcileClaims, settleClaim, claim, pollSettlement }) {
  let musicianBalanceBefore;
  return pollSettlement('musician', async () => {
    const before = await request('/musician/cloudbean');
    const cloudBean = integer(before.data?.cloudBean, '云豆余额');
    reconcileClaims(cloudBean);
    if (musicianBalanceBefore === undefined) musicianBalanceBefore = cloudBean;
    const lists = [
      { source: 'cycle', tasks: taskList(await request('/musician/tasks'), true) },
      { source: 'stages', tasks: taskList(await request('/musician/tasks/new'), true) },
    ];
    const items = [];
    const tasks = lists.flatMap((list) =>
      list.tasks.flatMap((entry) => musicianTasks(entry, list.source)),
    );
    for (const task of tasks.map(resolveSent(tasks))) {
      if (task.state !== 'ready') {
        items.push(unclaimedItem(task, 'musician', settleClaim));
        continue;
      }
      const { id, period, label } = task;
      items.push(
        await claim(
          'musician',
          id,
          period,
          label,
          '/musician/cloudbean/obtain',
          { id, period },
          cloudBean,
        ),
      );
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
  const tasks = taskList(await request('/yunbei/tasks')).map(yunbeiTask);
  const items = [];
  for (const task of tasks.map(resolveSent(tasks))) {
    if (task.state !== 'ready') {
      items.push(unclaimedItem(task, 'yunbei', settleClaim));
      continue;
    }
    const { id, label, period, depositCode } = task;
    const parameters = { userTaskId: id };
    if (depositCode != null) parameters.depositCode = depositCode;
    items.push(await claim('yunbei', id, period, label, '/yunbei/task/finish', parameters));
  }
  return combined(items, '云贝任务与奖励发放状态已逐项核验');
}

module.exports = { musicianRewards, advertisements, yunbeiRewards };
