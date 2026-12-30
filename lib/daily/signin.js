'use strict';

const runtime = require('../task-runtime');
const { integer, combined } = require('./state');
const SIGNIN_ITEMS = [
  ['daily', '每日签到', '/daily_signin', { type: 1 }],
  ['vip', 'VIP签到', '/vip/sign', {}],
  ['yunbei', '云贝签到', '/yunbei/sign', {}],
  ['growth', '一键成长值', '/vip/growthpoint/getall', {}],
  ['musician', '音乐人签到', '/musician/sign', {}],
];

async function signIn({
  profile,
  lastSignin,
  date,
  previous,
  state,
  checkDay,
  readOnly,
  signal,
  call,
  a3,
  persist,
  signinFile,
}) {
  const items = [];
  if (lastSignin === date && !previous) {
    for (const [key, label] of SIGNIN_ITEMS)
      state.signinItems[key] = { label, status: 'completed', source: 'legacy-signin-date' };
  }
  for (const [key, label, endpoint, parameters] of SIGNIN_ITEMS) {
    if (profile === 'musician' && key !== 'musician') continue;
    if (profile === 'basic' && key === 'musician') continue;
    checkDay();
    const cached = state.signinItems[key];
    if (cached && ['completed', 'skipped'].includes(cached.status)) {
      items.push({ ...cached, label, source: cached.source ?? 'accepted-result' });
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
  const outcome = combined(items, '签到结果已逐项核验');
  const allSigned = SIGNIN_ITEMS.every(([key]) =>
    ['completed', 'skipped'].includes(state.signinItems[key]?.status),
  );
  if (allSigned && !readOnly && lastSignin !== date) {
    checkDay();
    runtime.writeText(signinFile, `${date}\n`);
  }
  return outcome;
}

module.exports = { signIn };
