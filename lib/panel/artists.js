'use strict';

const runtime = require('../task-runtime');
const { PanelError, cleanText } = require('./errors');

const PAGE_SIZE = 30;
const MAX_OFFSET = 3000;

function artistId(input) {
  if (typeof input !== 'string' || input.length > 300) return null;
  if (/^\d+$/.test(input)) return runtime.parseUserId(input);
  let link;
  try {
    link = new URL(input);
  } catch {
    return null;
  }
  if (
    !['https:', 'http:'].includes(link.protocol) ||
    link.host !== 'music.163.com' ||
    link.username ||
    link.password
  )
    return null;
  const hashPath = link.hash.slice(1);
  const route = hashPath.startsWith('/') ? new URL('https://music.163.com' + hashPath) : link;
  if (!['/artist', '/m/artist'].includes(route.pathname)) return null;
  return runtime.parseUserId(route.searchParams.get('id'));
}

function catalogEntry(item) {
  const id = runtime.parseUserId(item?.id);
  const name = cleanText(item?.name, 100).trim();
  return id && name ? { id, name } : null;
}

function uniqueEntries(list, project, max) {
  const seen = new Set();
  return list.slice(0, max).flatMap((entry) => {
    const item = project(entry);
    if (!item || seen.has(item.id)) return [];
    seen.add(item.id);
    return [item];
  });
}

function createArtistCatalog({ api, now }) {
  let blockedUntil = 0;
  const recent = [];
  async function query(route, parameters) {
    const time = now().getTime();
    if (time < blockedUntil) throw new PanelError(429, '作品查询已限流，请稍后再试');
    while (recent.length && recent[0] + 30000 <= time) recent.shift();
    if (recent.length >= 12) throw new PanelError(429, '作品查询过于频繁，请稍后再试');
    recent.push(time);
    try {
      const response = await api(route, parameters);
      if (runtime.isRateLimited(response)) throw new runtime.RateLimitError();
      if (runtime.requiresVerification(response)) throw new runtime.VerificationError();
      if (response?.data?.code != null && [200, '200'].includes(response.code))
        runtime.assertSuccess({ code: response.data.code }, '公开作品查询');
      return runtime.assertSuccess(response, '公开作品查询');
    } catch (error) {
      if (runtime.isRateLimited(error)) {
        blockedUntil = now().getTime() + 60000;
        throw new PanelError(429, '作品查询已限流，请稍后再试');
      }
      if (runtime.requiresVerification(error))
        throw new PanelError(422, '平台要求安全验证，请在官方 App 内确认');
      if (
        runtime.requiresLogin(error) ||
        (error instanceof runtime.TaskError && /(?:code=|HTTP )403$/.test(error.message))
      )
        throw new PanelError(403, '平台拒绝访问歌手资料或作品，请核对访问权限');
      if (error instanceof runtime.TaskError && error.message.includes('超时'))
        throw new PanelError(504, '歌手资料或作品请求超时，请稍后重试');
      throw new PanelError(502, '暂时无法读取公开作品，请稍后重试');
    }
  }

  async function detail(id) {
    return (await query('/artist/detail', { id })).data;
  }

  async function search(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 300)
      throw new PanelError(400, '请输入歌手名、歌手 ID 或网易云歌手主页链接');
    const input = value.trim();
    const id = artistId(input);
    if (id) {
      const artist = catalogEntry((await detail(id))?.artist);
      if (!artist || artist.id !== id) throw new PanelError(404, '未找到该歌手');
      return [artist];
    }
    if (
      /[:/\\\r\n]/.test(input) ||
      input.length > 60 ||
      /^\d+$/.test(input) ||
      cleanText(input, 60) === '敏感内容已隐藏'
    )
      throw new PanelError(400, '请输入歌手名、有效 ID 或网易云歌手主页链接（不是用户主页）');
    const result = await query('/cloudsearch', { keywords: input, type: 100, limit: 15 });
    const artists = result.result?.artists;
    if (artists !== undefined && !Array.isArray(artists))
      throw new PanelError(502, '歌手查询结果格式无效');
    return uniqueEntries(artists ?? [], catalogEntry, 15);
  }

  async function songs(input, rawOffset = '0') {
    const id = typeof input === 'string' && /^\d+$/.test(input) && runtime.parseUserId(input);
    if (
      !id ||
      typeof rawOffset !== 'string' ||
      !/^\d{1,4}$/.test(rawOffset) ||
      Number(rawOffset) > MAX_OFFSET
    )
      throw new PanelError(400, '歌手 ID 或作品页码无效');
    const offset = Number(rawOffset);
    const response = await query('/artist/songs', { id, limit: PAGE_SIZE, offset, order: 'hot' });
    if (!Array.isArray(response.songs)) throw new PanelError(502, '作品列表格式无效');
    const items = uniqueEntries(
      response.songs,
      (item) => {
        const song = catalogEntry(item);
        const credits = item?.ar ?? item?.artists;
        if (
          !song ||
          !Array.isArray(credits) ||
          !credits.some((artist) => runtime.parseUserId(artist?.id) === id)
        )
          return null;
        return {
          ...song,
          artists: uniqueEntries(credits, catalogEntry, 12).map((artist) => artist.name),
          album: cleanText((item.al ?? item.album)?.name, 100),
        };
      },
      PAGE_SIZE,
    );
    const next = offset + PAGE_SIZE;
    return { songs: items, nextOffset: response.more === true && next <= MAX_OFFSET ? next : null };
  }
  return { search, songs, detail };
}

module.exports = { artistId, createArtistCatalog };
