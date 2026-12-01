const test = require('node:test');
const assert = require('node:assert/strict');
const musicianTasksNew = require('../backend-api/module/musician_tasks_new');
const musicianMissionVisitPage = require('../backend-api/module/musician_mission_visit_page');
const dislikeList = require('../backend-api/module/dislike_list');
const djCategoryList = require('../backend-api/module/dj_category_list');
const mlogMycollect = require('../backend-api/module/mlog_mycollect');
const vipTasksV1 = require('../backend-api/module/vip_tasks_v1');
const vipGrowthpointGet = require('../backend-api/module/vip_growthpoint_get');
const vipGrowthpointGetall = require('../backend-api/module/vip_growthpoint_getall');

function routeFor(moduleName) {
  return `/${moduleName.replace(/_/g, '/')}`;
}

test('音乐人阶段任务路由使用精确路径和 weapi 加密', async () => {
  let captured;
  const response = { code: 200, data: { list: [] } };
  const result = await musicianTasksNew({}, async (...args) => {
    captured = args;
    return response;
  });

  assert.equal(captured[0], '/api/nmusician/workbench/mission/stage/list');
  assert.deepEqual(captured[1], {});
  assert.equal(captured[2].crypto, 'weapi');
  assert.equal(result, response);
});

test('音乐人任务页访问路由映射页面地址和任务ID', async () => {
  let captured;
  const response = { code: 200 };
  const result = await musicianMissionVisitPage(
    { pageUrl: 'https://music.163.com/creator', missionId: 'mission-1' },
    async (...args) => {
      captured = args;
      return response;
    },
  );

  assert.equal(routeFor('musician_mission_visit_page'), '/musician/mission/visit/page');
  assert.equal(captured[0], '/api/nmusician/workbench/mission/visit/page');
  assert.deepEqual(captured[1], {
    pageUrl: 'https://music.163.com/creator',
    missionId: 'mission-1',
  });
  assert.equal(captured[2].crypto, 'weapi');
  assert.equal(result, response);
});

test('不感兴趣列表使用 xeapi 且无需额外参数', async () => {
  let captured;
  await dislikeList({ cookie: 'fixture-cookie' }, async (...args) => {
    captured = args;
    return { code: 200 };
  });

  assert.equal(routeFor('dislike_list'), '/dislike/list');
  assert.equal(captured[0], '/api/music/dislike/get');
  assert.deepEqual(captured[1], {});
  assert.equal(captured[2].crypto, 'xeapi');
});

test('新版播客分类使用 xeapi 且无需登录参数', async () => {
  let captured;
  await djCategoryList({}, async (...args) => {
    captured = args;
    return { code: 200 };
  });

  assert.equal(routeFor('dj_category_list'), '/dj/category/list');
  assert.equal(captured[0], '/api/dj/radio/category/list');
  assert.deepEqual(captured[1], {});
  assert.equal(captured[2].crypto, 'xeapi');
});

test('我的播客收藏将分页和类型映射为上游字段', async () => {
  let captured;
  await mlogMycollect({ time: '123', limit: 1, type: '4' }, async (...args) => {
    captured = args;
    return { code: 200 };
  });

  assert.equal(routeFor('mlog_mycollect'), '/mlog/mycollect');
  assert.equal(captured[0], '/api/mlog/mycollect/bytime/get');
  assert.deepEqual(captured[1], { time: '123', limit: 1, mlogType: '4' });
  assert.equal(captured[2].crypto, 'xeapi');
});

test('我的播客收藏保留显式的零值游标和数量', async () => {
  let captured;
  await mlogMycollect({ time: 0, limit: 0, type: 0 }, async (...args) => {
    captured = args;
    return { code: 200 };
  });

  assert.deepEqual(captured[1], { time: 0, limit: 0, mlogType: 0 });
});

test('我的播客收藏仅对缺失参数应用平台默认值', async () => {
  let captured;
  await mlogMycollect({}, async (...args) => {
    captured = args;
    return { code: 200 };
  });

  assert.deepEqual(captured[1], { time: '-1', limit: 30, mlogType: 3 });
});

test('新版VIP任务清单路由为 /vip/tasks/v1，使用 xeapi 和平台字段', async () => {
  let captured;
  const response = { code: 200, data: { tasks: [] } };
  const result = await vipTasksV1({ id: '12345' }, async (...args) => {
    captured = args;
    return response;
  });

  assert.equal(routeFor('vip_tasks_v1'), '/vip/tasks/v1');
  assert.equal(captured[0], '/api/middle/vip/mission/user/progress/list');
  assert.deepEqual(captured[1], { taskType: 'app_vip_task_center', userId: '12345' });
  assert.equal(captured[2].crypto, 'xeapi');
  assert.equal(result, response);
});

test('VIP成长值按ID领取和一键领取使用各自的上游接口', async () => {
  const calls = [];
  const request = async (...args) => {
    calls.push(args);
    return { code: 200 };
  };

  await vipGrowthpointGet({ ids: 'task-a,task-b' }, request);
  await vipGrowthpointGetall({}, request);

  assert.equal(calls[0][0], '/api/vipnewcenter/app/level/task/reward/get');
  assert.deepEqual(calls[0][1], { taskIds: 'task-a,task-b' });
  assert.equal(calls[1][0], '/api/vipnewcenter/app/level/task/reward/getall');
  assert.deepEqual(calls[1][1], {});
});
