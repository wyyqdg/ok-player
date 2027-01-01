import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ExternalLink,
  Headphones,
  ListMusic,
  LoaderCircle,
  Play,
  ScanLine,
  Search,
} from 'lucide-react';
import { api, failure } from '../api';
import { AccountPicker, PairPicker } from '../components/AccountPicker';
import { Dialog, Notice } from '../components/Frame';
import { Workers } from '../components/RunActions';
import { QueueActions } from '../components/QueueActions';
import { SectionTabs } from '../components/Tabs';
import {
  accountLabel,
  defaultAccount,
  defaultPair,
  profiles,
  requirements,
  symbolFor,
  type Artist,
  type PanelProps,
  type Profile,
  type Song,
  type ListeningLists,
} from '../types';

const artistLink = (id: number) => 'https://music.163.com/#/artist?id=' + id;
const songLink = (id: number) => 'https://music.163.com/#/song?id=' + id;

function ArtistWorks({
  artist,
  selected,
  change,
}: {
  artist: Artist;
  selected: Song[];
  change: (songs: Song[], checked: boolean) => void;
}) {
  const [offset, setOffset] = useState(0);
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState<{ songs: Song[]; nextOffset: number | null } | null>(null);
  const [issue, setIssue] = useState('');
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      api
        .songs(artist.id, offset, request.signal)
        .then((result) => {
          if (!request.signal.aborted) setPage(result);
        })
        .catch((error) => {
          if (!request.signal.aborted) setIssue(failure(error).message);
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [artist.id, offset, version]);
  function load(next: number) {
    setPage(null);
    setIssue('');
    setOffset(next);
    setVersion((previous) => previous + 1);
  }
  const all = page?.songs.every((song) => selected.some((item) => item.id === song.id));
  return (
    <section className="card pad stack">
      <div className="actions row between">
        <h2>{artist.name} · 作品</h2>
        <a className="link-button" href={artistLink(artist.id)} target="_blank" rel="noreferrer">
          歌手主页 <ExternalLink size={14} />
        </a>
      </div>
      {issue ? (
        <>
          <Notice kind="error">{issue}</Notice>
          <button className="button" onClick={() => load(offset)}>
            重试
          </button>
        </>
      ) : !page ? (
        <p role="status">正在查询作品…</p>
      ) : (
        <>
          {!page.songs.length ? (
            <p className="muted">本页没有匹配的作品。</p>
          ) : (
            <>
              <button className="button small" onClick={() => change(page.songs, !all)}>
                {all ? '取消选择本页' : '选择本页全部作品'}
              </button>
              <ul className="music-list">
                {page.songs.map((song) => (
                  <li className="record-line row between" key={song.id}>
                    <label className="row">
                      <input
                        type="checkbox"
                        checked={selected.some((item) => item.id === song.id)}
                        onChange={(event) => change([song], event.target.checked)}
                      />
                      <span>
                        <b>{song.name}</b>
                        <br />
                        <small className="muted">
                          {[song.artists.join(' / '), song.album].filter(Boolean).join(' · ')}
                        </small>
                      </span>
                    </label>
                    <a
                      href={songLink(song.id)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={'在网易云打开 ' + song.name}
                    >
                      <ExternalLink size={16} />
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="actions">
            <button
              className="button small"
              disabled={offset === 0}
              onClick={() => load(Math.max(0, offset - 30))}
            >
              上一页
            </button>
            <span className="muted">第 {Math.floor(offset / 30) + 1} 页</span>
            <button
              className="button small"
              disabled={page.nextOffset === null}
              onClick={() => page.nextOffset !== null && load(page.nextOffset)}
            >
              下一页
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function ListeningList({
  songs,
  update,
  disabled,
}: {
  songs: Song[];
  update: (songs: Song[]) => Promise<boolean>;
  disabled: boolean;
}) {
  const [urls, setUrls] = useState<Record<number, string>>({});
  const [playing, setPlaying] = useState<number | null>(null);
  const [issue, setIssue] = useState('');
  const objects = useRef(new Map<number, string>());
  useEffect(() => {
    const active = objects.current;
    return () => active.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  function addAudio(id: number, file: File | undefined) {
    if (!file) return;
    if (file.type && !file.type.startsWith('audio/')) {
      setIssue('请选择本机音频文件。');
      return;
    }
    const url = URL.createObjectURL(file);
    const previous = objects.current.get(id);
    if (previous) URL.revokeObjectURL(previous);
    objects.current.set(id, url);
    setUrls(Object.fromEntries(objects.current));
    setIssue('');
  }
  async function remove(id: number) {
    if (!(await update(songs.filter((song) => song.id !== id)))) return;
    if (playing === id) setPlaying(null);
    const url = objects.current.get(id);
    if (url) URL.revokeObjectURL(url);
    objects.current.delete(id);
    setUrls(Object.fromEntries(objects.current));
  }
  const current = songs.find((song) => song.id === playing);
  return (
    <div className="stack">
      {current && urls[current.id] && (
        <div className="stack">
          <b>本机正在播放：{current.name}</b>
          <audio
            key={urls[current.id]}
            src={urls[current.id]}
            controls
            autoPlay
            onError={() => setIssue('浏览器无法播放此文件，请检查音频格式。')}
            onEnded={() => {
              const index = songs.findIndex((song) => song.id === current.id);
              setPlaying(songs.slice(index + 1).find((song) => urls[song.id])?.id ?? null);
            }}
          >
            当前浏览器不支持音频播放。
          </audio>
        </div>
      )}
      {issue && <Notice kind="error">{issue}</Notice>}
      <ul className="music-list">
        {songs.map((song) => (
          <li key={song.id} className="record-line row between">
            <a href={songLink(song.id)} target="_blank" rel="noreferrer">
              {song.name} <ExternalLink size={12} />
            </a>
            <div className="actions">
              <label className="local-audio hint">
                {urls[song.id] ? '更换本地音频' : '选取本地音频'}
                <input
                  type="file"
                  accept="audio/*"
                  aria-label={'选择本地音频：' + song.name}
                  onChange={(event) => {
                    addAudio(song.id, event.target.files?.[0]);
                    event.target.value = '';
                  }}
                />
              </label>
              {urls[song.id] && (
                <button
                  className="button small"
                  onClick={() => {
                    setIssue('');
                    setPlaying(song.id);
                  }}
                >
                  本机播放
                </button>
              )}
              <button
                className="link-button"
                disabled={disabled}
                onClick={() => void remove(song.id)}
                aria-label={'移除 ' + song.name}
              >
                移除
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const merge = (left: Song[], right: Song[]) => [
  ...new Map([...left, ...right].map((song) => [song.id, song])).values(),
];

function BackgroundPlayback({ data, refresh }: PanelProps) {
  const initial = defaultAccount(data);
  const [profile, setProfile] = useState<Profile>('solo');
  const [accountId, setAccountId] = useState(initial);
  const [soloIds, setSoloIds] = useState<string[]>(initial ? [initial] : []);
  const [artistId, setArtistId] = useState('');
  const [pair, setPair] = useState<string[]>([]);
  const [revision, setRevision] = useState(data.accountsRevision);
  const [pending, setPending] = useState<'check' | 'run' | null>(null);
  const [confirm, setConfirm] = useState<'full' | { instance: string; previous: string[] } | null>(
    null,
  );
  const [issue, setIssue] = useState('');
  const running = data.latest?.status === 'running';
  const stale = revision !== data.accountsRevision;
  const ids = profile === 'solo' ? soloIds : accountId ? [accountId] : [];
  const target = profile === 'solo' ? ids : pair;
  const numericArtist = /^[1-9]\d*$/.test(artistId.trim()) ? Number(artistId.trim()) : 0;
  const validArtist = Number.isSafeInteger(numericArtist) && numericArtist > 0;
  const needsArtist = profile === 'together' || profile === 'full';
  const missing =
    requirements(data, profile, ids, pair) ||
    (needsArtist && !validArtist ? '请填写需要一起听的歌手 ID。' : '');
  const blocked = Boolean(pending || running || missing || stale);
  const kind = profile === 'solo' ? 'a3' : 'together';
  const requested = profile === 'full' ? [...ids, ...pair] : target;
  const overlapping = data.workers.filter(
    (worker) =>
      worker.running &&
      (!worker.slots?.length || worker.slots.some((id) => requested.includes(id))),
  );
  const mismatches = overlapping.filter((worker) => {
    if (profile === 'full')
      return (
        worker.slots?.join() !== (worker.kind === 'a3' ? ids : pair).join() ||
        (worker.kind === 'together' && worker.target?.artistId !== numericArtist)
      );
    if (profile === 'solo')
      return worker.kind !== 'a3' || worker.slots?.length !== 1 || !ids.includes(worker.slots[0]);
    return (
      worker.kind !== kind ||
      worker.slots?.join() !== target.join() ||
      worker.target?.artistId !== numericArtist
    );
  });
  const replacement =
    profile !== 'full' && ids.length === 1 && mismatches.length === 1 && mismatches[0].kind === kind
      ? mismatches[0]
      : undefined;
  const conflict = mismatches.length > 0 && !replacement;
  const runIssue = conflict
    ? profile === 'full'
      ? '完整总控不能替换正在运行的其他组合，请先停止相关播放或选择原组合。'
      : '所选账号与正在运行的播放任务冲突，请先停止对应任务或换一个账号。'
    : replacement && !replacement.instance
      ? '旧版播放进程需先手动停止，再切换账号。'
      : '';

  function chooseProfile(next: Profile) {
    setIssue('');
    setConfirm(null);
    if (next === 'full') {
      setPair(defaultPair(data, next, accountId));
      setProfile(next);
      return;
    }
    if (next === 'solo') {
      setPair([]);
      setProfile(next);
      return;
    }
    const playing = data.workers.find(
      (worker) => worker.running && worker.kind === 'together' && worker.slots?.includes(accountId),
    )?.slots;
    if (playing?.length) {
      setAccountId(playing[0]);
      setPair(playing);
      setProfile(next);
      return;
    }
    if (next === 'together') setPair(defaultPair(data, next, accountId));
    else setPair([]);
    setProfile(next);
  }

  async function start(mode: 'check' | 'run', instance?: string) {
    if (blocked) return;
    if (mode === 'run') {
      if (runIssue) return;
      if (profile === 'full' && confirm !== 'full') {
        setConfirm('full');
        return;
      }
      if (instance && instance !== replacement?.instance) {
        setConfirm(null);
        setIssue('后台播放已变化，请核对后重新选择。');
        return;
      }
      if (!instance && replacement?.instance && replacement.slots) {
        setConfirm({ instance: replacement.instance, previous: replacement.slots });
        return;
      }
    }
    setConfirm(null);
    setIssue('');
    setPending(mode);
    try {
      await api.run(
        profile,
        mode,
        ids,
        pair,
        data.accountsRevision,
        instance,
        needsArtist ? { artistId: numericArtist } : undefined,
      );
      await refresh();
    } catch (error) {
      setIssue(failure(error).message);
      await refresh();
    } finally {
      setPending(null);
    }
  }

  return (
    <section className="card pad stack">
      <div>
        <span className="eyebrow">多账号后台播放</span>
        <h2 className="row">
          <Headphones size={20} />
          后台播放
        </h2>
        <p className="muted">
          这里启动平台支持的私人 FM /
          随机播放或一起听。它与上方“选歌手作品”和听众清单是两件事；进程运行不代表平台已计入播放。
          不重叠的账号和一起听组合可以并行运行，同一账号不能同时加入多个播放任务。
        </p>
      </div>
      <fieldset disabled={Boolean(pending || running)}>
        <legend>播放模式</legend>
        <div className="profile-select">
          {(['solo', 'together', 'full'] as Profile[]).map((key) => (
            <label key={key} className={profile === key ? 'chosen' : ''}>
              <input
                type="radio"
                name="playback-profile"
                value={key}
                checked={profile === key}
                onChange={() => chooseProfile(key)}
              />
              {profiles[key].label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="hint">{profiles[profile].hint}</p>
      {needsArtist && (
        <label className="field">
          一起听歌手 ID
          <input
            aria-label="一起听歌手 ID"
            inputMode="numeric"
            value={artistId}
            disabled={Boolean(pending || running)}
            onChange={(event) => {
              setArtistId(event.target.value);
              setConfirm(null);
              setIssue('');
            }}
          />
          <span className="hint">
            从网易云歌手主页链接的 id 参数填写，后台只选择该歌手的作品，不使用固定歌手。
          </span>
        </label>
      )}
      <AccountPicker
        data={data}
        ids={ids}
        onChange={(value) => {
          setIssue('');
          if (profile === 'solo') {
            setSoloIds(value);
            return;
          }
          setAccountId(value[0]);
          if (profile === 'together') setPair([value[0], pair[1] === value[0] ? pair[0] : pair[1]]);
          if (profile === 'full') setPair(pair.map((id) => (id === value[0] ? accountId : id)));
        }}
        disabled={Boolean(pending || running)}
        single={profile !== 'solo'}
        label={
          profile === 'together' ? '一起听房主' : profile === 'full' ? '总控主账号' : '播放账号'
        }
        name="playback-account"
      />
      <PairPicker
        data={data}
        accountId={accountId}
        profile={profile}
        pair={pair}
        onChange={setPair}
        onSwap={
          profile === 'together'
            ? () => {
                setAccountId(pair[1]);
                setPair([pair[1], pair[0]]);
                setIssue('');
              }
            : undefined
        }
        disabled={Boolean(pending || running)}
      />
      {profile === 'solo' && ids.length > 0 && (
        <p className="hint">独立播放：{ids.map(symbolFor).join('、')}</p>
      )}
      {profile !== 'solo' && pair.every(Boolean) && (
        <p className="hint">
          {profile === 'full' && '主账号：' + symbolFor(accountId) + ' · '}
          房主：{symbolFor(pair[0])} · 成员：{symbolFor(pair[1])}
        </p>
      )}
      {stale && !running && (
        <Notice>
          账号列表已变化，请重新选择。
          <button
            className="link-button"
            onClick={() => {
              setRevision(data.accountsRevision);
              const next = defaultAccount(data);
              setAccountId(next);
              setSoloIds(next ? [next] : []);
              setPair(defaultPair(data, profile, next));
            }}
          >
            重置并重新选择
          </button>
        </Notice>
      )}
      {missing && !stale && !running && (
        <Notice>
          {missing} <a href="#accounts">管理账号</a>
        </Notice>
      )}
      {runIssue && !missing && !running && <Notice>{runIssue}</Notice>}
      {issue && <Notice kind="error">{issue}</Notice>}
      <div className="actions">
        <button
          className="button primary"
          disabled={blocked || Boolean(runIssue)}
          onClick={() => void start('run')}
        >
          {pending === 'run' ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
          {replacement
            ? '切换播放账号'
            : profile === 'full'
              ? '运行完整总控'
              : profile === 'solo'
                ? '启动独立播放'
                : '启动一起听'}
        </button>
        <button className="button" disabled={blocked} onClick={() => void start('check')}>
          {pending === 'check' ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <ScanLine size={16} />
          )}
          只读核验
        </button>
      </div>
      {confirm === 'full' ? (
        <Dialog title="确认运行完整总控？" close={() => setConfirm(null)}>
          <p>
            主账号 {symbolFor(accountId)} 将签到、领奖并启动独立播放；{symbolFor(pair[0])} 和{' '}
            {symbolFor(pair[1])} 将一起听。
          </p>
          <p className="muted">这是旧版组合任务，不使用听众清单，也不修改任何定时计划。</p>
          {stale && <Notice>账号已变化，请取消并重新选择。</Notice>}
          {runIssue && <Notice>{runIssue}</Notice>}
          <div className="actions end">
            <button className="button" onClick={() => setConfirm(null)}>
              取消
            </button>
            <button
              className="button primary"
              disabled={blocked || Boolean(runIssue)}
              onClick={() => void start('run')}
            >
              确认运行总控
            </button>
          </div>
        </Dialog>
      ) : (
        confirm && (
          <Dialog title="确认切换播放任务？" close={() => setConfirm(null)}>
            <p>
              {profiles[profile].label}：{confirm.previous.map(symbolFor).join(' / ')} →{' '}
              {target.map(symbolFor).join(' / ')}
            </p>
            {needsArtist && <p>新目标歌手 ID：{numericArtist}</p>}
            <p className="muted">
              先核验新账号，再停止原播放。新任务启动失败时不会自动恢复原任务，另一种播放模式和定时计划不变。
            </p>
            {confirm.instance !== replacement?.instance || stale ? (
              <Notice>账号或播放状态已变化，请取消后重新核对。</Notice>
            ) : null}
            <div className="actions end">
              <button className="button" onClick={() => setConfirm(null)}>
                取消
              </button>
              <button
                className="button primary"
                disabled={
                  blocked || Boolean(runIssue) || confirm.instance !== replacement?.instance
                }
                onClick={() => void start('run', confirm.instance)}
              >
                确认切换
              </button>
            </div>
          </Dialog>
        )
      )}
      <p className="hint fine">
        只读核验不会启动播放。关闭面板网页不会停止已在服务器运行的后台播放。
      </p>
    </section>
  );
}

export function Playback({
  data,
  refresh,
  initialArtist,
  initialBackground,
}: PanelProps & { initialArtist: number | null; initialBackground: boolean }) {
  const [view, setView] = useState<'works' | 'listeners' | 'background'>(
    initialBackground ? 'background' : 'works',
  );
  const attached = [
    ...new Map(
      data.accounts.flatMap((account) =>
        account.bound && account.artistId
          ? [
              [
                account.artistId,
                { id: account.artistId, name: account.artistName || accountLabel(account) },
              ] as const,
            ]
          : [],
      ),
    ).values(),
  ];
  const [input, setInput] = useState(initialArtist ? String(initialArtist) : '');
  const [artist, setArtist] = useState<Artist | null>(
    () =>
      attached.find((item) => item.id === initialArtist) ??
      (initialArtist ? { id: initialArtist, name: '歌手 ' + initialArtist } : null),
  );
  const [results, setResults] = useState<Artist[] | null>(null);
  const [selected, setSelected] = useState<Song[]>([]);
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const [listenerIds, setListenerIds] = useState<string[]>([]);
  const [revision, setRevision] = useState(data.accountsRevision);
  const [lists, setLists] = useState<ListeningLists | null>(null);
  const [listsLoading, setListsLoading] = useState(true);
  const [listsSaving, setListsSaving] = useState(false);
  const [listsIssue, setListsIssue] = useState('');
  const [listsConflict, setListsConflict] = useState(false);
  const [listsVersion, setListsVersion] = useState(0);
  const savingLists = useRef<AbortController | null>(null);
  const [queueId, setQueueId] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    return () => savingLists.current?.abort();
  }, [data.accountsRevision]);
  useEffect(() => {
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      setListsLoading(true);
      setListsIssue('');
      api
        .listeningLists(request.signal)
        .then((result) => {
          if (request.signal.aborted) return;
          if (result.accountsRevision !== data.accountsRevision) {
            setListsConflict(true);
            setListsIssue('账号列表已变化，请刷新面板后重新读取清单。');
            return;
          }
          setLists(result);
          setListsConflict(false);
        })
        .catch((error) => {
          if (!request.signal.aborted) {
            setListsConflict(true);
            setListsIssue(failure(error).message);
          }
        })
        .finally(() => {
          if (!request.signal.aborted) setListsLoading(false);
        });
    }, 0);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [data.accountsRevision, listsVersion]);
  const bound = data.accounts.filter((account) => account.bound);
  const stored = revision === data.accountsRevision;
  const listsReady =
    lists?.accountsRevision === data.accountsRevision && !listsLoading && !listsConflict;
  const queues = Object.fromEntries(
    (lists?.lists ?? []).map((list) => [list.accountId, list.songs]),
  );
  const ids = stored ? listenerIds : [];
  const list = listsReady ? (queues[queueId] ?? []) : [];
  const validQueue = listsReady && bound.some((account) => account.id === queueId);

  function chooseArtist(item: Artist) {
    pending.current?.abort();
    setBusy(false);
    setIssue('');
    setArtist(item);
  }
  async function search(event: FormEvent) {
    event.preventDefault();
    if (busy || !input.trim()) return;
    const request = new AbortController();
    pending.current?.abort();
    pending.current = request;
    setBusy(true);
    setIssue('');
    setResults(null);
    setArtist(null);
    try {
      const entries = await api.artists(input.trim(), request.signal);
      if (request.signal.aborted) return;
      setResults(entries);
      if (entries.length === 1) setArtist(entries[0]);
    } catch (error) {
      if (!request.signal.aborted) setIssue(failure(error).message);
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  function selectListeners(value: string[]) {
    if (!stored) {
      setRevision(data.accountsRevision);
      setQueueId('');
    }
    setNotice('');
    setListenerIds(value);
  }
  async function saveLists(operation: 'append' | 'replace', accountIds: string[], songs: Song[]) {
    if (!listsReady || !lists || savingLists.current) return false;
    const request = new AbortController();
    savingLists.current = request;
    setListsSaving(true);
    setListsIssue('');
    setNotice('');
    try {
      const saved = await api.saveListeningLists(
        {
          accountsRevision: data.accountsRevision,
          accountIds,
          operation,
          songs,
          revisions: Object.fromEntries(lists.lists.map((list) => [list.accountId, list.revision])),
        },
        request.signal,
      );
      if (request.signal.aborted) return false;
      setLists(saved);
      return true;
    } catch (error) {
      if (!request.signal.aborted) {
        const issue = failure(error);
        setListsIssue(issue.message);
        if (issue.status === 409 || issue.status === 422) setListsConflict(true);
      }
      return false;
    } finally {
      if (savingLists.current === request) {
        savingLists.current = null;
        setListsSaving(false);
      }
    }
  }
  async function assign() {
    if (!stored || !ids.length || !selected.length || !(await saveLists('append', ids, selected)))
      return;
    setQueueId(ids[0]);
    setNotice('已为 ' + ids.map(symbolFor).join('、') + ' 添加所选作品，已保存到服务器。');
    setSelected([]);
  }

  return (
    <div className="stack">
      <section className="card pad stack">
        <div>
          <span className="eyebrow">歌手作品与听众独立选择</span>
          <h2 className="row">
            <ListMusic size={21} />
            播放管理
          </h2>
        </div>
        <p className="muted">
          音乐人任务账号与播放账号互不影响。你可以任选一个或多个歌手作品，再分配给任意多个听众账号；后台播放引擎在单独子页。
        </p>
        <SectionTabs
          label="播放管理视图"
          value={view}
          items={[
            { key: 'works', label: '选择作品' },
            { key: 'listeners', label: '听众清单' },
            { key: 'background', label: '后台播放' },
          ]}
          onChange={(value) => setView(value as 'works' | 'listeners' | 'background')}
        />
      </section>

      {view === 'works' && (
        <>
          <section className="card pad stack">
            <h2>选择想听的歌手</h2>
            <p className="muted">
              歌手不必是已绑定的账号。可以搜索名字、输入歌手 ID，或粘贴网易云歌手主页链接。
            </p>
            <form onSubmit={search} className="actions">
              <input
                aria-label="歌手名、ID 或主页"
                value={input}
                onChange={(event) => setInput(event.target.value)}
                maxLength={300}
                placeholder="歌手名、ID 或主页"
              />
              <button className="button primary" disabled={busy || !input.trim()}>
                <Search size={15} />
                {busy ? '查询中…' : '查找歌手'}
              </button>
            </form>
            {issue && <Notice kind="error">{issue}</Notice>}
            {attached.length > 0 && (
              <div className="actions">
                <span className="muted">平台关联歌手</span>
                {attached.map((item) => (
                  <button className="button small" key={item.id} onClick={() => chooseArtist(item)}>
                    {item.name}
                  </button>
                ))}
              </div>
            )}
            {results && (
              <div className="actions">
                <span className="muted">{results.length ? '查询结果' : '没有匹配的歌手'}</span>
                {results.map((item) => (
                  <button
                    className="button small"
                    key={item.id}
                    aria-pressed={item.id === artist?.id}
                    onClick={() => chooseArtist(item)}
                  >
                    {item.name} · {item.id}
                  </button>
                ))}
              </div>
            )}
          </section>
          {artist && (
            <ArtistWorks
              key={artist.id}
              artist={artist}
              selected={selected}
              change={(songs, checked) =>
                setSelected((previous) =>
                  checked
                    ? merge(previous, songs)
                    : previous.filter((item) => !songs.some((song) => song.id === item.id)),
                )
              }
            />
          )}
          <section className="card pad stack selection-bar">
            <div>
              <b>已选 {selected.length} 首作品</b>
              <p className="hint">可以继续搜索其他歌手并添加作品，选择不会因为切换歌手而丢失。</p>
            </div>
            <div className="actions">
              {selected.length > 0 && (
                <button className="link-button" onClick={() => setSelected([])}>
                  清空已选
                </button>
              )}
              <button
                className="button primary"
                disabled={!selected.length}
                onClick={() => setView('listeners')}
              >
                下一步：选择听众
              </button>
            </div>
          </section>
        </>
      )}

      {view === 'listeners' && (
        <section className="card pad stack">
          <h2 className="row">
            <ListMusic size={20} /> 分配听歌清单
          </h2>
          <p className="muted">
            给一个或多个听众账号分配同一份清单。保存本身不启动播放；可在下方单独核验、确认后台处理，也可保存独立的每日清单计划。
          </p>
          {!bound.length && (
            <Notice>
              先在<a href="#accounts">账号管理</a>添加听众账号。无需绑定账号也能查询公开作品。
            </Notice>
          )}
          {!stored && <Notice>账号列表已变化。请重新选择听众，避免把清单分给错误账号。</Notice>}
          <AccountPicker
            data={data}
            ids={ids}
            onChange={selectListeners}
            disabled={listsSaving}
            single={false}
            label="听众账号"
            name="listener-account"
          />
          <div className="actions">
            <span>已选 {selected.length} 首作品</span>
            {!selected.length && (
              <button className="link-button" onClick={() => setView('works')}>
                返回选择作品
              </button>
            )}
            <button
              className="button primary"
              disabled={!selected.length || !ids.length || !stored || !listsReady || listsSaving}
              onClick={() => void assign()}
            >
              添加到听众清单
            </button>
          </div>
          {selected.length > 0 && (
            <details>
              <summary>查看已选作品</summary>
              <ul className="music-list">
                {selected.map((song) => (
                  <li key={song.id} className="row between">
                    <span>{song.name}</span>
                    <button
                      className="link-button"
                      onClick={() =>
                        setSelected((previous) => previous.filter((item) => item.id !== song.id))
                      }
                      aria-label={'取消选择 ' + song.name}
                    >
                      取消
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {stored && notice && <Notice kind="success">{notice}</Notice>}
          {listsLoading && <p role="status">正在读取已保存清单…</p>}
          {listsIssue && (
            <Notice kind="error">{listsIssue} 未自动重试保存，当前所选作品仍保留。</Notice>
          )}
          <button
            className="button small"
            disabled={listsLoading || listsSaving}
            onClick={() => setListsVersion((version) => version + 1)}
          >
            重新读取清单
          </button>
          {bound.length > 0 && (
            <label className="field">
              查看听众清单
              <select
                aria-label="查看听众清单"
                value={validQueue ? queueId : ''}
                onChange={(event) => setQueueId(event.target.value)}
              >
                <option value="">选择一个账号</option>
                {bound.map((item) => (
                  <option value={item.id} key={item.id}>
                    {accountLabel(item)} · {listsReady ? (queues[item.id]?.length ?? 0) : 0} 首
                  </option>
                ))}
              </select>
            </label>
          )}
          <QueueActions
            data={data}
            refresh={refresh}
            lists={lists}
            ids={ids}
            disabled={!listsReady || listsSaving || !stored}
          />
          {validQueue &&
            (list.length ? (
              <ListeningList
                key={queueId}
                songs={list}
                disabled={listsSaving}
                update={(songs) => saveLists('replace', [queueId], songs)}
              />
            ) : (
              <p className="muted">这个账号的清单还没有作品。</p>
            ))}
          <p className="hint">
            在线作品通过网易云官方页面播放；本机音频只在当前浏览器播放，文件和 blob
            地址不会保存或上传。清单按真实账号隔离，每人最多 500
            首。后台按清单快照顺序处理一次，不循环刷量、不保证平台记账。
          </p>
        </section>
      )}

      {view === 'background' && (
        <>
          <Workers data={data} refresh={refresh} />
          <BackgroundPlayback data={data} refresh={refresh} />
        </>
      )}
    </div>
  );
}
