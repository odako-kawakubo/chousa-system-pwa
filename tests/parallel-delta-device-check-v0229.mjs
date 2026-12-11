import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  runBDeltaDeviceTest, makeBDeltaFixture, deleteBDeltaTestDb, B_DELTA_TEST_DB
} from '../src/js/projects/parallel-delta-device-check.js';
import { createParallelRecordMirror } from '../src/js/projects/record-persistence-parallel.js';

const copy = value => JSON.parse(JSON.stringify(value));
const base = makeBDeltaFixture();
assert.equal(base.project.environment, 'test');
assert.equal(base.finishRecords.length, 12);
assert.equal(new Set(base.finishRecords.map(x => x.finishId)).size, 12);

function makePersistence() {
  const entries = new Map();
  const writes = [];
  let corrupt = false;
  return {
    writes,
    setCorrupt() { corrupt = true; },
    async restoreProject(id) {
      const item = entries.get(id);
      if (!item) return null;
      const result = copy(item);
      if (corrupt) result.snapshot.finishRecords[0].testValue = 'corrupt';
      return result;
    },
    async initializeProject(snapshot) {
      const id = snapshot.project.projectId;
      assert.ok(id.startsWith('__SHIRABE_B_DELTA_'));
      assert.equal(entries.has(id), false);
      entries.set(id, { snapshot: copy(snapshot), revision: 1 });
      writes.push(snapshot.finishRecords.length);
      return { recordWrites: snapshot.finishRecords.length };
    },
    async applyChanges(id, { expectedRevision, puts, deletes, orderByType, project, syncMeta }) {
      const current = entries.get(id);
      assert.equal(current.revision, expectedRevision);
      const next = copy(current.snapshot);
      const ids = { finishRecords: 'finishId', materialRecords: 'materialId', photoRecords: 'photoId' };
      for (const change of deletes) {
        next[change.type] = next[change.type].filter(x => x[ids[change.type]] !== change.id);
      }
      for (const change of puts) {
        const i = next[change.type].findIndex(x => x[ids[change.type]] === change.record[ids[change.type]]);
        if (i < 0) next[change.type].push(copy(change.record));
        else next[change.type][i] = copy(change.record);
      }
      if (orderByType) for (const [type, order] of Object.entries(orderByType)) {
        next[type] = order.map(key => next[type].find(x => x[ids[type]] === key));
      }
      if (project) next.project = copy(project);
      if (syncMeta) next.syncMeta = copy(syncMeta);
      entries.set(id, { snapshot: next, revision: current.revision + 1 });
      writes.push(puts.length + deletes.length);
      return { recordWrites: puts.length + deletes.length };
    }
  };
}

const persistence = makePersistence();
const deletes = [];
const opens = [];
const snapshot = '{"business":"untouched"}';
const storage = {
  getItem(key) {
    assert.equal(key, 'chousa-local-projects-v0161b');
    return snapshot;
  },
  setItem() { throw Error('source localStorage MUST NOT be written'); }
};
let time = 0;
const report = await runBDeltaDeviceTest({
  storage,
  idbFactory: { open(name, version) { opens.push([name, version]); return {}; } },
  mirrorFactory: factory => {
    factory.open('chousa-record-persistence-v1', 1);
    return createParallelRecordMirror({ persistence, clock: () => ++time });
  },
  clear: async () => { deletes.push(B_DELTA_TEST_DB); },
  clock: () => ++time
});
assert.deepEqual(opens, [[B_DELTA_TEST_DB, 1]]);
assert.equal(report.equal, true);
assert.equal(report.initialWrites, 12);
assert.deepEqual(report.reports.map(x => [x.edited, x.writes, x.equal]), [[1, 1, true], [10, 10, true]]);
assert.equal(report.unchangedWrites, 0);
assert.equal(report.sourceUnchanged, true);
assert.deepEqual(persistence.writes, [12, 1, 1, 10, 10]);
assert.deepEqual(deletes, [B_DELTA_TEST_DB, B_DELTA_TEST_DB]);

let failures = [];
await assert.rejects(runBDeltaDeviceTest({
  storage, idbFactory: { open() { return {}; } },
  mirrorFactory: () => ({
    async queue() { return { status: '一致', writes: 0 }; },
    async inspect() { return { equal: true, mismatches: 0 }; }
  }),
  clear: async () => { failures.push('deleted'); }
}), /初期保存の書込件数が不正/);
assert.deepEqual(failures, ['deleted', 'deleted'], 'failure always removes test DB');

let reads = 0;
const mutateStorage = {
  getItem() { return ++reads === 1 ? snapshot : '{"business":"changed"}'; }
};
await assert.rejects(runBDeltaDeviceTest({
  storage: mutateStorage, idbFactory: { open() { return {}; } },
  mirrorFactory: () => createParallelRecordMirror({ persistence: makePersistence() }),
  clear: async () => {}
}), /通常Snapshotが変更されました/);

{
  let handler;
  const factory = { deleteDatabase(name) {
    assert.equal(name, B_DELTA_TEST_DB);
    const request = {};
    handler = () => request.onsuccess?.();
    return request;
  }};
  const task = deleteBDeltaTestDb(factory);
  handler();
  await task;
}
{
  let handler;
  const task = deleteBDeltaTestDb({ deleteDatabase() {
    const request = {};
    handler = () => request.onerror?.();
    return request;
  }});
  handler();
  await assert.rejects(task, /削除に失敗/);
}
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const device = read('src/js/projects/parallel-delta-device-check.js');
const ui = read('src/js/ui/sync-ui.js');
const sw = read('src/service-worker.js');
assert.match(device, /createRecordPersistence\(\{ idbFactory: factory \}\)/);
assert.match(device, /await clear\(idbFactory\);/);
assert.match(ui, /id="runBDeltaDeviceTestButton"/);
assert.match(ui, /runBDeltaDeviceTest\(\)/);
assert.match(ui, /copyParallelRecordStorageButton/);
assert.match(sw, /\.\/js\/projects\/parallel-delta-device-check\.js/);
assert.equal(JSON.parse(read('src/version.json')).version, '0.2.2.10');
console.log('v0.2.2.9 B-stage isolated 1/10-record delta writes, source integrity, cleanup and UI PASS');
