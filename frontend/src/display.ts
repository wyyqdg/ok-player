import type { LucideIcon } from 'lucide-react';
import type { Account } from './types';
import {
  AudioLines,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  CodeXml,
  LayoutDashboard,
  MicVocal,
  Settings,
  UsersRound,
} from 'lucide-react';

const artistIssues: Record<NonNullable<Account['artistIssue']>, string> = {
  identity: '返回的资料与当前账号不符，已忽略。',
  format: '资料缺少可核对的身份字段，未采用。',
  denied: '平台拒绝了资料请求，请检查登录状态和访问权限。',
  verification: '网易云要求安全验证，请先在官方 App 中确认。',
  timeout: '资料查询超时，请稍后重试。',
  unavailable: '暂时无法读取资料，请稍后重试。',
  missing: '本次用户详情未返回关联歌手。',
};

export function artistFeedback(entry: Pick<Account, 'artistStatus' | 'artistIssue'>) {
  const issue = entry.artistIssue && artistIssues[entry.artistIssue];
  if (entry.artistStatus === 'cached') return '仅显示上次关联。' + (issue || '');
  if (entry.artistStatus === 'unlinked') return '用户详情未返回关联歌手，不能据此判断音乐人权限。';
  if (entry.artistStatus === 'unavailable') return issue || '音乐人资料暂不可用。';
  if (entry.artistStatus === 'linked' && issue) return '歌手主页未更新。' + issue;
  return '';
}

export interface NavigationLink {
  key: string;
  label: string;
  icon: LucideIcon;
}
export const navigation: { title: string; links: NavigationLink[] }[] = [
  {
    title: '工作台',
    links: [
      { key: 'home', label: '数据总览', icon: LayoutDashboard },
      { key: 'accounts', label: '账号管理', icon: UsersRound },
    ],
  },
  {
    title: '任务',
    links: [
      { key: 'signin', label: '签到管理', icon: ClipboardCheck },
      { key: 'musicians', label: '音乐人管理', icon: MicVocal },
    ],
  },
  {
    title: '播放',
    links: [{ key: 'playback', label: '播放管理', icon: AudioLines }],
  },
  {
    title: '自动化',
    links: [
      { key: 'schedule', label: '定时任务', icon: CalendarClock },
      { key: 'runs', label: '运行记录', icon: ClipboardList },
    ],
  },
  {
    title: '系统',
    links: [
      { key: 'routes', label: '接口管理', icon: CodeXml },
      { key: 'settings', label: '系统设置', icon: Settings },
    ],
  },
];
export const links = navigation.flatMap((group) => group.links);
export const pageTitle = (page: string) =>
  links.find((link) => link.key === page)?.label ?? '数据总览';
const dateOptions: Intl.DateTimeFormatOptions = {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
};
const shortDate = new Intl.DateTimeFormat('zh-CN', dateOptions);
const longDate = new Intl.DateTimeFormat('zh-CN', {
  ...dateOptions,
  year: 'numeric',
  second: '2-digit',
});
export const localTime = (value?: string | null, fallback = '—') =>
  value ? shortDate.format(new Date(value)) : fallback;
export const fullTime = (value?: string | null) => (value ? longDate.format(new Date(value)) : '—');
export function duration(started: string, ended: string | null) {
  if (!ended) return '—';
  const seconds = Math.max(0, Math.round((Date.parse(ended) - Date.parse(started)) / 1000));
  if (!seconds) return '不到 1 秒';
  return seconds < 60
    ? seconds + ' 秒'
    : Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒';
}
