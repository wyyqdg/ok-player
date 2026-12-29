'use strict';

const runtime = require('../task-runtime');
const { integer, taskList, combined, rewardPeriod } = require('./state');
const SIGNIN_ITEMS = [
  ['daily', '每日签到', '/daily_signin', { type: 1 }],
  ['vip', 'VIP签到', '/vip/sign', {}],
  ['yunbei', '云贝签到', '/yunbei/sign', {}],
  ['growth', '一键成长值', '/vip/growthpoint/getall', {}],
  ['musician', '音乐人签到', '/musician/sign', {}],
];

async function signIn({
  lastSignin,
  date,
  previous,
  state,
  checkDay,
  readOnly,
  signal,
  call,
  a3,
  claim,
  persist,
  signinFile,
}) {
  const items = [];
  const useDateMarker = lastSignin === date && !previous;
  for (const [key, label, endpoint, parameters] of SIGNIN_ITEMS) {
    checkDay();
    const cached = state.signinItems[key];
    if (cached && ['completed', 'skipped'].includes(cached.status)) {
      items.push({ ...cached, label, source: 'accepted-result' });
      continue;
    }
    if (useDateMarker && !cached) {
      items.push({ label, status: 'completed', source: 'legacy-signin-date' });
      continue;
    }
    if (readOnly) {
      items.push({ label, status: 'pending', source: 'awaiting-signin' });
      continue;
    }
    let item;
    try {
      const response = await call(endpoint, { ...parameters, cookie: a3.cookie });
      const code = integer(response?.code, '签到返回码', -2);
      if (code === -2 && response.msg === '重复签到') {
        runtime.assertSuccess(response, label, [-2]);
        item = { label, status: 'completed', code, reason: '平台确认重复签到' };
      } else {
        runtime.assertSuccess(response, label);
        if (key === 'vip') {
          if (response.signed !== true) throw new runtime.TaskError('VIP签到未明确成功');
          runtime.assertSuccess(response.taskSign, 'VIP打卡子结果');
          runtime.assertSuccess(response.checkinDetail, 'VIP签到详情子结果');
        }
        item = { label, status: 'completed', code };
      }
      if (key === 'musician' && state.profile !== 'signin') {
        const tasks = taskList(await call('/musician/tasks', { cookie: a3.cookie }), true);
        const signTask = tasks.find((task) =>
          String(task.description || task.taskTitle || '').includes('签到'),
        );
        if (signTask) {
          const missionId = integer(signTask.userMissionId, '音乐人签到任务ID', 1);
          const period = rewardPeriod(signTask.period, 1);
          const sent = signTask.hasSendWorth === true || signTask.hasSendWorth === 1;
          if (sent) {
            item = { label, status: 'completed', code, id: missionId, source: 'mission-sent' };
          } else if (period === null) {
            item.rewardStatus = 'pending';
            item.rewardReason = '奖励周期需要平台确认';
          } else {
            const reward = await claim(
              'musician',
              missionId,
              period,
              label,
              '/musician/cloudbean/obtain',
              { id: missionId, period },
            );
            item = {
              label,
              status: reward.status === 'failed' ? 'failed' : 'completed',
              code,
              id: missionId,
              accessCode: code,
              rewardStatus: reward.status,
              rewardReason: reward.reason || (reward.status === 'failed' ? '签到奖励领取失败' : ''),
            };
          }
        }
      }
    } catch (error) {
      if (error instanceof runtime.StateError) throw error;
      if (signal.aborted) throw error;
      item = {
        label,
        status: 'failed',
        reason: error instanceof runtime.TaskError ? error.message : '签到请求失败',
      };
    }
    state.signinItems[key] = item;
    persist();
    items.push(item);
  }
  const outcome = combined(items, 'A3 签到结果已逐项核验');
  if (outcome.status === 'completed' && !readOnly) {
    checkDay();
    runtime.writeText(signinFile, `${date}\n`);
  }
  return outcome;
}

module.exports = { signIn };
