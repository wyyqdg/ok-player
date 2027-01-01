'use strict';

const { setTimeout: sleep } = require('node:timers/promises');
const runtime = require('./task-runtime');
const path = require('node:path');
const { playbackTarget } = require('./playback-target');

const IDS = ['account1', 'account2'];
const fail = (message) => new runtime.TaskError(message);
const defaultWait = (ms, signal) => sleep(ms, undefined, { signal });
const defaultMedia = (options) => require('./media-playback').playMedia(options);

// Racing also makes cancellation work with injected transports that ignore signal.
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
        onAbort = () => reject(fail('一起听已取消'));
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function roomId(value) {
  if (
    !['string', 'number'].includes(typeof value) ||
    !/^[\w-]{1,128}$/.test(String(value)) ||
    String(value) === '0'
  ) {
    throw fail('房间 ID 无效');
  }
  return String(value);
}

function positiveId(value) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) <= 0) {
    throw fail('歌曲或成员 ID 无效');
  }
  return Number(value);
}

async function runTogether({
  api,
  accounts,
  target,
  signal,
  playMedia = defaultMedia,
  wait = defaultWait,
  log = () => {},
  random = Math.random,
  maxSongs = 300,
  stateDir = runtime.cliStateDir(),
} = {}) {
  const state = {
    pid: process.pid,
    running: true,
    status: 'starting',
    artistId: null,
    totalPlayed: 0,
    maxSongs,
    progress: {},
    history: [],
  };
  let lastPublish = 0;
  const publish = (force = true) => {
    if (!force && Date.now() - lastPublish < 1000) return;
    lastPublish = Date.now();
    state.updatedAt = new Date().toISOString();
    runtime.writeJson(path.join(stateDir, 'listen-status.json'), state);
  };
  const details = { maxSongs, totalSongs: 0, totalPlayed: 0, playback: [] };
  let ownedRoom;
  let selected;
  let outcome;
  const request = async (endpoint, parameters, requestSignal = signal) =>
    runtime.assertSuccess(
      await cancellable(() => api(endpoint, parameters), requestSignal),
      endpoint,
    );
  const pause = (ms, pauseSignal = signal) => cancellable(() => wait(ms, pauseSignal), pauseSignal);
  try {
    details.artistId = playbackTarget(target, true).artistId;
    state.artistId = details.artistId;
    publish();
    if (
      typeof api !== 'function' ||
      typeof playMedia !== 'function' ||
      typeof wait !== 'function' ||
      typeof log !== 'function' ||
      typeof random !== 'function'
    ) {
      throw fail('需要有效的 API、媒体、等待和日志函数');
    }
    if (!Number.isSafeInteger(maxSongs) || maxSongs < 1 || maxSongs > 300)
      throw fail('maxSongs 必须在1至300之间');
    const configured = Array.isArray(accounts)
      ? accounts
      : IDS.map((id) => ({ ...accounts?.[id], id }));
    selected = await runtime.verifyAccounts({
      accounts: configured,
      accountIds: IDS,
      api: request,
    });
    const pair = IDS.map((id) => selected[id]);

    const songs = new Map();
    for (let offset = 0; ; offset += 100) {
      const response = await request('/artist/songs', {
        id: details.artistId,
        limit: 100,
        offset,
        order: 'hot',
        cookie: pair[0].cookie,
      });
      if (!Array.isArray(response.songs)) throw fail('歌手歌曲分页缺少 songs');
      const before = songs.size;
      for (const song of response.songs) songs.set(positiveId(song?.id), song);
      const more = response.more ?? response.hasMore;
      if (more !== undefined && typeof more !== 'boolean') throw fail('歌手歌曲分页标志无效');
      if (more === false || (more === undefined && response.songs.length < 100)) break;
      if (songs.size === before) throw fail('歌手歌曲分页未前进');
    }
    const songIds = [...songs.keys()];
    details.totalSongs = songIds.length;
    state.totalSongs = songIds.length;
    publish();
    if (!songIds.length) throw fail('歌手没有可播放歌曲');

    const oldIds = new Set();
    // Observe both before ending either: they may share the same old room.
    const oldRooms = await Promise.all(
      pair.map(async (account) => {
        const response = await request('/listentogether/status', { cookie: account.cookie });
        if (!response.data || !Object.hasOwn(response.data, 'roomInfo'))
          throw fail('旧房间状态缺少 roomInfo');
        return response.data.roomInfo === null ? null : roomId(response.data.roomInfo.roomId);
      }),
    );
    for (let index = 0; index < pair.length; index++) {
      if (!oldRooms[index]) continue;
      oldIds.add(oldRooms[index]);
      await request('/listentogether/room/check', {
        roomId: oldRooms[index],
        cookie: pair[index].cookie,
      });
      await request('/listentogether/end', { roomId: oldRooms[index], cookie: pair[index].cookie });
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await request('/listentogether/room/create', {
        refer: 'search_music',
        cookie: pair[0].cookie,
      });
      const candidate = roomId(response.data?.roomInfo?.roomId);
      if (response.data?.type !== 'ALREADY_IN_ROOM' && !oldIds.has(candidate)) {
        ownedRoom = candidate;
        break;
      }
      oldIds.add(candidate);
      await request('/listentogether/end', { roomId: candidate, cookie: pair[0].cookie });
      if (attempt < 4) await pause(60000);
    }
    if (!ownedRoom) throw fail('重试5次仍未创建全新房间');
    details.roomId = ownedRoom;
    state.roomId = ownedRoom;
    log({ event: 'room-created', roomId: ownedRoom });
    await request('/listentogether/accept', {
      roomId: ownedRoom,
      inviterId: pair[0].userId,
      cookie: pair[1].cookie,
    });

    const validateRoom = async () => {
      const expected = pair.map((account) => account.userId).sort((a, b) => a - b);
      for (const account of pair) {
        const parameters = { roomId: ownedRoom, cookie: account.cookie };
        const check = await request('/listentogether/room/check', parameters);
        if (!['NORMAL', 'ACTIVE', 'VALID', 'IN_ROOM', 'FULL'].includes(check.data?.status))
          throw fail('新房间无效');
        const status = await request('/listentogether/status', { cookie: account.cookie });
        if (roomId(status.data?.roomInfo?.roomId) !== ownedRoom)
          throw fail('账号未加入同一个新房间');
        let confirmed = false;
        for (const data of [check.data, status.data]) {
          if (data?.roomInfo?.roomId !== undefined && roomId(data.roomInfo.roomId) !== ownedRoom)
            throw fail('房间核验 ID 不一致');
          for (const source of [data, data?.roomInfo]) {
            for (const key of ['roomUsers', 'userList']) {
              if (!source || !Object.hasOwn(source, key)) continue;
              if (!Array.isArray(source[key])) throw fail('房间成员格式错误');
              const members = source[key]
                .map((member) => positiveId(member?.userId))
                .sort((a, b) => a - b);
              if (members.length !== 2 || members.some((id, index) => id !== expected[index]))
                throw fail('房间成员必须只有所选房主和成员');
              confirmed = true;
            }
          }
        }
        if (!confirmed) throw fail('房间成员未确认');
      }
    };
    await validateRoom();
    state.members = pair.map((account) => account.userId);
    state.status = 'ready';
    publish();
    log({ event: 'room-ready', roomId: ownedRoom, members: pair.map(({ userId }) => userId) });
    await request('/listentogether/sync/list/command', {
      roomId: ownedRoom,
      commandType: 'SET_LIST',
      userId: pair[0].userId,
      version: Date.now(),
      randomList: songIds.join(','),
      displayList: songIds.join(','),
      cookie: pair[0].cookie,
    });

    let formerSongId = '-1';
    for (let index = 0; index < maxSongs; index++) {
      await validateRoom();
      const draw = random();
      if (!Number.isFinite(draw) || draw < 0 || draw >= 1) throw fail('random 必须返回 [0,1)');
      const songId = songIds[Math.floor(draw * songIds.length)];
      const urls = await Promise.all(
        pair.map(async (account) => {
          const response = await request('/song/url', { id: songId, cookie: account.cookie });
          const media = response.data?.find?.((item) => Number(item.id) === songId);
          if (
            !media?.url ||
            media.freeTrialInfo ||
            (media.code !== undefined && Number(media.code) !== 200)
          )
            throw fail('歌曲没有完整可用的媒体 URL');
          let url;
          try {
            url = new URL(media.url);
          } catch {
            throw fail('媒体 URL 无效');
          }
          if (!['http:', 'https:'].includes(url.protocol)) throw fail('媒体 URL 协议无效');
          return url.href;
        }),
      );
      const controller = new AbortController();
      state.currentSongId = songId;
      state.currentSongName = songs.get(songId)?.name || String(songId);
      state.status = 'playing';
      state.progress = { account1: 0, account2: 0 };
      publish();
      const playbackSignal = signal
        ? AbortSignal.any([signal, controller.signal])
        : controller.signal;
      const active = [true, true];
      const progress = [0, 0];
      let mediaError;
      log({
        event: 'song-start',
        roomId: ownedRoom,
        songId,
        songName: songs.get(songId).name || String(songId),
        songIndex: index + 1,
        maxSongs,
      });
      const streams = urls.map((url, accountIndex) =>
        cancellable(
          () =>
            playMedia({
              url,
              signal: playbackSignal,
              onProgress: (seconds) => {
                if (!active[accountIndex] || playbackSignal.aborted) return;
                const milliseconds = Math.floor(seconds * 1000);
                if (
                  typeof seconds !== 'number' ||
                  !Number.isFinite(seconds) ||
                  seconds < 0 ||
                  !Number.isSafeInteger(milliseconds)
                )
                  return;
                progress[accountIndex] = Math.max(progress[accountIndex], milliseconds);
                state.progress[IDS[accountIndex]] = progress[accountIndex] / 1000;
                publish(false);
              },
            }),
          playbackSignal,
        )
          .catch((error) => {
            mediaError ??= error;
            controller.abort();
            throw mediaError;
          })
          .finally(() => {
            active[accountIndex] = false;
          }),
      );
      const both = Promise.all(streams);
      // Media may fail while the initial room command is still in flight.
      both.catch(() => {});
      let heartbeat;
      let mediaResults;
      try {
        await request(
          '/listentogether/play/command',
          {
            roomId: ownedRoom,
            commandType: 'GOTO',
            formerSongId,
            targetSongId: songId,
            clientSeq: index + 1,
            playStatus: 'PLAY',
            progress: 0,
            cookie: pair[0].cookie,
          },
          playbackSignal,
        );
        heartbeat = (async () => {
          while (active.some(Boolean)) {
            await pause(15000, playbackSignal);
            for (let accountIndex = 0; accountIndex < pair.length; accountIndex++) {
              if (!active[accountIndex]) continue;
              let lastError;
              for (let attempt = 0; attempt < 4; attempt++) {
                try {
                  await request(
                    '/listentogether/heatbeat',
                    {
                      roomId: ownedRoom,
                      songId,
                      playStatus: 'PLAY',
                      progress: progress[accountIndex],
                      cookie: pair[accountIndex].cookie,
                    },
                    playbackSignal,
                  );
                  lastError = undefined;
                  break;
                } catch (error) {
                  lastError = error;
                  const transient = /请求超时|HTTP 50[234]/.test(error.message || '');
                  if (playbackSignal.aborted || !transient || attempt === 3) throw error;
                  await pause(3000 * (attempt + 1), playbackSignal);
                }
              }
              if (lastError) throw lastError;
            }
          }
        })();
        try {
          mediaResults = await Promise.race([both, heartbeat.then(() => both)]);
        } catch (error) {
          throw mediaError || error;
        }
      } catch (error) {
        throw mediaError || error;
      } finally {
        controller.abort();
        await Promise.allSettled([...streams, ...(heartbeat ? [heartbeat] : [])]);
      }
      for (let accountIndex = 0; accountIndex < pair.length; accountIndex++) {
        const media = mediaResults[accountIndex];
        if (
          typeof media?.completed !== 'boolean' ||
          !Number.isFinite(media.seconds) ||
          media.seconds < 0 ||
          (media.completed && media.seconds === 0)
        )
          throw fail('媒体完成结果无效');
      }
      const record = { songId, accounts: {} };
      for (let accountIndex = 0; accountIndex < pair.length; accountIndex++) {
        const media = mediaResults[accountIndex];
        record.accounts[IDS[accountIndex]] = { seconds: media.seconds, completed: media.completed };
      }
      details.playback.push(record);
      const completed = mediaResults.every((media) => media.completed);
      if (completed) details.totalPlayed++;
      for (let accountIndex = 0; accountIndex < pair.length; accountIndex++) {
        const media = mediaResults[accountIndex];
        if (media.completed) {
          const receipt = await request('/scrobble/v1', {
            id: songId,
            sourceid: songId,
            time: media.seconds,
            cookie: pair[accountIndex].cookie,
          });
          // Upstream upload failure can retain code=200; only this route's
          // explicit success receipt confirms both PLV and PLD were accepted.
          if (
            receipt.data !== 'scrobble_v1 上报成功' ||
            [receipt.msg, receipt.message].some(
              (message) => typeof message === 'string' && /失败|fail|error/i.test(message),
            )
          ) {
            throw fail('歌曲 PLV/PLD 上报未被接受');
          }
        }
      }
      if (!completed) {
        outcome = runtime.result('pending', '媒体播放未完整完成', details);
        break;
      }
      log({
        event: 'song-completed',
        roomId: ownedRoom,
        songId,
        songName: state.currentSongName,
        accounts: record.accounts,
        scrobble: 'accepted',
        totalPlayed: details.totalPlayed,
      });
      state.totalPlayed = details.totalPlayed;
      state.history = [
        ...state.history,
        {
          songId,
          songName: state.currentSongName,
          seconds: Object.fromEntries(IDS.map((id, i) => [id, mediaResults[i].seconds])),
          completedAt: new Date().toISOString(),
        },
      ].slice(-30);
      publish();
      formerSongId = songId;
    }
    outcome ??= runtime.result('completed', '双账号真实媒体播放完成', details);
  } catch (error) {
    outcome = runtime.result(
      'failed',
      signal?.aborted
        ? '一起听已取消'
        : error instanceof runtime.TaskError
          ? error.message
          : '一起听执行失败，请检查媒体播放器和接口',
      details,
    );
  } finally {
    if (ownedRoom) {
      try {
        // Attempt cleanup after cancellation. A transport bound to the original
        // aborted signal can reject it; report roomEnded=false in that case.
        runtime.assertSuccess(
          await cancellable(
            () =>
              api('/listentogether/end', { roomId: ownedRoom, cookie: selected.account1.cookie }),
            AbortSignal.timeout(15000),
          ),
          '/listentogether/end',
        );
        details.roomEnded = true;
      } catch {
        details.roomEnded = false;
        if (outcome?.status === 'failed') details.playbackError = outcome.message;
        outcome = runtime.result('failed', '一起听停止，但房间关闭失败', details);
      }
    }
    state.running = false;
    state.status = outcome?.status || 'failed';
    if (outcome?.status === 'failed') state.lastError = outcome.message;
    publish();
  }
  return outcome;
}

module.exports = { runTogether };
