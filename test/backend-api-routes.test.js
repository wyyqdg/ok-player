const test = require('node:test');
const assert = require('node:assert/strict');
const { catalog, handlerFor, invoke } = require('../lib/ncm/routes');
const runtime = require('../lib/task-runtime');
const musicianTasksNew = handlerFor('/musician/tasks/new');
const musicianMissionVisitPage = handlerFor('/musician/mission/visit/page');
const dislikeList = require('../backend-api/module/dislike_list');
const djCategoryList = require('../backend-api/module/dj_category_list');
const mlogMycollect = handlerFor('/mlog/mycollect');
const vipTasksV1 = require('../backend-api/module/vip_tasks_v1');
const vipGrowthpointGet = require('../backend-api/module/vip_growthpoint_get');
const vipGrowthpointGetall = require('../backend-api/module/vip_growthpoint_getall');

function routeFor(moduleName) {
  return `/${moduleName.replace(/_/g, '/')}`;
}

test('上游分享模块只传文字与资源，云豆、云贝按各自领取字段提交', async () => {
  const captured = [];
  const request = async (route, body) => {
    captured.push([route, body]);
    return { code: 200 };
  };
  await handlerFor('/share/resource')(
    { type: 'noresource', msg: '离线核验', imgFile: 'unused' },
    request,
  );
  await handlerFor('/musician/cloudbean/obtain')({ id: 23, period: 0 }, request);
  await handlerFor('/yunbei/task/finish')({ userTaskId: 19, depositCode: '008' }, request);
  assert.deepEqual(captured, [
    ['/api/share/friends/resource', { type: 'noresource', msg: '离线核验', id: '' }],
    ['/api/nmusician/workbench/mission/reward/obtain/new', { userMissionId: 23, period: 0 }],
    ['/api/usertool/task/point/receive', { userTaskId: 19, depositCode: '008' }],
  ]);
});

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

test('原生用户详情使用 uid，歌手主页使用独立的歌手 id 且不传登录信息', async () => {
  const calls = [];
  const request = async (path, body, options) => {
    calls.push([path, body, options.crypto, Boolean(options.cookie)]);
    return { status: 200, body: { code: 200 } };
  };
  for (const route of ['/user/detail', '/user/detail/new'])
    await invoke(route, { uid: 820, cookie: 'MUSIC_U=offline' }, request);
  await invoke('/artist/detail', { id: 410 }, request);
  assert.deepEqual(calls, [
    ['/api/v1/user/detail/820', {}, 'weapi', true],
    ['/api/w/v1/user/detail/820', { all: 'true', userId: 820 }, 'eapi', true],
    ['/api/artist/head/info/get', { id: 410 }, '', false],
  ]);
  assert.throws(() => handlerFor('/musician/role'), /未注册/);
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

test('面板四类任务清单的十条只读路由都指向预期的上游模块，只有新版会员需要用户 ID', async () => {
  const { taskSources } = require('../lib/panel/tasks');
  const routes = ['musician', 'vip', 'yunbei', 'editor'].flatMap(taskSources);
  const calls = [];
  for (const [, route] of routes) {
    const params = { cookie: 'MUSIC_U=offline' };
    if (route === '/vip/tasks/v1') params.id = 820;
    await invoke(route, params, async (uri, body, options) => {
      assert.equal(options.cookie.MUSIC_U, 'offline');
      calls.push([uri, body, options.crypto]);
      return { status: 200, body: { code: 200 } };
    });
  }
  assert.deepEqual(calls, [
    ['/api/nmusician/workbench/mission/cycle/list', {}, 'weapi'],
    ['/api/nmusician/workbench/mission/stage/list', {}, 'weapi'],
    ['/api/nmusician/workbench/special/right/vip/info', {}, 'eapi'],
    [
      '/api/middle/vip/mission/user/progress/list',
      { taskType: 'app_vip_task_center', userId: 820 },
      'xeapi',
    ],
    ['/api/vipnewcenter/app/level/task/list', {}, 'weapi'],
    ['/api/usertool/task/list/all', {}, 'weapi'],
    ['/api/usertool/task/todo/query', {}, 'weapi'],
    ['/api/ad/power/yunbei/distribution/list', {}, 'weapi'],
    ['/api/rep/ugc/user/get', {}, 'eapi'],
    ['/api/rep/ugc/user/vip', {}, 'eapi'],
  ]);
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

test('接口目录覆盖上游完整注册表，仅增加本地音乐人兼容接口', async () => {
  const { getModulesDefinitions } = require('../backend-api/server');
  const path = require('node:path');
  const definitions = await getModulesDefinitions(
    path.join(__dirname, '../backend-api/module'),
    { 'daily_signin.js': '/daily_signin' },
    false,
  );
  const { taskSources } = require('../lib/panel/tasks');
  const registeredVip = definitions.find(({ identifier }) => identifier === 'vip_tasks_v1');
  assert.equal(registeredVip?.route, '/vip/tasks/v1');
  assert.equal(taskSources('vip')[0][1], registeredVip.route);
  assert.deepEqual(
    catalog
      .filter((entry) => !entry.local)
      .map((entry) => entry.path)
      .sort(),
    definitions.map((entry) => entry.route).sort(),
  );
  assert.equal(new Set(catalog.map((entry) => entry.path)).size, catalog.length);
  for (const entry of catalog) {
    assert.equal(typeof handlerFor(entry.path), 'function', entry.path);
    assert.ok(entry.title && entry.title !== entry.name, entry.path);
  }
  assert.throws(() => handlerFor('/unregistered'));
});

test('私人 FM、一起听来源和列表字段与新上游对齐', async () => {
  const calls = [];
  const capture = async (...args) => {
    calls.push(args);
    return { code: 200 };
  };
  await handlerFor('/radio/fm/personal')({}, capture);
  await handlerFor('/listentogether/room/create')({ refer: 'search_music' }, capture);
  const sync = handlerFor('/listentogether/sync/list/command');
  await sync({ randomList: ' 1,,2 ', displayList: '2, 1' }, capture);
  assert.equal(calls[0][0], '/api/v1/radio/get');
  assert.equal(calls[1][1].refer, 'search_music');
  const list = JSON.parse(calls[2][1].playlistParam);
  assert.deepEqual(list.randomList, ['1', '2']);
  assert.deepEqual(list.displayList, ['2', '1']);
  assert.throws(() => sync({ randomList: '', displayList: '2' }, capture));
});

test('签到和只读核验所用上游路径都存在', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const modules = [
    'daily-ctl.js',
    'lib/task-runtime.js',
    'lib/panel/artist-profile.js',
    'lib/panel/bindings.js',
    'lib/panel/tasks.js',
    'lib/playback-checks.js',
    'lib/solo-playback.js',
    'lib/together-playback.js',
  ];
  const daily = path.resolve(__dirname, '../lib/daily');
  if (fs.existsSync(daily))
    modules.push(
      ...fs
        .readdirSync(daily)
        .filter((file) => file.endsWith('.js'))
        .map((file) => 'lib/daily/' + file),
    );
  const used = new Set();
  for (const file of modules) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const [, endpoint] of source.matchAll(/['"](\/[a-z0-9_/-]+)['"]/g)) {
      if (/^\/(proc|tmp)(\/|$)/.test(endpoint)) continue;
      used.add(endpoint);
    }
  }
  assert.ok(used.size >= 20);
  for (const endpoint of used) assert.equal(typeof handlerFor(endpoint), 'function', endpoint);
});

test('内置上游只还原每日签到明确的重复回执，其他失败不当成成功', async () => {
  const duplicate = { status: 400, body: { code: -2, msg: '重复签到' } };
  const reject = (error) => async () => {
    throw error;
  };
  assert.deepEqual(await invoke('/daily_signin', { type: 1 }, reject(duplicate)), duplicate.body);
  await assert.rejects(
    invoke(
      '/daily_signin',
      {},
      reject({
        ...duplicate,
        body: { ...duplicate.body, success: false },
      }),
    ),
    /失败标志/,
  );
  for (const error of [
    { ...duplicate, status: 502 },
    { status: 400, body: { code: -2, msg: '未知错误' } },
    { status: 400, body: { code: 1000, msg: '重复签到' } },
  ])
    await assert.rejects(
      invoke('/daily_signin', { type: 1 }, reject(error)),
      (value) => value === error,
    );
  await assert.rejects(
    invoke('/user/account', {}, reject(duplicate)),
    (value) => value === duplicate,
  );
});

test('五项签到实际加载上游模块，检查调用路径、身份隔离和 VIP 双回执', async () => {
  const calls = [];
  const request = async (uri, payload, options) => {
    calls.push({ uri, payload });
    assert.equal(options.cookie.fixture, 'A3');
    return { status: 200, body: { code: 200 }, cookie: [] };
  };
  for (const route of [
    '/daily_signin',
    '/vip/sign',
    '/yunbei/sign',
    '/vip/growthpoint/getall',
    '/musician/sign',
  ]) {
    const result = await invoke(route, { type: 1, cookie: 'fixture=A3' }, request);
    assert.equal(result.code, 200);
    if (route === '/vip/sign') {
      assert.equal(result.signed, true);
      assert.equal(result.taskSign.code, 200);
      assert.equal(result.checkinDetail.code, 200);
    }
  }
  assert.deepEqual(calls[0].payload, { type: 1 });
  assert.deepEqual(
    calls.map((item) => item.uri),
    [
      '/api/point/dailyTask',
      '/api/vip-center-bff/task/sign',
      '/api/vipnewcenter/app/level/user/checkin/history/detail',
      '/api/pointmall/user/sign',
      '/api/vipnewcenter/app/level/task/reward/getall',
      '/api/creator/user/access',
    ],
  );
});

test('VIP 两步签到首个子请求要求安全验证时不继续读取打卡详情', async () => {
  let calls = 0;
  await assert.rejects(
    invoke('/vip/sign', {}, async () => {
      calls++;
      return { status: 200, body: { code: 200, data: { code: -460 } } };
    }),
    /安全验证/,
  );
  assert.equal(calls, 1);
});

test('内置 VIP 两步签到登录失效时停止后续子请求，不丢失会话失效分类', async () => {
  const calls = [];
  await assert.rejects(
    invoke('/vip/sign', {}, async (uri) => {
      calls.push(uri);
      throw { status: 400, body: { code: 301, message: 'PRIVATE_RESPONSE' } };
    }),
    (error) => {
      assert.ok(error instanceof runtime.SessionError);
      assert.equal(error.message.includes('PRIVATE_RESPONSE'), false);
      return true;
    },
  );
  assert.equal(calls.length, 1);
});

test('上游复合模块的首个子请求触发限流后，不继续后面的请求', async () => {
  const { RateLimitError } = require('../lib/task-runtime');
  for (const failed of [
    { status: 200, body: { code: 429 } },
    { status: 429 },
    { status: 200, body: { code: 200, data: { code: '429' } } },
  ]) {
    let requests = 0;
    await assert.rejects(
      invoke('/vip/sign', {}, async () => {
        requests++;
        return failed;
      }),
      RateLimitError,
    );
    assert.equal(requests, 1);
  }
  await assert.rejects(
    invoke('/daily_signin', {}, async () => {
      throw { status: 400, body: { code: 429, msg: 'fixture response' } };
    }),
    RateLimitError,
  );
});

test('短信发送和登录使用上游封装，区号、验证码与会话字段可传递', async () => {
  const phone = '2025550100';
  const captcha = '001234';
  const sent = await invoke('/captcha/sent', { phone, ctcode: '1' }, async (uri, payload) => {
    assert.equal(uri, '/api/sms/captcha/sent');
    assert.equal(payload.cellphone, phone);
    assert.equal(payload.ctcode, '1');
    return { status: 200, body: { code: 200, data: true }, cookie: [] };
  });
  assert.equal(sent.data, true);
  const login = await invoke(
    '/login/cellphone',
    { phone, countrycode: '1', captcha },
    async (uri, payload) => {
      assert.equal(uri, '/api/w/login/cellphone');
      assert.equal(payload.phone, phone);
      assert.equal(payload.countrycode, '1');
      assert.equal(payload.captcha, captcha);
      return { status: 200, body: { code: 200 }, cookie: ['MUSIC_U=offline', '__csrf=fixture'] };
    },
  );
  assert.match(Reflect.get(login, 'cookie'), /MUSIC_U=offline/);
  assert.match(Reflect.get(login, 'cookie'), /__csrf=fixture/);
});

test('扫码登录使用真实上游封装和本地二维码生成，所有网络由替身接管', async () => {
  const request = async (uri, payload) => {
    assert.equal(payload.type, 3);
    if (uri === '/api/login/qrcode/unikey') {
      return { status: 200, body: { code: 200, unikey: 'offline-key' }, cookie: [] };
    }
    assert.equal(uri, '/api/login/qrcode/client/login');
    assert.equal(payload.key, 'offline-key');
    return { status: 200, body: { code: 803 }, cookie: ['fixture=offline'] };
  };
  const key = (await invoke('/login/qr/key', {}, request)).data.unikey;
  const image = await invoke('/login/qr/create', { key, qrimg: true }, request);
  assert.ok(image.data.qrimg.startsWith('data:image/png;base64,'));
  const result = await invoke('/login/qr/check', { key }, request);
  assert.equal(result.code, 803);
  const loginCookie = Reflect.get(result, 'cookie');
  assert.equal(loginCookie, 'fixture=offline');
  assert.deepEqual(
    await invoke('/user/account', { cookie: loginCookie }, async (_uri, _payload, options) => {
      assert.equal(options.cookie.fixture, 'offline');
      return { status: 200, body: { code: 200, profile: { userId: 42 } }, cookie: [] };
    }),
    { code: 200, profile: { userId: 42 } },
  );
});
