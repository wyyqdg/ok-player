'use strict';

const runtime = require('../task-runtime');
const { taskName, taskList, integer, checkTaskOwner, TaskOwnerError } = require('../daily/state');
const { musicianTasks, yunbeiTask, pendingReason, resolveSent } = require('../daily/tasks');
const { cleanText, PanelError } = require('./errors');
const { vipTasks, musicianRights } = require('./membership');
const { amount, taskFacts } = require('./task-facts');

function summary({ label, state, reason, progress, requirement, reward, hint }) {
  return {
    name: cleanText(label, 90),
    state,
    ...(progress ? { progress: cleanText(progress, 120) } : {}),
    ...(requirement && requirement !== label ? { requirement: cleanText(requirement, 120) } : {}),
    ...(reward ? { reward: cleanText(reward, 100) } : {}),
    ...(hint ? { hint: cleanText(hint, 160) } : {}),
    detail:
      state === 'ready'
        ? '符合列表条件，执行对应领奖任务时还会核对领取回执'
        : cleanText(reason, 160),
  };
}

function musicianRows(response, source) {
  return taskList(response).flatMap((task) => {
    const rows = musicianTasks(task, source);
    const stages = source === 'stages' ? task.userStageTargetList : null;
    const offset = rows.length - (stages?.length ?? 0);
    return rows.map((row, index) => {
      const stage = stages?.[index - offset];
      return { ...row, ...taskFacts(stage ?? task, task) };
    });
  });
}

const groups = {
  editor: [
    [
      '云小编签到',
      '/rep/ugc/user/get',
      (response) => {
        const signed = integer(response.data?.signed, '云小编签到状态');
        if (signed > 1) throw new runtime.TaskError('签到状态未知');
        return [
          {
            label: '每日签到',
            state: signed ? 'done' : 'manual',
            reason: signed ? '今日已签到' : '尚未签到，请在云小编活动页操作',
          },
        ];
      },
    ],
    [
      '云小编会员权益',
      '/rep/ugc/user/vip',
      (response) => {
        const status = integer(response.data?.status, '云小编会员进度');
        return [
          {
            label: '一日黑胶会员',
            state: status === 30 ? 'sent' : 'manual',
            reason:
              status === 30
                ? '今日已领取'
                : status === 20
                  ? '已达到领取条件，请在活动页领取'
                  : '请在活动页核对积分和领取条件',
          },
        ];
      },
    ],
  ],
  musician: [
    ['周期任务', '/musician/tasks', (response) => musicianRows(response, 'cycle')],
    ['阶段任务', '/musician/tasks/new', (response) => musicianRows(response, 'stages')],
    ['音乐人黑胶权益', '/musician/vip/tasks', musicianRights],
  ],
  vip: [
    ['会员任务 · 新版', '/vip/tasks/v1', vipTasks],
    ['会员任务 · 旧版', '/vip/tasks', vipTasks],
  ],
  yunbei: [
    [
      '全部任务',
      '/yunbei/tasks',
      (response) => taskList(response).map((task) => ({ ...yunbeiTask(task), ...taskFacts(task) })),
    ],
    [
      '待办 · 可能与全部任务重复',
      '/yunbei/tasks/todo',
      (response) =>
        taskList(response).map((task) => ({
          ...taskFacts(task),
          label: taskName(task),
          state: 'manual',
          reason: task.completed === true ? '请以全部任务中的奖励状态为准' : pendingReason(task),
        })),
    ],
    [
      '广告进度',
      '/yunbei/task/list/v1',
      ({ data }) => {
        const times = integer(data?.times, '广告次数');
        const total = amount(data.amount);
        const single = amount(data.singleAmount);
        const reward = [
          total !== null ? '今日累计 ' + total + ' 云贝' : '',
          single !== null ? '每次 ' + single + ' 云贝' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return [
          {
            label: '今日完成 ' + times + ' 次',
            reward,
            state: 'manual',
            reason: '仅查询进度，请在客户端操作',
          },
        ];
      },
    ],
  ],
};

function taskSources(group) {
  if (typeof group !== 'string' || !Object.hasOwn(groups, group))
    throw new PanelError(400, '请选择有效的任务分类');
  return groups[group];
}

function checkAccess(code) {
  if ([301, 401, '301', '401'].includes(code))
    throw new PanelError(422, '登录状态已失效，请重新登录该账号');
  if (code === -460 || code === '-460')
    throw new PanelError(422, '平台要求安全验证，请在 App 内核对后再查询');
}

function failureReason(error) {
  if (runtime.requiresVerification(error)) checkAccess(-460);
  if (runtime.requiresLogin(error)) checkAccess(301);
  if (!(error instanceof runtime.TaskError)) return '暂时无法连接任务接口，请稍后重试';
  const match = /(?:code=|HTTP )(-?\d{1,4})$/.exec(error.message);
  if (match) {
    const code = Number(match[1]);
    checkAccess(code);
    if (code === 403) return '平台拒绝访问（403），请核对该账号是否有此权限';
    if (code === 404) return '该任务接口暂不可用（404）';
    return '平台未返回可用数据（返回码 ' + code + '）';
  }
  if (/超时/.test(error.message)) return '任务查询超时，请稍后重试';
  if (/失败标志|内部失败码/.test(error.message)) return '平台返回失败，请稍后重试';
  if (/格式错误|响应|missing-or-invalid/.test(error.message))
    return '任务接口返回结构无法识别，请在 App 核对';
  return '任务接口暂不可用，请稍后重试';
}

function responseShape(data) {
  if (data == null) return '缺少 data';
  if (Array.isArray(data)) return 'data[] · ' + data.length + ' 条';
  if (typeof data !== 'object') return 'data 非对象';
  const known = ['userMissionProgressList', 'taskList', 'list', 'tasks']
    .filter((key) => Array.isArray(data[key]))
    .map((key) => 'data.' + key + '[] · ' + data[key].length + ' 条');
  if (data.furtherTask && typeof data.furtherTask === 'object') known.push('data.furtherTask');
  return known.join('，') || 'data 对象';
}

function vipSection(primary, backup) {
  if (!backup) return primary;
  if (backup.rows.length) {
    const reason = primary.issue ? '新版暂不可用' : '新版没有可显示的任务';
    return {
      ...backup,
      note: [reason + '，已显示旧版清单', backup.note].filter(Boolean).join(' · '),
    };
  }
  if (primary.note) return primary;
  if (backup.note) return backup;
  if (!primary.issue) return primary;
  if (!backup.issue) return { ...primary, issue: primary.issue + '；旧版未返回任务' };
  const issues = [...new Set([primary.issue, backup.issue].filter(Boolean))];
  return {
    title: '会员任务',
    route: primary.route + ' · ' + backup.route,
    shape: [primary.shape, backup.shape].filter(Boolean).join(' / '),
    rows: [],
    issue: issues.join('；'),
  };
}

async function readTasks(sources, request, check, userId) {
  const sections = [];
  for (const [title, route, parse] of sources) {
    check();
    const origin = { title, route };
    try {
      const response = await request(route);
      check();
      if (runtime.isRateLimited(response)) throw new runtime.RateLimitError();
      checkAccess(response?.data?.code);
      runtime.assertSuccess(response, title);
      checkTaskOwner(route, response, userId);
      origin.shape = responseShape(response.data);
      const parsed = parse(response, userId);
      const section = Array.isArray(parsed) ? { rows: parsed } : parsed;
      sections.push({ ...origin, ...section });
      if (sources === groups.vip && section.rows.length) break;
    } catch (error) {
      if (error instanceof PanelError) throw error;
      if (error instanceof TaskOwnerError) throw new PanelError(422, error.message);
      if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
      sections.push({ ...origin, rows: [], issue: failureReason(error) });
    }
  }
  check();
  const display = sources === groups.vip ? [vipSection(...sections)] : sections;
  const resolve = resolveSent(display.flatMap((section) => section.rows));
  return display.map((section) => ({
    ...section,
    rows: section.rows.map((row) => summary(resolve(row))),
  }));
}

module.exports = { taskSources, readTasks };
