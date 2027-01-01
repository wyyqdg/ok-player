'use strict';

const path = require('node:path');
const runtime = require('../task-runtime');
const { checkPlayback, verifyPlaybackAccounts } = require('../playback-checks');
const {
  checkTaskOwner,
  TaskOwnerError,
  PROFILES,
  accountIdsFor,
  object,
  savedState,
  snapshotStatus,
  validDate,
  combined,
} = require('./state');
const { createReceipts, createSettlement } = require('./receipts');
const { signIn, signinHistory } = require('./signin');
const { musicianRewards, advertisements, yunbeiRewards } = require('./rewards');
const { executePlayback, scheduleAutoStop, runPlayback } = require('./playback');
const { playbackTarget } = require('../playback-target');

class DayChangedError extends runtime.TaskError {}

function delay(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let timer;
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(new runtime.TaskError('任务等待已取消'));
    };
    timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function runDaily({
  accounts,
  api,
  stateDir = runtime.cliStateDir(),
  leaseDir = stateDir,
  now = () => new Date(),
  signal: callerSignal,
  readOnly = false,
  profile = 'full',
  observeAds = false,
  autoStopMinutes = 0,
  onProgress = () => {},
  playback = readOnly ? checkPlayback : executePlayback,
  target,
  wait = delay,
  settle = { attempts: 0, intervalMs: 0 },
  log = console.log,
} = {}) {
  if (profile === 'full' && !readOnly && playback === executePlayback) playbackTarget(target, true);
  const accountIds = accountIdsFor(profile);
  const date = runtime.getCnDate(now());
  const stateFile = path.join(stateDir, 'daily-state.json');
  const signinFile = path.join(stateDir, 'last-signin-date');
  const previous = savedState(runtime.readJson(stateFile));
  const lastSignin = runtime.readText(signinFile);
  if (lastSignin !== null && (!validDate(lastSignin) || lastSignin > date))
    throw new runtime.TaskError('签到日期记录无效或晚于当前北京时间');
  if (previous && previous.date > date)
    throw new runtime.TaskError('总控记录晚于当前北京时间，请核对时钟');
  log(`=== 北京时间 ${date} 总控${readOnly ? '核验' : '执行'} ===`);
  log(`上次签到: ${lastSignin ?? '无记录'}；继续检查全部阶段`);

  const deadline = new AbortController();
  const protection = new AbortController();
  const midnight = new Date(`${date}T16:00:00.000Z`).getTime();
  const timer = setTimeout(
    () => deadline.abort(new DayChangedError('执行期间跨日，请重新运行当日总控')),
    Math.max(1, midnight - now().getTime()),
  );
  timer.unref();
  const signal = AbortSignal.any([
    deadline.signal,
    protection.signal,
    ...(callerSignal ? [callerSignal] : []),
  ]);
  try {
    const checkDay = () => {
      if (runtime.getCnDate(now()) !== date)
        deadline.abort(new DayChangedError('执行期间跨日，请重新运行当日总控'));
      signal.throwIfAborted();
    };
    const rawApi = api || runtime.createApi({ signal });
    const call = async (endpoint, parameters) => {
      checkDay();
      try {
        const response = await rawApi(endpoint, parameters);
        const replies =
          endpoint === '/vip/sign'
            ? [response, response?.taskSign, response?.checkinDetail]
            : [response];
        if (replies.some(runtime.isRateLimited)) throw new runtime.RateLimitError();
        if (replies.some(runtime.requiresVerification)) throw new runtime.VerificationError();
        if (replies.some(runtime.requiresLogin)) throw new runtime.SessionError();
        checkDay();
        return response;
      } catch (error) {
        if (runtime.isRateLimited(error)) protection.abort(new runtime.RateLimitError());
        else if (runtime.requiresVerification(error))
          protection.abort(new runtime.VerificationError());
        else if (runtime.requiresLogin(error)) protection.abort(new runtime.SessionError());
        protection.signal.throwIfAborted();
        throw error;
      }
    };
    onProgress('preflight', { status: 'running', message: '正在核对账号身份' });
    const verified = await verifyPlaybackAccounts({
      accounts: accounts || runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE),
      api: call,
      accountIds,
      signal,
    });
    onProgress(
      'preflight',
      runtime.result('completed', '身份核验通过', { accounts: accountIds.length }),
    );
    const bindings = Object.fromEntries(accountIds.map((id) => [id, verified[id].userId]));
    const sameA3 = previous && Number(previous.accountIds.account3) === bindings.account3;
    const state = {
      version: 1,
      profile,
      date,
      accountIds: bindings,
      signinItems: signinHistory(previous, sameA3, lastSignin, date),
      claims: sameA3 ? previous.claims : {},
      stages: {},
      finished: false,
    };
    const a3 = verified.account3;
    const persist = () => {
      if (!state.interrupted) checkDay();
      state.updatedAt = now().toISOString();
      state.status = snapshotStatus(state);
      if (!readOnly) runtime.writeJson(stateFile, state);
    };
    const request = async (endpoint, parameters = {}) => {
      const response = runtime.assertSuccess(
        await call(endpoint, { ...parameters, cookie: a3.cookie }),
        endpoint,
      );
      try {
        checkTaskOwner(endpoint, response, a3.userId);
      } catch (error) {
        if (error instanceof TaskOwnerError) protection.abort(error);
        throw error;
      }
      return response;
    };
    const receipts = createReceipts({ state, persist, date, now, readOnly, signal, request });
    const interrupt = (key) => {
      state.finished = false;
      state.interrupted = true;
      state.stages[key] = runtime.result(
        deadline.signal.aborted || protection.signal.aborted ? 'failed' : 'pending',
        protection.signal.aborted
          ? protection.signal.reason.message
          : deadline.signal.aborted
            ? '总控跨日中断，后续阶段保持待执行'
            : '总控已取消，保留已完成阶段和领取意图',
      );
      persist();
    };
    const phase = async (key, run) => {
      onProgress(key, { status: 'running', message: '执行中' });
      let outcome;
      try {
        checkDay();
        outcome = await run();
        checkDay();
        if (!object(outcome) || !Object.hasOwn(runtime.EXIT_CODES, outcome.status))
          throw new runtime.TaskError('子任务缺少有效结果');
        state.stages[key] = outcome;
        persist();
      } catch (error) {
        if (error instanceof runtime.StateError) throw error;
        if (signal.aborted) {
          interrupt(key);
          throw error;
        }
        outcome = runtime.result(
          'failed',
          error instanceof runtime.TaskError ? error.message : '阶段执行失败',
        );
        state.stages[key] = outcome;
        persist();
      }
      log(`[${key}] ${outcome.status}: ${outcome.message} ${JSON.stringify(outcome.details)}`);
      onProgress(key, outcome);
      return outcome;
    };
    const { pollSettlement, settlement } = createSettlement({
      state,
      readOnly,
      settle,
      wait,
      checkDay,
      signal,
      now,
      persist,
      log,
    });
    const selectedStages = PROFILES[profile];
    const accountStage = selectedStages.find(
      (stage) => stage === 'signin' || stage === 'vip-growth',
    );
    if (accountStage)
      await phase(accountStage, () =>
        signIn({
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
        }),
      );
    const context = { request, ...receipts, pollSettlement };
    if (selectedStages.includes('musician-rewards')) {
      await phase('musician-rewards', () => musicianRewards(context));
    }
    if (selectedStages.includes('yunbei-rewards')) {
      if (profile === 'full') {
        await phase('advertisements', () =>
          advertisements({
            request,
            readOnly: readOnly || observeAds,
            settlement,
            wait,
            checkDay,
            signal,
          }),
        );
      }
      const checkYunbeiRewards = () => pollSettlement('yunbei', () => yunbeiRewards(context));
      await phase('yunbei-rewards', checkYunbeiRewards);
      if (profile === 'full') {
        await runPlayback({
          call,
          verified,
          stateDir,
          leaseDir,
          now,
          signal,
          log,
          phase,
          playback,
          target,
          checkYunbeiRewards,
        });
      }
    }

    const failed = Object.entries(state.stages)
      .filter(([, stage]) => stage.status === 'failed')
      .map(([key]) => key);
    const pending = Object.entries(state.stages)
      .filter(([, stage]) => stage.status === 'pending')
      .map(([key]) => key);
    const stages = Object.values(state.stages);
    const hasClientTasks = stages.some((stage) => stage.details?.clientTasks);
    const outcome = combined(stages, readOnly ? '只读核验完成' : '本次自动操作已完成');
    if (!selectedStages.includes('signin') && stages.every((stage) => stage.status === 'skipped')) {
      outcome.status = 'skipped';
      outcome.message = '本次没有符合条件的奖励，无需领取';
    }
    if (failed.length) outcome.message = '有阶段执行失败，请按明细核对原因';
    else if (pending.length)
      outcome.message = readOnly
        ? '只读核验结束，仍有待执行或待确认的项目'
        : '本次执行结束，仍有项目待确认，请查看阶段明细';
    if (hasClientTasks) outcome.message += '；未达标的 App 任务已单列，不计入本次结果';
    outcome.details = { date, readOnly, failed, pending, stages: state.stages };
    try {
      checkDay();
      state.finished = true;
      persist();
    } catch (error) {
      if (signal.aborted) interrupt('finalization');
      throw error;
    }
    log(`总控结果: ${outcome.status}；失败=${failed.length}，待完成=${pending.length}`);
    if (!readOnly && profile === 'full' && autoStopMinutes > 0)
      scheduleAutoStop(
        autoStopMinutes,
        leaseDir,
        log,
        Object.values(verified).map((account) => account.slot ?? account.id),
      );
    return outcome;
  } catch (error) {
    if (protection.signal.aborted) throw protection.signal.reason;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { runDaily };
