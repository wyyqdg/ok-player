const test = require('node:test');
const assert = require('node:assert/strict');
const { claimYunbeiTodos, claimMusicianRewards } = require('../frontend/src/api/task-claims.ts');

test('云贝待办只领取明确完成且有合法ID的任务，受理不报告完成', async () => {
  const calls = [];
  const result = await claimYunbeiTodos({
    list: [
      { userTaskId: 1, completed: false },
      { userTaskId: 2, completed: true },
      { userTaskId: 3, completed: true, hasSendWorth: true },
    ],
    claim: async (id) => {
      calls.push(id);
      return { code: 200 };
    },
    isStopped: () => false,
  });

  assert.deepEqual(calls, [2]);
  assert.equal(result.status, 'info');
  assert.match(result.message, /待完成或待平台确认/);
});

test('云贝待办缺少合法任务ID时不调用领取接口', async () => {
  let calls = 0;
  const result = await claimYunbeiTodos({
    list: [{ completed: true }],
    claim: async () => {
      calls += 1;
      return { code: 200 };
    },
    isStopped: () => false,
  });

  assert.equal(calls, 0);
  assert.equal(result.status, 'error');
});

test('云贝拒绝伪成功领奖响应', async () => {
  const result = await claimYunbeiTodos({
    list: [{ userTaskId: 7, completed: true }],
    claim: async () => ({ code: 200, success: 'false' }),
    isStopped: () => false,
  });

  assert.equal(result.status, 'error');
});

test('领取接口外层200但内部返回失败码时仍判失败', async () => {
  const result = await claimYunbeiTodos({
    list: [{ userTaskId: 8, completed: true }],
    claim: async () => ({ code: 200, data: { code: 500 } }),
    isStopped: () => false,
  });

  assert.equal(result.status, 'error');
});

test('音乐人领奖映射周期并将受理与发放分开', async () => {
  const calls = [];
  const result = await claimMusicianRewards({
    cycleList: [{ status: 20, userMissionId: '12', period: 'DAY' }],
    stageList: [
      { userStageTargetList: [{ status: 100, rewardType: 1, userMissionId: 13, period: 'ONCE' }] },
    ],
    claim: async (...args) => {
      calls.push(args);
      return { code: '200' };
    },
    isStopped: () => false,
  });

  assert.deepEqual(calls, [
    [12, 1],
    [13, 0],
  ]);
  assert.equal(result.status, 'info');
  assert.match(result.message, /等待发放状态核验/);
});

test('音乐人未知周期保持待处理，不发送领奖请求', async () => {
  let calls = 0;
  const result = await claimMusicianRewards({
    cycleList: [{ status: 20, userMissionId: 12, period: 'UNKNOWN' }],
    stageList: [],
    claim: async () => {
      calls += 1;
      return { code: 200 };
    },
    isStopped: () => false,
  });

  assert.equal(calls, 0);
  assert.equal(result.status, 'info');
  assert.match(result.message, /缺少有效奖励信息/);
});

test('音乐人周期任务缺失周期时沿用每日周期，领奖受理保持待核验', async () => {
  const calls = [];
  const result = await claimMusicianRewards({
    cycleList: [{ status: 20, userMissionId: 14 }],
    stageList: [],
    claim: async (...args) => {
      calls.push(args);
      return { code: 200 };
    },
    isStopped: () => false,
  });

  assert.deepEqual(calls, [[14, 1]]);
  assert.equal(result.status, 'info');
});
