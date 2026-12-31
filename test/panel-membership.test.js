'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TaskError, RateLimitError } = require('../lib/task-runtime');
const { readTasks, taskSources } = require('../lib/panel/tasks');

test('音乐人与云贝只读清单拒绝其他账号的任务，不展示也不继续请求', async () => {
  for (const group of ['musician', 'yunbei']) {
    let calls = 0;
    await assert.rejects(
      readTasks(
        taskSources(group),
        async () => {
          calls++;
          return { code: 200, data: [{ userId: '109', taskName: '其他账号任务' }] };
        },
        () => {},
        104,
      ),
      { status: 422, message: /任务归属/ },
    );
    assert.equal(calls, 1);
  }
});

test('空 list 回退到 tasks 后仍校验任务和子阶段归属', async () => {
  for (const task of [{ userId: 109 }, { userStageTargetList: [{ userId: 109 }] }]) {
    await assert.rejects(
      readTasks(
        taskSources('musician').slice(0, 1),
        async () => ({ code: 200, data: { list: [], tasks: [task] } }),
        () => {},
        104,
      ),
      { status: 422, message: /任务归属/ },
    );
  }
});

test('音乐人按子阶段分开显示进度、要求和奖励，拒绝从说明或金额推断可领', async () => {
  const sections = await readTasks(
    taskSources('musician'),
    async (route) => {
      if (route === '/musician/tasks')
        return {
          code: 200,
          data: {
            list: [
              {
                taskName: '未命名任务',
                taskTitle: '每日创作',
                description: '发布原创作品',
                status: 10,
                currentProgress: 0,
                targetProgress: 1,
                rewardName: '抽奖机会',
                rewardAmount: 3,
              },
            ],
          },
        };
      if (route === '/musician/tasks/new')
        return {
          code: 200,
          data: [
            {
              missionName: '学习创作指南',
              taskDesc: '阅读文章',
              period: 'DAY',
              userStageTargetList: [
                {
                  stageName: '第一章',
                  status: 20,
                  userMissionId: 71,
                  rewardType: 1,
                  rewardName: '5 云豆',
                  taskProgressText: '已读',
                  rewardUrl: 'private',
                },
                {
                  stageName: '第二章',
                  status: 10,
                  currentProgress: '1',
                  targetWorth: 3,
                  description: '完成三节课程',
                },
              ],
            },
          ],
        };
      return { code: 200, data: { unrecognized: 'private' } };
    },
    () => {},
    104,
  );
  const [cycle, stages, rights] = sections;
  assert.equal(cycle.route, '/musician/tasks');
  assert.equal(cycle.rows[0].name, '每日创作');
  assert.equal(cycle.shape, 'data.list[] · 1 条');
  assert.equal(stages.shape, 'data[] · 1 条');
  assert.equal(cycle.rows[0].progress, '0 / 1');
  assert.equal(cycle.rows[0].requirement, '发布原创作品');
  assert.equal(cycle.rows[0].reward, '抽奖机会');
  assert.equal(cycle.rows[0].state, 'client');
  assert.equal(stages.rows[0].name, '学习创作指南 · 第一章');
  assert.equal(stages.rows[0].progress, '已读');
  assert.equal(stages.rows[0].requirement, '阅读文章');
  assert.equal(stages.rows[0].reward, '5 云豆');
  assert.equal(stages.rows[0].state, 'ready');
  assert.equal(stages.rows[1].requirement, '完成三节课程');
  assert.equal(stages.rows[1].progress, '1 / 3');
  assert.equal(stages.rows[1].reward, undefined);
  assert.equal(rights.route, '/musician/vip/tasks');
  assert.equal(rights.shape, 'data 对象');
  assert.match(rights.issue, /无法识别/);
  assert.doesNotMatch(JSON.stringify(sections), /private|userMissionId|unrecognized|rewardUrl/);
});

test('云贝清单支持分组列表与多项进度；无完成证据时不显示可领取', async () => {
  const [section] = await readTasks(
    taskSources('yunbei').slice(0, 1),
    async () => ({
      code: 200,
      data: {
        list: [],
        tasks: [
          {
            taskName: ' 未命名任务 ',
            taskTitle: '探索音乐',
            taskDesc: '完成两项活动',
            taskPointDetail: [
              { progressRate: 0, sumTarget: 3 },
              { progressRate: '4', sumTarget: 5 },
            ],
            rewardName: '云贝',
            userTaskId: 90,
          },
        ],
      },
    }),
    () => {},
    104,
  );
  assert.equal(section.rows[0].name, '探索音乐');
  assert.equal(section.rows[0].progress, '0 / 3 · 4 / 5');
  assert.equal(section.rows[0].requirement, '完成两项活动');
  assert.equal(section.rows[0].state, 'pending');
  assert.equal(section.rows[0].reward, '云贝');
});

async function vip(primary, backup) {
  const calls = [];
  const result = await readTasks(
    taskSources('vip'),
    async (route) => {
      calls.push(route);
      const response = route === '/vip/tasks/v1' ? primary : backup;
      if (response instanceof Error) throw response;
      return response;
    },
    () => {},
  );
  assert.equal(result.length, 1);
  return { ...result[0], calls };
}

test('会员新版数组从 basicMissionDTO 的展示配置读取九个不同任务，保留进度且不请求旧版', async () => {
  const data = Array.from({ length: 9 }, (_, index) => ({
    userId: 1000004,
    progressRate: index * 10,
    missionStatus: index === 8 ? 100 : 10,
    basicMissionDTO: {
      name: '内部名',
      missionId: 120 + index,
      needToReceive: true,
      schemaContent: JSON.stringify({
        taskTitle: '会员权益 ' + (index + 1),
        finishedTaskSubTitle: '今日已达标',
        unfinishTaskSubTitle: '每日一次',
        jumpUrl: 'https://example.invalid/private',
      }),
    },
    stageProgressDTOS: [
      { isCurrentStage: false, rewardName: '下一阶段' },
      { isCurrentStage: true, rewardName: '会员积分', rewardExtendInfo: 'private' },
    ],
  }));
  const result = await vip({ code: 200, data });
  assert.deepEqual(result.calls, ['/vip/tasks/v1']);
  assert.equal(result.rows.length, 9);
  assert.deepEqual(
    result.rows.map((item) => item.name),
    data.map((_, index) => '会员权益 ' + (index + 1)),
  );
  assert.match(result.rows[0].detail, /进度 0%.*每日一次.*会员积分/);
  assert.equal(result.rows[0].progress, '0%');
  assert.equal(result.rows[0].requirement, '每日一次');
  assert.equal(result.rows[0].reward, '会员积分');
  assert.equal(result.rows[0].state, 'manual');
  assert.equal(result.rows[8].state, 'done');
  assert.match(result.rows[8].detail, /今日已达标.*核对领取/);
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|1000004|missionId|内部名|下一阶段|未命名|已发放/,
  );
});

test('展示配置缺失或损坏时使用可读字段，未知项合并；不凭领取开关或百分比认定任务已完成', async () => {
  const result = await vip({
    code: 200,
    data: {
      list: [
        { basicMissionDTO: { schemaContent: '{', name: '有效备用名称' }, progressRate: 100 },
        { basicMissionDTO: { schemaContent: { taskTitle: '任务配置对象' } }, totalCompleteNum: 2 },
        {
          missionInfo: { missionName: '听歌' },
          needReceive: true,
          currentProgress: 0,
          targetProgress: 1,
          rewardType: 'growth',
          rewardValue: 3,
        },
        { currentInfo: { name: '未达标', completed: false, targetWorth: 1, currentProgress: 1 } },
        { missionId: 'private' },
        null,
      ],
    },
  });
  assert.deepEqual(
    result.rows.map((item) => item.name),
    ['有效备用名称', '任务配置对象', '听歌', '未达标'],
  );
  assert.ok(result.rows.every((item) => item.state === 'manual'));
  assert.match(result.rows[1].detail, /已完成 2 次/);
  assert.match(result.rows[2].detail, /进度 0.*奖励 3 成长值/);
  assert.match(result.note, /2 项/);
  assert.doesNotMatch(JSON.stringify(result), /已达条件|已发放|private|未命名任务/);
});

test('会员占位名称、空元数据和空进度字段不遮住有效标题与任务要求', async () => {
  const result = await vip({
    code: 200,
    data: [
      {
        taskName: '未命名任务',
        basicMissionDTO: {
          schemaContent: JSON.stringify({ title: '每周听歌', taskDesc: '每周累计听歌' }),
        },
      },
      { basicMissionDTO: {}, missionInfo: { missionTitle: '打开会员中心', rewardName: '成长值' } },
      { name: '任务组原名', currentInfo: { name: null, currentProgress: 0, targetWorth: 5 } },
      { basicMissionDTO: { schemaContent: '{' }, schemaContent: { taskTitle: '完成创作' } },
      { taskName: '未命名任务', currentInfo: { name: '会员签到' } },
    ],
  });
  assert.deepEqual(
    result.rows.map((row) => row.name),
    ['每周听歌', '打开会员中心', '任务组原名', '完成创作', '会员签到'],
  );
  assert.equal(result.rows[0].requirement, '每周累计听歌');
  assert.equal(result.rows[1].reward, '成长值');
  assert.equal(result.rows[2].progress, '0 / 5');
  assert.deepEqual(result.calls, ['/vip/tasks/v1']);
});

test('会员任务进度与完成标记冲突时不报告完成，满进度不覆盖平台明确状态', async () => {
  const result = await vip({
    code: 200,
    data: [
      { name: '标记冲突', completed: false, missionStatus: 100 },
      { name: '进度冲突', completed: true, currentProgress: 0, targetProgress: 1 },
      { name: '尚未确认', missionStatus: 10, currentProgress: 1, targetProgress: 1 },
    ],
  });
  assert.deepEqual(
    result.rows.map((row) => row.state),
    ['pending', 'pending', 'manual'],
  );
  assert.match(result.rows[1].hint, /不一致/);
});

test('空候选列表不遮住其他非空清单，保留带空数组的有效任务及子项', async () => {
  const result = await vip({
    code: 200,
    data: {
      userMissionProgressList: [],
      taskList: [
        {
          taskItems: [],
          taskList: [
            { name: '主任务', taskItems: [], children: [], subList: [{ name: '次任务' }] },
          ],
        },
      ],
    },
  });
  assert.deepEqual(result.calls, ['/vip/tasks/v1']);
  assert.deepEqual(
    result.rows.map((item) => item.name),
    ['主任务', '次任务'],
  );
});

test('会员清单归属有冲突时不返回部分结果，也不继续查旧版', async () => {
  for (const data of [
    { userId: 102, list: [{ name: '其他账号' }] },
    [{ name: '当前任务', basicMissionDTO: { userId: 102 } }],
    [
      { userId: '101', name: '当前账号' },
      { userId: 102, name: '其他账号' },
    ],
    [{ taskItems: [{ currentInfo: { userId: '102', name: '其他账号' } }] }],
    [{ name: '分段任务', stageProgressDTOS: [{ isCurrentStage: true, userId: 102 }] }],
  ]) {
    const calls = [];
    await assert.rejects(
      readTasks(
        taskSources('vip'),
        async (route) => {
          calls.push(route);
          return { code: 200, data };
        },
        () => {},
        101,
      ),
      { status: 422, message: /归属与当前账号不符/ },
    );
    assert.deepEqual(calls, ['/vip/tasks/v1']);
  }
});

test('新版完全不可识别时只显示一次数量提示，不将解析失败当成零个任务', async () => {
  const result = await vip(
    { code: 200, data: { tasks: Array(9).fill({ hidden: 'private' }) } },
    { code: 500 },
  );
  assert.deepEqual(result.calls, ['/vip/tasks/v1', '/vip/tasks']);
  assert.deepEqual(result.rows, []);
  assert.match(result.note, /9 项.*合并/);
  assert.equal(result.shape, 'data.tasks[] · 9 条');
  assert.doesNotMatch(JSON.stringify(result), /private|未命名/);
  const empty = await vip({ code: 200, data: [] }, { code: 200, data: { taskList: [] } });
  assert.deepEqual(empty.rows, []);
  assert.ok(!empty.note && !empty.issue);
});

test('新版返回未知结构且旧版为空，保留来源和失败原因，不回传未知字段', async () => {
  const result = await vip(
    { code: 200, data: { privateKey: 'privateValue' } },
    { code: 200, data: [] },
  );
  assert.equal(result.route, '/vip/tasks/v1');
  assert.equal(result.shape, 'data 对象');
  assert.match(result.issue, /无法识别.*旧版未返回任务/);
  assert.doesNotMatch(JSON.stringify(result), /private/);
});

test('两版会员清单都失败时相同错误只显示一次，旧版可用时展开分组、子项并脱敏', async () => {
  const error = new TaskError('/vip/tasks: HTTP 403');
  const denied = await vip(error, error);
  assert.equal(denied.issue.match(/403/g).length, 1);
  const result = await vip(
    { code: 500 },
    {
      code: 200,
      data: {
        taskList: [
          {
            taskItems: [
              {
                currentInfo: {
                  name: '成长任务',
                  currentProgress: '2',
                  targetWorth: '2',
                  growthPoint: 5,
                },
                subList: [{ name: '子项' }],
              },
              { name: '普通任务', description: 'https://example.invalid/private' },
            ],
          },
        ],
      },
    },
  );
  assert.deepEqual(
    result.rows.map((item) => item.name),
    ['成长任务', '子项', '普通任务'],
  );
  assert.match(result.rows[0].detail, /进度 2.*成长值/);
  assert.equal(result.route, '/vip/tasks');
  assert.equal(result.rows[0].state, 'done');
  assert.match(result.rows[2].detail, /已隐藏/);
  assert.doesNotMatch(JSON.stringify(result), /private|example/);
});

test('会员登录已失效、需要安全确认或被限流时停止，不继续尝试旧接口', async () => {
  for (const response of [
    { code: 301 },
    { code: 401 },
    { code: -460 },
    { code: 200, data: { code: '-460' } },
    { code: 200, data: { code: 301 } },
    new TaskError('/vip/tasks/v1: code=-460'),
    { code: 429 },
  ]) {
    const calls = [];
    await assert.rejects(
      readTasks(
        taskSources('vip'),
        async (route) => {
          calls.push(route);
          if (response instanceof Error) throw response;
          return response;
        },
        () => {},
      ),
      response.code === 429 ? RateLimitError : { status: 422 },
    );
    assert.deepEqual(calls, ['/vip/tasks/v1']);
  }
});

test('黑胶权益区分身份、开通状态、空任务和未知结构，旧版列表仍可读', async () => {
  async function rights(data) {
    const sections = await readTasks(
      taskSources('musician'),
      async (route) => ({
        code: 200,
        data: route === '/musician/vip/tasks' ? data : [],
      }),
      () => {},
    );
    return sections.at(-1);
  }
  assert.match((await rights({ isMusician: false })).note, /未检测到音乐人/);
  assert.match((await rights({ hasOpen: false, canOpen: true })).note, /可开通/);
  assert.match((await rights({ hasOpen: true, hasFurtherTask: false })).note, /已开通.*未附/);
  assert.match((await rights({ hasFurtherTask: true })).issue, /无法识别/);
  assert.match((await rights({})).issue, /无法识别/);
  assert.equal(
    (await rights({ tasks: [{ name: '达标', missionStatus: '100' }] })).rows[0].state,
    'done',
  );
});

test('黑胶权益及其子任务有明确账号归属时必须和核验身份一致', async () => {
  for (const data of [
    { userId: 991, hasOpen: true },
    { hasOpen: true, furtherTask: { children: [{ name: '其他账号任务', userId: 991 }] } },
    { tasks: [{ currentInfo: { name: '其他账号任务', userId: 991 } }] },
  ]) {
    await assert.rejects(
      readTasks(
        taskSources('musician').slice(-1),
        async () => ({ code: 200, data }),
        () => {},
        992,
      ),
      { status: 422 },
    );
  }
});

test('非会员分组也先核对响应码与失败标志，不把失败内容当进度', async () => {
  const sections = await readTasks(
    taskSources('editor'),
    async (route) =>
      route.endsWith('/get')
        ? { code: 403, data: { signed: 1 } }
        : { code: 200, success: false, data: { status: 30 } },
    () => {},
  );
  assert.ok(sections.every((section) => Boolean(section.issue) && section.rows.length === 0));
});
