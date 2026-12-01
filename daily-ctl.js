const path = require('node:path');
const fs = require('node:fs');
const { spawnSync, spawn } = require('node:child_process');
const runtime = require('./lib/task-runtime');
const { checkPlayback, verifyPlaybackAccounts } = require('./lib/playback-checks');
const { runTogether } = require('./lib/together-playback');
const { runA3 } = require('./lib/a3-playback');

function scheduleAutoStop(minutes, stateDir, log) {
  if (!Number.isSafeInteger(minutes) || minutes < 1) return null;
  const child = spawn(
    process.execPath,
    [path.join(__dirname, 'scripts/stop-after-daily.cjs'), String(minutes)],
    {
      detached: true,
      stdio: 'ignore',
      env: { ...process.env, PROJECT_STATE_DIR: stateDir },
    },
  );
  child.unref();
  log(`[finalization] 已安排 ${minutes} 分钟后停止播放与预览（pid ${child.pid}）`);
  return child.pid;
}

async function executePlayback(mode, options) {
  if (mode !== 'together') return runA3(mode, options);
  const lockDir = path.join(options.stateDir, 'runtime');
  fs.mkdirSync(lockDir, { recursive: true });
  const fd = fs.openSync(path.join(lockDir, 'listen-loop.lock'), 'a', 0o600);
  try {
    // flock locks the shared open file description; our descriptor holds it until close.
    const locked = spawnSync('flock', ['--nonblock', '--conflict-exit-code', '75', '3'], {
      stdio: ['ignore', 'ignore', 'pipe', fd],
    });
    if (locked.status === 75) return runtime.result('pending', '一起听已在运行，本次跳过');
    if (locked.error || locked.status !== 0)
      throw new runtime.TaskError('一起听任务锁启动失败，需要 flock');
    options.signal.throwIfAborted();
    return await runTogether(options);
  } finally {
    fs.closeSync(fd);
  }
}

const ACCOUNT_IDS = ['account1', 'account2', 'account3'];
const STAGE_IDS = [
  'signin',
  'musician-rewards',
  'advertisements',
  'yunbei-rewards',
  'together',
  'private-fm',
  'random',
];
const SIGNIN_ITEMS = [
  ['daily', '每日签到', '/daily_signin', { type: 1 }],
  ['vip', 'VIP签到', '/vip/sign', {}],
  ['yunbei', '云贝签到', '/yunbei/sign', {}],
  ['growth', '一键成长值', '/vip/growthpoint/getall', {}],
  ['musician', '音乐人签到', '/musician/sign', {}],
];
const ONE_TIME_TASKS = new Set(['设置播放器样式', '设置音效', '设置双人关系', '完善个人资料']);
const AD_LIMIT = 10;

class DayChangedError extends runtime.TaskError {}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function integer(value, label, minimum = 0) {
  const valid = typeof value === 'number' || (typeof value === 'string' && /^-?\d+$/.test(value));
  if (!valid || !Number.isSafeInteger(Number(value)) || Number(value) < minimum) {
    throw new runtime.TaskError(`${label}格式错误`);
  }
  return Number(value);
}

function delay(ms, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    let timer;
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(new runtime.TaskError('广告任务等待已取消'));
    };
    timer = setTimeout(() => {
      signal.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function taskName(task) {
  const value = task.taskName || task.description || task.missionName || task.name || '未命名任务';
  return typeof value === 'string' ? value.replace(/[\r\n]/g, ' ').slice(0, 120) : '未命名任务';
}

function taskList(response, nested = false) {
  runtime.assertSuccess(response, '任务列表');
  const list = nested ? response.data?.list : response.data;
  if (!Array.isArray(list) || list.some((task) => !object(task)))
    throw new runtime.TaskError('任务列表格式错误');
  return list;
}

function savedState(value) {
  if (value === null) return null;
  if (
    !object(value) ||
    value.version !== 1 ||
    !validDate(value.date) ||
    !object(value.accountIds) ||
    !object(value.signinItems) ||
    !object(value.claims) ||
    !object(value.stages)
  ) {
    throw new runtime.TaskError('总控状态格式错误，请保留原文件并检查');
  }
  for (const flag of ['finished', 'interrupted']) {
    if (Object.hasOwn(value, flag) && typeof value[flag] !== 'boolean')
      throw new runtime.TaskError('总控结束或中断标志格式错误');
  }
  for (const id of ACCOUNT_IDS) integer(value.accountIds[id], '已记录账号UID', 1);
  for (const item of Object.values(value.signinItems)) {
    if (!object(item) || !Object.hasOwn(runtime.EXIT_CODES, item.status))
      throw new runtime.TaskError('签到阶段状态格式错误');
  }
  for (const [key, receipt] of Object.entries(value.claims)) {
    if (
      !object(receipt) ||
      !['uncertain', 'accepted', 'settled'].includes(receipt.status) ||
      !['musician', 'yunbei'].includes(receipt.source) ||
      ![0, 1].includes(receipt.period) ||
      !validDate(receipt.requestDate)
    ) {
      throw new runtime.TaskError('奖励回执格式错误');
    }
    const id = integer(receipt.id, '奖励回执ID', 1);
    if (
      key !==
      `${receipt.source}:${receipt.period === 1 ? `${receipt.requestDate}:` : ''}${id}:${receipt.period}`
    ) {
      throw new runtime.TaskError('奖励回执键与内容不一致，请保留原文件并检查');
    }
  }
  for (const stage of Object.values(value.stages)) {
    if (!object(stage) || !Object.hasOwn(runtime.EXIT_CODES, stage.status))
      throw new runtime.TaskError('总控阶段状态格式错误');
  }
  return value;
}

function combined(items, message) {
  const status = items.some((item) => item.status === 'failed')
    ? 'failed'
    : items.some((item) => item.status === 'pending')
      ? 'pending'
      : 'completed';
  return runtime.result(status, message, { items });
}

function snapshotStatus(state) {
  const stages = Object.values(state.stages);
  if (stages.some((stage) => stage.status === 'failed')) return 'failed';
  const required =
    state.stages['private-fm']?.status === 'completed'
      ? [...STAGE_IDS, 'yunbei-rewards-after-fm']
      : STAGE_IDS;
  return state.finished === true &&
    !state.interrupted &&
    required.every((key) => ['completed', 'skipped'].includes(state.stages[key]?.status)) &&
    stages.every((stage) => ['completed', 'skipped'].includes(stage.status))
    ? 'completed'
    : 'pending';
}

async function runDaily({
  accounts,
  api,
  stateDir = path.join(__dirname, '.monkeycode'),
  now = () => new Date(),
  signal: callerSignal,
  readOnly = false,
  playback = readOnly ? checkPlayback : executePlayback,
  wait = delay,
  settle = { attempts: 0, intervalMs: 0 },
  log = console.log,
} = {}) {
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
  const midnight = new Date(`${date}T16:00:00.000Z`).getTime();
  const timer = setTimeout(
    () => deadline.abort(new DayChangedError('执行期间跨日，请重新运行当日总控')),
    Math.max(1, midnight - now().getTime()),
  );
  timer.unref();
  const signal = callerSignal ? AbortSignal.any([callerSignal, deadline.signal]) : deadline.signal;
  try {
    const checkDay = () => {
      if (runtime.getCnDate(now()) !== date)
        deadline.abort(new DayChangedError('执行期间跨日，请重新运行当日总控'));
      signal.throwIfAborted();
    };
    const rawApi = api || runtime.createApi({ signal });
    const call = async (endpoint, parameters) => {
      checkDay();
      const response = await rawApi(endpoint, parameters);
      checkDay();
      return response;
    };
    const verified = await verifyPlaybackAccounts({
      accounts: accounts || runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE),
      api: call,
      accountIds: ACCOUNT_IDS,
      signal,
    });
    const bindings = Object.fromEntries(ACCOUNT_IDS.map((id) => [id, verified[id].userId]));
    const sameA3 = previous && Number(previous.accountIds.account3) === bindings.account3;
    const state = {
      version: 1,
      date,
      accountIds: bindings,
      signinItems: sameA3 && previous.date === date ? previous.signinItems : {},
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
    const request = async (endpoint, parameters = {}) =>
      runtime.assertSuccess(await call(endpoint, { ...parameters, cookie: a3.cookie }), endpoint);
    const recordClaim = (key, receipt) => {
      state.claims[key] = { ...receipt, updatedAt: now().toISOString() };
      persist();
    };
    const settleClaim = (source, id, period) => {
      const key = `${source}:${period === 1 ? `${date}:` : ''}${id}:${period}`;
      const receipt = state.claims[key];
      if (readOnly || !receipt || receipt.status === 'settled') return;
      recordClaim(key, { ...receipt, status: 'settled', confirmedAt: now().toISOString() });
    };
    const reconcileClaims = (cloudBean) => {
      if (readOnly) return;
      for (const [key, receipt] of Object.entries(state.claims)) {
        if (receipt.source !== 'musician' || receipt.status !== 'accepted') continue;
        const grown =
          Number.isInteger(receipt.balanceAtClaim) && cloudBean > receipt.balanceAtClaim;
        const historical =
          !Number.isInteger(receipt.balanceAtClaim) &&
          Boolean(receipt.requestDate) &&
          receipt.requestDate < date;
        if (!grown && !historical) continue;
        recordClaim(key, {
          ...receipt,
          status: 'settled',
          settledBy: grown ? 'balance-gain' : 'historical-balance',
          balanceAfter: cloudBean,
          confirmedAt: now().toISOString(),
        });
      }
    };
    const claim = async (source, id, period, label, endpoint, parameters, baseline) => {
      const key = `${source}:${period === 1 ? `${date}:` : ''}${id}:${period}`;
      const uncertain = Object.values(state.claims).find(
        (receipt) =>
          receipt.source === source &&
          Number(receipt.id) === id &&
          receipt.period === period &&
          receipt.status === 'uncertain',
      );
      const existing = state.claims[key] || uncertain;
      if (existing)
        return {
          label,
          id,
          status: existing.status === 'settled' ? 'completed' : 'pending',
          reason:
            existing.status === 'settled'
              ? '平台已确认发放，保留既有回执'
              : `已有${existing.requestDate}领取意图或回执，等待对应日期的平台核验结果`,
        };
      if (readOnly) return { label, id, status: 'pending', reason: '可领取，检查模式保留待办' };
      const receipt = { source, id, period, requestDate: date, status: 'uncertain' };
      if (Number.isInteger(baseline)) receipt.balanceAtClaim = baseline;
      recordClaim(key, receipt);
      try {
        const response = await request(endpoint, parameters);
        recordClaim(key, { ...receipt, status: 'accepted', code: Number(response.code) });
        return {
          label,
          id,
          status: 'pending',
          code: Number(response.code),
          reason: '领取请求已受理，等待平台结算确认',
        };
      } catch (error) {
        if (signal.aborted || error instanceof runtime.StateError) throw error;
        return {
          label,
          id,
          status: 'failed',
          reason: error instanceof runtime.TaskError ? error.message : '奖励请求失败',
        };
      }
    };
    const interrupt = (key) => {
      state.finished = false;
      state.interrupted = true;
      state.stages[key] = runtime.result(
        deadline.signal.aborted ? 'failed' : 'pending',
        deadline.signal.aborted
          ? '总控跨日中断，后续阶段保持待执行'
          : '总控已取消，保留已完成阶段和领取意图',
      );
      persist();
    };
    const phase = async (key, run) => {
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
      return outcome;
    };

    const settlement = {
      attempts: Math.max(0, Number(settle.attempts) || 0),
      intervalMs: Math.max(0, Number(settle.intervalMs) || 0),
    };
    const pollSettlement = async (verify) => {
      let outcome = await verify();
      let polls = 0;
      let pollErrors = 0;
      if (!readOnly && settlement.attempts > 0) {
        for (let attempt = 0; attempt < settlement.attempts; attempt += 1) {
          const unsettled = Object.values(state.claims).filter(
            (receipt) => receipt.status === 'accepted' || receipt.status === 'uncertain',
          );
          if (outcome.status === 'completed' && unsettled.length === 0) break;
          await wait(settlement.intervalMs, signal);
          checkDay();
          polls += 1;
          state.settlement = {
            attempts: settlement.attempts,
            polls,
            intervalMs: settlement.intervalMs,
            updatedAt: now().toISOString(),
          };
          persist();
          try {
            outcome = await verify();
          } catch (error) {
            if (signal.aborted || error instanceof runtime.StateError) throw error;
            pollErrors += 1;
            log(
              `[settlement] 第${polls}次复核失败，保留上次结果: ${error instanceof runtime.TaskError ? error.message : '请求失败'}`,
            );
          }
        }
      }
      if (polls > 0) {
        outcome.details = {
          ...outcome.details,
          settlementPolls: polls,
          settlementErrors: pollErrors,
        };
        const remaining = Object.values(state.claims).filter(
          (receipt) => receipt.status === 'accepted' || receipt.status === 'uncertain',
        );
        if (remaining.length > 0)
          outcome.details.unsettledClaims = remaining.map((receipt) => ({
            source: receipt.source,
            id: receipt.id,
            period: receipt.period,
            status: receipt.status,
          }));
      }
      return outcome;
    };

    await phase('signin', async () => {
      const items = [];
      const useDateMarker = lastSignin === date && (!previous || sameA3);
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
          if (code === -2 && response.msg === '重复签到')
            item = { label, status: 'completed', code, reason: '平台确认重复签到' };
          else {
            runtime.assertSuccess(response, label);
            if (key === 'vip') {
              if (response.signed !== true) throw new runtime.TaskError('VIP签到未明确成功');
              runtime.assertSuccess(response.taskSign, 'VIP打卡子结果');
              runtime.assertSuccess(response.checkinDetail, 'VIP签到详情子结果');
            }
            item = { label, status: 'completed', code };
          }
          if (key === 'musician') {
            const tasks = taskList(await call('/musician/tasks', { cookie: a3.cookie }), true);
            const signTask = tasks.find((task) =>
              String(task.description || task.taskTitle || '').includes('签到'),
            );
            if (signTask) {
              const missionId = integer(signTask.userMissionId, '音乐人签到任务ID', 1);
              const rawPeriod = signTask.period ?? 1;
              const period = rawPeriod === 0 || rawPeriod === '0' ? 0 : 1;
              const sent = signTask.hasSendWorth === true || signTask.hasSendWorth === 1;
              if (sent) {
                item = { label, status: 'completed', code, id: missionId, source: 'mission-sent' };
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
                  rewardReason:
                    reward.reason || (reward.status === 'failed' ? '签到奖励领取失败' : ''),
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
      const outcome = combined(items, 'a3签到结果已逐项核验；其他账号仅核验播放状态');
      if (outcome.status === 'completed' && !readOnly) {
        checkDay();
        runtime.writeText(signinFile, `${date}\n`);
      }
      return outcome;
    });

    let musicianBalanceBefore;
    await phase('musician-rewards', () =>
      pollSettlement(async () => {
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
              const stageReceived =
                received || stage.hasSendWorth === true || stage.hasSendWorth === 1;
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
      }),
    );

    await phase('advertisements', async () => {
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
    });

    const checkYunbeiRewards = async () => {
      const tasks = taskList(await request('/yunbei/tasks'));
      const items = [];
      for (const task of tasks) {
        const label = taskName(task);
        if (task.completed !== undefined && typeof task.completed !== 'boolean')
          throw new runtime.TaskError('云贝任务完成标志格式错误');
        const oneTime = task.period === 0 || task.period === '0' || ONE_TIME_TASKS.has(label);
        if (task.hasSendWorth === true || task.hasSendWorth === 1) {
          if (task.userTaskId !== undefined)
            settleClaim(
              'yunbei',
              integer(task.userTaskId, '云贝奖励userTaskId', 1),
              oneTime ? 0 : 1,
            );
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
    };
    await phase('yunbei-rewards', () => pollSettlement(checkYunbeiRewards));
    const options = { api: call, accounts: { account3: a3 }, stateDir, now, signal, log };
    const together = phase('together', () =>
      playback('together', {
        ...options,
        accounts: { account1: verified.account1, account2: verified.account2 },
      }),
    );
    // Attach a rejection handler immediately while the A3 sequence runs.
    const joined = Promise.allSettled([together]);
    try {
      const fm = await phase('private-fm', () => playback('private-fm', options));
      if (fm.status === 'completed') {
        await phase('yunbei-rewards-after-fm', () => pollSettlement(checkYunbeiRewards));
        await phase('random', () => playback('random', options));
      } else {
        await phase('random', () =>
          runtime.result(
            fm.status === 'failed' ? 'failed' : 'pending',
            'a3串行约束：私人FM服务端进度完成后再核验随机播放',
            { dependency: 'private-fm' },
          ),
        );
      }
    } finally {
      await joined;
    }
    await together;

    const failed = Object.entries(state.stages)
      .filter(([, stage]) => stage.status === 'failed')
      .map(([key]) => key);
    const pending = Object.entries(state.stages)
      .filter(([, stage]) => stage.status === 'pending')
      .map(([key]) => key);
    const outcome = combined(
      Object.values(state.stages),
      failed.length
        ? '总控存在失败阶段，请按记录修复后重试'
        : pending.length
          ? '总控检查完成，部分任务等待真实客户端操作或平台结算'
          : '所有阶段已明确完成',
    );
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
    const stopAfter = Number(process.env.DAILY_STOP_AFTER_MINUTES || 0);
    if (!readOnly && stopAfter > 0) scheduleAutoStop(stopAfter, stateDir, log);
    return outcome;
  } finally {
    clearTimeout(timer);
  }
}

if (require.main === module) {
  const stateDir = process.env.PROJECT_STATE_DIR || path.join(__dirname, '.monkeycode');
  const args = process.argv.slice(2).filter((arg) => arg !== '--lock-held');
  runtime.runCli(
    async ({ signal }) => {
      if (args.length > 1 || args.some((arg) => !['--check', '--status', '--help'].includes(arg)))
        throw new runtime.TaskError('参数格式错误，请使用 --help');
      if (args.includes('--help'))
        return runtime.result(
          'completed',
          'node daily-ctl.js [--check | --status]；退出码0=完成，2=待完成，1=失败，75=总控占用',
        );
      if (args.includes('--status')) {
        const state = savedState(runtime.readJson(path.join(stateDir, 'daily-state.json')));
        const historical = state && state.date !== runtime.getCnDate();
        return runtime.result(
          historical ? 'pending' : state ? snapshotStatus(state) : 'pending',
          state ? '最近一次总控记录' : '尚无总控记录',
          state
            ? {
                date: state.date,
                historical: Boolean(historical),
                finished: Boolean(state.finished),
                updatedAt: state.updatedAt,
                stages: state.stages,
              }
            : {},
        );
      }
      const readOnly = args.includes('--check');
      return runDaily({
        stateDir,
        signal,
        readOnly,
        settle: {
          attempts: Number(process.env.DAILY_SETTLE_ATTEMPTS ?? 6),
          intervalMs: Number(process.env.DAILY_SETTLE_INTERVAL_MS ?? 25000),
        },
        ...(readOnly ? {} : { playback: require('./lib/playback-launcher').launchPlayback }),
      });
    },
    { lockName: 'daily-ctl', stateDir },
  );
}

module.exports = { runDaily };
