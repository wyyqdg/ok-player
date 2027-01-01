'use strict';

const runtime = require('../task-runtime');
const { cleanText, PanelError } = require('./errors');

const sources = new Set(['/user/account', '/user/detail', '/user/detail/new', '/artist/detail']);
const states = new Set(['linked', 'unlinked', 'cached', 'unavailable']);
const issues = new Set([
  'identity',
  'format',
  'denied',
  'verification',
  'timeout',
  'unavailable',
  'missing',
]);

function counts(value) {
  const result = {};
  for (const key of ['musicSize', 'albumSize', 'mvSize']) {
    if (Number.isSafeInteger(value?.[key]) && value[key] >= 0) result[key] = value[key];
  }
  return Object.keys(result).length ? result : undefined;
}

function artistSummary(entry) {
  const artistId = runtime.parseUserId(entry.artistId);
  return {
    artistId,
    artistName: artistId ? cleanText(entry.artistName, 64) : '',
    artistStatus: states.has(entry.artistStatus) ? entry.artistStatus : undefined,
    artistSource: sources.has(entry.artistSource) ? entry.artistSource : undefined,
    artistIssue: issues.has(entry.artistIssue) ? entry.artistIssue : undefined,
    artistCounts: artistId ? counts(entry.artistCounts) : undefined,
  };
}

function problem(error) {
  if (runtime.requiresVerification(error)) return 'verification';
  if (runtime.requiresLogin(error)) return 'denied';
  if (error instanceof PanelError) {
    if (error.status === 403) return 'denied';
    if (error.status === 422) return 'verification';
    if (error.status === 504) return 'timeout';
  }
  if (error instanceof runtime.TaskError) {
    if (error.message.endsWith('code=-460')) return 'verification';
    if (/(?:code=|HTTP )(?:301|401|403)$/.test(error.message)) return 'denied';
    if (error.message.includes('超时')) return 'timeout';
  }
  return 'unavailable';
}

function readProfile(response, label) {
  if (runtime.isRateLimited(response)) throw new runtime.RateLimitError();
  if ([200, '200'].includes(response?.code) && response.data?.code != null)
    runtime.assertSuccess({ code: response.data.code }, label);
  runtime.assertSuccess(response, label);
  return response.profile ?? response.data?.profile;
}

async function resolveArtist({
  api,
  detail,
  verified,
  previous,
  refresh = false,
  candidate,
  isCurrent = () => true,
}) {
  const prior = artistSummary(previous ?? {});
  const { userId, cookie } = verified;
  let { artistId, artistName } = artistSummary(verified);
  let source = '/user/account';
  let nestedArtistId;
  function unavailable(issue) {
    if (prior.artistId) return { ...prior, artistStatus: 'cached', artistIssue: issue };
    return {
      artistId: null,
      artistName: '',
      artistStatus: 'unavailable',
      artistSource: source,
      artistIssue: issue,
    };
  }

  if (candidate) {
    if (artistId && candidate !== artistId)
      throw new PanelError(422, '歌手 ID 与账号资料不符，请确认使用的是本人的歌手主页');
    artistId = candidate;
    source = '/artist/detail';
  }
  if (!artistId) {
    const routes = refresh ? ['/user/detail', '/user/detail/new'] : ['/user/detail'];
    for (const route of routes) {
      source = route;
      let profile;
      try {
        const response = await api(route, { uid: userId, cookie });
        profile = readProfile(response, '用户详情');
        nestedArtistId = runtime.parseUserId(
          profile?.artist?.id ?? response.data?.artist?.id ?? response.artist?.id,
        );
      } catch (error) {
        if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
        if (
          refresh &&
          route === '/user/detail' &&
          error instanceof runtime.TaskError &&
          /(?:code=|HTTP )404$/.test(error.message)
        ) {
          if (!isCurrent()) return null;
          continue;
        }
        return unavailable(problem(error));
      }
      if (!isCurrent()) return null;
      if (profile == null) {
        if (refresh && route === '/user/detail') continue;
        return unavailable('format');
      }
      const owner = runtime.parseUserId(profile.userId);
      if (!owner) return unavailable('format');
      if (owner !== userId) return unavailable('identity');
      artistId = runtime.parseUserId(profile.artistId);
      if (artistId) {
        artistName = cleanText(profile.artistName, 64);
        break;
      }
      if (profile.artistId != null && ![0, '0', ''].includes(profile.artistId))
        return unavailable('format');
      if (nestedArtistId) {
        artistId = nestedArtistId;
        source = '/artist/detail';
        break;
      }
    }
  }
  const recheck = refresh && !artistId && prior.artistId && prior.artistSource === '/artist/detail';
  if (recheck) {
    artistId = prior.artistId;
    source = '/artist/detail';
  }
  if (!artistId) {
    if (prior.artistId) return unavailable('missing');
    return { artistId: null, artistName: '', artistStatus: 'unlinked', artistSource: source };
  }

  const linked = {
    artistId,
    artistName: artistName || (prior.artistId === artistId ? prior.artistName : ''),
    artistSource: source,
    artistStatus: 'linked',
  };
  const verifyOwner = Boolean(recheck || (nestedArtistId && source === '/artist/detail'));
  if (!refresh && linked.artistName && !verifyOwner) return linked;
  let data;
  try {
    data = await detail(artistId);
  } catch (error) {
    if (runtime.isRateLimited(error)) throw new runtime.RateLimitError();
    if (candidate && error instanceof PanelError) throw error;
    if (candidate) throw new PanelError(502, '暂时无法读取歌手主页，未更改关联');
    if (verifyOwner || prior.artistId === artistId) return unavailable(problem(error));
    return { ...linked, artistIssue: problem(error) };
  }
  if (!isCurrent()) return null;
  const owner = data?.user?.userId;
  const matches = runtime.parseUserId(data?.artist?.id) === artistId;
  if (candidate && (!matches || runtime.parseUserId(owner) !== userId))
    throw new PanelError(422, '该歌手主页没有确认属于当前账号，未更改关联');
  if (verifyOwner && (!matches || runtime.parseUserId(owner) !== userId))
    return unavailable('identity');
  if (!matches) return { ...linked, artistIssue: 'format' };
  if (owner != null && runtime.parseUserId(owner) !== userId) return unavailable('identity');
  return {
    ...linked,
    artistName: cleanText(data.artist.name, 64) || linked.artistName,
    artistCounts: counts(data.artist),
  };
}

module.exports = { artistSummary, readProfile, resolveArtist };
