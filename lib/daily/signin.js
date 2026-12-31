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

function signinHistory(previous, sameOwner, lastSignin, date) {
  if (previous) return sameOwner && previous.date === date ? previous.signinItems : {};
  if (lastSignin !== date) return {};
  return Object.fromEntries(
    SIGNIN_ITEMS.map(([key, label]) => [
      key,
      { label, status: 'completed', source: 'legacy-signin-date' },
    ]),
  );
}

async function signIn({
  profile,
  lastSignin,
  date,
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
  for (const [key, label, endpoint, parameters] of SIGNIN_ITEMS) {
    if (profile === 'growth' && key !== 'growth') continue;
    if (profile === 'musician' && key !== 'musician') continue;
    if (profile === 'basic' && key === 'musician') continue;
    checkDay();
    const cached = state.signinItems[key];
    if (cached && ['completed', 'skipped'].includes(cached.status)) {
      const legacy = cached.source === 'legacy-signin-date';
      items.push({
        label,
        status: 'skipped',
        source: legacy ? 'legacy-signin-date' : 'accepted-result',
        reason: legacy ? '沿用旧版当日签到标记，未重新提交' : '复用当日成功回执，未重复提交',
      });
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
      if (runtime.isDailyDuplicate(endpoint, response)) {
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
        if (key === 'growth') item.reason = '领取接口返回成功，不代表成长值有增加';
        if (key === 'musician') item.reason = '已访问音乐人中心，云豆发放另行核对';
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
  const summary = [
    ['本次成功', items.filter((item) => item.status === 'completed' && item.code === 200).length],
    ['平台确认重复', items.filter((item) => item.code === -2).length],
    ['复用当日回执', items.filter((item) => item.source === 'accepted-result').length],
    ['沿用当日标记', items.filter((item) => item.source === 'legacy-signin-date').length],
    ['未执行', items.filter((item) => item.status === 'pending').length],
    ['失败', items.filter((item) => item.status === 'failed').length],
  ];
  const outcome = combined(
    items,
    summary
      .filter(([, count]) => count)
      .map(([text, count]) => text + ' ' + count + ' 项')
      .join(' · '),
  );
  const allSigned = SIGNIN_ITEMS.every(([key]) =>
    ['completed', 'skipped'].includes(state.signinItems[key]?.status),
  );
  if (allSigned && !readOnly && lastSignin !== date) {
    checkDay();
    runtime.writeText(signinFile, `${date}\n`);
  }
  return outcome;
}

module.exports = { signIn, signinHistory };
