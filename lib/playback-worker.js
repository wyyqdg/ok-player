'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const runtime = require('./task-runtime');
const { runTogether } = require('./together-playback');
const { runSolo } = require('./solo-playback');
const { runQueue } = require('./queue-playback');
const { workerId, targetValue } = require('./playback-launcher');
const leases = require('./playback-lease');
const { writeWorkerState } = require('./playback-state');

function workerAccounts(entries, roles, slots) {
  if (!slots) return entries;
  if (
    !Array.isArray(slots) ||
    roles.length !== slots.length ||
    new Set(slots).size !== slots.length
  )
    throw new runtime.TaskError('播放账号组合无效');
  return roles.map((id, index) => {
    const matches = entries.filter((account) => account.id === slots[index]);
    if (matches.length !== 1) throw new runtime.TaskError('指定的播放账号不存在或不唯一');
    return { ...matches[0], id };
  });
}

async function supervise(
  kind,
  {
    signal,
    stateDir,
    leaseDir = stateDir,
    slots,
    target,
    log = console.log,
    onState = () => {},
  } = {},
) {
  if (!['together', 'a3', 'queue'].includes(kind))
    throw new runtime.TaskError('播放工作进程类型无效');
  if (slots !== undefined) workerId(kind, slots);
  if (target !== undefined) target = targetValue(target, kind);
  const protection = new AbortController();
  signal = AbortSignal.any([...(signal ? [signal] : []), protection.signal]);
  let failures = 0;
  let release;
  let owners;
  let terminalReason;
  let stateFailed = false;
  const publish = (phase, reason) => {
    if (stateFailed) return;
    try {
      onState({ phase, ...(reason ? { reason } : {}) });
    } catch {
      stateFailed = true;
      terminalReason = 'state';
      protection.abort(new runtime.StateError('后台播放状态无法保存，已停止'));
    }
  };
  const protect = (value) => {
    let error;
    if (runtime.isRateLimited(value)) {
      terminalReason = 'limited';
      error = new runtime.RateLimitError();
    } else if (runtime.requiresVerification(value)) {
      terminalReason = 'verification';
      error = new runtime.VerificationError();
    } else if (runtime.requiresLogin(value)) {
      terminalReason = 'login';
      error = new runtime.SessionError();
    }
    if (error) protection.abort(error);
    return error;
  };
  try {
    publish('starting');
    while (!signal.aborted) {
      try {
        const request = runtime.createApi({ signal });
        const api = async (...args) => {
          signal.throwIfAborted();
          try {
            const response = await request(...args);
            const rejected = protect(response);
            if (rejected) throw rejected;
            return response;
          } catch (error) {
            throw protect(error) ?? error;
          }
        };
        const accountIds = kind === 'together' ? ['account1', 'account2'] : ['account3'];
        const accounts = await runtime.verifyAccounts({
          accounts: workerAccounts(
            runtime.loadAccounts(process.env.PROJECT_ACCOUNTS_FILE),
            accountIds,
            slots,
          ),
          accountIds,
          api,
        });
        signal.throwIfAborted();
        const currentOwners = JSON.stringify(accountIds.map((id) => accounts[id].userId));
        if (owners !== undefined && owners !== currentOwners) {
          terminalReason = 'identity';
          return runtime.result('failed', '播放账号身份已变化，请停止后重新选择');
        }
        if (!release) {
          try {
            release = leases.acquirePlayback(leaseDir, Object.values(accounts));
            owners = currentOwners;
          } catch (error) {
            terminalReason = 'lease';
            return runtime.result(
              'failed',
              error instanceof runtime.TaskError ? error.message : '播放账号锁不可用',
            );
          }
        }
        publish('playing');
        signal.throwIfAborted();
        const options = { api, accounts, signal, stateDir, leaseDir, target, log };
        let outcome;
        if (kind === 'together')
          outcome = await runTogether({
            ...options,
            closeRoom: async (parameters, deadline) => {
              protection.signal.throwIfAborted();
              if (!signal.aborted)
                return api('/listentogether/end', parameters, { signal: deadline });
              const cleanupSignal = AbortSignal.any([deadline, protection.signal]);
              const cleanup = runtime.createApi({ signal: cleanupSignal, timeoutMs: 15000 });
              cleanupSignal.throwIfAborted();
              return cleanup('/listentogether/end', parameters);
            },
          });
        else if (kind === 'queue') {
          outcome = await runQueue({ ...options, account: accounts.account3 });
          publish(outcome.status === 'completed' ? 'completed' : 'stopped');
          return outcome;
        } else {
          const solo = {
            ...options,
            account: { ...accounts.account3, id: slots?.[0] ?? accounts.account3.id },
          };
          const fm = await runSolo('private-fm', solo);
          log(`[private-fm] ${JSON.stringify(fm)}`);
          outcome = fm.status === 'completed' ? await runSolo('random', solo) : fm;
        }
        log(`[${kind}] ${JSON.stringify(outcome)}`);
        if (signal.aborted) break;
        if (kind === 'a3' && outcome.status === 'completed') {
          publish('waiting');
          const date = runtime.getCnDate();
          log(`[solo] 今日预算已完成，等待北京时间下一日`);
          while (!signal.aborted && runtime.getCnDate() === date) {
            await sleep(60000, undefined, { signal });
          }
          failures = 0;
          continue;
        }
        failures = outcome.status === 'failed' ? failures + 1 : 0;
      } catch (error) {
        if (signal.aborted) break;
        if (kind === 'queue') {
          terminalReason = 'failure';
          return runtime.result(
            'failed',
            '本次清单处理失败，未自动重试，请检查账号、作品权限或服务日志',
          );
        }
        if (
          error instanceof runtime.StateError ||
          (error instanceof runtime.TaskError &&
            /服务端身份与配置 userId 不一致/.test(error.message))
        ) {
          terminalReason = error instanceof runtime.StateError ? 'state' : 'identity';
          protection.abort(new runtime.TaskError('播放身份或状态无法核对，已停止，请人工检查'));
          break;
        }
        failures++;
        log(error instanceof runtime.TaskError ? error.message : '播放工作进程异常');
      }
      if (failures >= 5) {
        terminalReason = 'failure';
        protection.abort(new runtime.TaskError('后台播放连续五次失败，已停止，请检查后手动启动'));
        break;
      }
      publish('retrying', failures ? 'failure' : undefined);
      if (signal.aborted) break;
      const delay = Math.min(300000, 15000 * 2 ** Math.min(failures, 4));
      log(`[${kind}] ${delay / 1000}秒后重新预检并恢复`);
      try {
        await sleep(delay, undefined, { signal });
      } catch {
        break;
      }
    }
    const message = protection.signal.aborted ? protection.signal.reason.message : '后台播放已停止';
    if (protection.signal.aborted) log(message);
    return runtime.result('pending', message);
  } finally {
    try {
      release?.();
    } finally {
      if (terminalReason) publish('blocked', terminalReason);
      else if (signal.aborted || kind !== 'queue') publish('stopped');
    }
  }
}

if (require.main === module) {
  const kind = process.argv[2];
  const stateDir = runtime.cliStateDir();
  const id = process.argv[3];
  let slots;
  let target;
  let invalid;
  let lockName;
  try {
    if (!['together', 'a3', 'queue'].includes(kind))
      throw new runtime.TaskError('播放工作进程类型无效');
    slots = process.env.PROJECT_WORKER_SLOTS && JSON.parse(process.env.PROJECT_WORKER_SLOTS);
    target = process.env.PROJECT_PLAYBACK_TARGET && JSON.parse(process.env.PROJECT_PLAYBACK_TARGET);
    if (id && id !== '--lock-held') {
      if (workerId(kind, slots) !== id || process.env.PROJECT_WORKER_ID !== id)
        throw new runtime.TaskError('播放工作进程账号标识不一致');
      target = targetValue(target, kind);
      lockName = id + '-worker';
    } else {
      if (process.env.PROJECT_WORKER_ID) throw new runtime.TaskError('播放工作进程标识缺失');
      lockName = kind === 'together' ? 'listen-loop' : 'a3-worker';
    }
  } catch {
    invalid = new runtime.TaskError('播放工作进程配置无效');
  }
  runtime.runCli(
    ({ signal }) => {
      if (invalid) throw invalid;
      return supervise(kind, {
        signal,
        stateDir: process.env.PROJECT_PLAYBACK_DIR || stateDir,
        leaseDir: stateDir,
        slots,
        target,
        onState: (state) =>
          writeWorkerState(stateDir, id, process.env.PROJECT_WORKER_INSTANCE, state),
      });
    },
    { lockName, stateDir },
  );
}

module.exports = { supervise, workerAccounts };
