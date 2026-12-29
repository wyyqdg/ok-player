'use strict';

const runtime = require('../task-runtime');
const { accountIdsFor, PROFILES } = require('../daily/state');
const { scheduleUpdate, nextRun } = require('./store');
const { execute, takeLock } = require('./runner');
const { PanelError, cleanText } = require('./errors');

const reasons = {
  'accepted-result': '已保存当日成功回执，本次未重复提交',
  'legacy-signin-date': '已存在当日签到标记',
  'awaiting-signin': '只读核验不发送签到请求',
  'mission-sent': '奖励已发放',
};
function publicStage(outcome, previous, at) {
  const details = outcome.details ?? {};
  const items = Array.isArray(details.items)
    ? details.items.slice(0, 100).map((item) => ({
        label: cleanText(item.label, 72),
        status: Object.hasOwn(runtime.EXIT_CODES, item.status) ? item.status : 'pending',
        reason: cleanText(item.reason || item.rewardReason || reasons[item.source]),
        ...(Number.isSafeInteger(item.code) ? { code: item.code } : {}),
      }))
    : [];
  const counters = {};
  for (const key of [
    'accounts',
    'settlementPolls',
    'settlementErrors',
    'times',
    'target',
    'confirmedCount',
    'balanceBefore',
    'balanceAfter',
  ]) {
    if (Number.isSafeInteger(details[key])) counters[key] = details[key];
  }
  if (Array.isArray(details.unsettledClaims)) counters.unsettled = details.unsettledClaims.length;
  return {
    status: outcome.status,
    message: cleanText(outcome.message),
    items,
    counters,
    startedAt: previous?.startedAt ?? at,
    endedAt: outcome.status === 'running' ? null : at,
  };
}

function createController({
  store,
  accounts,
  stateDir,
  now,
  run = execute,
  lock = takeLock,
  supportsPlayback = process.platform === 'linux',
}) {
  let active = null;
  let stopping = false;
  let schedulerError = '';
  const busy = () => active !== null;
  const plan = (current = now()) => {
    const schedule = store.schedule();
    return { ...schedule, nextAt: nextRun(schedule, current), error: schedulerError };
  };
  function ensureReady(profile) {
    if (profile === 'full' && !supportsPlayback)
      throw new PanelError(422, '完整总控需要 Linux 服务端；当前可选仅签到或签到与奖励');
    const entries = accounts.get();
    const missing = accountIdsFor(profile).filter(
      (id) => !entries.some((entry) => entry.id === id),
    );
    if (missing.length)
      throw new PanelError(
        422,
        '请先绑定 ' + missing.map((id) => id.replace('account', 'A')).join('、'),
      );
  }
  function configure(input) {
    const updated = scheduleUpdate(store.schedule(), input, now());
    if (updated.enabled) ensureReady(updated.profile);
    store.saveSchedule(updated);
    schedulerError = '';
    return plan();
  }

  async function perform(job) {
    const { record, controller, release } = job;
    const progress = (key, outcome) => {
      record.stages[key] = publicStage(outcome, record.stages[key], now().toISOString());
      store.writeRun(record);
    };
    try {
      if (runtime.getCnDate(now()) !== record.day)
        throw new runtime.TaskError('启动期间已跨日，本次未执行，请核对当日计划');
      if (record.source === 'scheduled') ensureReady(record.profile);
      const result = await run({
        profile: record.profile,
        mode: record.mode,
        stateDir,
        accounts,
        now,
        signal: controller.signal,
        onProgress: progress,
      });
      if (!Object.hasOwn(runtime.EXIT_CODES, result?.status)) throw new Error('invalid outcome');
      record.status = result.status;
      record.message = cleanText(result.message);
    } catch (error) {
      record.status = 'failed';
      record.message =
        error instanceof runtime.TaskError || error instanceof PanelError
          ? cleanText(error.message)
          : '运行失败，请检查账号、数据目录和接口状态';
    } finally {
      if (controller.signal.aborted) {
        record.status = 'cancelled';
        record.message = '总控已停止，保留已完成步骤和领取回执';
      }
      record.endedAt = now().toISOString();
      for (const stage of Object.values(record.stages)) {
        if (stage.status !== 'running') continue;
        stage.status = record.status;
        stage.message = record.message;
        stage.endedAt = record.endedAt;
      }
      try {
        store.writeRun(record);
      } finally {
        active = null;
        release();
      }
    }
  }

  function start({ profile, mode } = {}, scheduledDay) {
    const source = scheduledDay ? 'scheduled' : 'manual';
    if (stopping) throw new PanelError(503, '服务器正在关闭');
    if (busy()) throw new PanelError(409, '已有总控任务正在运行');
    if (
      typeof profile !== 'string' ||
      !Object.hasOwn(PROFILES, profile) ||
      !['run', 'check'].includes(mode)
    )
      throw new PanelError(400, '任务范围或运行模式无效');
    if (source === 'manual') ensureReady(profile);
    const release = lock(stateDir);
    try {
      const current = now();
      const day = runtime.getCnDate(current);
      if (scheduledDay && scheduledDay !== day) {
        release();
        return;
      }
      const id = store.start({
        day,
        source,
        profile,
        mode,
        startedAt: current.toISOString(),
      });
      const job = { release, record: store.detail(id), controller: new AbortController() };
      active = job;
      job.finished = Promise.resolve()
        .then(() => perform(job))
        .catch(() => {
          schedulerError = '运行记录保存失败，请检查数据卷和磁盘空间';
        });
      return { id };
    } catch (error) {
      release();
      throw error;
    }
  }

  function tick() {
    if (stopping || busy()) return;
    try {
      const current = now();
      const schedule = plan(current);
      if (!schedule.nextAt || Date.parse(schedule.nextAt) > current.getTime()) return;
      start({ profile: schedule.profile, mode: 'run' }, runtime.getCnDate(current));
      schedulerError = '';
    } catch (error) {
      schedulerError = error instanceof PanelError ? error.message : '调度暂不可用，请检查数据目录';
    }
  }
  function cancel(id) {
    if (active?.record.id !== id) throw new PanelError(409, '这次运行已经结束');
    active.controller.abort();
  }
  const wait = () => active?.finished ?? Promise.resolve();
  return {
    busy,
    plan,
    configure,
    start,
    tick,
    cancel,
    wait,
    supportsPlayback,
    async close() {
      stopping = true;
      active?.controller.abort();
      await wait();
    },
  };
}

module.exports = { createController, publicStage };
