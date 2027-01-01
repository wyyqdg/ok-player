'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createStore } = require('../lib/panel/store');
const { createListeningLists } = require('../lib/panel/listening-lists');

const song = (id) => ({ id, name: '作品 ' + id, artists: ['离线演示歌手'], album: '演示专辑' });
function fixture(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-lists-'));
  let entries = [1, 4, 6].map((number) => ({ id: 'account' + number, userId: number + 100 }));
  let revision = 'first';
  const accounts = { get: () => entries, revision: () => revision };
  let store = createStore(directory, () => new Date('2026-12-31T00:00:00Z'));
  let lists = createListeningLists({ accounts, store });
  context.after(() => {
    store.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return {
    directory,
    get lists() {
      return lists;
    },
    get store() {
      return store;
    },
    replace(next) {
      entries = next;
      revision += '-next';
    },
    restart() {
      store.close();
      store = createStore(directory, () => new Date());
      lists = createListeningLists({ accounts, store });
    },
    input(ids = ['account6'], songs = [song(901)]) {
      const snapshot = lists.snapshot();
      return {
        operation: 'append',
        accountsRevision: snapshot.accountsRevision,
        accountIds: ids,
        songs,
        revisions: Object.fromEntries(
          snapshot.lists.map((list) => [list.accountId, list.revision]),
        ),
      };
    },
  };
}

test('听众清单可分配多个账号，去重按身份保存，重启恢复且不创建运行或计划', (context) => {
  const data = fixture(context);
  data.lists.save(data.input(['account6', 'account1'], [song(901), song(902), song(901)]));
  data.lists.save(data.input(['account6'], [song(903)]));
  data.restart();
  assert.deepEqual(
    data.lists.snapshot().lists.map((list) => [list.accountId, list.songs.map((item) => item.id)]),
    [
      ['account1', [901, 902]],
      ['account4', []],
      ['account6', [901, 902, 903]],
    ],
  );
  assert.equal(data.store.recent().length, 0);
  assert.ok(data.store.schedules().every((plan) => !plan.enabled));
});

test('同槽换身份不继承清单，同身份换槽仍可找回，旧账号版本不能写给新身份', (context) => {
  const data = fixture(context);
  data.lists.save(data.input());
  const previous = data.input();
  data.replace([
    { id: 'account6', userId: 111 },
    { id: 'account9', userId: 106 },
  ]);
  assert.throws(() => data.lists.save(previous), /账号列表已变化/);
  const snapshot = data.lists.snapshot();
  assert.equal(snapshot.lists[0].songs.length, 0);
  assert.deepEqual(snapshot.lists[1].songs, [song(901)]);
  assert.doesNotMatch(JSON.stringify(snapshot), /userId|cookie|owner/);
});

test('一人清单冲突会拒绝整个批次，不覆盖任何人；移除作品不会修改其他听众', (context) => {
  const data = fixture(context);
  const stale = data.input(['account1', 'account6']);
  data.lists.save(data.input(['account6'], [song(902)]));
  assert.throws(() => data.lists.save(stale), /其他窗口更新/);
  assert.equal(data.lists.snapshot().lists[0].revision, 0);
  data.lists.save({ ...data.input(['account6'], []), operation: 'replace' });
  assert.equal(data.lists.snapshot().lists.at(-1).songs.length, 0);
  assert.equal(data.lists.snapshot().lists.at(-1).revision, 2);
});

test('无效账号、参数、重复身份及超限批次均不写入，只保存允许的元数据', (context) => {
  const data = fixture(context);
  for (const changes of [
    { accountIds: [] },
    { accountIds: ['account6', 'account6'] },
    { accountIds: ['../data'] },
    { accountIds: ['account99'] },
    { revisions: {} },
    { operation: 'run' },
    { songs: [{ ...song(901), id: true }] },
    { songs: [{ ...song(901), artists: ['a'.repeat(101)] }] },
    { songs: [{ ...song(901), name: '' }] },
    { songs: Array.from({ length: 501 }, (_, index) => song(index + 1)) },
  ])
    assert.throws(() => data.lists.save({ ...data.input(), ...changes }));
  assert.ok(data.lists.snapshot().lists.every((list) => list.revision === 0));
  const saved = data.lists.save(
    data.input(
      ['account6'],
      [{ ...song(901), cookie: 'not-for-storage', url: 'blob:fake', path: 'private/path' }],
    ),
  );
  assert.doesNotMatch(JSON.stringify(saved), /not-for-storage|blob:|private[/]path/);
  data.replace([
    { id: 'account1', userId: 106 },
    { id: 'account6', userId: 106 },
  ]);
  assert.throws(() => data.lists.save(data.input(['account1', 'account6'])), /不同的真实账号/);
});

test('SQLite 事务内再次核对所有版本，后续清单冲突会回滚先前写入', (context) => {
  const data = fixture(context);
  data.store.saveListeningLists([{ owner: 106, revision: 0, songs: [song(901)] }]);
  assert.throws(
    () =>
      data.store.saveListeningLists([
        { owner: 101, revision: 0, songs: [song(902)] },
        { owner: 106, revision: 0, songs: [] },
      ]),
    /其他窗口更新/,
  );
  assert.deepEqual(data.store.listeningList(101), { revision: 0, songs: [] });
  assert.equal(data.store.listeningList(106).revision, 1);
});

test('清单记录损坏不被静默覆盖为空', (context) => {
  const data = fixture(context);
  const database = new DatabaseSync(path.join(data.directory, 'panel.sqlite'));
  try {
    database
      .prepare('INSERT INTO settings(name,value) VALUES (?,?)')
      .run('listening-list:106', '{');
  } finally {
    database.close();
  }
  assert.throws(() => data.lists.snapshot(), /清单记录异常/);
});

test('追加后超限拒绝整个批次，未满的其他听众也不会被部分修改', (context) => {
  const data = fixture(context);
  data.lists.save(
    data.input(
      ['account1'],
      Array.from({ length: 500 }, (_, index) => song(index + 1)),
    ),
  );
  const previous = data.lists.snapshot();
  assert.throws(
    () => data.lists.save(data.input(['account6', 'account1'], [song(901)])),
    /最多保存 500/,
  );
  assert.deepEqual(data.lists.snapshot(), previous);
});
