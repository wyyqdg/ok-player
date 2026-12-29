import { CalendarClock, ClipboardList, CodeXml, LayoutDashboard, UsersRound } from 'lucide-react';
export const links = [
  ['home', '总控概览', LayoutDashboard],
  ['schedule', '定时计划', CalendarClock],
  ['accounts', '账号管理', UsersRound],
  ['runs', '运行记录', ClipboardList],
  ['routes', '接口目录', CodeXml],
] as const;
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
