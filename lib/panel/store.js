'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { getCnDate } = require('../task-runtime');
const { PROFILES } = require('../daily/state');
const { PanelError } = require('./errors');

const defaultSchedule = {
  revision: 0,
  enabled: false,
  time: '08:30',
  profile: 'signin',
  startOn: '',
  lastDay: '',
};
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
  const { enabled, time, profile } = input ?? {};
  if (
    typeof enabled !== 'boolean' ||
    typeof profile !== 'string' ||
    typeof time !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    !Object.hasOwn(PROFILES, profile)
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
  return { enabled, time, profile, startOn, lastDay: previous.lastDay, revision: revision + 1 };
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
      CREATE UNIQUE INDEX IF NOT EXISTS scheduled_day ON runs(day) WHERE source = 'scheduled';
    `);
    db.prepare(
      "UPDATE runs SET status = 'interrupted', endedAt = ?, message = '服务中断，未自动重试，请核验后再运行' WHERE status = 'running'",
    ).run(now().toISOString());
  } catch (error) {
    db?.close();
    owner.close();
    throw error;
  }

  const read = db.prepare("SELECT value FROM settings WHERE name = 'schedule'");
  const write = db.prepare("INSERT OR REPLACE INTO settings(name, value) VALUES ('schedule', ?)");
  const schedule = () => {
    const row = read.get();
    return row ? { revision: 0, ...JSON.parse(row.value) } : { ...defaultSchedule };
  };
  const saveSchedule = (value) => write.run(JSON.stringify(value));
  const insert = db.prepare(
    "INSERT INTO runs(day, source, profile, mode, startedAt, status, message) VALUES (?, ?, ?, ?, ?, 'running', '总控执行中')",
  );
  const update = db.prepare(
    'UPDATE runs SET stages = ?, status = ?, message = ?, endedAt = ? WHERE id = ?',
  );
  const get = db.prepare('SELECT * FROM runs WHERE id = ?');
  const recent = db.prepare(
    'SELECT id, day, source, profile, mode, startedAt, endedAt, status, message FROM runs ORDER BY id DESC LIMIT 60',
  );

  function start({ day, source, profile, mode, startedAt }) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const { lastInsertRowid } = insert.run(day, source, profile, mode, startedAt);
      if (source === 'scheduled') saveSchedule({ ...schedule(), lastDay: day });
      db.exec('DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT 60)');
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
    return { ...row, stages };
  }

  return {
    schedule,
    saveSchedule,
    start,
    detail,
    recent: () => recent.all(),
    writeRun: (run) =>
      update.run(JSON.stringify(run.stages), run.status, run.message, run.endedAt, run.id),
    close() {
      db.close();
      owner.close();
    },
  };
}

module.exports = { createStore, nextRun, scheduleUpdate };
