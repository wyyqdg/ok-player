'use strict';

const path = require('node:path');
const runtime = require('./task-runtime');

const phases = {
  starting: '正在核对播放账号',
  playing: '后台播放运行中，平台是否记账需另行核验',
  waiting: '今日预算已完成，等待北京时间下一日',
  retrying: '本轮未完成，等待重新预检',
  stopped: '后台播放已停止',
  completed: '本次清单已处理完成，不代表平台已计入播放或任务奖励',
  blocked: '后台播放已停止，需要人工处理后重新启动',
};
const reasons = {
  verification: '平台要求安全验证，请先在网易云音乐 App 中确认',
  login: '登录状态已失效，请重新登录账号',
  limited: '平台已限流，不会自动重试',
  identity: '账号身份发生变化，请核验后重新选择',
  lease: '账号播放锁不可用，请核对其他进程和数据目录',
  state: '状态记录写入失败，请检查数据目录和磁盘空间',
  failure: '本轮接口或媒体处理失败，请检查服务日志',
};

function validId(id) {
  return (
    typeof id === 'string' &&
    /^(solo-account[1-9]\d{0,8}|queue-account[1-9]\d{0,8}|together-account[1-9]\d{0,8}-account[1-9]\d{0,8})$/.test(
      id,
    )
  );
}

function writeWorkerState(stateDir, id, instance, state) {
  if (!validId(id) || typeof instance !== 'string' || !instance) return false;
  const record = runtime.readJson(path.join(stateDir, id + '-worker.json'));
  if (record?.id !== id || record.instance !== instance) return false;
  if (!Object.hasOwn(phases, state?.phase)) throw new runtime.StateError('播放状态无效');
  runtime.writeJson(path.join(stateDir, id + '-status.json'), {
    instance,
    phase: state.phase,
    ...(Object.hasOwn(reasons, state.reason) ? { reason: state.reason } : {}),
    updatedAt: new Date().toISOString(),
  });
  return true;
}

function readWorkerState(stateDir, record) {
  if (!validId(record.id) || !record.instance) return undefined;
  try {
    const state = runtime.readJson(path.join(stateDir, record.id + '-status.json'));
    if (!state || state.instance !== record.instance || !Object.hasOwn(phases, state.phase))
      return undefined;
    if (typeof state.updatedAt !== 'string' || !Number.isFinite(Date.parse(state.updatedAt)))
      return undefined;
    return {
      phase: state.phase,
      message: Object.hasOwn(reasons, state.reason) ? reasons[state.reason] : phases[state.phase],
      updatedAt: state.updatedAt,
    };
  } catch {
    return { phase: 'unavailable', message: '播放状态记录不可用，请核对服务日志' };
  }
}

module.exports = { writeWorkerState, readWorkerState };
