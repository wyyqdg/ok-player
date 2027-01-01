export type TaskGroup = 'musician' | 'vip' | 'yunbei' | 'editor';
export type Artist = { id: number; name: string };
export type Song = Artist & { artists: string[]; album: string };
export type ListeningLists = {
  accountsRevision: string;
  lists: { accountId: string; revision: number; songs: Song[] }[];
};
export type TaskSection = {
  title: string;
  route?: string;
  shape?: string;
  issue?: string;
  note?: string;
  rows: {
    name: string;
    state: 'sent' | 'ready' | 'pending' | 'manual' | 'done' | 'client' | 'covered';
    detail: string;
    hint?: string;
    progress?: string;
    requirement?: string;
    reward?: string;
  }[];
};

export type State =
  'completed' | 'failed' | 'pending' | 'running' | 'interrupted' | 'cancelled' | 'skipped';
export type Profile =
  | 'signin'
  | 'basic'
  | 'musician'
  | 'cloudbean'
  | 'yunbei'
  | 'growth'
  | 'rewards'
  | 'full'
  | 'together'
  | 'solo'
  | 'queue';
export type RunSource = 'manual' | 'scheduled';
export type PlaybackTarget = { artistId?: number; songIds?: number[] };
export interface Schedule {
  accountId: string;
  pair: string[];
  revision: number;
  enabled: boolean;
  autoSwitch?: boolean;
  target?: PlaybackTarget;
  time: string;
  profile: Profile;
  nextAt: string | null;
  error?: string;
}
export interface Account {
  id: string;
  remark?: string;
  bound: boolean;
  nickname?: string;
  artistId?: number | null;
  artistName?: string;
  artistStatus?: 'linked' | 'unlinked' | 'unavailable' | 'cached';
  artistSource?: '/user/account' | '/user/detail' | '/user/detail/new' | '/artist/detail';
  artistIssue?:
    'identity' | 'format' | 'denied' | 'verification' | 'timeout' | 'unavailable' | 'missing';
  artistCounts?: { musicSize?: number; albumSize?: number; mvSize?: number };
  suffix?: string;
  verifiedAt?: string | null;
  needsCheck?: boolean;
}
export interface Stage {
  status: State;
  message: string;
  items: { label: string; status: State; reason?: string; code?: number; clientTask?: boolean }[];
  counters: Record<string, number>;
}
export interface Run {
  id: number;
  target?: PlaybackTarget;
  accountId: string;
  pair: string[];
  day: string;
  source: RunSource;
  profile: Profile;
  mode: 'run' | 'check';
  status: State;
  message: string;
  startedAt: string;
  endedAt: string | null;
  stages: Record<string, Stage>;
}
export interface Overview {
  now: string;
  day: string;
  schedule: Schedule;
  schedules: Schedule[];
  musicianSchedules?: Schedule[];
  queueSchedules?: Schedule[];
  nextAccountId: string;
  queued: string[];
  historyAccountIds: string[];
  accounts: Account[];
  accountsRevision: string;
  canImport: boolean;
  supportsPlayback: boolean;
  workers: {
    id?: string;
    kind: string;
    running: boolean;
    slots?: string[];
    instance?: string;
    target?: PlaybackTarget;
    state?: { phase: string; message: string; updatedAt?: string };
  }[];
  latest: Run | null;
  executed: number | null;
  history: Omit<Run, 'stages'>[];
  apiVersion: string;
  apiMode: 'builtin' | 'external' | 'custom';
  routeCount: number;
  upstreamCount: number;
}
export interface Route {
  path: string;
  name: string;
  title: string;
  local?: boolean;
}
export interface ApiFailure {
  status: number;
  message: string;
}
export interface PanelProps {
  data: Overview;
  refresh: () => Promise<void>;
}
export const profiles: Record<Profile, { label: string; hint: string }> = {
  signin: { label: '仅签到', hint: '为所选账号执行每日签到、VIP、云贝、成长值和音乐人签到。' },
  basic: { label: '普通签到', hint: '只做每日签到、VIP、云贝和成长值，不调用音乐人或播放接口。' },
  growth: {
    label: '只领成长值',
    hint: '只请求领取已完成会员任务的成长值。与签到共用当天回执，不签到、不播放。',
  },
  cloudbean: {
    label: '只领云豆',
    hint: '重新读取音乐人周期和阶段任务，仅领取已达标的云豆奖励。不签到、不播放。',
  },
  yunbei: {
    label: '只领云贝',
    hint: '只核验和领取已达标的云贝任务奖励。不签到、不播放、不提交广告任务。',
  },
  musician: {
    label: '音乐人任务',
    hint: '只做音乐人签到、周期与阶段奖励核验和领取。不执行普通账号签到或播放。',
  },
  rewards: { label: '签到与领奖', hint: '在五项签到后，领取并核对音乐人和云贝奖励，不启动播放。' },
  solo: {
    label: '独立播放',
    hint: '任选一个或多个账号分别播放私人 FM，平台确认各自进度达标后转为随机播放。不签到、不领奖，也不需要一起听搭档。',
  },
  queue: {
    label: '听众清单播放',
    hint: '按所选听众已保存的作品清单顺序处理一次，不循环、不自动重试；无权限或仅试听作品会停止。不签到、不领奖。',
  },
  full: {
    label: '完整总控',
    hint: '主账号签到、领奖、核验广告进度并启动私人 FM 和随机播放；另选两个账号一起听。',
  },
  together: {
    label: '仅一起听',
    hint: '执行账号作为房主，与选定的搭档一起听，不签到、领奖或启动私人 FM。',
  },
};
export const stageLabels: Record<string, string> = {
  preflight: '账号核验',
  signin: '每日签到',
  'vip-growth': '会员成长值',
  'musician-rewards': '音乐人奖励',
  advertisements: '云贝广告任务',
  'yunbei-rewards': '云贝奖励',
  'yunbei-rewards-after-fm': '播放后云贝复核',
  together: '一起听',
  'private-fm': '私人 FM',
  random: '随机播放',
  queue: '听众清单播放',
};
export const stateLabels: Record<State, string> = {
  completed: '已完成',
  failed: '失败',
  pending: '待确认',
  running: '执行中',
  interrupted: '已中断',
  cancelled: '已停止',
  skipped: '无需执行',
};
export const symbolFor = (id: string) => id.replace('account', 'A');
export const switchable = (profile: Profile) =>
  profile === 'solo' || profile === 'together' || profile === 'queue';
export const playback = (profile: Profile) => profile === 'full' || switchable(profile);
export const paired = (profile: Profile) => profile === 'full' || profile === 'together';
export function accountLabel(entry: Account) {
  return [
    symbolFor(entry.id),
    entry.remark || entry.nickname || (entry.bound ? '已绑定' : '未绑定'),
  ].join(' · ');
}
function accountNumber(id: string) {
  return Number(id.replace(/^account/, '')) || 0;
}
export function sortAccounts(entries: Account[]) {
  return [...entries].sort((left, right) => accountNumber(left.id) - accountNumber(right.id));
}
export function defaultAccount(data: Overview) {
  return data.accounts.find((entry) => entry.bound)?.id ?? '';
}
export function defaultPair(data: Overview, profile: Profile, accountId: string) {
  if (!paired(profile)) return [];
  const options = data.accounts.filter((entry) => entry.bound && entry.id !== accountId);
  if (profile === 'together') return [accountId, options[0]?.id ?? ''];
  return [options[0]?.id ?? '', options[1]?.id ?? ''];
}
export function requirements(data: Overview, profile: Profile, ids: string[], pair: string[]) {
  const bound = data.accounts.filter((entry) => entry.bound);
  if (!bound.length) return '请先添加一个账号。';
  if (playback(profile) && !data.supportsPlayback)
    return '后台播放任务需要 Linux 服务器。当前可用签到、音乐人任务、领奖和网页点播。';
  if (!ids.length || ids.includes('')) return '请至少选择一个执行账号。';
  if (profile === 'together' && bound.length < 2)
    return '一起听需要两个不同账号，也可选择独立播放。';
  if (profile === 'full' && bound.length < 3)
    return '完整总控包含独立播放和一起听，需要三个不同账号。可单独选择签到或播放。';
  if (new Set(ids).size !== ids.length) return '请不要重复选择执行账号。';
  if (profile === 'solo' && pair.length) return '独立播放不需要一起听搭档。';
  if (
    paired(profile) &&
    (ids.length !== 1 ||
      pair.length !== 2 ||
      pair.includes('') ||
      pair[0] === pair[1] ||
      (profile === 'full' ? pair.includes(ids[0]) : pair[0] !== ids[0]))
  )
    return '请为每个角色选择不同账号。';
  const missing = [...new Set([...ids, ...pair])].filter(
    (id) => !bound.some((entry) => entry.id === id),
  );
  return missing.length ? '请先绑定 ' + missing.map(symbolFor).join('、') + '。' : '';
}
