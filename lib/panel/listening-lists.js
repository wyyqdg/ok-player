'use strict';

const runtime = require('../task-runtime');
const { PanelError, cleanText } = require('./errors');
const { requireSlot } = require('./selection');

const limit = 500;
function songsValue(value) {
  if (!Array.isArray(value) || value.length > limit)
    throw new PanelError(400, '每个听众最多保存 500 首作品，请分批整理');
  const text = (value, length, required = false) => {
    if (typeof value !== 'string' || value.length > length || (required && !value.trim()))
      throw new PanelError(400, '作品标题、歌手或专辑格式无效');
    return cleanText(value.trim(), length);
  };
  return [
    ...new Map(
      value.map((song) => {
        if (
          !song ||
          typeof song !== 'object' ||
          Array.isArray(song) ||
          typeof song.id !== 'number' ||
          !Number.isSafeInteger(song.id) ||
          song.id <= 0 ||
          !Array.isArray(song.artists) ||
          song.artists.length > 20
        )
          throw new PanelError(400, '作品元数据格式无效，不能包含音频地址或本机文件');
        const item = {
          id: song.id,
          name: text(song.name, 160, true),
          artists: song.artists.map((artist) => text(artist, 100, true)),
          album: text(song.album, 160),
        };
        return [item.id, item];
      }),
    ).values(),
  ];
}

function createListeningLists({ accounts, store }) {
  const entries = () =>
    accounts.get().map((account) => {
      const owner = runtime.parseUserId(account.userId);
      if (!owner) throw new PanelError(422, '账号身份不可用，请先重新核验账号');
      return { id: requireSlot(account.id), owner };
    });
  const read = (owner) => {
    try {
      const saved = store.listeningList(owner);
      if (!Number.isSafeInteger(saved?.revision) || saved.revision < 0)
        throw new Error('invalid-list-revision');
      return { revision: saved.revision, songs: songsValue(saved.songs) };
    } catch {
      throw new PanelError(500, '听众清单记录异常，请检查数据备份');
    }
  };
  function snapshot() {
    return {
      accountsRevision: accounts.revision(),
      lists: entries().map(({ id, owner }) => ({ accountId: id, ...read(owner) })),
    };
  }
  function save(input) {
    if (!input || input.accountsRevision !== accounts.revision())
      throw new PanelError(409, '账号列表已变化，请重新读取听众清单');
    if (
      !Array.isArray(input.accountIds) ||
      !input.accountIds.length ||
      new Set(input.accountIds).size !== input.accountIds.length ||
      !['append', 'replace'].includes(input.operation) ||
      !input.revisions ||
      typeof input.revisions !== 'object' ||
      Array.isArray(input.revisions)
    )
      throw new PanelError(400, '请选择不重复的听众账号及有效的清单操作');
    const songs = songsValue(input.songs);
    const available = entries();
    const updates = input.accountIds.map((id) => {
      requireSlot(id);
      const account = available.find((entry) => entry.id === id);
      if (!account) throw new PanelError(422, '所选听众尚未绑定，请重新选择');
      const saved = read(account.owner);
      const revision = input.revisions[id];
      if (!Number.isSafeInteger(revision) || revision < 0 || revision !== saved.revision)
        throw new PanelError(409, '听众清单已在其他窗口更新，请重新读取后再修改');
      const merged =
        input.operation === 'append'
          ? [...new Map([...saved.songs, ...songs].map((song) => [song.id, song])).values()]
          : songs;
      if (merged.length > limit)
        throw new PanelError(400, '每个听众最多保存 500 首作品，请先整理清单');
      return { owner: account.owner, revision, songs: merged };
    });
    if (new Set(updates.map((update) => update.owner)).size !== updates.length)
      throw new PanelError(422, '不同听众位置必须是不同的真实账号');
    store.saveListeningLists(updates);
    return snapshot();
  }
  return { snapshot, save };
}

module.exports = { createListeningLists };
