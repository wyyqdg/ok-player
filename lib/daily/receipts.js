'use strict';

const runtime = require('../task-runtime');

function createReceipts({ state, persist, date, now, readOnly, signal, request }) {
  const recordClaim = (key, receipt) => {
    state.claims[key] = { ...receipt, updatedAt: now().toISOString() };
    persist();
  };
  const settleClaim = (source, id, period) => {
    const key = `${source}:${period === 1 ? `${date}:` : ''}${id}:${period}`;
    const receipt = state.claims[key];
    if (!receipt || receipt.status === 'settled') return;
    if (readOnly) {
      state.claims[key] = { ...receipt, status: 'settled' };
      return;
    }
    recordClaim(key, { ...receipt, status: 'settled', confirmedAt: now().toISOString() });
  };
  const reconcileClaims = (cloudBean, tasks) => {
    if (readOnly) return;
    const pending = Object.entries(state.claims).filter(
      ([, receipt]) => receipt.source === 'musician' && receipt.status !== 'settled',
    );
    if (pending.length !== 1) return;
    const [key, receipt] = pending[0];
    if (
      receipt.status !== 'accepted' ||
      receipt.requestDate !== date ||
      !Number.isInteger(receipt.balanceAtClaim) ||
      cloudBean <= receipt.balanceAtClaim
    )
      return;
    const matches = tasks.filter(
      (task) => Number(task.id) === Number(receipt.id) && task.period === receipt.period,
    );
    if (!matches.length || matches.some((task) => task.state !== 'ready' || task.unissued)) return;
    recordClaim(key, {
      ...receipt,
      status: 'settled',
      settledBy: 'balance-gain',
      balanceAfter: cloudBean,
      confirmedAt: now().toISOString(),
    });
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
        reason: ['balance-gain', 'historical-balance'].includes(existing.settledBy)
          ? '检测到云豆余额增长，按余额推断结算，非逐项发放确认'
          : existing.status === 'settled'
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
  return { claim, settleClaim, reconcileClaims };
}

function createSettlement({ state, readOnly, settle, wait, checkDay, signal, now, persist, log }) {
  const settlement = {
    attempts: Math.min(30, Math.max(0, Math.floor(Number(settle.attempts) || 0))),
    intervalMs: Math.min(300000, Math.max(0, Number(settle.intervalMs) || 0)),
  };
  const pollSettlement = async (source, verify) => {
    const relevant = (receipt) =>
      receipt.source === source &&
      (receipt.requestDate === state.date || receipt.period === 0) &&
      (receipt.status === 'accepted' || receipt.status === 'uncertain');
    let outcome = await verify();
    let polls = 0;
    let pollErrors = 0;
    if (!readOnly && settlement.attempts > 0) {
      for (let attempt = 0; attempt < settlement.attempts; attempt += 1) {
        if (outcome.status === 'failed' || !Object.values(state.claims).some(relevant)) break;
        await wait(settlement.intervalMs, signal);
        checkDay();
        polls += 1;
        state.settlement = {
          source,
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
    }
    const remaining = Object.values(state.claims).filter(relevant);
    if (remaining.length > 0) {
      if (outcome.status !== 'failed') {
        outcome.status = 'pending';
        outcome.message = '仍有 ' + remaining.length + ' 笔未结清回执，请核对平台发放记录';
      }
      outcome.details.unsettledClaims = remaining.map((receipt) => ({
        source: receipt.source,
        id: receipt.id,
        period: receipt.period,
        status: receipt.status,
      }));
    }
    return outcome;
  };
  return { pollSettlement, settlement };
}

module.exports = { createReceipts, createSettlement };
