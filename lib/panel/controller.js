'use strict';

const runtime = require('../task-runtime');
const { TaskOwnerError } = require('../daily/state');
const {
  DEFAULT_ACCOUNT,
  profiles,
  playbackProfiles,
  switchable,
  requireSlot,
  selection,
  resolveRoles,
} = require('./selection');
const { scheduleUpdate, nextRun } = require('./store');
const { execute, takeLock } = require('./runner');
const { PanelError, cleanText } = require('./errors');
const { playbackTarget, executionTarget, queueTarget } = require('../playback-target');

const reasons = {
  'accepted-result': '已保存当日成功回执，本次未重复提交',
  'legacy-signin-date': '已存在当日签到标记',
  'awaiting-signin': '只读核验不发送签到请求',
  'mission-sent': '奖励已发放',
};
function publicStage(outcome, previous, at) {
  const details = outcome.details ?? {};
  const rows = Array.isArray(details.items) ? details.items : [];
  const priority = (item) =>
    item.status === 'failed' ? 0 : item.status === 'pending' ? 1 : item.clientTask ? 3 : 2;
  const visible =
    rows.length > 100
      ? rows
          .slice()
          .sort((left, right) => priority(left) - priority(right))
          .slice(0, 100)
      : rows;
  const items = visible.map((item) => ({
    label: cleanText(item.label, 72),
    status: Object.hasOwn(runtime.EXIT_CODES, item.status) ? item.status : 'pending',
    reason: cleanText(item.reason || item.rewardReason || reasons[item.source]),
    ...(item.status === 'skipped' && item.clientTask === true ? { clientTask: true } : {}),
    ...(Number.isSafeInteger(item.code) ? { code: item.code } : {}),
  }));
  const counters = {};
  if (rows.length > items.length) counters.omitted = rows.length - items.length;
  for (const key of [
    'accounts',
    'clientTasks',
    'settlementPolls',
    'settlementErrors',
    'times',
    'target',
    'songs',
    'confirmedCount',
    'balanceBefore',
    'balanceAfter',
  ]) {
    if (Number.isSafeInteger(details[key])) counters[key] = details[key];
  }
  if (Array.isArray(details.unsettledClaims)) {
    counters.unsettled = details.unsettledClaims.length;
    const uncertain = details.unsettledClaims.filter(
      (entry) => entry?.status === 'uncertain',
    ).length;
    if (uncertain) counters.uncertain = uncertain;
  }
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
  const status = (current) =>
    store.paused(runtime.getCnDate(current))
      ? '检测到平台限流，今日剩余自动计划已暂停，请稍后人工核验'
      : schedulerError;
  const plan = (current = now(), id = DEFAULT_ACCOUNT, profile) => {
    const schedule = store.schedule(id, profile);
    const paused = store.paused(runtime.getCnDate(current));
    let configurationError = '';
    if (schedule.enabled && ['full', 'together'].includes(schedule.profile)) {
      try {
        playbackTarget(schedule.target, true);
      } catch {
        configurationError = '旧播放计划尚未指定歌手，请重新选择并保存；其他账号计划不受影响';
      }
    }
    return {
      ...schedule,
      nextAt: configurationError
        ? null
        : nextRun(
            paused ? { ...schedule, lastDay: runtime.getCnDate(current) } : schedule,
            current,
          ),
      error: configurationError || status(current),
    };
  };
  function ensureReady(target) {
    if (playbackProfiles.has(target.profile) && !supportsPlayback)
      throw new PanelError(422, '后台播放任务需要 Linux 服务端；当前可选签到、音乐人任务和领奖');
    executionTarget(target.target, target.profile, playbackProfiles.has(target.profile));
    return resolveRoles(accounts.get(), target);
  }
  function configure(input) {
    const id = input?.accountId === undefined ? DEFAULT_ACCOUNT : requireSlot(input.accountId);
    const previous = store.schedule(id, input?.profile);
    if (input?.profile === 'queue' && input.enabled) input = { ...input, target: savedQueue(id) };
    const updated = scheduleUpdate(previous, input, now());
    if (updated.enabled) ensureReady(updated);
    else if (
      id !== DEFAULT_ACCOUNT &&
      !accounts.get().some((entry) => entry.id === id) &&
      !previous.enabled
    )
      throw new PanelError(422, '请先绑定账号');
    store.saveSchedule(updated);
    schedulerError = '';
    return plan(now(), id, updated.profile);
  }

  function savedQueue(id, expectedRevision) {
    const entry = accounts.get().find((account) => account.id === id);
    if (!entry) throw new PanelError(422, '请先绑定所选听众账号');
    const owner = runtime.parseUserId(entry.userId);
    if (!owner) throw new PanelError(422, '账号身份异常，请重新核验');
    const saved = store.listeningList(owner);
    if (expectedRevision !== undefined && expectedRevision !== saved.revision)
      throw new PanelError(409, '听众清单已变化，请重新读取后再确认播放');
    try {
      return queueTarget({ songIds: saved.songs.map((song) => song.id) });
    } catch {
      throw new PanelError(422, '所选账号清单为空或无效，请先添加作品');
    }
  }

  async function perform(job) {
    const { record, controller } = job;
    const progress = (key, outcome) => {
      record.stages[key] = publicStage(outcome, record.stages[key], now().toISOString());
      store.writeRun(record);
    };
    try {
      if (runtime.getCnDate(now()) !== record.day)
        throw new runtime.TaskError('启动期间已跨日，本次未执行，请核对当日计划');
      const selected = ensureReady(record);
      const result = await run({
        selected,
        replaceWorker: job.replaceWorker,
        autoSwitch: job.autoSwitch,
        profile: record.profile,
        target: record.target,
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
      if (
        error instanceof runtime.StateError ||
        error instanceof TaskOwnerError ||
        runtime.requiresLogin(error) ||
        runtime.requiresVerification(error)
      )
        job.halted = true;
      if (runtime.isRateLimited(error)) {
        job.limited = true;
        store.pause(record.day);
      }
      record.status = 'failed';
      record.message =
        error instanceof runtime.StateError
          ? '状态写入失败，请检查数据卷'
          : error instanceof runtime.TaskError || error instanceof PanelError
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
      if (
        job.remaining.length &&
        (job.limited ||
          job.halted ||
          controller.signal.aborted ||
          runtime.getCnDate(now()) !== record.day)
      )
        record.message += '；后续 ' + job.remaining.length + ' 个账号未启动';
      store.writeRun(record);
    }
  }

  function start(
    {
      profile,
      mode,
      accountIds = [DEFAULT_ACCOUNT],
      pair,
      accountId,
      replaceWorker,
      autoSwitch,
      target,
      listRevisions,
    } = {},
    scheduledDay,
    scheduledSwitch = false,
  ) {
    const source = scheduledDay ? 'scheduled' : 'manual';
    if (stopping) throw new PanelError(503, '服务器正在关闭');
    if (busy()) throw new PanelError(409, '已有总控任务正在运行');
    if (typeof profile !== 'string' || !profiles.has(profile) || !['run', 'check'].includes(mode))
      throw new PanelError(400, '任务范围或运行模式无效');
    if (
      autoSwitch !== undefined ||
      (replaceWorker !== undefined &&
        (mode !== 'run' ||
          scheduledDay ||
          !switchable.has(profile) ||
          typeof replaceWorker !== 'string' ||
          !replaceWorker ||
          replaceWorker.length > 64))
    )
      throw new PanelError(400, '请重新确认需要切换的播放任务');
    if (
      accountId !== undefined ||
      !Array.isArray(accountIds) ||
      !accountIds.length ||
      new Set(accountIds).size !== accountIds.length ||
      ((profile === 'full' || profile === 'together' || replaceWorker !== undefined) &&
        accountIds.length !== 1)
    )
      throw new PanelError(
        400,
        '请选择不重复的账号；一起听、完整总控或替换进程每次只选一个执行账号',
      );
    let normalizedTarget;
    try {
      if (profile === 'queue' && !scheduledDay) {
        if (
          target !== undefined ||
          !listRevisions ||
          typeof listRevisions !== 'object' ||
          Array.isArray(listRevisions) ||
          accountIds.some((id) => !Number.isSafeInteger(listRevisions[id]) || listRevisions[id] < 0)
        )
          throw new PanelError(400, '请先读取听众清单并确认当前版本，不接受直接传入曲目');
      } else normalizedTarget = executionTarget(target, profile, playbackProfiles.has(profile));
    } catch (error) {
      throw new PanelError(400, error.message);
    }
    const targets = accountIds.map((id) => ({
      profile,
      ...(profile === 'queue' && !scheduledDay
        ? { target: savedQueue(id, listRevisions[id]) }
        : normalizedTarget
          ? { target: normalizedTarget }
          : {}),
      ...selection(profile, id, pair),
    }));
    if (source === 'manual') targets.forEach(ensureReady);
    const release = lock(stateDir);
    try {
      const current = now();
      const day = runtime.getCnDate(current);
      if (scheduledDay && scheduledDay !== day) {
        release();
        return;
      }
      const open = (target) =>
        store.detail(store.start({ day, source, mode, ...target, startedAt: now().toISOString() }));
      const job = {
        record: open(targets.shift()),
        remaining: targets,
        controller: new AbortController(),
        replaceWorker,
        autoSwitch: scheduledSwitch,
      };
      active = job;
      job.finished = Promise.resolve()
        .then(async () => {
          while (true) {
            await perform(job);
            if (
              !job.remaining.length ||
              stopping ||
              job.controller.signal.aborted ||
              job.limited ||
              job.halted ||
              runtime.getCnDate(now()) !== day
            )
              break;
            job.record = open(job.remaining.shift());
          }
        })
        .catch(() => {
          schedulerError = '运行记录保存失败，请检查数据卷和磁盘空间';
        })
        .finally(() => {
          active = null;
          release();
        });
      return { id: job.record.id };
    } catch (error) {
      release();
      throw error;
    }
  }

  function tick() {
    if (stopping || busy()) return;
    try {
      const current = now();
      const day = runtime.getCnDate(current);
      if (store.paused(day)) return;
      let configurationError = '';
      const schedule = store
        .schedules()
        .filter((value) => {
          if (value.enabled && ['full', 'together'].includes(value.profile)) {
            try {
              playbackTarget(value.target, true);
            } catch {
              configurationError = '旧播放计划尚未指定歌手，请重新选择并保存';
              return false;
            }
          }
          const due = nextRun(value, current);
          return due && Date.parse(due) <= current.getTime();
        })
        .sort((left, right) => left.time.localeCompare(right.time))[0];
      if (!schedule) {
        schedulerError = configurationError;
        return;
      }
      start(
        {
          profile: schedule.profile,
          mode: 'run',
          accountIds: [schedule.accountId],
          pair: schedule.pair,
          target: schedule.target,
        },
        day,
        schedule.autoSwitch === true && switchable.has(schedule.profile),
      );
      schedulerError = configurationError;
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
    queued: () => active?.remaining.map((target) => target.accountId) ?? [],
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
