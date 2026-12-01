import { useState, useCallback, useRef, useEffect } from 'react';
import { callApi } from '../api/client';
import { fetchAccounts, getAccountCookie, type StoredAccount } from '../api/accounts';
import { claimMusicianRewards, claimYunbeiTodos } from '../api/task-claims';

type Account = StoredAccount;

interface TaskResult {
  accountId: string;
  accountName: string;
  taskType: string;
  taskName: string;
  status: 'success' | 'error' | 'skip' | 'info';
  message: string;
  timestamp: number;
}

interface TaskDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  category: 'basic' | 'musician' | 'vip' | 'yunbei' | 'scrobble' | 'ugc';
  enabled: boolean;
  risk: 'low' | 'medium' | 'high';
  songIds?: number[];
  playTime?: number;
}

interface ScrobbleSong {
  id: number;
  name: string;
  artists: { id: number; name: string }[];
}

const DEFAULT_TASKS: TaskDef[] = [
  // Basic
  {
    id: 'daily_signin',
    name: '每日签到',
    description: '每日签到获取经验值',
    icon: '📅',
    category: 'basic',
    enabled: true,
    risk: 'low',
  },
  // Musician
  {
    id: 'musician_sign',
    name: '音乐人签到',
    description: '音乐人专属每日签到',
    icon: '🎸',
    category: 'musician',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'musician_cloudbean',
    name: '领取云豆',
    description: '领取音乐人云豆奖励',
    icon: '🫘',
    category: 'musician',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'musician_cloudbean_info',
    name: '账号云豆数',
    description: '查询音乐人云豆数量',
    icon: '📊',
    category: 'musician',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'musician_tasks',
    name: '音乐人任务',
    description: '完成音乐人每日任务(新版)',
    icon: '📋',
    category: 'musician',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'musician_vip_tasks',
    name: '音乐人VIP任务',
    description: '完成音乐人VIP专属任务',
    icon: '👑',
    category: 'musician',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'musician_data_overview',
    name: '音乐人数据概况',
    description: '查询音乐人数据概况',
    icon: '📈',
    category: 'musician',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'musician_play_trend',
    name: '音乐人播放趋势',
    description: '查询音乐人播放趋势',
    icon: '📉',
    category: 'musician',
    enabled: false,
    risk: 'low',
  },
  // VIP
  {
    id: 'vip_sign',
    name: 'VIP签到',
    description: 'VIP每日签到获取成长值',
    icon: '💎',
    category: 'vip',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'vip_tasks',
    name: 'VIP任务查询',
    description: '查询VIP任务进度',
    icon: '🎯',
    category: 'vip',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'vip_growthpoint',
    name: 'VIP成长值',
    description: '查询VIP成长值',
    icon: '📈',
    category: 'vip',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'vip_growthpoint_details',
    name: 'VIP成长值记录',
    description: '查询VIP成长值获取记录',
    icon: '📜',
    category: 'vip',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'vip_growthpoint_getall',
    name: '一键领取VIP成长值',
    description: '领取所有VIP成长值',
    icon: '🎁',
    category: 'vip',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'vip_info',
    name: 'VIP信息',
    description: '获取VIP会员信息(v2)',
    icon: 'ℹ️',
    category: 'vip',
    enabled: false,
    risk: 'low',
  },
  // Yunbei
  {
    id: 'yunbei_sign',
    name: '云贝签到',
    description: '云贝每日签到',
    icon: '💰',
    category: 'yunbei',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'yunbei_today',
    name: '云贝今日签到信息',
    description: '查询云贝今日签到状态',
    icon: '📅',
    category: 'yunbei',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'yunbei_info',
    name: '云贝账户信息',
    description: '查询云贝账户余额',
    icon: '💳',
    category: 'yunbei',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'yunbei_tasks_all',
    name: '云贝所有任务',
    description: '获取云贝全部任务列表',
    icon: '📋',
    category: 'yunbei',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'yunbei_tasks',
    name: '云贝Todo任务',
    description: '领取已完成且待领取的云贝任务奖励',
    icon: '✅',
    category: 'yunbei',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'yunbei_receipt',
    name: '云贝收入',
    description: '查询云贝收入记录',
    icon: '📥',
    category: 'yunbei',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'yunbei_expense',
    name: '云贝支出',
    description: '查询云贝支出记录',
    icon: '📤',
    category: 'yunbei',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'yunbei_rcmd_song',
    name: '云贝推歌',
    description: '推荐歌曲获取云贝',
    icon: '🎵',
    category: 'yunbei',
    enabled: true,
    risk: 'medium',
  },
  // UGC (云小编)
  {
    id: 'ugc_user_get',
    name: '云小编-用户详情',
    description: '获取云小编用户详情',
    icon: '👤',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_user_sign',
    name: '云小编-每日签到',
    description: '云小编每日签到',
    icon: '📅',
    category: 'ugc',
    enabled: true,
    risk: 'low',
  },
  {
    id: 'ugc_user_vip',
    name: '云小编-会员任务状态',
    description: '查询云小编会员任务状态',
    icon: '👑',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_activity_get',
    name: '云小编-活动信息',
    description: '获取云小编活动信息',
    icon: '🎯',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_activity_collect',
    name: '云小编-领取积分',
    description: '领取云小编任务积分',
    icon: '🎁',
    category: 'ugc',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'ugc_collect_vip',
    name: '云小编-一日会员',
    description: '领取云小编一日会员',
    icon: '💎',
    category: 'ugc',
    enabled: true,
    risk: 'medium',
  },
  {
    id: 'ugc_lottery_remain',
    name: '云小编-抽奖次数',
    description: '查询剩余抽奖次数',
    icon: '🎰',
    category: 'ugc',
    enabled: false,
    risk: 'low',
  },
  {
    id: 'ugc_lottery_do',
    name: '云小编-每日抽奖',
    description: '执行每日抽奖',
    icon: '🎲',
    category: 'ugc',
    enabled: true,
    risk: 'medium',
  },
  // Scrobble
  {
    id: 'scrobble',
    name: '听歌打卡',
    description: '模拟听歌并打卡记录',
    icon: '🎧',
    category: 'scrobble',
    enabled: true,
    risk: 'medium',
    songIds: [],
    playTime: 180,
  },
];

const CATEGORY_NAMES: Record<string, string> = {
  basic: '基础任务',
  musician: '音乐人任务',
  vip: 'VIP任务',
  yunbei: '云贝任务',
  scrobble: '听歌打卡',
  ugc: '云小编任务',
};

const CATEGORY_COLORS: Record<string, string> = {
  basic: '#52c41a',
  musician: '#722ed1',
  vip: '#eb2f96',
  yunbei: '#fa8c16',
  scrobble: '#13c2c2',
  ugc: '#1890ff',
};

const Jitter = (base: number, p = 30) => base + (Math.random() * 2 - 1) * base * (p / 100);
const Backoff = (n: number) => Math.min(1000 * Math.pow(2, n) + Math.random() * 500, 30000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SecurityUtils = {
  jitter: Jitter,
  backoff: Backoff,
  humanDelay: async (minMs = 800, maxMs = 3000) => sleep(minMs + Math.random() * (maxMs - minMs)),
  randomPause: async (taskIndex: number) => {
    if (taskIndex > 0 && taskIndex % 5 === 0) await sleep(8000 + Math.random() * 25000);
    else if (taskIndex > 0 && taskIndex % 3 === 0) await sleep(3000 + Math.random() * 8000);
  },
  riskCooldown: async (risk: string) => {
    if (risk === 'high') await sleep(5000 + Math.random() * 15000);
    else if (risk === 'medium') await sleep(2000 + Math.random() * 5000);
  },
  shuffleArray: <T,>(arr: T[]): T[] => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },
  varyPlayTime: (baseTime: number) =>
    Math.floor(baseTime + (Math.random() * 2 - 1) * baseTime * 0.2),
  sessionHealthCheck: async (cookie: string) => {
    try {
      const res = await callApi('/login/status', { cookie });
      return res.data?.data?.code === 200 && res.data?.data?.profile;
    } catch {
      return false;
    }
  },
  consecutiveFailureCooldown: (failureCount: number) => {
    if (failureCount <= 0) return 0;
    if (failureCount <= 2) return 5000 + Math.random() * 5000;
    if (failureCount <= 5) return 30000 + Math.random() * 30000;
    return 120000 + Math.random() * 60000;
  },
};

export default function TasksPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<TaskResult[]>([]);
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [taskDefs, setTaskDefs] = useState<TaskDef[]>(DEFAULT_TASKS);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [delayMs, setDelayMs] = useState(1500);
  const [concurrency, setConcurrency] = useState(1);
  const [safeMode, setSafeMode] = useState(true);
  const [maxRetries, setMaxRetries] = useState(2);
  const [scrobbleSongs, setScrobbleSongs] = useState<ScrobbleSong[]>([]);
  const [scrobbleSearch, setScrobbleSearch] = useState('');
  const [scrobbleResults, setScrobbleResults] = useState<ScrobbleSong[]>([]);
  const [scrobbleSearching, setScrobbleSearching] = useState(false);
  const [scrobblePlayTime, setScrobblePlayTime] = useState(180);
  const stopRef = useRef(false);
  const consecutiveErrors = useRef(0);

  useEffect(() => {
    (async () => {
      try {
        const accs = await fetchAccounts();
        setAccounts(accs.map((a) => ({ ...a, cookie: '' })));
      } catch {
        /* offline */
      }
    })();
  }, []);

  const toggleAccount = (id: string) => {
    setSelectedAccounts((prev) =>
      prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id],
    );
  };

  const selectAllAccounts = () => {
    setSelectedAccounts((prev) =>
      prev.length === accounts.length ? [] : accounts.map((a) => a.id),
    );
  };

  const updateTaskDef = (id: string, u: Partial<TaskDef>) => {
    setTaskDefs((prev) => prev.map((t) => (t.id === id ? { ...t, ...u } : t)));
  };

  const getCookie = async (accountId: string): Promise<string> => {
    try {
      return await getAccountCookie(accountId);
    } catch {
      return '';
    }
  };

  const secureCallApi = async (
    path: string,
    params: Record<string, any>,
    cookie: string,
    attempt = 0,
  ): Promise<any> => {
    try {
      const r = await callApi(path, { ...params, cookie });
      if (r.error || r.status < 200 || r.status >= 300) {
        throw new Error(r.error || `HTTP ${r.status || '请求失败'}`);
      }
      consecutiveErrors.current = 0;
      return r;
    } catch (e: any) {
      if (attempt < maxRetries) {
        await sleep(Backoff(attempt));
        return secureCallApi(path, params, cookie, attempt + 1);
      }
      consecutiveErrors.current++;
      throw e;
    }
  };

  const ok = (a: Account, t: TaskDef, msg: string): TaskResult => ({
    accountId: a.id,
    accountName: a.nickname || a.phone || a.email || '未知',
    taskType: t.id,
    taskName: t.name,
    status: 'success',
    message: msg,
    timestamp: Date.now(),
  });
  const skip = (a: Account, t: TaskDef, msg: string): TaskResult => ({
    accountId: a.id,
    accountName: a.nickname || a.phone || a.email || '未知',
    taskType: t.id,
    taskName: t.name,
    status: 'skip',
    message: msg,
    timestamp: Date.now(),
  });
  const info = (a: Account, t: TaskDef, msg: string): TaskResult => ({
    accountId: a.id,
    accountName: a.nickname || a.phone || a.email || '未知',
    taskType: t.id,
    taskName: t.name,
    status: 'info',
    message: msg,
    timestamp: Date.now(),
  });
  const taskList = (value: any): any[] => {
    const list = Array.isArray(value) ? value : value?.tasks;
    if (!Array.isArray(list)) throw new Error('任务列表格式错误');
    return list;
  };
  const isSuccess = (value: any) => value?.code === 200 || value?.code === '200';
  const executeTask = async (account: Account, taskDef: TaskDef): Promise<TaskResult> => {
    const name = account.nickname || account.phone || account.email || '未知';
    const ck = account.cookie || (await getCookie(account.id));
    if (!ck)
      return {
        accountId: account.id,
        accountName: name,
        taskType: taskDef.id,
        taskName: taskDef.name,
        status: 'error',
        message: '获取cookie失败',
        timestamp: Date.now(),
      };

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        let res: any;
        switch (taskDef.id) {
          case 'daily_signin':
            res = await secureCallApi('/daily_signin', { type: 1 }, ck);
            if (res.data?.code === 200)
              return ok(account, taskDef, `签到成功，+${res.data?.point || 0} 经验`);
            if (res.data?.code === -2) return skip(account, taskDef, '今日已签到');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'musician_sign':
            res = await secureCallApi('/musician/sign', {}, ck);
            if (res.data?.code === 200) return ok(account, taskDef, '签到成功');
            if (res.data?.code === -2 || res.data?.msg?.includes('已签到'))
              return skip(account, taskDef, '今日已签到');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'musician_cloudbean':
            res = await secureCallApi('/musician/tasks', {}, ck);
            if (!isSuccess(res.data)) throw new Error(res.data?.msg || '获取音乐人任务失败');
            const cycleTasks = res.data.data?.list ?? res.data.data;
            const newRes = await secureCallApi('/musician/tasks/new', {}, ck);
            if (!isSuccess(newRes.data))
              throw new Error(newRes.data?.msg || '获取音乐人阶段任务失败');
            const musicianResult = await claimMusicianRewards({
              cycleList: cycleTasks,
              stageList: newRes.data.data?.list ?? newRes.data.data,
              claim: async (id, period) =>
                (await secureCallApi('/musician/cloudbean/obtain', { id, period }, ck)).data,
              isStopped: () => stopRef.current,
              pause: async () => {
                await sleep(Jitter(500, 20));
              },
            });
            if (musicianResult.status === 'skip')
              return skip(account, taskDef, musicianResult.message);
            if (musicianResult.status === 'error') throw new Error(musicianResult.message);
            return info(account, taskDef, musicianResult.message);

          case 'musician_cloudbean_info':
            res = await secureCallApi('/musician/cloudbean', {}, ck);
            return info(account, taskDef, `云豆: ${res.data?.data?.cloudBean || 0}`);

          case 'musician_tasks':
            res = await secureCallApi('/musician/tasks/new', {}, ck);
            if (isSuccess(res.data)) {
              const groups = res.data.data?.list ?? res.data.data;
              if (!Array.isArray(groups)) throw new Error('音乐人任务列表格式错误');
              const tasks = groups.flatMap((group: any) =>
                Array.isArray(group?.userStageTargetList)
                  ? group.userStageTargetList.map((stage: any) => ({ ...group, ...stage }))
                  : [group],
              );
              const claimable = tasks.filter(
                (task: any) =>
                  [100, '100'].includes(task.status) &&
                  Boolean(task.rewardType) &&
                  task.hasSendWorth !== true &&
                  task.hasSendWorth !== 1,
              );
              return info(
                account,
                taskDef,
                `查询 ${tasks.length} 项音乐人任务，其中 ${claimable.length} 项可领取；执行“领取云豆”处理奖励`,
              );
            }
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'musician_vip_tasks':
            res = await secureCallApi('/musician/vip/tasks', {}, ck);
            if (isSuccess(res.data)) {
              const data = res.data?.data;
              const tasks = Array.isArray(data) ? data : (data?.list ?? data?.tasks);
              if (!Array.isArray(tasks)) throw new Error('音乐人VIP任务列表格式错误');
              return info(
                account,
                taskDef,
                `查询到 ${tasks.length} 个音乐人VIP权益项；需按权益页面动作完成`,
              );
            }
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'musician_data_overview':
            res = await secureCallApi('/musician/data/overview', {}, ck);
            return info(
              account,
              taskDef,
              `数据: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'musician_play_trend':
            res = await secureCallApi('/musician/play/trend', { start: 0, end: 29 }, ck);
            return info(
              account,
              taskDef,
              `趋势: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'vip_sign':
            res = await secureCallApi('/vip/sign', {}, ck);
            if (res.data?.code === 200)
              return ok(account, taskDef, `签到成功，+${res.data?.data?.growthValue || 0} 成长值`);
            if (res.data?.code === -2) return skip(account, taskDef, '今日已签到');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'vip_tasks':
            res = await secureCallApi('/vip/tasks/v1', {}, ck);
            if (isSuccess(res.data)) {
              const tasks = taskList(res.data?.data?.tasks ?? res.data?.data);
              return info(
                account,
                taskDef,
                `查询到 ${tasks.length} 个VIP任务；进度查询与成长值奖励领取为独立接口`,
              );
            }
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'vip_growthpoint':
            res = await secureCallApi('/vip/growthpoint', {}, ck);
            return info(
              account,
              taskDef,
              `成长值: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'vip_growthpoint_details':
            res = await secureCallApi('/vip/growthpoint/details', {}, ck);
            return info(
              account,
              taskDef,
              `记录: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'vip_growthpoint_getall':
            res = await secureCallApi('/vip/growthpoint/getall', {}, ck);
            if (res.data?.code === 200) return ok(account, taskDef, '领取所有VIP成长值成功');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'vip_info':
            res = await secureCallApi('/vip/info/v2', {}, ck);
            return info(
              account,
              taskDef,
              `VIP: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'yunbei_sign':
            res = await secureCallApi('/yunbei/sign', {}, ck);
            if (res.data?.code === 200)
              return ok(account, taskDef, `签到成功，+${res.data?.point || 0} 云贝`);
            if (res.data?.code === -2) return skip(account, taskDef, '今日已签到');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'yunbei_today':
            res = await secureCallApi('/yunbei/today', {}, ck);
            return info(
              account,
              taskDef,
              `今日: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'yunbei_info':
            res = await secureCallApi('/yunbei/info', {}, ck);
            return info(
              account,
              taskDef,
              `云贝: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'yunbei_tasks_all':
            res = await secureCallApi('/yunbei/tasks', {}, ck);
            return info(
              account,
              taskDef,
              `任务: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'yunbei_tasks':
            res = await secureCallApi('/yunbei/tasks/todo', {}, ck);
            if (res.data?.code === 200) {
              const result = await claimYunbeiTodos({
                list: res.data?.data,
                claim: async (userTaskId) =>
                  (await secureCallApi('/yunbei/task/finish', { userTaskId }, ck)).data,
                isStopped: () => stopRef.current,
                pause: async () => {
                  await sleep(Jitter(500, 20));
                },
              });
              if (result.status === 'skip') return skip(account, taskDef, result.message);
              if (result.status === 'error') throw new Error(result.message);
              return info(account, taskDef, result.message);
            }
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'yunbei_receipt':
            res = await secureCallApi('/yunbei/receipt', {}, ck);
            return info(
              account,
              taskDef,
              `收入: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'yunbei_expense':
            res = await secureCallApi('/yunbei/expense', {}, ck);
            return info(
              account,
              taskDef,
              `支出: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'yunbei_rcmd_song':
            const rcmdSongId =
              taskDef.songIds && taskDef.songIds.length > 0
                ? taskDef.songIds[Math.floor(Math.random() * taskDef.songIds.length)]
                : scrobbleSongs.length > 0
                  ? scrobbleSongs[Math.floor(Math.random() * scrobbleSongs.length)].id
                  : 0;
            if (!rcmdSongId) return skip(account, taskDef, '请先选择推歌歌曲');
            res = await secureCallApi(
              '/yunbei/rcmd/song',
              { id: rcmdSongId, reason: '好歌献给你', yunbeiNum: 10 },
              ck,
            );
            if (res.data?.code === 200 && res.data?.data?.songId) {
              const taskId = Number(res.data.data.userTaskId);
              if (!Number.isSafeInteger(taskId) || taskId <= 0)
                throw new Error('推歌待办缺少有效 userTaskId');
              const fr = await secureCallApi('/yunbei/task/finish', { userTaskId: taskId }, ck);
              if (fr.data?.code === 200)
                return ok(
                  account,
                  taskDef,
                  `推歌: ${res.data.data.songName || res.data.data.songId}`,
                );
              throw new Error(fr.data?.msg || '完成失败');
            }
            if (res.data?.code === -2) return skip(account, taskDef, '今日已推歌');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'ugc_user_get':
            res = await secureCallApi('/rep/ugc/user/get', {}, ck);
            return info(
              account,
              taskDef,
              `用户: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'ugc_user_sign':
            res = await secureCallApi('/rep/ugc/user/sign', {}, ck);
            if (res.data?.code === 200) return ok(account, taskDef, '云小编签到成功');
            if (res.data?.code === -2) return skip(account, taskDef, '今日已签到');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'ugc_user_vip':
            res = await secureCallApi('/rep/ugc/user/vip', {}, ck);
            return info(
              account,
              taskDef,
              `VIP状态: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'ugc_activity_get':
            res = await secureCallApi('/rep/ugc/activity/get', {}, ck);
            return info(
              account,
              taskDef,
              `活动: ${JSON.stringify(res.data?.data || {}).slice(0, 100)}`,
            );

          case 'ugc_activity_collect':
            res = await secureCallApi('/rep/ugc/activity/collect', {}, ck);
            if (res.data?.code === 200) return ok(account, taskDef, '领取积分成功');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'ugc_collect_vip':
            res = await secureCallApi('/rep/ugc/user/collect-vip', {}, ck);
            if (res.data?.code === 200) return ok(account, taskDef, '领取一日会员成功');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'ugc_lottery_remain':
            res = await secureCallApi('/middle/play/lottery/remain/chance', {}, ck);
            return info(account, taskDef, `剩余: ${res.data?.data?.remainChance || 0} 次`);

          case 'ugc_lottery_do':
            res = await secureCallApi('/middle/play/do/lottery', {}, ck);
            if (res.data?.code === 200) return ok(account, taskDef, '抽奖成功');
            throw new Error(res.data?.msg || res.data?.message || '失败');

          case 'scrobble':
            const songIds = taskDef.songIds || [];
            const playTime = taskDef.playTime || 180;
            if (songIds.length === 0) return skip(account, taskDef, '未选择歌曲');
            let scrobbled = 0;
            for (const sid of songIds) {
              if (stopRef.current) break;
              try {
                const sr = await secureCallApi(
                  '/scrobble/v1',
                  { id: sid, sourceid: sid, time: playTime },
                  ck,
                );
                if (sr.data?.code === 200) scrobbled++;
                await sleep(Jitter(500, 30));
              } catch {
                /* */
              }
            }
            if (scrobbled > 0)
              return ok(account, taskDef, `打卡 ${scrobbled}/${songIds.length} 首`);
            throw new Error('所有歌曲打卡失败');

          default:
            throw new Error(`未知任务: ${taskDef.id}`);
        }
      } catch (error: any) {
        if (attempt === maxRetries) {
          return {
            accountId: account.id,
            accountName: name,
            taskType: taskDef.id,
            taskName: taskDef.name,
            status: 'error',
            message: error.message || '请求失败',
            timestamp: Date.now(),
          };
        }
        await sleep(Backoff(attempt));
      }
    }
    return {
      accountId: account.id,
      accountName: name,
      taskType: taskDef.id,
      taskName: taskDef.name,
      status: 'error',
      message: '未知错误',
      timestamp: Date.now(),
    };
  };

  const runAllTasks = useCallback(async () => {
    const enabledTasks = taskDefs.filter((t) => t.enabled);
    const selectedAccs = accounts.filter((a) => selectedAccounts.includes(a.id));
    if (enabledTasks.length === 0 || selectedAccs.length === 0) return;

    stopRef.current = false;
    consecutiveErrors.current = 0;
    setRunning(true);
    setResults([]);

    // Pre-fetch cookies
    for (const acc of selectedAccs) {
      if (!acc.cookie) acc.cookie = await getCookie(acc.id);
    }

    if (stopRef.current) {
      setRunning(false);
      return;
    }

    // Sync scrobble config
    const st = taskDefs.find((t) => t.id === 'scrobble');
    if (st && scrobbleSongs.length > 0) {
      st.songIds = scrobbleSongs.map((s) => s.id);
      st.playTime = scrobblePlayTime;
    }

    const total = enabledTasks.length * selectedAccs.length;
    let current = 0;
    const allResults: TaskResult[] = [];
    const sorted = [...enabledTasks].sort((a, b) => {
      const o = { low: 0, medium: 1, high: 2 };
      return o[a.risk] - o[b.risk];
    });

    const queue: { task: TaskDef; account: Account }[] = [];
    for (const task of sorted) {
      for (const account of selectedAccs) {
        queue.push({ task, account });
      }
    }

    const accountFailures = new Map<string, number>();
    const accountCooldowns = new Map<string, number>();

    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0 && !stopRef.current) {
        const item = queue.shift();
        if (!item) break;
        const accKey = item.account.id;
        const failCount = accountFailures.get(accKey) || 0;
        const cooldownUntil = accountCooldowns.get(accKey) || 0;
        if (cooldownUntil > Date.now()) {
          allResults.push({
            accountId: accKey,
            accountName: item.account.nickname || item.account.name,
            taskType: item.task.category,
            taskName: item.task.name,
            status: 'skip',
            message: '账号冷却中',
            timestamp: Date.now(),
          });
          setResults([...allResults]);
          continue;
        }
        if (safeMode) {
          if (failCount > 0) await sleep(SecurityUtils.consecutiveFailureCooldown(failCount));
          if (stopRef.current) break;
          await SecurityUtils.randomPause(current);
          if (stopRef.current) break;
          await SecurityUtils.riskCooldown(item.task.risk);
        }
        if (stopRef.current) break;
        if (safeMode && item.account.cookie && current % 3 === 0) {
          if (!(await SecurityUtils.sessionHealthCheck(item.account.cookie))) {
            allResults.push({
              accountId: accKey,
              accountName: item.account.nickname || item.account.name,
              taskType: item.task.category,
              taskName: item.task.name,
              status: 'skip',
              message: '会话失效，跳过',
              timestamp: Date.now(),
            });
            setResults([...allResults]);
            continue;
          }
        }
        current++;
        setProgress({ current, total });
        let r: TaskResult;
        try {
          r = await executeTask(item.account, item.task);
        } catch (error: any) {
          r = {
            accountId: accKey,
            accountName: item.account.nickname || item.account.name,
            taskType: item.task.id,
            taskName: item.task.name,
            status: 'error',
            message: error.message || '任务执行失败',
            timestamp: Date.now(),
          };
        }
        if (r.status === 'error') {
          accountFailures.set(accKey, failCount + 1);
          if (failCount + 1 >= 5)
            accountCooldowns.set(accKey, Date.now() + 120000 + Math.random() * 60000);
        } else if (r.status === 'success') {
          accountFailures.set(accKey, 0);
        }
        allResults.push(r);
        setResults([...allResults]);
        if (!stopRef.current && queue.length > 0) {
          await sleep(SecurityUtils.jitter(delayMs));
        }
      }
    });
    await Promise.all(workers);
    setRunning(false);
    setProgress({ current: 0, total: 0 });
  }, [
    taskDefs,
    accounts,
    selectedAccounts,
    delayMs,
    concurrency,
    safeMode,
    maxRetries,
    scrobbleSongs,
    scrobblePlayTime,
    executeTask,
  ]);

  const stopAll = () => {
    stopRef.current = true;
    setRunning(false);
  };
  const clearResults = () => setResults([]);
  const formatTime = (ts: number) => new Date(ts).toLocaleTimeString();
  const successCount = results.filter((r) => r.status === 'success').length;
  const errorCount = results.filter((r) => r.status === 'error').length;
  const skipCount = results.filter((r) => r.status === 'skip').length;
  const infoCount = results.filter((r) => r.status === 'info').length;
  const enabledCount = taskDefs.filter((t) => t.enabled).length;
  const totalTasks = enabledCount * selectedAccounts.length;
  const taskCategories = taskDefs.reduce(
    (acc, t) => {
      if (!acc[t.category]) acc[t.category] = [];
      acc[t.category].push(t);
      return acc;
    },
    {} as Record<string, TaskDef[]>,
  );

  // Scrobble
  const searchScrobbleSongs = async () => {
    if (!scrobbleSearch.trim()) return;
    setScrobbleSearching(true);
    setScrobbleResults([]);
    try {
      const r = await callApi('/search', { keywords: scrobbleSearch, type: 1, limit: 20 });
      if (r.data?.result?.songs) {
        setScrobbleResults(
          r.data.result.songs.map((s: any) => ({
            id: s.id,
            name: s.name,
            artists: (s.artists || s.ar || []).map((a: any) => ({ id: a.id, name: a.name })),
          })),
        );
      }
    } finally {
      setScrobbleSearching(false);
    }
  };

  const addScrobbleSong = (s: ScrobbleSong) => {
    setScrobbleSongs((prev) => (prev.some((x) => x.id === s.id) ? prev : [...prev, s]));
    setScrobbleResults([]);
    setScrobbleSearch('');
  };
  const removeScrobbleSong = (id: number) =>
    setScrobbleSongs((prev) => prev.filter((s) => s.id !== id));

  return (
    <div className="tasks-page" style={{ padding: 16, maxWidth: 960, margin: '0 auto' }}>
      <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 4px' }}>自动化任务</h2>
      <p style={{ color: '#666', fontSize: 13, margin: '0 0 18px' }}>
        云贝 · VIP · 音乐人 · 云小编 · 听歌打卡 — 多账号批量执行
      </p>

      {/* Top: Account + Task Selection side by side */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14, marginBottom: 14 }}>
        {/* Account Selection */}
        <div
          style={{ background: '#fff', borderRadius: 8, padding: 14, border: '1px solid #e5e5e5' }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 10,
            }}
          >
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>账号</h3>
            <span style={{ fontSize: 12, color: '#666' }}>
              {selectedAccounts.length}/{accounts.length}
            </span>
          </div>
          {accounts.length === 0 ? (
            <p style={{ fontSize: 12, color: '#f85149', margin: 0 }}>请先到「账号管理」添加账号</p>
          ) : (
            <>
              <button
                className="btn-sm-link"
                onClick={selectAllAccounts}
                style={{ fontSize: 11, marginBottom: 6 }}
              >
                {selectedAccounts.length === accounts.length ? '取消全选' : '全选'}
              </button>
              <div style={{ maxHeight: 280, overflow: 'auto' }}>
                {accounts.map((acc) => (
                  <label
                    key={acc.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 6,
                      cursor: 'pointer',
                      marginBottom: 2,
                      fontSize: 13,
                      background: selectedAccounts.includes(acc.id) ? '#e8f0fe' : 'transparent',
                      border: selectedAccounts.includes(acc.id)
                        ? '1px solid #58a6ff'
                        : '1px solid transparent',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedAccounts.includes(acc.id)}
                      onChange={() => toggleAccount(acc.id)}
                    />
                    <span style={{ flex: 1 }}>{acc.nickname || acc.name}</span>
                    {acc.vipType > 0 && (
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 5px',
                          background: '#f0883e',
                          color: '#fff',
                          borderRadius: 3,
                        }}
                      >
                        VIP
                      </span>
                    )}
                    {acc.status === 'expired' && (
                      <span
                        style={{
                          fontSize: 10,
                          padding: '1px 5px',
                          background: '#f85149',
                          color: '#fff',
                          borderRadius: 3,
                        }}
                      >
                        失效
                      </span>
                    )}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Task Configuration */}
        <div
          style={{ background: '#fff', borderRadius: 8, padding: 14, border: '1px solid #e5e5e5' }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 10,
            }}
          >
            <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>任务</h3>
            <span style={{ fontSize: 12, color: '#666' }}>
              {enabledCount}/{taskDefs.length}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
            <button
              className="btn-sm-small"
              onClick={() => setTaskDefs((prev) => prev.map((t) => ({ ...t, enabled: true })))}
            >
              全选
            </button>
            <button
              className="btn-sm-small"
              onClick={() => setTaskDefs((prev) => prev.map((t) => ({ ...t, enabled: false })))}
            >
              清空
            </button>
          </div>
          <div style={{ maxHeight: 320, overflow: 'auto' }}>
            {Object.entries(taskCategories).map(([cat, tasks]) => (
              <details key={cat} open style={{ marginBottom: 8 }}>
                <summary
                  style={{
                    cursor: 'pointer',
                    fontSize: 13,
                    fontWeight: 600,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    padding: '4px 0',
                    borderBottom: '1px solid #f0f0f0',
                    marginBottom: 4,
                  }}
                >
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: CATEGORY_COLORS[cat],
                    }}
                  />
                  {CATEGORY_NAMES[cat]}
                  <span style={{ fontSize: 11, color: '#666', fontWeight: 400 }}>
                    ({tasks.filter((t) => t.enabled).length}/{tasks.length})
                  </span>
                </summary>
                <div style={{ paddingLeft: 18 }}>
                  {tasks.map((t) => (
                    <label
                      key={t.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '4px 0',
                        cursor: 'pointer',
                        fontSize: 12,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={t.enabled}
                        onChange={(e) => updateTaskDef(t.id, { enabled: e.target.checked })}
                      />
                      <span style={{ marginRight: 2 }}>{t.icon}</span>
                      {t.name}
                      {t.risk !== 'low' && (
                        <span
                          style={{
                            fontSize: 9,
                            marginLeft: 3,
                            padding: '0px 4px',
                            background: '#d29922',
                            color: '#000',
                            borderRadius: 2,
                          }}
                        >
                          注意
                        </span>
                      )}
                    </label>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </div>
      </div>

      {/* Middle: Execute + Progress + Results */}
      <div
        style={{
          background: '#fff',
          borderRadius: 8,
          padding: 16,
          border: '1px solid #e5e5e5',
          marginBottom: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          {!running ? (
            <button
              className="btn-primary"
              onClick={runAllTasks}
              disabled={selectedAccounts.length === 0 || enabledCount === 0}
            >
              开始执行 {totalTasks > 0 && `(${totalTasks} 个任务)`}
            </button>
          ) : (
            <button className="btn-danger" onClick={stopAll}>
              停止
            </button>
          )}
          <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
            <span style={{ color: '#3fb950' }}>{successCount} 成功</span>
            <span style={{ color: '#d29922' }}>{skipCount} 跳过</span>
            <span style={{ color: '#666' }}>{infoCount} 信息</span>
            <span style={{ color: '#f85149' }}>{errorCount} 失败</span>
          </div>
          {results.length > 0 && (
            <button className="btn-sm-link" onClick={clearResults} style={{ fontSize: 11 }}>
              清空结果
            </button>
          )}
          <span style={{ fontSize: 11, color: '#999', marginLeft: 'auto' }}>
            预计 {Math.ceil((totalTasks * delayMs) / 1000)}s
          </span>
        </div>

        {running && progress.total > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 12,
                color: '#666',
                marginBottom: 4,
              }}
            >
              <span>
                {progress.current}/{progress.total} 任务
              </span>
              <span>{Math.round((progress.current / progress.total) * 100)}%</span>
            </div>
            <div style={{ height: 6, background: '#f0f0f0', borderRadius: 3, overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%',
                  width: `${(progress.current / progress.total) * 100}%`,
                  background: '#238636',
                  borderRadius: 3,
                  transition: 'width .3s',
                }}
              />
            </div>
          </div>
        )}

        {results.length > 0 && (
          <div style={{ maxHeight: 400, overflow: 'auto' }}>
            {results.map((r, i) => (
              <div
                key={i}
                style={{
                  padding: '8px 12px',
                  borderRadius: 6,
                  marginBottom: 4,
                  fontSize: 12,
                  borderLeft: `3px solid ${r.status === 'success' ? '#3fb950' : r.status === 'error' ? '#f85149' : r.status === 'info' ? '#58a6ff' : '#d29922'}`,
                  background:
                    r.status === 'success'
                      ? '#f0fff0'
                      : r.status === 'error'
                        ? '#fff0f0'
                        : r.status === 'info'
                          ? '#f0f5ff'
                          : '#fffdf0',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 2 }}>
                  <span style={{ fontWeight: 600 }}>{r.accountName}</span>
                  <span style={{ color: '#666', fontSize: 11 }}>{r.taskName}</span>
                </div>
                <div>{r.message}</div>
                <div style={{ color: '#999', fontSize: 10, marginTop: 2 }}>
                  {formatTime(r.timestamp)}
                </div>
              </div>
            ))}
          </div>
        )}

        {results.length === 0 && !running && (
          <div style={{ textAlign: 'center', color: '#666', padding: '24px 0', fontSize: 13 }}>
            选择账号和任务后点击「开始执行」
          </div>
        )}
      </div>

      {/* Scrobble Panel */}
      <details
        style={{
          background: '#fff',
          borderRadius: 8,
          padding: 14,
          border: '1px solid #e5e5e5',
          marginBottom: 14,
        }}
      >
        <summary
          style={{
            cursor: 'pointer',
            fontSize: 14,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          听歌打卡{' '}
          {scrobbleSongs.length > 0 && (
            <span style={{ fontSize: 12, color: '#666', fontWeight: 400 }}>
              ({scrobbleSongs.length} 首)
            </span>
          )}
        </summary>
        <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <input
                type="text"
                placeholder="搜索歌曲..."
                value={scrobbleSearch}
                onChange={(e) => setScrobbleSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') searchScrobbleSongs();
                }}
                style={{
                  flex: 1,
                  fontSize: 12,
                  padding: '6px 10px',
                  background: '#f8f9fa',
                  border: '1px solid #e5e5e5',
                  borderRadius: 5,
                  color: '#333',
                  outline: 'none',
                }}
              />
              <button
                className="btn-sm-small"
                onClick={searchScrobbleSongs}
                disabled={scrobbleSearching}
              >
                {scrobbleSearching ? '...' : '搜索'}
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: '#666' }}>播放时长:</span>
              <select
                value={scrobblePlayTime}
                onChange={(e) => setScrobblePlayTime(Number(e.target.value))}
                style={{
                  fontSize: 11,
                  padding: '3px 6px',
                  background: '#f8f9fa',
                  border: '1px solid #e5e5e5',
                  borderRadius: 4,
                  color: '#333',
                }}
              >
                <option value={60}>60s</option>
                <option value={120}>120s</option>
                <option value={180}>180s</option>
                <option value={240}>240s</option>
                <option value={300}>300s</option>
              </select>
            </div>
            {scrobbleResults.length > 0 && (
              <div style={{ maxHeight: 160, overflow: 'auto', marginBottom: 6 }}>
                {scrobbleResults.map((s) => (
                  <div
                    key={s.id}
                    onClick={() => addScrobbleSong(s)}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 4,
                      cursor: 'pointer',
                      display: 'flex',
                      gap: 8,
                      fontSize: 12,
                      alignItems: 'center',
                      borderBottom: '1px solid #f0f0f0',
                    }}
                  >
                    <span style={{ flex: 1 }}>{s.name}</span>
                    <span style={{ color: '#666', fontSize: 11 }}>
                      {s.artists.map((a) => a.name).join('/')}
                    </span>
                    <span style={{ color: '#3fb950', fontSize: 14 }}>+</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <div style={{ maxHeight: 200, overflow: 'auto' }}>
              {scrobbleSongs.length === 0 ? (
                <div
                  style={{ color: '#666', fontSize: 12, textAlign: 'center', padding: '30px 0' }}
                >
                  搜索并添加歌曲
                </div>
              ) : (
                scrobbleSongs.map((s) => (
                  <div
                    key={s.id}
                    style={{
                      padding: '6px 10px',
                      borderRadius: 4,
                      display: 'flex',
                      gap: 8,
                      fontSize: 12,
                      alignItems: 'center',
                      background: '#f0fff0',
                      marginBottom: 3,
                    }}
                  >
                    <span style={{ flex: 1 }}>{s.name}</span>
                    <span style={{ color: '#666', fontSize: 11 }}>
                      {s.artists.map((a) => a.name).join('/')}
                    </span>
                    <button
                      className="btn-sm-link"
                      style={{ color: '#f85149', fontSize: 12 }}
                      onClick={() => removeScrobbleSong(s.id)}
                    >
                      x
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </details>

      {/* Settings */}
      <div
        style={{ background: '#fff', borderRadius: 8, padding: 14, border: '1px solid #e5e5e5' }}
      >
        <h3 style={{ margin: '0 0 10px', fontSize: 14, fontWeight: 600 }}>设置</h3>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px 24px' }}>
          <div>
            <label style={{ fontSize: 12, color: '#666', display: 'block', marginBottom: 4 }}>
              请求间隔: {delayMs}ms
            </label>
            <input
              type="range"
              min={800}
              max={5000}
              step={100}
              value={delayMs}
              onChange={(e) => setDelayMs(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#238636' }}
            />
          </div>
          <div>
            <label style={{ fontSize: 12, color: '#666', display: 'block', marginBottom: 4 }}>
              并发数: {concurrency}
            </label>
            <input
              type="range"
              min={1}
              max={3}
              step={1}
              value={concurrency}
              onChange={(e) => setConcurrency(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#238636' }}
            />
          </div>
          <div>
            <label style={{ fontSize: 12, color: '#666', display: 'block', marginBottom: 4 }}>
              最大重试: {maxRetries}
            </label>
            <input
              type="range"
              min={0}
              max={3}
              step={1}
              value={maxRetries}
              onChange={(e) => setMaxRetries(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#238636' }}
            />
          </div>
        </div>
        <label
          style={{
            fontSize: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            marginTop: 8,
            cursor: 'pointer',
          }}
        >
          <input
            type="checkbox"
            checked={safeMode}
            onChange={(e) => setSafeMode(e.target.checked)}
          />
          安全模式（中高风险任务间隔更长）
        </label>
        <div className="d-flex gap-3 mt-2" style={{ fontSize: 11, color: '#666' }}>
          <span>
            🔄 随机抖动: <strong style={{ color: '#3fb950' }}>启用</strong>
          </span>
          <span>
            🛡️ 会话检测:{' '}
            <strong style={{ color: safeMode ? '#3fb950' : '#666' }}>
              {safeMode ? '启用' : '禁用'}
            </strong>
          </span>
          <span>
            ⏱️ 账号冷却:{' '}
            <strong style={{ color: safeMode ? '#3fb950' : '#666' }}>
              {safeMode ? '启用' : '禁用'}
            </strong>
          </span>
        </div>
      </div>

      <style>{`
        .btn-primary { padding: 8px 20px; border-radius: 6px; border: 1px solid rgba(240,246,252,0.1); font-size: 14px; cursor: pointer; background: #238636; color: #fff; font-weight: 600; }
        .btn-primary:hover { opacity: .85; }
        .btn-primary:disabled { opacity: .4; cursor: not-allowed; }
        .btn-danger { padding: 8px 20px; border-radius: 6px; border: 1px solid #f85149; font-size: 14px; cursor: pointer; background: #da3633; color: #fff; font-weight: 600; }
        .btn-sm-small { padding: 4px 10px; border-radius: 5px; border: 1px solid #e5e5e5; font-size: 11px; cursor: pointer; background: #f0f0f0; color: #333; }
        .btn-sm-small:hover { background: #e5e5e5; }
        .btn-sm-link { background: none; border: none; color: #58a6ff; cursor: pointer; padding: 0; }
        .btn-sm-link:hover { text-decoration: underline; }
        summary::marker { color: #666; font-size: 12px; }
      `}</style>
    </div>
  );
}
