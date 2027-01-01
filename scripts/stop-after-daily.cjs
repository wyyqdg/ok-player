'use strict';

const runtime = require('../lib/task-runtime');
const { stopAfter } = require('../lib/playback-auto-stop');

if (require.main === module) {
  Promise.resolve()
    .then(() =>
      stopAfter({
        stateDir: runtime.cliStateDir(),
        minutes: Number(process.argv[2]),
        ...(process.env.PROJECT_STOP_WORKERS
          ? { snapshot: JSON.parse(process.env.PROJECT_STOP_WORKERS) }
          : {}),
      }),
    )
    .then(() => console.log('自动停止检查完成；未匹配的实例保留，不影响其他播放或服务'))
    .catch(() => {
      console.error('自动停止未完成，请核对当前播放实例与数据目录');
      process.exitCode = 1;
    });
}
