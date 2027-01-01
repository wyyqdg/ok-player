'use strict';

const runtime = require('./task-runtime');
const { queueTarget } = require('./playback-target');

async function runQueue({
  account,
  target,
  api,
  signal,
  playMedia = (options) => require('./media-playback').playMedia(options),
  onProgress = () => {},
}) {
  const { songIds } = queueTarget(target);
  const owner = runtime.parseUserId(account?.userId);
  if (!owner || typeof account?.cookie !== 'string' || !account.cookie.trim())
    throw new runtime.TaskError('清单播放需要已核验的账号');
  const details = { target: songIds.length, played: 0, seconds: 0 };
  const request = async (route, params = {}) => {
    signal?.throwIfAborted();
    const response = await api(route, { ...params, cookie: account.cookie });
    if (runtime.requiresVerification(response)) throw new runtime.VerificationError();
    if (runtime.requiresLogin(response)) throw new runtime.SessionError();
    return runtime.assertSuccess(response, route);
  };
  const identity = await request('/user/account');
  if (runtime.parseUserId((identity.profile ?? identity.data?.profile)?.userId) !== owner)
    throw new runtime.TaskError('清单播放服务端身份与配置 userId 不一致');
  for (const id of songIds) {
    const response = await request('/song/url', { id });
    const media = Array.isArray(response.data)
      ? response.data.find((item) => item?.id === id || item?.id === String(id))
      : null;
    if (
      !media ||
      typeof media.url !== 'string' ||
      !media.url ||
      media.freeTrialInfo ||
      (media.code !== undefined && ![200, '200'].includes(media.code))
    )
      throw new runtime.TaskError(
        '清单中有无权限、下架或仅试听的作品，本次已停止；请整理清单后重新启动',
      );
    let address;
    try {
      address = new URL(media.url);
    } catch {
      throw new runtime.TaskError('清单媒体地址无效');
    }
    if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password)
      throw new runtime.TaskError('清单媒体地址无效');
    signal?.throwIfAborted();
    const played = await playMedia({ url: address.href, signal });
    signal?.throwIfAborted();
    if (played?.completed !== true || !Number.isFinite(played.seconds) || played.seconds <= 0)
      return runtime.result('pending', '清单媒体未完整完成，未上报本曲；本次不自动重试', details);
    const receipt = await request('/scrobble/v1', {
      id,
      sourceid: id,
      source: 'list',
      time: played.seconds,
      total: played.seconds,
    });
    runtime.assertScrobble(receipt);
    details.played++;
    details.seconds += played.seconds;
    onProgress({ ...details });
  }
  return runtime.result(
    'completed',
    '本次清单已顺序处理完成；不代表平台已计入播放或任务奖励',
    details,
  );
}

module.exports = { runQueue };
