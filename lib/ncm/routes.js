'use strict';

const fs = require('node:fs');
const path = require('node:path');
const descriptions = require('./descriptions.json');
const upstream = path.join(__dirname, '../../backend-api/module');
const modules = new Map();
for (const file of fs.readdirSync(upstream).sort()) {
  if (!file.endsWith('.js')) continue;
  const name = file.slice(0, -3);
  const route = name === 'daily_signin' ? '/daily_signin' : '/' + name.replaceAll('_', '/');
  if (modules.has(route)) throw new Error('上游路由重复: ' + route);
  modules.set(route, name);
}

const visit = '/musician/mission/visit/page';
const catalog = [...modules].map(([path, name]) => ({
  path,
  name,
  title: descriptions[path] || name,
}));
if (!modules.has(visit))
  catalog.push({
    path: visit,
    name: 'musician_mission_visit_page',
    title: '音乐人任务页访问',
    local: true,
  });

function songList(value) {
  if (typeof value !== 'string') throw new TypeError('歌单需要逗号分隔的 ID');
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!ids.length) throw new TypeError('歌单不能为空');
  return ids.join(',');
}

function handlerFor(route) {
  const name = modules.get(route);
  if (!name) {
    if (route !== visit) throw new Error('未注册的接口');
    const createOption = require('../../backend-api/util/option');
    return (query, request) =>
      request(
        '/api/nmusician/workbench/mission/visit/page',
        { pageUrl: query.pageUrl || '', missionId: query.missionId || '' },
        createOption(query, 'weapi'),
      );
  }
  const handler = require(path.join(upstream, name + '.js'));
  switch (name) {
    case 'musician_tasks_new':
      return (query, request) => handler(query, (uri, ...args) => request(uri.trim(), ...args));
    case 'mlog_mycollect':
      return (query, request) =>
        handler(query, (uri, data, options) =>
          request(
            uri,
            {
              ...data,
              time: query.time ?? data.time,
              limit: query.limit ?? data.limit,
              mlogType: query.type ?? data.mlogType,
            },
            options,
          ),
        );
    case 'listentogether_room_create':
      return (query, request) =>
        handler(query, (uri, data, options) =>
          request(uri, { ...data, refer: query.refer || data.refer }, options),
        );
    case 'listentogether_sync_list_command':
      return (query, request) =>
        handler(
          {
            ...query,
            randomList: songList(query.randomList),
            displayList: songList(query.displayList),
          },
          request,
        );
    default:
      return handler;
  }
}

async function invoke(route, params, request) {
  const runtime = require('../task-runtime');
  const { cookieToJson } = require('../../backend-api/util');
  const cookie = typeof params.cookie === 'string' ? cookieToJson(params.cookie) : params.cookie;
  let response;
  let blocked;
  const guarded = async (...args) => {
    if (blocked) throw blocked;
    try {
      const result = await request(...args);
      if (runtime.isRateLimited(result)) throw new runtime.RateLimitError();
      if (runtime.requiresVerification(result)) throw new runtime.VerificationError();
      if (runtime.requiresLogin(result)) throw new runtime.SessionError();
      return result;
    } catch (error) {
      if (runtime.isRateLimited(error)) blocked = new runtime.RateLimitError();
      else if (runtime.requiresVerification(error)) blocked = new runtime.VerificationError();
      else if (runtime.requiresLogin(error)) blocked = new runtime.SessionError();
      throw blocked ?? error;
    }
  };
  try {
    response = await handlerFor(route)({ ...params, cookie }, guarded);
  } catch (error) {
    if (blocked) throw blocked;
    if (error?.status === 400 && runtime.isDailyDuplicate(route, error.body))
      return runtime.assertSuccess(error.body, route, [-2]);
    throw error;
  }
  if (blocked) throw blocked;
  if (runtime.isRateLimited(response)) throw new runtime.RateLimitError();
  if (
    response?.status !== 200 ||
    !response.body ||
    typeof response.body !== 'object' ||
    Array.isArray(response.body)
  ) {
    throw new Error('上游响应无效');
  }
  return response.body;
}

module.exports = { catalog, handlerFor, invoke };
