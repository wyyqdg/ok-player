'use strict';

const path = require('node:path');
const runtime = require('./lib/task-runtime');
const { runDaily } = require('./lib/daily');
const { snapshotStatus, savedState } = require('./lib/daily/state');

if (require.main === module) {
  const stateDir = process.env.PROJECT_STATE_DIR || path.join(__dirname, '.monkeycode');
  const args = process.argv.slice(2).filter((arg) => arg !== '--lock-held');
  const profiles = args.filter((arg) => arg.startsWith('--profile='));
  const profile = profiles.length ? profiles[0].slice(10) : 'full';
  if (profiles.length) args.splice(args.indexOf(profiles[0]), 1);
  runtime.runCli(
    async ({ signal }) => {
      if (
        profiles.length > 1 ||
        args.length > 1 ||
        args.some((arg) => !['--check', '--status', '--help'].includes(arg))
      )
        throw new runtime.TaskError('参数格式错误，请使用 --help');
      if (args.includes('--help'))
        return runtime.result(
          'completed',
          'node daily-ctl.js [--profile=signin|basic|musician|cloudbean|yunbei|growth|rewards|full] [--check | --status]；退出码0=完成，2=待完成，1=失败，75=总控占用',
        );
      if (args.includes('--status')) {
        const state = savedState(runtime.readJson(path.join(stateDir, 'daily-state.json')));
        const historical = state && state.date !== runtime.getCnDate();
        return runtime.result(
          historical ? 'pending' : state ? snapshotStatus(state) : 'pending',
          state ? '最近一次总控记录' : '尚无总控记录',
          state
            ? {
                date: state.date,
                historical: Boolean(historical),
                finished: Boolean(state.finished),
                updatedAt: state.updatedAt,
                stages: state.stages,
              }
            : {},
        );
      }
      const readOnly = args.includes('--check');
      return runDaily({
        stateDir,
        signal,
        readOnly,
        profile,
        autoStopMinutes: Number(process.env.DAILY_STOP_AFTER_MINUTES || 0),
        settle: {
          attempts: Number(process.env.DAILY_SETTLE_ATTEMPTS ?? 6),
          intervalMs: Number(process.env.DAILY_SETTLE_INTERVAL_MS ?? 25000),
        },
        ...(readOnly ? {} : { playback: require('./lib/playback-launcher').launchPlayback }),
      });
    },
    { lockName: 'daily-ctl', stateDir },
  );
}

module.exports = { runDaily };
