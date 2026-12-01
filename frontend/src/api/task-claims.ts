export interface ClaimTaskResult {
  status: 'success' | 'error' | 'skip' | 'info';
  message: string;
}

interface ClaimOptions {
  list: unknown;
  claim: (userTaskId: number) => Promise<unknown>;
  isStopped: () => boolean;
  pause?: () => Promise<void>;
}

interface MusicianOptions {
  cycleList: unknown;
  stageList: unknown;
  claim: (id: number, period: number) => Promise<unknown>;
  isStopped: () => boolean;
  pause?: () => Promise<void>;
}

type MusicianTask = Record<string, any> & { claimSource?: 'cycle' | 'stage' };

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function taskRows(value: unknown, label: string): Record<string, any>[] {
  const rows = Array.isArray(value)
    ? value
    : isRecord(value)
      ? (value.list ?? value.tasks)
      : undefined;
  if (!Array.isArray(rows) || rows.some((row) => !isRecord(row))) {
    throw new Error(`${label}格式错误`);
  }
  return rows;
}

function flattenMusicianRows(value: unknown, label: string): Record<string, any>[] {
  return taskRows(value, label).flatMap((group) => {
    const stages = group.userStageTargetList;
    if (stages === undefined) return [group];
    if (!Array.isArray(stages) || stages.some((stage) => !isRecord(stage))) {
      throw new Error('音乐人奖励阶段格式错误');
    }
    return stages.map((stage) => ({ ...group, ...stage }));
  });
}

function validPositiveId(value: unknown): number | undefined {
  if (!(typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)))) {
    return undefined;
  }
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

function explicitSuccess(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.code === 200 || value.code === '200') &&
    value.success !== false &&
    value.success !== 'false' &&
    value.data !== false &&
    !(
      isRecord(value.data) &&
      (value.data.success === false ||
        value.data.success === 'false' ||
        (value.data.code !== undefined && value.data.code !== 200 && value.data.code !== '200'))
    )
  );
}

export async function claimYunbeiTodos({
  list,
  claim,
  isStopped,
  pause,
}: ClaimOptions): Promise<ClaimTaskResult> {
  const tasks = taskRows(list, '云贝待办列表');
  if (tasks.length === 0) return { status: 'skip', message: '无待领取任务' };

  let accepted = 0;
  let pending = 0;
  let failed = 0;
  for (const task of tasks) {
    if (isStopped()) {
      pending += 1;
      continue;
    }
    if (task.hasSendWorth === true || task.hasSendWorth === 1) continue;
    const id = validPositiveId(task.userTaskId);
    if (!id) {
      failed += 1;
      continue;
    }
    if (task.completed !== true || task.status === 100 || task.status === '100') {
      pending += 1;
      continue;
    }
    try {
      const response = await claim(id);
      if (!explicitSuccess(response)) throw new Error('接口未明确受理');
      accepted += 1;
      await pause?.();
    } catch {
      failed += 1;
    }
  }

  if (failed > 0)
    return {
      status: 'error',
      message: `已受理 ${accepted} 项，待处理 ${pending} 项，失败 ${failed} 项`,
    };
  if (pending > 0)
    return {
      status: 'info',
      message: `已受理 ${accepted} 项，仍有 ${pending} 项待完成或待平台确认`,
    };
  return { status: 'info', message: `平台已受理 ${accepted} 项领取，等待奖励发放核验` };
}

export async function claimMusicianRewards({
  cycleList,
  stageList,
  claim,
  isStopped,
  pause,
}: MusicianOptions): Promise<ClaimTaskResult> {
  const cycleTasks = flattenMusicianRows(cycleList, '音乐人周期任务列表');
  const stageTasks = flattenMusicianRows(stageList, '音乐人阶段任务列表');
  const claimable: MusicianTask[] = [
    ...cycleTasks
      .filter((task) => [20, '20'].includes(task.status))
      .map((task): MusicianTask => ({ ...task, claimSource: 'cycle' })),
    ...stageTasks
      .filter((task) => [100, '100'].includes(task.status) && Boolean(task.rewardType))
      .map((task): MusicianTask => ({ ...task, claimSource: 'stage' })),
  ].filter((task) => task.hasSendWorth !== true && task.hasSendWorth !== 1);

  if (claimable.length === 0) return { status: 'skip', message: '没有可领取的音乐人奖励' };

  let accepted = 0;
  let pending = 0;
  let failed = 0;
  for (const task of claimable) {
    if (isStopped()) {
      pending += 1;
      continue;
    }
    const id = validPositiveId(task.userMissionId);
    const periodValue = task.period ?? (task.claimSource === 'cycle' ? 1 : undefined);
    const period = periodValue === 'DAY' ? 1 : periodValue === 'ONCE' ? 0 : periodValue;
    if (!id || ![0, 1, '0', '1'].includes(period)) {
      pending += 1;
      continue;
    }
    try {
      const response = await claim(id, Number(period));
      if (!explicitSuccess(response)) throw new Error('接口未明确受理');
      accepted += 1;
      await pause?.();
    } catch {
      failed += 1;
    }
  }

  if (failed > 0)
    return {
      status: 'error',
      message: `已受理 ${accepted}/${claimable.length} 项，失败 ${failed} 项`,
    };
  if (pending > 0)
    return {
      status: 'info',
      message: `已受理 ${accepted}/${claimable.length} 项，${pending} 项缺少有效奖励信息或已停止`,
    };
  return {
    status: 'info',
    message: `平台已受理 ${accepted}/${claimable.length} 项奖励，等待发放状态核验`,
  };
}
