import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measureSnapshotDeltaExperiment } from '../src/js/projects/snapshot-delta-benchmark.js';
import {
  planSnapshotDelta, restoreDeltaSnapshot, initializeDeltaMirror, compareDeltaSave
} from '../src/js/projects/snapshot-delta-experiment.js';

const first = [{
  project: { projectId: 'MOCK-1', building: 'A' },
  finishRecords: [
    { finishId: 'F1', floor: '1', roomName: '', materialId: '', fieldEditedAt: {} },
    { finishId: 'F2', floor: '2', roomName: '空室', materialId: '' }
  ],
  materialRecords: [{ materialId: 'R001', name: '板材A' }],
  photoRecords: [{ photoId: 'P1', originalPath: 'mock', fieldEditedAt: { originalPath: 10 } }],
  syncMeta: { cursor: 3 }
}];
const same = structuredClone(first);
assert.equal(planSnapshotDelta(first, same).recordPuts.length, 0);
assert.equal(planSnapshotDelta(first, same).projectPuts.length, 0);
const updated = structuredClone(first);
updated[0].finishRecords[0].roomName = '作業室';
assert.deepEqual(planSnapshotDelta(first, updated).recordPuts.map(x => x.key[2]), ['F1']);
assert.equal(planSnapshotDelta(first, updated).projectPuts.length, 0);
const inserted = structuredClone(updated);
inserted[0].finishRecords.splice(1, 0, { finishId: 'F3', roomName: '', floor: 'B1' });
const insertPlan = planSnapshotDelta(updated, inserted);
assert.deepEqual(insertPlan.recordPuts.map(x => x.key[2]), ['F3']);
assert.equal(insertPlan.projectPuts.length, 1);
const multiple = structuredClone(inserted);
multiple[0].materialRecords[0].name = '新名称';
multiple[0].photoRecords[0].originalPath = 'new-path';
multiple[0].finishRecords.splice(2, 1);
const multiPlan = planSnapshotDelta(inserted, multiple);
assert.equal(multiPlan.recordPuts.length, 2);
assert.deepEqual(multiPlan.recordDeletes, [['MOCK-1', 'finishRecords', 'F2']]);
assert.throws(() => planSnapshotDelta(first, [{ ...first[0], finishRecords: [{ roomName: 'no-id' }] }]), /固定ID/);
assert.throws(() => planSnapshotDelta(first, [{ ...first[0], finishRecords: [first[0].finishRecords[0], first[0].finishRecords[0]] }]), /固定ID/);
assert.throws(() => planSnapshotDelta(first, [first[0], first[0]]), /案件ID/);

function fakeIDB() {
  const stores = new Map();
  let fail = false;
  let writes = [];
  const api = {
    setFail(value) { fail = value; },
    readWrites() { const value = [...writes]; writes = []; return value; },
    open(name, version) {
      assert.equal(name, 'chousa-snapshot-delta-test-v1');
      assert.equal(version, 1);
      const request = {};
      const db = {
        objectStoreNames: { contains: name => stores.has(name) },
        createObjectStore(name, options) {
          stores.set(name, { keyPath: options.keyPath, entries: new Map() });
        },
        close() {},
        transaction(names, mode) {
          const local = new Map();
          for (const name of names) local.set(name, new Map(stores.get(name).entries));
          let aborted = false;
          const tx = {
            oncomplete: null, onabort: null, onerror: null,
            abort() { aborted = true; queueMicrotask(() => tx.onabort?.()); },
            objectStore(name) {
              assert.ok(names.includes(name));
              const store = stores.get(name);
              const snapshot = local.get(name);
              return {
                put(item) {
                  assert.equal(mode, 'readwrite');
                  const key = JSON.stringify(item[store.keyPath]);
                  snapshot.set(key, structuredClone(item));
                  writes.push('put:' + name + ':' + key);
                },
                delete(key) {
                  assert.equal(mode, 'readwrite');
                  snapshot.delete(JSON.stringify(key));
                  writes.push('delete:' + name + ':' + JSON.stringify(key));
                },
                getAll() {
                  const request = {};
                  queueMicrotask(() => {
                    request.result = [...snapshot.values()].map(item => structuredClone(item));
                    request.onsuccess?.();
                  });
                  return request;
                }
              };
            }
          };
          if (mode === 'readwrite') setTimeout(() => {
            if (aborted) return;
            if (fail) { tx.onabort?.(); return; }
            for (const [name, content] of local) stores.get(name).entries = content;
            tx.oncomplete?.();
          }, 0);
          return tx;
        }
      };
      queueMicrotask(() => {
        request.result = db;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
  return api;
}

const db = fakeIDB();
await initializeDeltaMirror(first, { idbFactory: db });
db.readWrites();
let result = await compareDeltaSave(first, updated, { idbFactory: db });
assert.equal(result.equal, true);
assert.equal(result.recordWrites, 1);
assert.equal(result.projectWrites, 0);
assert.equal(db.readWrites().filter(item => item.startsWith('put:records')).length, 1);
result = await compareDeltaSave(updated, inserted, { idbFactory: db });
assert.equal(result.recordWrites, 1);
assert.equal(result.projectWrites, 1);
db.readWrites();
result = await compareDeltaSave(inserted, multiple, { idbFactory: db });
assert.equal(result.recordsUpdated, 2);
assert.equal(result.recordsDeleted, 1);
db.readWrites();
await assert.rejects(compareDeltaSave(first, updated, { idbFactory: db }), /一致しません/);
db.readWrites();
const failureTarget = structuredClone(multiple);
failureTarget[0].finishRecords[0].floor = '99';
db.setFail(true);
await assert.rejects(compareDeltaSave(multiple, failureTarget, { idbFactory: db }), /差分保存を中断/);
db.setFail(false);
await compareDeltaSave(multiple, failureTarget, { idbFactory: db });
const malformed = { projects: [{ projectId: 'X', index: 0, fields: ['finishRecords'], base: {}, orders: { finishRecords: ['missing'] } }], records: [] };
assert.throws(() => restoreDeltaSnapshot(malformed), /必要なRecord/);
assert.deepEqual(first[0].finishRecords[0].roomName, '');
console.log('Isolated IndexedDB delta insert/update/delete, order, rollback and roundtrip PASS');

const sourceRaw = JSON.stringify(first);
const storage = {
  getItem(key) {
    assert.equal(key, 'chousa-local-projects-v0161b');
    return sourceRaw;
  },
  setItem() { throw new Error('Source snapshot must not be written'); },
  removeItem() { throw new Error('Source snapshot must not be removed'); }
};
const benchDb = fakeIDB();
const bench = await measureSnapshotDeltaExperiment({ storage, idbFactory: benchDb, clock: () => 100 });
assert.equal(bench.equal, true);
assert.equal(bench.projectCount, 1);
assert.equal(bench.recordCount, 4);
assert.deepEqual(bench.reports.map(row => row.edited), [1, 4]);
assert.deepEqual(bench.reports.map(row => row.recordWrites), [1, 4]);
assert.deepEqual(bench.reports.map(row => row.projectWrites), [0, 0]);
assert.equal(sourceRaw, JSON.stringify(first));
await initializeDeltaMirror(first, { idbFactory: benchDb });
await assert.rejects(compareDeltaSave([], first, { idbFactory: benchDb }), /一致しません/);
let sourceReads = 0;
const modifiedDuringRun = {
  getItem(key) {
    assert.equal(key, 'chousa-local-projects-v0161b');
    return JSON.stringify(first) + (sourceReads++ > 0 ? ' ' : '');
  },
  setItem() { throw new Error('No source writes allowed'); }
};
await assert.rejects(measureSnapshotDeltaExperiment({ storage: modifiedDuringRun, idbFactory: fakeIDB() }), /更新されました/);
const uiSource = readFileSync(new URL('../src/js/ui/sync-ui.js', import.meta.url), 'utf8');
assert.match(uiSource, /id="compareSnapshotDeltaButton"/);
assert.match(uiSource, /id="snapshotDeltaFeedback"/);
assert.match(uiSource, /compareSnapshotDeltaButton.*addEventListener/);
assert.match(uiSource, /measureSnapshotDeltaExperiment\(\)/);
assert.ok(!uiSource.includes('await cleanLocalProject(id, { allowUnverifiedPhotos });\n    await measureSnapshotDeltaExperiment'));
console.log('v0.2.2.6 isolated UI benchmark, read-only source and cleanup PASS');
