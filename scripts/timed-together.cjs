'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const runtime = require('../lib/task-runtime');
const { runTogether } = require('../lib/together-playback');
const { playMedia } = require('../lib/media-playback');

const stateDir = path.join(runtime.ROOT_DIR, '.monkeycode');
const reportFile = path.join(stateDir, 'timed-together-result.json');
const durationSeconds = Number(process.env.TIMED_PLAYBACK_SECONDS || 900);
if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 900)
  throw new runtime.TaskError('定时播放秒数需在1至900之间');

function closePreviews() {
  const stopped = [];
  for (const item of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(item)) continue;
    try {
      const command = fs.readFileSync(`/proc/${item}/cmdline`, 'utf8').replaceAll('\0', ' ');
      if (
        command.startsWith('node /workspace/lib/listen-status-server.js') ||
        command.startsWith('node /workspace/frontend/node_modules/.bin/../vite/bin/vite.js')
      ) {
        process.kill(Number(item), 'SIGTERM');
        stopped.push(Number(item));
      }
    } catch {
      // Processes can exit between enumeration and inspection.
    }
  }
  return stopped;
}

runtime.runCli(
  async ({ signal }) => {
    const controller = new AbortController();
    const playbackSignal = AbortSignal.any([signal, controller.signal]);
    const rawApi = runtime.createApi();
    const report = {
      createdAt: new Date().toISOString(),
      requestedSeconds: durationSeconds,
      startedAt: null,
      stoppedAt: null,
      roomId: null,
      members: [],
      tracks: [],
      completedSongs: 0,
      seconds: { account1: 0, account2: 0 },
    };
    const save = () => runtime.writeJson(reportFile, report);
    let timer;
    const ceiling = setTimeout(() => controller.abort(), 20 * 60 * 1000);
    let currentTrack;
    let streamIndex = 0;
    const api = async (endpoint, parameters) => {
      const retryable =
        /^\/(user\/account|artist\/songs|song\/url|listentogether\/(status|room\/check|heatbeat|end))$/.test(
          endpoint,
        );
      for (let attempt = 0; ; attempt++) {
        try {
          return await rawApi(endpoint, parameters);
        } catch (error) {
          if (!retryable || !/HTTP 50[234]|请求超时/.test(error.message) || attempt >= 2)
            throw error;
          console.log(
            JSON.stringify({
              event: 'api-retry',
              endpoint,
              attempt: attempt + 1,
              reason: error.message,
            }),
          );
          await sleep(1000 * (attempt + 1));
        }
      }
    };
    let outcome;
    try {
      outcome = await runTogether({
        api,
        accounts: runtime.loadAccounts(),
        signal: playbackSignal,
        stateDir,
        log(event) {
          console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));
          if (event.event === 'room-ready') {
            report.roomId = event.roomId;
            report.members = event.members;
          }
          if (event.event === 'song-start') {
            currentTrack = {
              songId: event.songId,
              songName: event.songName,
              seconds: { account1: 0, account2: 0 },
              completed: false,
              scrobble: 'not-reported',
            };
            report.tracks.push(currentTrack);
            streamIndex = 0;
          }
          if (event.event === 'song-completed') {
            currentTrack.completed = true;
            currentTrack.scrobble = event.scrobble;
            report.completedSongs++;
          }
          save();
        },
        playMedia(options) {
          const track = currentTrack;
          const account = streamIndex++ === 0 ? 'account1' : 'account2';
          return playMedia({
            ...options,
            onProgress(seconds) {
              if (!report.startedAt && seconds > 0) {
                report.startedAt = new Date().toISOString();
                timer = setTimeout(() => controller.abort(), durationSeconds * 1000);
                console.log(
                  JSON.stringify({
                    event: 'fifteen-minute-countdown-started',
                    at: report.startedAt,
                  }),
                );
              }
              track.seconds[account] = seconds;
              options.onProgress(seconds);
              save();
            },
          });
        },
      });
    } finally {
      clearTimeout(timer);
      clearTimeout(ceiling);
      report.stoppedAt = new Date().toISOString();
      report.elapsedSeconds = report.startedAt
        ? (Date.parse(report.stoppedAt) - Date.parse(report.startedAt)) / 1000
        : 0;
      for (const account of ['account1', 'account2'])
        report.seconds[account] = report.tracks.reduce(
          (sum, track) => sum + track.seconds[account],
          0,
        );
      report.outcome = outcome;
      report.previewsStopped =
        process.env.TIMED_KEEP_PREVIEWS === '1' ? [] : closePreviews();
      save();
      console.log(JSON.stringify({ event: 'timed-session-finished', report }));
    }
    return runtime.result(
      report.elapsedSeconds >= durationSeconds && outcome?.details?.roomEnded
        ? 'completed'
        : 'failed',
      '定时播放结束，详见实际播放和房间关闭记录',
      report,
    );
  },
  { lockName: 'listen-loop', stateDir },
);
