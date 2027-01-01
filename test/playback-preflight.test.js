'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const filename = path.join(__dirname, '../lib/playback-checks.js');
const source = fs.readFileSync(filename, 'utf8');
const declaration = source.match(/^function existingProcesses\([^]*?^}/m);
assert.ok(declaration);

for (const code of ['EACCES', 'EPERM']) {
  test(`播放预检仅跳过确认属于其他系统用户的 ${code} 进程`, () => {
    for (const uid of [0, 1000]) {
      class PlaybackError extends Error {}
      const existingProcesses = vm.runInNewContext(`(${declaration[0]})`, {
        fs: {
          readdirSync: () => ['42'],
          readlinkSync() {
            throw Object.assign(new Error('PRIVATE_PROCESS_DETAILS'), { code });
          },
          statSync(file) {
            assert.equal(file, '/proc/42');
            return { uid };
          },
        },
        process: { pid: 123, getuid: () => 1000 },
        checkCancelled() {},
        PlaybackError,
        path,
      });
      if (uid !== 1000) assert.equal(existingProcesses().length, 0);
      else
        assert.throws(existingProcesses, (error) => {
          assert.ok(error instanceof PlaybackError);
          assert.match(error.message, /进程预检读取失败/);
          assert.equal(error.message.includes('PRIVATE_PROCESS_DETAILS'), false);
          return true;
        });
    }
  });
}
