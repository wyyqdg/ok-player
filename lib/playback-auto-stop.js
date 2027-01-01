'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const runtime = require('./task-runtime');
const launcher = require('./playback-launcher');

async function stopAfter({
  stateDir,
  minutes,
  workers = launcher,
  wait = sleep,
  now = () => new Date(),
  snapshot,
}) {
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440)
    throw new runtime.TaskError('停止等待分钟数需在1至1440之间');
  const selected = snapshot ?? workers.workerStatus(stateDir).filter((worker) => worker.running);
  if (
    !Array.isArray(selected) ||
    selected.some(
      (worker) =>
        !worker ||
        typeof (worker.id ?? worker.kind) !== 'string' ||
        !/^(a3|together|solo-account[1-9]\d{0,8}|together-account[1-9]\d{0,8}-account[1-9]\d{0,8})$/.test(
          worker.id ?? worker.kind,
        ) ||
        typeof worker.instance !== 'string' ||
        !worker.instance ||
        worker.instance.length > 64,
    )
  )
    throw new runtime.TaskError('自动停止清单无效，请重新核对进程');
  const captured = selected.map((worker) => ({
    id: worker.id ?? worker.kind,
    instance: worker.instance,
  }));
  const file = path.join(stateDir, 'auto-stops', randomUUID() + '.json');
  const deadline = new Date(now().getTime() + minutes * 60000).toISOString();
  runtime.writeJson(file, { deadline, selected: captured, status: 'waiting' });
  await wait(Math.max(0, Date.parse(deadline) - now().getTime()));
  const results = captured.map(({ id, instance }) => {
    try {
      return { id, stopped: workers.stopWorker(stateDir, id, instance) };
    } catch {
      return { id, stopped: false };
    }
  });
  runtime.writeJson(file, {
    deadline,
    status: 'finished',
    finishedAt: now().toISOString(),
    results,
  });
  return results;
}

module.exports = { stopAfter };
