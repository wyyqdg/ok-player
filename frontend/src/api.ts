import type {
  Account,
  ApiFailure,
  Artist,
  Overview,
  Profile,
  Route,
  Schedule,
  Song,
  ListeningLists,
} from './types';
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const failure = (reason: unknown): ApiFailure =>
  reason instanceof ApiError
    ? { status: reason.status, message: reason.message }
    : { status: 0, message: '无法连接服务端，请检查服务状态' };
export async function call<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const { method = 'GET', body, signal } = options;
  const timeout = AbortSignal.timeout(60000);
  let result: Response;
  try {
    result = await fetch('/control' + path, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers:
        method === 'GET'
          ? { Accept: 'application/json' }
          : { 'Content-Type': 'application/json', 'X-OK-Player': 'panel' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    if (signal?.aborted) throw new ApiError(0, '请求已取消');
    if (timeout.aborted) throw new ApiError(0, '请求超时，请先刷新确认操作结果');
    throw new ApiError(0, '无法连接服务端，请检查服务状态');
  }
  const value = await result.json().catch(() => null);
  if (result.status === 401 && path !== '/login') {
    if (!signal?.aborted) window.dispatchEvent(new Event('panel:expired'));
    throw new ApiError(401, '请重新登录管理面板');
  }
  if (!result.ok)
    throw new ApiError(
      result.status,
      typeof value?.error === 'string' && value.error.length < 180
        ? value.error
        : '服务暂时不可用，请稍后重试',
    );
  if (!value || typeof value !== 'object') throw new ApiError(502, '服务端响应格式异常');
  return value as T;
}
export const api = {
  login: (secret: string) => call<{ ok: boolean }>('/login', { method: 'POST', body: { secret } }),
  logout: () => call('/logout', { method: 'POST' }),
  overview: (signal?: AbortSignal) => call<Overview>('/overview', { signal }),
  listeningLists: (signal?: AbortSignal) => call<ListeningLists>('/listening-lists', { signal }),
  saveListeningLists: (
    value: {
      accountsRevision: string;
      accountIds: string[];
      revisions: Record<string, number>;
      operation: 'append' | 'replace';
      songs: Song[];
    },
    signal?: AbortSignal,
  ) => call<ListeningLists>('/listening-lists', { method: 'PUT', body: value, signal }),
  saveSchedule: (
    value: Pick<
      Schedule,
      'accountId' | 'pair' | 'enabled' | 'time' | 'profile' | 'revision' | 'autoSwitch' | 'target'
    > & {
      accountsRevision: string;
    },
  ) => call<Schedule>('/schedule', { method: 'PUT', body: value }),
  run: (
    profile: Profile,
    mode: 'run' | 'check',
    accountIds: string[],
    pair: string[],
    accountsRevision: string,
    replaceWorker?: string,
    target?: { artistId: number },
  ) =>
    call<{ id: number }>('/runs', {
      method: 'POST',
      body: { profile, mode, accountIds, pair, accountsRevision, replaceWorker, target },
    }),
  history: (accountId: string, signal: AbortSignal) =>
    call<Overview['history']>('/runs?accountId=' + encodeURIComponent(accountId), { signal }),
  runQueue: (
    mode: 'run' | 'check',
    accountIds: string[],
    accountsRevision: string,
    listRevisions: Record<string, number>,
  ) =>
    call<{ id: number }>('/runs', {
      method: 'POST',
      body: { profile: 'queue', mode, accountIds, pair: [], accountsRevision, listRevisions },
    }),
  stop: (id: number) => call('/runs/' + id + '/stop', { method: 'POST' }),
  getRun: (id: number, signal?: AbortSignal) =>
    call<import('./types').Run>('/runs/' + id, { signal }),
  routes: (signal?: AbortSignal) => call<Route[]>('/routes', { signal }),
  artists: (query: string, signal: AbortSignal) =>
    call<Artist[]>('/artists?q=' + encodeURIComponent(query), { signal }),
  songs: (id: number, offset: number, signal: AbortSignal) =>
    call<{ songs: Song[]; nextOffset: number | null }>(
      '/artists/' + id + '/songs?offset=' + offset,
      {
        signal,
      },
    ),
  tasks: (id: string, group: import('./types').TaskGroup, signal: AbortSignal) =>
    call<import('./types').TaskSection[]>('/accounts/' + id + '/tasks?group=' + group, { signal }),
  sendSms: (id: string, accountsRevision: string, phone: string, countrycode: string) =>
    call<{ ticket: string; ttlMs: number; resendMs: number }>('/accounts/' + id + '/sms', {
      method: 'POST',
      body: { accountsRevision, phone, countrycode },
    }),
  confirmSms: (
    id: string,
    accountsRevision: string,
    phone: string,
    countrycode: string,
    ticket: string,
    captcha: string,
  ) =>
    call<{ status: 'bound' }>('/accounts/' + id + '/sms/confirm', {
      method: 'POST',
      body: { accountsRevision, phone, countrycode, ticket, captcha },
    }),
  importSession: (
    id: string,
    accountsRevision: string,
    userId: string,
    cookie: string,
    ownAccount: boolean,
  ) =>
    call<{ status: 'bound' }>('/accounts/' + id + '/session', {
      method: 'POST',
      body: { accountsRevision, userId, cookie, ownAccount },
    }),
  qr: (id: string, accountsRevision: string) =>
    call<{ ticket: string; expires: number; ttlMs: number; image: string }>(
      '/accounts/' + id + '/qr',
      {
        method: 'POST',
        body: { accountsRevision },
      },
    ),
  poll: (id: string, ticket: string) =>
    call<{ status: 'waiting' | 'scanned' | 'bound' | 'expired' }>('/accounts/' + id + '/poll', {
      method: 'POST',
      body: { ticket },
    }),
  cancelLogin: (id: string, ticket: string) =>
    call('/accounts/' + id + '/cancel', { method: 'POST', body: { ticket } }),
  verify: (id: string, accountsRevision: string, artist?: string) =>
    call<Pick<Account, 'artistStatus' | 'artistIssue'> & { verified: true }>(
      '/accounts/' + id + '/verify',
      {
        method: 'POST',
        body: { accountsRevision, artist },
      },
    ),
  rename: (id: string, remark: string, accountsRevision: string) =>
    call('/accounts/' + id, { method: 'PUT', body: { remark, accountsRevision } }),
  remove: (id: string, accountsRevision: string) =>
    call('/accounts/' + id, { method: 'DELETE', body: { accountsRevision } }),
  importLocal: () => call<{ imported: number }>('/accounts/import', { method: 'POST' }),
  stopWorker: (id: string, instance?: string) =>
    call('/workers/' + encodeURIComponent(id) + '/stop', { method: 'POST', body: { instance } }),
};
