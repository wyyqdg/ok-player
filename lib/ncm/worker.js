'use strict';

const { parentPort } = require('node:worker_threads');
const { invoke } = require('./routes');
const { requiresVerification, requiresLogin } = require('../task-runtime');
const ready = require('../../backend-api/generateConfig')();

parentPort.on('message', async ({ id, route, params, expires }) => {
  try {
    await ready;
    const request = require('../../backend-api/util/request');
    const data = await invoke(route, params, (uri, payload, options) => {
      const timeout = expires - Date.now();
      if (timeout <= 0) throw new Error('请求已过期');
      return request(uri, payload, { ...options, timeout });
    });
    parentPort.postMessage({ id, data });
  } catch (error) {
    parentPort.postMessage({
      id,
      status: Number.isInteger(error?.status) ? error.status : 0,
      verificationRequired: requiresVerification(error),
      loginRequired: requiresLogin(error),
    });
  }
});
