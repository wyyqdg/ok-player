'use strict';

const express = require('express');
const path = require('node:path');
const runtime = require('../task-runtime');
const { participants } = require('./selection');
const { workerStatus, stopWorker } = require('../playback-launcher');
const { catalog } = require('../ncm/routes');
const { version } = require('../../backend-api/package.json');
const { PanelError } = require('./errors');
const { createStore } = require('./store');
const { createAccounts } = require('./bindings');
const { requirePrivateTransport } = require('./account-login');
const { createController } = require('./controller');
const { execute } = require('./runner');
const { authentication } = require('./auth');
const { createArtistCatalog } = require('./artists');
const { createListeningLists } = require('./listening-lists');
const upstreamCount = catalog.filter((item) => !item.local).length;

function createPanel({
  secret,
  origin,
  stateDir,
  sourceFile,
  dist = path.join(runtime.ROOT_DIR, 'frontend/dist'),
  now = () => new Date(),
  api,
  run = (options) => execute({ ...options, api }),
  supportsPlayback,
}) {
  const app = express();
  app.disable('x-powered-by');
  let controller;
  const workers = () => workerStatus(stateDir);
  const request = api ?? runtime.createApi();
  const apiMode = api ? 'custom' : process.env.PROJECT_API_URL ? 'external' : 'builtin';
  const artists = createArtistCatalog({ api: request, now });
  const accounts = createAccounts({
    stateDir,
    sourceFile,
    api: request,
    detail: artists.detail,
    now,
    canEdit: (id) =>
      !controller.busy() &&
      !workers().some((worker) => worker.running && (!id || worker.slots.includes(id))),
  });
  const auth = authentication({ secret, origin, now, revoke: accounts.cancel });
  const store = createStore(stateDir, now);
  controller = createController({ store, accounts, stateDir, now, run, supportsPlayback });
  const routes = express.Router();

  app.use((_req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.use('/control', routes);
  routes.use(auth.protect);
  routes.use('/listening-lists', auth.authorize, express.json({ limit: '512kb' }));
  routes.use(express.json({ limit: '4kb' }));
  routes.post('/login', auth.login);
  routes.use(auth.authorize);
  routes.post('/logout', auth.logout);
  const listeningLists = createListeningLists({ accounts, store });
  routes.get('/listening-lists', (_req, res) => res.json(listeningLists.snapshot()));
  routes.put('/listening-lists', (req, res) => res.json(listeningLists.save(req.body)));
  routes.get('/overview', (_req, res) => {
    const history = store.recent();
    const current = now();
    const day = runtime.getCnDate(current);
    const executed = history.find((item) => item.day === day && item.mode === 'run');
    const entries = accounts.summary();
    res.json({
      now: current.toISOString(),
      day,
      schedule: controller.plan(current),
      accounts: entries,
      accountsRevision: accounts.revision(),
      nextAccountId: accounts.nextId(),
      schedules: entries.map(({ id }) => controller.plan(current, id)),
      queued: controller.queued(),
      musicianSchedules: entries
        .filter((entry) => entry.bound)
        .map(({ id }) => controller.plan(current, id, 'musician')),
      queueSchedules: entries
        .filter((entry) => entry.bound)
        .map(({ id }) => controller.plan(current, id, 'queue')),
      historyAccountIds: store.historyIds(),
      canImport: accounts.importAvailable(),
      supportsPlayback: controller.supportsPlayback,
      workers: workers(),
      latest: history.length ? store.detail(history[0].id) : null,
      executed: executed?.id ?? null,
      history,
      apiVersion: version,
      apiMode,
      routeCount: catalog.length,
      upstreamCount,
    });
  });
  routes.get('/routes', (_req, res) => res.json(catalog));
  routes.get('/artists', async (req, res) => res.json(await artists.search(req.query.q)));
  routes.get('/artists/:id/songs', async (req, res) =>
    res.json(await artists.songs(req.params.id, req.query.offset)),
  );
  routes.use((req, _res, next) => {
    if (
      (req.body?.accountsRevision !== undefined || req.body?.profile === 'queue') &&
      req.body.accountsRevision !== accounts.revision()
    )
      throw new PanelError(409, '账号列表已变化，请刷新并重新确认所选账号');
    next();
  });
  routes.put('/schedule', (req, res) => res.json(controller.configure(req.body)));
  routes.post('/runs', (req, res) => {
    if (req.body?.replaceWorker !== undefined && !req.body.accountsRevision)
      throw new PanelError(409, '换号前请刷新并重新确认账号');
    res.status(202).json(controller.start(req.body));
  });
  routes.get('/runs', (req, res) => res.json(store.recent(req.query.accountId)));
  routes.get('/runs/:id', (req, res) => res.json(store.detail(Number(req.params.id))));
  routes.post('/runs/:id/stop', (req, res) => {
    controller.cancel(Number(req.params.id));
    res.json({ ok: true });
  });
  routes.post('/workers/:id/stop', (req, res) => {
    if (controller.busy()) throw new PanelError(409, '请先停止总控，再停止后台播放');
    try {
      if (!stopWorker(stateDir, req.params.id, req.body?.instance))
        throw new PanelError(409, '未发现可安全停止的播放进程');
    } catch (error) {
      throw error instanceof PanelError
        ? error
        : new PanelError(409, '请刷新并按具体播放实例重新确认停止');
    }
    res.json({ ok: true });
  });
  routes.post('/accounts/import', async (_req, res) => res.json(await accounts.importLocal()));
  routes.post('/accounts/:id/sms', requirePrivateTransport, async (req, res) =>
    res.json(await accounts.sendSms(req.params.id, req.sessionId, req.body)),
  );
  routes.post('/accounts/:id/sms/confirm', requirePrivateTransport, async (req, res) =>
    res.json(await accounts.confirmSms(req.params.id, req.sessionId, req.body)),
  );
  routes.post('/accounts/:id/session', requirePrivateTransport, async (req, res) =>
    res.json(await accounts.importSession(req.params.id, req.sessionId, req.body)),
  );
  routes.post('/accounts/:id/qr', async (req, res) =>
    res.json(await accounts.begin(req.params.id, req.sessionId)),
  );
  routes.post('/accounts/:id/poll', async (req, res) =>
    res.json(await accounts.poll(req.params.id, req.sessionId, req.body?.ticket)),
  );
  routes.post('/accounts/:id/cancel', (req, res) => {
    if (typeof req.body?.ticket !== 'string' || !req.body.ticket)
      throw new PanelError(400, '缺少登录票据标识');
    accounts.cancel(req.sessionId, req.body.ticket, req.params.id);
    res.json({ ok: true });
  });
  routes.get('/accounts/:id/tasks', async (req, res) => {
    const close = new AbortController();
    res.once('close', () => close.abort());
    const signal = AbortSignal.any([close.signal, AbortSignal.timeout(42000)]);
    res.json(await accounts.tasks(req.params.id, req.query.group ?? 'musician', signal));
  });
  routes.post('/accounts/:id/verify', async (req, res) => {
    if (req.body?.artist !== undefined && !req.body.accountsRevision)
      throw new PanelError(409, '请刷新账号列表后再核对歌手主页');
    res.json(await accounts.verify(req.params.id, req.body?.artist));
  });
  routes.put('/accounts/:id', (req, res) => {
    accounts.rename(req.params.id, req.body?.remark);
    res.json({ ok: true });
  });
  routes.delete('/accounts/:id', (req, res) => {
    if (
      store.schedules().some((plan) => plan.enabled && participants(plan).includes(req.params.id))
    )
      throw new PanelError(409, '定时计划正在使用该账号，请先关闭或调整计划');
    accounts.remove(req.params.id);
    res.json({ ok: true });
  });
  routes.use((_req, res) => res.status(404).json({ error: '接口不存在' }));
  app.use(
    express.static(dist, {
      dotfiles: 'deny',
      redirect: false,
      setHeaders(res, file) {
        if (path.basename(path.dirname(file)) === 'assets')
          res.set('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.use((_req, res) => res.status(404).json({ error: '页面不存在' }));
  app.use((error, _req, res, _next) => {
    if (error instanceof PanelError) return res.status(error.status).json({ error: error.message });
    if (error instanceof runtime.RateLimitError)
      return res.status(429).json({ error: error.message });
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large')
      return res.status(400).json({ error: '请求内容不是有效的 JSON 或过大' });
    if (error instanceof runtime.TaskError)
      return res.status(502).json({ error: '服务请求失败，请检查账号、接口和运行状态' });
    res.status(500).json({ error: '服务暂不可用，请检查数据卷及服务配置' });
  });
  let timer;
  return {
    app,
    controller,
    startScheduler() {
      if (timer) return;
      controller.tick();
      timer = setInterval(controller.tick, 10000);
      timer.unref();
    },
    async close(drained) {
      clearInterval(timer);
      await Promise.all([controller.close(), drained]);
      store.close();
    },
  };
}

module.exports = { createPanel };
