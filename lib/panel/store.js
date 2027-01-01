'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { getCnDate } = require('../task-runtime');
const { profiles, switchable, DEFAULT_ACCOUNT, selection, requireSlot } = require('./selection');
const { PanelError } = require('./errors');
const { executionTarget } = require('../playback-target');

const defaultSchedule = {
  revision: 0,
  enabled: false,
  time: '08:30',
  profile: 'signin',
  startOn: '',
  lastDay: '',
};
const musicianSchedule = { ...defaultSchedule, profile: 'musician' };
const dayAfter = (day) => getCnDate(new Date(Date.parse(day + 'T00:00:00+08:00') + 86400000));
const instant = (day, time) => Date.parse(day + 'T' + time + ':00+08:00');

function nextRun(schedule, now) {
  if (!schedule.enabled) return null;
  const today = getCnDate(now);
  let date = today < schedule.startOn ? schedule.startOn : today;
  if (date <= schedule.lastDay) date = dayAfter(schedule.lastDay);
  return new Date(instant(date, schedule.time)).toISOString();
}

function scheduleUpdate(previous, input, now) {
  const { enabled, time, profile, autoSwitch = false } = input ?? {};
  if (typeof autoSwitch !== 'boolean' || (autoSwitch && !switchable.has(profile)))
    throw new PanelError(400, '仅独立播放、一起听和清单计划可自动换号');
  if (
    typeof enabled !== 'boolean' ||
    typeof profile !== 'string' ||
    typeof time !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    !profiles.has(profile)
  ) {
    throw new PanelError(400, '请提供有效的开关、执行范围和北京时间 HH:mm');
  }
  const revision = previous.revision ?? 0;
  if (input.revision !== undefined && input.revision !== revision)
    throw new PanelError(409, '计划已在其他窗口修改，请刷新并使用最新计划重新编辑');
  const today = getCnDate(now);
  const startOn =
    enabled && previous.enabled && previous.time === time
      ? previous.startOn
      : instant(today, time) > now.getTime()
        ? today
        : dayAfter(today);
  const target = selection(profile, previous.accountId ?? DEFAULT_ACCOUNT, input.pair);
  let songTarget;
  try {
    const value = Object.hasOwn(input, 'target')
      ? input.target
      : previous.profile === profile
        ? previous.target
        : undefined;
    songTarget = executionTarget(value, profile, enabled);
  } catch (error) {
    throw new PanelError(400, error.message);
  }
  return {
    ...target,
    ...(songTarget ? { target: songTarget } : {}),
    autoSwitch,
    enabled,
    time,
    profile,
    startOn,
    lastDay: previous.lastDay,
    revision: revision + 1,
  };
}

function createStore(stateDir, now) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const owner = new DatabaseSync(path.join(stateDir, 'panel-owner.sqlite'));
  try {
    owner.exec('BEGIN EXCLUSIVE');
  } catch {
    owner.close();
    throw new Error('面板数据目录已被另一个实例占用');
  }
  let db;
  try {
    db = new DatabaseSync(path.join(stateDir, 'panel.sqlite'));
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, source TEXT NOT NULL,
        profile TEXT NOT NULL, mode TEXT NOT NULL, startedAt TEXT NOT NULL, endedAt TEXT,
        status TEXT NOT NULL, message TEXT NOT NULL, stages TEXT NOT NULL DEFAULT '{}'
      );
      BEGIN IMMEDIATE;
    `);
    if (
      !db
        .prepare('PRAGMA table_info(runs)')
        .all()
        .some((column) => column.name === 'accountId')
    ) {
      db.exec(`
        ALTER TABLE runs ADD COLUMN accountId TEXT NOT NULL DEFAULT 'account3';
        ALTER TABLE runs ADD COLUMN pair TEXT NOT NULL DEFAULT '[]';
        UPDATE runs SET pair = '["account1","account2"]' WHERE profile = 'full';
        DROP INDEX IF EXISTS scheduled_day;
      `);
    }
    if (
      !db
        .prepare('PRAGMA table_info(runs)')
        .all()
        .some((column) => column.name === 'target')
    )
      db.exec('ALTER TABLE runs ADD COLUMN target TEXT');
    db.exec(`
      DROP INDEX IF EXISTS scheduled_account_day;
      DROP INDEX IF EXISTS scheduled_main_account_day;
      CREATE UNIQUE INDEX IF NOT EXISTS scheduled_main_account_day ON runs(accountId,day) WHERE source = 'scheduled' AND profile NOT IN ('musician', 'queue');
      CREATE UNIQUE INDEX IF NOT EXISTS scheduled_musician_account_day ON runs(accountId,day) WHERE source = 'scheduled' AND profile = 'musician';
      CREATE UNIQUE INDEX IF NOT EXISTS scheduled_queue_account_day ON runs(accountId,day) WHERE source = 'scheduled' AND profile = 'queue';
      CREATE INDEX IF NOT EXISTS account_runs ON runs(accountId,id);
      COMMIT;
    `);
    db.prepare(
      "UPDATE runs SET status = 'interrupted', endedAt = ?, message = '服务中断，未自动重试，请核验后再运行' WHERE status = 'running'",
    ).run(now().toISOString());
  } catch (error) {
    db?.close();
    owner.close();
    throw error;
  }

  const read = db.prepare('SELECT value FROM settings WHERE name = ?');
  const write = db.prepare('INSERT OR REPLACE INTO settings(name, value) VALUES (?, ?)');
  const key = (id, profile) => {
    if (profile === 'queue') return 'queue-schedule:' + requireSlot(id);
    if (profile === 'musician') return 'musician-schedule:' + requireSlot(id);
    return id === DEFAULT_ACCOUNT ? 'schedule' : 'schedule:' + requireSlot(id);
  };
  const schedule = (accountId = DEFAULT_ACCOUNT, profile) => {
    const row = read.get(key(accountId, profile));
    const defaults =
      profile === 'musician'
        ? musicianSchedule
        : profile === 'queue'
          ? { ...defaultSchedule, profile: 'queue' }
          : defaultSchedule;
    const value = { ...defaults, ...(row && JSON.parse(row.value)) };
    return { ...value, ...selection(value.profile, accountId, value.pair) };
  };
  const saveSchedule = (value) =>
    write.run(key(value.accountId ?? DEFAULT_ACCOUNT, value.profile), JSON.stringify(value));
  const scheduledIds = db.prepare("SELECT name FROM settings WHERE name LIKE 'schedule:account%'");
  const musicianIds = db.prepare(
    "SELECT name FROM settings WHERE name LIKE 'musician-schedule:account%'",
  );
  const schedules = () => [
    schedule(),
    ...scheduledIds.all().map(({ name }) => schedule(name.slice(9))),
    ...musicianIds
      .all()
      .map(({ name }) => schedule(name.slice('musician-schedule:'.length), 'musician')),
    ...db
      .prepare("SELECT name FROM settings WHERE name LIKE 'queue-schedule:account%'")
      .all()
      .map(({ name }) => schedule(name.slice('queue-schedule:'.length), 'queue')),
  ];
  const insert = db.prepare(
    "INSERT INTO runs(day, source, profile, mode, startedAt, accountId, pair, target, status, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'running', '总控执行中')",
  );
  const update = db.prepare(
    'UPDATE runs SET stages = ?, status = ?, message = ?, endedAt = ? WHERE id = ?',
  );
  const get = db.prepare('SELECT * FROM runs WHERE id = ?');
  const fields =
    'SELECT id, day, source, profile, mode, startedAt, endedAt, status, message, accountId, pair, target FROM runs ';
  const recent = db.prepare(fields + 'ORDER BY id DESC LIMIT 60');
  const historyIds = db.prepare('SELECT DISTINCT accountId FROM runs');
  const byAccount = db.prepare(fields + 'WHERE accountId = ? ORDER BY id DESC LIMIT 60');
  const decode = (row) => {
    const { target, ...rest } = row;
    return {
      ...rest,
      pair: JSON.parse(row.pair),
      ...(target ? { target: JSON.parse(target) } : {}),
    };
  };
  const prune = db.prepare(
    'DELETE FROM runs WHERE accountId = ? AND id NOT IN (SELECT id FROM runs WHERE accountId = ? ORDER BY id DESC LIMIT 60)',
  );

  function start({
    day,
    source,
    profile,
    mode,
    startedAt,
    accountId = DEFAULT_ACCOUNT,
    pair = [],
    target,
  }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const { lastInsertRowid } = insert.run(
        day,
        source,
        profile,
        mode,
        startedAt,
        accountId,
        JSON.stringify(pair),
        target ? JSON.stringify(target) : null,
      );
      if (source === 'scheduled') saveSchedule({ ...schedule(accountId, profile), lastDay: day });
      prune.run(accountId, accountId);
      db.exec('COMMIT');
      return lastInsertRowid;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function detail(id) {
    const row = get.get(id);
    if (!row) throw new PanelError(404, '找不到运行记录');
    const stages = JSON.parse(row.stages);
    if (row.status === 'interrupted') {
      for (const stage of Object.values(stages)) {
        if (stage.status === 'running')
          Object.assign(stage, { status: row.status, endedAt: row.endedAt, message: row.message });
      }
    }
    return { ...decode(row), stages };
  }

  const listeningList = (owner) => {
    const row = read.get('listening-list:' + owner);
    return row ? JSON.parse(row.value) : { revision: 0, songs: [] };
  };
  function saveListeningLists(updates) {
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const update of updates) {
        if (listeningList(update.owner).revision !== update.revision)
          throw new PanelError(409, '听众清单已在其他窗口更新，请重新读取后再修改');
      }
      for (const update of updates)
        write.run(
          'listening-list:' + update.owner,
          JSON.stringify({
            revision: update.revision + 1,
            songs: update.songs,
          }),
        );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    schedule,
    schedules,
    listeningList,
    saveListeningLists,
    historyIds: () => historyIds.all().map((row) => row.accountId),
    pause: (day) => write.run('pausedDay', day),
    paused: (day) => read.get('pausedDay')?.value === day,
    saveSchedule,
    start,
    detail,
    recent: (id) => (id === undefined ? recent.all() : byAccount.all(requireSlot(id))).map(decode),
    writeRun: (run) =>
      update.run(JSON.stringify(run.stages), run.status, run.message, run.endedAt, run.id),
    close() {
      db.close();
      owner.close();
    },
  };
}

module.exports = { createStore, nextRun, scheduleUpdate };
