/**
 * 端末保存（IndexedDB）の実処理を、案件・未送信・控えの3つの持ち主とつないで検証する。
 * 実データ・外部通信は使わない。
 */
import assert from 'node:assert/strict';
import { createMiniIndexedDB, MiniKeyRange } from './helpers/mini-indexeddb.mjs';
import { createLocalDatabase } from '../src/js/local-data/local-database.js';

globalThis.IDBKeyRange = MiniKeyRange;
globalThis.localStorage = { getItem:() => null, setItem:() => { throw Error('案件データをlocalStorageへ書いてはいけない'); }, removeItem:() => {} };
const quiet = console.error; console.error = () => {};

/** 画面を開き直した状態を、モジュールごと作り直して再現する。 */
let generation = 0;
async function openScreen(mini, { legacy = {}, database = createLocalDatabase({ factory:mini.factory }) } = {}) {
  generation += 1;
  const persistence = await import(`../src/js/local-data/local-persistence.js?screen=${generation}`);
  const screen = { snapshot:new Map(), unsent:[], sparse:new Map(), persistence, database };
  persistence.registerLocalDataSource('snapshot', {
    hydrate: rows => rows.forEach(row => screen.snapshot.set(row.project.projectId, row)), read: id => screen.snapshot.get(id) || null
  });
  persistence.registerLocalDataSource('unsent', { hydrate: rows => { screen.unsent = rows; }, read: id => screen.unsent.filter(item => item.projectId === id) });
  persistence.registerLocalDataSource('sparse', {
    hydrate: saved => Object.entries(saved).forEach(([id, rows]) => screen.sparse.set(id, rows)),
    read: id => screen.sparse.get(id) || null, drop: id => screen.sparse.delete(id)
  });
  screen.start = () => persistence.startLocalData({ database, storage:{ getItem:key => legacy[key] ?? null } });
  return screen;
}
const finish = (id, name = '') => ({ finishId:id, materialName:name, fieldEditedAt:{} });
const entry = (id, records = [finish('F1'), finish('F2')]) => ({ project:{ projectId:id }, syncMeta:{ n:1 }, finishRecords:records, materialRecords:[], photoRecords:[] });
const unsent = (id, recordId, record = {}) => ({ key:[id,'finish',recordId].join('|'), projectId:id, environment:'production', recordType:'finish', recordId, operation:'set', record, meta:{}, queuedAt:1 });

// 1. 3種類のデータを1回で保存し、開き直して順序ごと戻る。
{
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini); await a.start();
  a.snapshot.set('P', entry('P', [finish('F2'), finish('F10'), finish('F1')]));
  a.unsent = [unsent('P','F2',{ materialName:'床' })];
  a.sparse.set('P', [finish('F2','控え')]);
  const before = mini.control.transactions;
  ['snapshot','unsent','sparse','snapshot'].forEach(part => a.persistence.markLocalDataDirty('P', part));
  await a.persistence.flushLocalData('P');
  assert.equal(mini.control.transactions - before, 1, '同じ操作の変更は1回の保存にまとめる');
  const b = await openScreen(mini); await b.start();
  assert.deepEqual(b.snapshot.get('P').finishRecords.map(row => row.finishId), ['F2','F10','F1']);
  assert.equal(b.unsent[0].record.materialName, '床');
  assert.equal(b.sparse.get('P')[0].materialName, '控え');
}

// 2. 2回目以降は、変わったレコードだけを書く。
{
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini); await a.start();
  a.snapshot.set('P', entry('P')); a.snapshot.set('OTHER', entry('OTHER'));
  a.persistence.markLocalDataDirty('P','snapshot'); a.persistence.markLocalDataDirty('OTHER','snapshot');
  await a.persistence.flushLocalData();
  const written = [];
  mini.control.failPut = (store, value) => { written.push([store, value.key || value.projectId]); return null; };
  a.snapshot.set('P', entry('P', [finish('F1','変更'), finish('F2')]));
  a.persistence.markLocalDataDirty('P','snapshot');
  await a.persistence.flushLocalData('P');
  assert.deepEqual(written, [['records',['P','finish','F1']], ['projects','P']], '他案件や未変更のレコードは書かない');
}

// 3. 書込の途中で失敗しても一部だけ残らず、空きができれば最新の内容で保存する。
{
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini); await a.start();
  a.snapshot.set('P', entry('P'));
  a.persistence.markLocalDataDirty('P','snapshot');
  await a.persistence.flushLocalData('P');
  const status = []; a.persistence.subscribeLocalDataStatus(error => status.push(error?.message || null));
  mini.control.failPut = store => (store === 'unsent' ? Object.assign(Error('quota exceeded'), { name:'QuotaExceededError' }) : null);
  a.snapshot.set('P', entry('P', [finish('F1','新'), finish('F2')]));
  a.unsent = [unsent('P','F1')];
  a.persistence.markLocalDataDirty('P','snapshot'); a.persistence.markLocalDataDirty('P','unsent');
  await assert.rejects(a.persistence.flushLocalData('P'), /quota/);
  await assert.rejects(a.persistence.flushLocalData(), /quota/);
  assert.match(a.persistence.getLocalDataError().message, /quota/);
  const crashed = await openScreen(mini); await crashed.start();
  assert.equal(crashed.snapshot.get('P').finishRecords[0].materialName, '', '途中までの書込を残さない');
  assert.equal(crashed.unsent.length, 0);
  mini.control.failPut = null;
  a.snapshot.set('P', entry('P', [finish('F1','さらに新'), finish('F2')]));
  a.persistence.markLocalDataDirty('P','snapshot');
  await a.persistence.flushLocalData('P');
  assert.equal(a.persistence.getLocalDataError(), null);
  assert.deepEqual(status, ['quota exceeded', null], '失敗と復旧を1回ずつ知らせる');
  const reopened = await openScreen(mini); await reopened.start();
  assert.equal(reopened.snapshot.get('P').finishRecords[0].materialName, 'さらに新');
  assert.equal(reopened.unsent.length, 1);
}

// 4. 保存中に次の編集が来ても、最後の内容まで保存してから完了する。
{
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini); await a.start();
  a.snapshot.set('P', entry('P'));
  a.persistence.markLocalDataDirty('P','snapshot');
  const done = a.persistence.flushLocalData('P');
  await Promise.resolve(); await Promise.resolve();
  a.snapshot.set('P', entry('P', [finish('F1','二回目')]));
  a.persistence.markLocalDataDirty('P','snapshot');
  await done;
  const b = await openScreen(mini); await b.start();
  assert.deepEqual(b.snapshot.get('P').finishRecords.map(row => row.materialName), ['二回目']);
}

// 5. 同じ案件を古い画面から保存しようとしたら、新しい内容を守って止める。
{
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini); await a.start();
  a.snapshot.set('P', entry('P')); a.persistence.markLocalDataDirty('P','snapshot'); await a.persistence.flushLocalData();
  const b = await openScreen(mini); await b.start();
  a.snapshot.set('P', entry('P', [finish('F1','先に編集')])); a.persistence.markLocalDataDirty('P','snapshot'); await a.persistence.flushLocalData();
  b.snapshot.set('P', entry('P', [finish('F1','古い画面')])); b.persistence.markLocalDataDirty('P','snapshot');
  await assert.rejects(b.persistence.flushLocalData('P'), /別の画面/);
  assert.throws(() => b.persistence.markLocalDataDirty('P','unsent'), /別の画面/);
  b.snapshot.set('Q', entry('Q')); b.persistence.markLocalDataDirty('Q','snapshot');
  await b.persistence.flushLocalData('Q');
  const c = await openScreen(mini); await c.start();
  assert.equal(c.snapshot.get('P').finishRecords[0].materialName, '先に編集');
  assert.ok(c.snapshot.get('Q'), '別の案件の保存は続けられる');
}

// 6. 案件を消すと、記録と控えも残らない。未送信があれば未送信だけは残す。
{
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini); await a.start();
  for (const id of ['P','KEEP']) {
    a.snapshot.set(id, entry(id)); a.sparse.set(id, [finish('F1')]);
    a.persistence.markLocalDataDirty(id,'snapshot'); a.persistence.markLocalDataDirty(id,'sparse');
  }
  a.unsent = [unsent('KEEP','F1')]; a.persistence.markLocalDataDirty('KEEP','unsent');
  await a.persistence.flushLocalData();
  a.snapshot.clear();
  a.persistence.markLocalDataDirty('P','snapshot'); a.persistence.markLocalDataDirty('KEEP','snapshot');
  await a.persistence.flushLocalData();
  const saved = await a.database.loadAll();
  assert.equal(saved.records.length, 0);
  assert.deepEqual(saved.projects.map(row => row.projectId), ['KEEP']);
  assert.equal(saved.unsent.length, 1);
  a.snapshot.set('P', entry('P')); a.persistence.markLocalDataDirty('P','snapshot');
  await a.persistence.flushLocalData('P');
}

// 7. 旧保存は初回だけ取り込み、旧保存自体は変えない。壊れていれば何も書かない。
const legacyOf = (projects, queue = [], sparse = {}) => ({
  'chousa-local-projects-v0161b':JSON.stringify(projects), 'chousa-firestore-unsent-v0161c':JSON.stringify(queue), 'chousa-finish-sparse-cache-v0162h':JSON.stringify(sparse)
});
{
  const mini = createMiniIndexedDB();
  const legacy = legacyOf([entry('P'), entry('Q')], [unsent('P','F1',{ materialName:'未送信' }), unsent('GONE','F9')], { P:[finish('F1','控え')], EMPTY:[] });
  const a = await openScreen(mini, { legacy }); await a.start();
  assert.deepEqual([...a.snapshot.keys()].sort(), ['P','Q']);
  assert.equal(a.unsent.length, 2, '案件がない未送信も捨てない');
  assert.equal(a.sparse.get('P')[0].materialName, '控え');
  assert.deepEqual(a.sparse.get('EMPTY'), []);
  a.snapshot.set('P', entry('P', [finish('F1','移行後の編集')])); a.persistence.markLocalDataDirty('P','snapshot');
  await a.persistence.flushLocalData();
  const b = await openScreen(mini, { legacy }); await b.start();
  assert.equal(b.snapshot.get('P').finishRecords[0].materialName, '移行後の編集', '2回目の起動で旧保存へ戻さない');
}
for (const projects of ['{broken', '{}', JSON.stringify([entry('D'), entry('D')]), JSON.stringify([{ ...entry('M'), finishRecords:null }]), JSON.stringify([entry('R', [finish('F'), finish('F')])])]) {
  const mini = createMiniIndexedDB();
  const a = await openScreen(mini, { legacy:{ 'chousa-local-projects-v0161b':projects } });
  await assert.rejects(a.start(), /以前の保存データを読み取れませんでした/);
  assert.throws(() => a.persistence.markLocalDataDirty('NEW','snapshot'));
  assert.equal((await a.database.loadAll()).projects.length, 0);
  const fixed = await openScreen(mini, { legacy:legacyOf([entry('P')]) }); await fixed.start();
  assert.ok(fixed.snapshot.get('P'), '読めるようになれば取り込み直せる');
}
{
  const mini = createMiniIndexedDB();
  const legacy = legacyOf([entry('P')]);
  mini.control.failPut = store => (store === 'records' ? Error('quota') : null);
  const a = await openScreen(mini, { legacy });
  await assert.rejects(a.start());
  mini.control.failPut = null;
  const b = await openScreen(mini, { legacy }); await b.start();
  assert.equal(b.snapshot.get('P').finishRecords.length, 2, '取り込みの途中で失敗しても、次の起動でやり直す');
}
console.error = quiet;
console.log('Local persistence: atomic save, diff, retry, conflict, removal and one-time import PASS');
