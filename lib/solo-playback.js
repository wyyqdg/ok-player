'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const runtime = require('./task-runtime');
const { checkPlayback } = require('./playback-checks');

const fail = (message) => new runtime.TaskError(message);
const defaultMedia = (options) => require('./media-playback').playMedia(options);
const defaultWait = (ms, signal) => sleep(ms, undefined, { signal });

async function cancellable(operation, signal) {
  signal?.throwIfAborted();
  let onAbort;
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        signal?.throwIfAborted();
        return operation();
      }),
      new Promise((resolve, reject) => {
        if (!signal) return;
        onAbort = () => reject(fail('所选账号播放已取消'));
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function positiveId(value) {
  if (
    !['number', 'string'].includes(typeof value) ||
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) <= 0
  ) {
    throw fail('所选账号或歌曲 ID 无效');
  }
  return Number(value);
}

function ledgerDate(value) {
  if (typeof value !== 'string') throw fail('每日账本日期无效');
  const match =
    value.match(/^(\d{4})-(\d{2})-(\d{2})$/) || value.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (!match) throw fail('每日账本日期无效');
  const date = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
    throw fail('每日账本日期无效');
  return date;
}

async function runSolo(
  mode,
  {
    api,
    account,
    stateDir = runtime.cliStateDir(),
    leaseDir = stateDir,
    signal,
    now = () => new Date(),
    playMedia = defaultMedia,
    wait = defaultWait,
    log = () => {},
  } = {},
) {
  const details = { mode, totalPlayed: 0, seconds: 0, playback: [] };
  let lock;
  let lockFile;
  try {
    if (!['private-fm', 'random'].includes(mode)) throw fail('所选账号播放模式无效');
    for (const fn of [api, now, playMedia, wait, log]) {
      if (typeof fn !== 'function') throw fail('需要有效的 API、时钟、媒体、等待和日志函数');
    }
    signal?.throwIfAborted();
    if (!account || typeof account.cookie !== 'string' || !account.cookie.trim())
      throw fail('需要已核验的播放账号配置');
    if (typeof account.id !== 'string' || !/^account[1-9]\d{0,8}$/.test(account.id))
      throw fail('播放账号位置无效');
    details.accounts = { [account.id]: positiveId(account.userId) };
    const request = async (endpoint, parameters = {}) =>
      runtime.assertSuccess(
        await cancellable(() => api(endpoint, { ...parameters, cookie: account.cookie }), signal),
        endpoint,
      );
    const pause = (ms) => cancellable(() => wait(ms, signal), signal);
    const dateNow = () => {
      const instant = now();
      if (!(instant instanceof Date) || !Number.isFinite(instant.getTime()))
        throw fail('北京时间时钟无效');
      return runtime.getCnDate(instant);
    };
    const inspect = async () => {
      const observed = await cancellable(
        () =>
          checkPlayback('private-fm', {
            api: request,
            account,
            leaseDir,
            signal,
            now,
          }),
        signal,
      );
      details.progress = observed.details.progress;
      if (observed.status === 'failed') throw fail(observed.message);
      return observed;
    };

    let daily;
    let played;
    let dailyFile;
    let songsFile;
    let startDate;
    if (mode === 'private-fm') {
      const observed = await inspect();
      if (observed.status === 'completed')
        return runtime.result('completed', '所选账号私人FM平台进度已完成', details);
      // A process precheck can block observation; do not start competing playback.
      if (!observed.details.progress) return runtime.result('pending', observed.message, details);
    } else {
      if (typeof stateDir !== 'string' || !stateDir.trim()) throw fail('状态目录无效');
      fs.mkdirSync(stateDir, { recursive: true });
      lockFile = path.join(stateDir, 'a3-playback.lock');
      try {
        lock = fs.openSync(lockFile, 'wx', 0o600);
      } catch (error) {
        if (error.code === 'EEXIST')
          return runtime.result(
            'pending',
            '所选账号随机播放账本已锁定，请核对运行中的任务',
            details,
          );
        throw error;
      }
      dailyFile = path.join(stateDir, 'a3-daily-count.json');
      songsFile = path.join(stateDir, 'a3-played-songs.json');
      daily = runtime.readJson(dailyFile, { date: null, count: 0 });
      if (!daily || !Number.isSafeInteger(daily.count) || daily.count < 0)
        throw fail('每日账本 count 必须为非负整数');
      if (daily.date !== null) daily.date = ledgerDate(daily.date);
      else if (fs.existsSync(dailyFile)) throw fail('每日账本日期无效');
      const songs = runtime.readJson(songsFile, []);
      if (!Array.isArray(songs)) throw fail('歌曲账本需要为 ID 数组');
      played = new Set(songs.map(positiveId));
      startDate = dateNow();
      if (daily.date > startDate) throw fail('每日账本日期晚于当前北京时间');
      daily = { date: startDate, count: daily.date === startDate ? daily.count : 0 };
      details.budget = { ...daily, limit: 200 };
      if (daily.count >= 200)
        return runtime.result('completed', '所选账号今日200首预算已用尽', details);
    }

    const queue = [];
    const songNames = new Map();
    const attempted = new Set();
    let emptyAttempts = 0;
    let attempts = 0;
    while (mode === 'random' ? daily.count < 200 : attempts < 40) {
      signal?.throwIfAborted();
      if (mode === 'random' && dateNow() !== startDate)
        return runtime.result('pending', '北京时间已跨日，请重新启动随机播放', details);
      if (!queue.length) {
        const response = await request('/radio/fm/personal');
        if (!Array.isArray(response.data)) throw fail('私人FM队列缺少歌曲数组');
        for (const song of response.data) {
          const id = positiveId(song?.id);
          songNames.set(id, typeof song.name === 'string' ? song.name : String(id));
          if (mode === 'random' && (played.has(id) || attempted.has(id))) continue;
          if (!queue.includes(id)) queue.push(id);
        }
        if (!queue.length) {
          if (++emptyAttempts >= 5) break;
          await pause(1000);
          continue;
        }
        emptyAttempts = 0;
      }
      const id = queue.shift();
      attempted.add(id);
      attempts++;
      const response = await request('/song/url', { id });
      const media = response.data?.find?.((item) => Number(item.id) === id);
      if (
        !media?.url ||
        media.freeTrialInfo ||
        (media.code !== undefined && ![200, '200'].includes(media.code))
      )
        throw fail('歌曲缺少完整可用的媒体 URL');
      let url;
      try {
        url = new URL(media.url);
      } catch {
        throw fail('媒体 URL 无效');
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw fail('媒体 URL 无效');
      if (mode === 'random' && dateNow() !== startDate)
        return runtime.result('pending', '北京时间已跨日，请重新启动随机播放', details);
      log({ event: 'song-start', mode, songId: id, songName: songNames.get(id) });
      const playback = await cancellable(() => playMedia({ url: url.href, signal }), signal);
      if (
        typeof playback?.completed !== 'boolean' ||
        !Number.isFinite(playback.seconds) ||
        playback.seconds < 0 ||
        (playback.completed && playback.seconds === 0)
      )
        throw fail('媒体完成结果无效');
      signal?.throwIfAborted();
      details.playback.push({
        songId: id,
        seconds: playback.seconds,
        completed: playback.completed,
      });
      if (!playback.completed)
        return runtime.result('pending', '所选账号媒体播放未完整完成', details);
      if (mode === 'random' && dateNow() !== startDate)
        return runtime.result('pending', '北京时间已跨日，本曲未计入每日账本', details);
      const receipt = await request('/scrobble/v1', {
        id,
        sourceid: id,
        source: 'personal_fm',
        time: playback.seconds,
      });
      // The backend can propagate an upstream 200 even when PLV/PLD upload fails.
      if (typeof receipt.msg === 'string' && /失败/.test(receipt.msg))
        throw fail('歌曲上报未被接受');
      details.totalPlayed++;
      details.seconds += playback.seconds;
      if (mode === 'random') {
        played.add(id);
        daily.count++;
        // Reserve the daily slot first: a later write failure must not exceed the cap.
        runtime.writeJson(dailyFile, daily);
        runtime.writeJson(songsFile, [...played]);
        details.budget = { ...daily, limit: 200 };
      }
      log({
        mode,
        songId: id,
        songName: songNames.get(id),
        seconds: playback.seconds,
        totalPlayed: details.totalPlayed,
        scrobble: 'accepted',
      });
      if (mode === 'private-fm') {
        await pause(1000);
        const observed = await inspect();
        if (observed.status === 'completed')
          return runtime.result('completed', '所选账号私人FM平台进度已确认完成', details);
      } else if (dateNow() !== startDate) {
        return runtime.result('pending', '北京时间已跨日，请重新启动随机播放', details);
      }
    }
    return runtime.result(
      mode === 'random' && daily.count >= 200 ? 'completed' : 'pending',
      mode === 'random'
        ? daily.count >= 200
          ? '所选账号今日200首预算已用尽'
          : '私人FM有界重试后没有新歌'
        : '私人FM已达40首上限，平台尚未确认1800秒任务完成',
      details,
    );
  } catch (error) {
    return runtime.result(
      'failed',
      signal?.aborted
        ? '所选账号播放已取消'
        : error instanceof runtime.TaskError
          ? error.message
          : '所选账号播放失败，请检查媒体播放器、接口和账本',
      details,
    );
  } finally {
    if (lock !== undefined) {
      fs.closeSync(lock);
      fs.unlinkSync(lockFile);
    }
  }
}

module.exports = { runSolo };
