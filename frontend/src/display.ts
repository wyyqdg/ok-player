import type { LucideIcon } from 'lucide-react';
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
