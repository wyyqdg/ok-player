'use strict';

const runtime = require('../task-runtime');
const { taskList, taskName, integer } = require('../daily/state');
const { musicianTasks, yunbeiTask, pendingReason, resolveSent } = require('../daily/tasks');
const { cleanText, PanelError } = require('./errors');

function summary({ label, state, reason }) {
  return {
    name: cleanText(label, 90),
    state,
    detail: state === 'ready' ? '符合列表条件，运行「签到与领奖」时还会核对领取回执' : reason,
  };
}

function readList(response) {
  return taskList(response, true);
}

function manual(task, musician = false) {
  const done = musician ? [100, '100'].includes(task.missionStatus) : task.completed === true;
  return {
    label: taskName(task),
    state: done ? 'done' : 'manual',
    reason: done ? '任务已完成，不代表权益已领取' : '请在 App 对应的会员权益页核对要求和进度',
  };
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
    [
      '周期任务',
      '/musician/tasks',
      (response) => taskList(response, true).flatMap((task) => musicianTasks(task, 'cycle')),
    ],
    [
      '阶段任务',
      '/musician/tasks/new',
      (response) => taskList(response, true).flatMap((task) => musicianTasks(task, 'stages')),
    ],
    [
      '音乐人黑胶权益',
      '/musician/vip/tasks',
      (response) => readList(response).map((task) => manual(task, true)),
    ],
  ],
  vip: [
    [
      '会员任务 · 新版',
      '/vip/tasks/v1',
      (response) => readList(response).map((task) => manual(task)),
    ],
    ['会员任务 · 旧版', '/vip/tasks', (response) => readList(response).map((task) => manual(task))],
  ],
  yunbei: [
    ['全部任务', '/yunbei/tasks', (response) => taskList(response).map(yunbeiTask)],
    [
      '待办 · 可能与全部任务重复',
      '/yunbei/tasks/todo',
      (response) =>
        readList(response).map((task) => ({
          label: taskName(task),
          state: 'manual',
          reason: task.completed === true ? '请以全部任务中的奖励状态为准' : pendingReason(task),
        })),
    ],
    [
      '广告进度',
      '/yunbei/task/list/v1',
      (response) => [
        {
          label: '今日完成 ' + integer(response.data?.times, '广告次数') + ' 次',
          state: 'manual',
          reason: '仅查询进度，请在客户端操作',
        },
      ],
    ],
  ],
};

function taskSources(group) {
  if (typeof group !== 'string' || !Object.hasOwn(groups, group))
    throw new PanelError(400, '请选择有效的任务分类');
  return groups[group];
}

async function readTasks(sources, request, check) {
  const sections = [];
  for (const [title, route, parse] of sources) {
    check();
    try {
      const response = runtime.assertSuccess(await request(route), '任务清单');
      const rows = parse(response);
      sections.push({ title, rows });
    } catch (error) {
      if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
      sections.push({ title, rows: [], issue: '暂时无法读取，请核对账号权限或稍后再试' });
    }
  }
  check();
  const resolve = resolveSent(sections.flatMap((section) => section.rows));
  return sections.map((section) => ({
    ...section,
    rows: section.rows.map((row) => summary(resolve(row))),
  }));
}

module.exports = { taskSources, readTasks };
