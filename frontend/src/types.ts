export type State =
  'completed' | 'failed' | 'pending' | 'running' | 'interrupted' | 'cancelled' | 'skipped';
export type Profile = 'signin' | 'rewards' | 'full';
export type RunSource = 'manual' | 'scheduled';
export interface Schedule {
  revision: number;
  enabled: boolean;
  time: string;
  profile: Profile;
  nextAt: string | null;
  error?: string;
}
export interface Account {
  id: 'account1' | 'account2' | 'account3';
  bound: boolean;
  nickname?: string;
  suffix?: string;
  verifiedAt?: string | null;
  needsCheck?: boolean;
}
export interface Stage {
  status: State;
  message: string;
  items: { label: string; status: State; reason?: string; code?: number }[];
  counters: Record<string, number>;
}
export interface Run {
  id: number;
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
  accounts: Account[];
  canImport: boolean;
  supportsPlayback: boolean;
  workers: { kind: string; running: boolean }[];
  latest: Run | null;
  executed: number | null;
  history: Omit<Run, 'stages'>[];
  apiVersion: string;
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
  signin: { label: '仅签到', hint: 'A3 每日签到、VIP、云贝、成长值和音乐人签到。' },
  rewards: { label: '签到与领奖', hint: '在五项签到后，领取并核对音乐人和云贝奖励，不启动播放。' },
  full: {
    label: '完整总控',
    hint: '签到、领奖并核验广告进度，启动 A1 / A2 一起听与 A3 私人 FM、随机播放。',
  },
};
export const stageLabels: Record<string, string> = {
  preflight: '账号核验',
  signin: '每日签到',
  'musician-rewards': '音乐人奖励',
  advertisements: '云贝广告任务',
  'yunbei-rewards': '云贝奖励',
  'yunbei-rewards-after-fm': '播放后云贝复核',
  together: 'A1 / A2 一起听',
  'private-fm': 'A3 私人 FM',
  random: 'A3 每日 200 首',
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
export const accountMeta = [
  {
    id: 'account3',
    symbol: 'A3',
    title: '签到主账号',
    hint: '负责五项签到、音乐人及云贝奖励、私人 FM 和随机播放。',
    required: true,
  },
  {
    id: 'account1',
    symbol: 'A1',
    title: '一起听 · 房主',
    hint: '与 A2 一起听，仅完整总控需要绑定。',
    required: false,
  },
  {
    id: 'account2',
    symbol: 'A2',
    title: '一起听 · 成员',
    hint: '与 A1 一起听，三个位置需使用不同账号。',
    required: false,
  },
] as const;

export function requirements(data: Overview, profile: Profile) {
  if (profile === 'full' && !data.supportsPlayback)
    return '完整总控需要 Linux 服务器，当前可用仅签到或签到与领奖。';
  const missing = accountMeta.filter(
    (slot) =>
      (slot.required || profile === 'full') &&
      !data.accounts.some((entry) => entry.id === slot.id && entry.bound),
  );
  return missing.length ? '请先绑定 ' + missing.map((slot) => slot.symbol).join('、') + '。' : '';
}
