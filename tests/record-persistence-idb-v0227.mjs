import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRecordPersistence, RECORD_PERSISTENCE_DB } from '../src/js/projects/record-persistence-idb.js';

function fakeIndexedDB() {
  const stores = new Map();
  let failNextCommit = false;
  let writes = [];
  return {
    failNext() { failNextCommit = true; },
    takeWrites() { const current = writes; writes = []; return current; },
    open(name, version) {
      assert.equal(name, RECORD_PERSISTENCE_DB);
      assert.equal(version, 1);
      const request = {};
      const db = {
        objectStoreNames: { contains: name => stores.has(name) },
        createObjectStore(name, { keyPath }) {
          stores.set(name, { keyPath, entries: new Map() });
        },
        close() {},
        transaction(names, mode) {
          const local = new Map(names.map(name => [name, new Map(stores.get(name).entries)]));
          let aborted = false;
          const tx = {
            oncomplete: null, onabort: null, onerror: null, error: null,
            abort() { if (aborted) return; aborted = true; queueMicrotask(() => tx.onabort?.()); },
            objectStore(name) {
              assert.ok(names.includes(name));
              const store = stores.get(name);
              const snapshot = local.get(name);
              return {
                get(key) {
                  const req = {};
                  queueMicrotask(() => {
                    req.result = structuredClone(snapshot.get(JSON.stringify(key)));
                    req.onsuccess?.();
                  });
                  return req;
                },
                getAll() {
                  const req = {};
                  queueMicrotask(() => {
                    req.result = [...snapshot.values()].map(item => structuredClone(item));
                    req.onsuccess?.();
                  });
                  return req;
                },
                put(row) {
                  assert.equal(mode, 'readwrite');
                  const key = JSON.stringify(row[store.keyPath]);
                  snapshot.set(key, structuredClone(row));
                  writes.push('put:' + name + ':' + key);
                },
                delete(key) {
                  assert.equal(mode, 'readwrite');
                  snapshot.delete(JSON.stringify(key));
                  writes.push('delete:' + name + ':' + JSON.stringify(key));
                }
              };
            }
          };
          setTimeout(() => {
            if (aborted) return;
            if (mode === 'readwrite' && failNextCommit) {
              failNextCommit = false;
              tx.error = new Error('simulated storage failure');
              tx.onabort?.();
              return;
            }
            if (mode === 'readwrite') {
              for (const [name, snapshot] of local) stores.get(name).entries = snapshot;
            }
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
}

const factory = fakeIndexedDB();
const persistence = createRecordPersistence({ idbFactory: factory });
const source = {
  project: { projectId: 'MOCK-001', building: 'A' },
  syncMeta: { recordCursors: { finish: 0 }, finishChangeCursor: null },
  finishRecords: [
    { finishId: 'I-101-101', roomName: '', fieldEditedAt: {} },
    { finishId: 'I-101-102', roomName: '玄関' }
  ],
  materialRecords: [{ materialId: 'R001', name: '板材', samplePart: [] }],
  photoRecords: [{ photoId: 'PHOTO1', originalPath: 'mock', deleted: false }]
};
assert.equal(await persistence.restoreProject('MOCK-001'), null);
let status = await persistence.initializeProject(source);
assert.equal(status.revision, 1);
assert.equal(status.recordWrites, 4);
assert.deepEqual((await persistence.restoreProject('MOCK-001')).snapshot, source);
assert.equal((await persistence.restoreProject('MOCK-001')).revision, 1);
await assert.rejects(persistence.initializeProject(source), /上書き/);
assert.equal((await persistence.restoreProject('MOCK-001')).revision, 1);
factory.takeWrites();

// One-record update should not touch the other Records.
status = await persistence.applyChanges('MOCK-001', {
  expectedRevision: 1,
  puts: [{ type: 'finishRecords', record: { ...source.finishRecords[0], roomName: '居室' } }]
});
assert.deepEqual({ revision: status.revision, recordWrites: status.recordWrites }, { revision: 2, recordWrites: 1 });
let writes = factory.takeWrites().filter(line => line.startsWith('put:records'));
assert.equal(writes.length, 1);
let restored = await persistence.restoreProject('MOCK-001');
assert.equal(restored.snapshot.finishRecords[0].roomName, '居室');
assert.equal(restored.snapshot.materialRecords[0].name, '板材');
assert.equal(source.finishRecords[0].roomName, '');

// Simulate an inserted finish row that changes positional IDs, photo delete and material update.
const moved = { ...restored.snapshot.finishRecords[1], finishId: 'I-101-103' };
status = await persistence.applyChanges('MOCK-001', {
  expectedRevision: 2,
  puts: [
    { type: 'finishRecords', record: moved },
    { type: 'finishRecords', record: { finishId: 'I-101-102', roomName: '' } },
    { type: 'materialRecords', record: { materialId: 'R001', name: '新名称' } }
  ],
  deletes: [{ type: 'photoRecords', id: 'PHOTO1' }],
  orderByType: { finishRecords: ['I-101-101', 'I-101-102', 'I-101-103'] },
  project: { projectId: 'MOCK-001', building: 'B' },
  syncMeta: { recordCursors: { finish: 5 }, finishChangeCursor: null }
});
assert.equal(status.revision, 3);
assert.equal(status.recordWrites, 4);
restored = await persistence.restoreProject('MOCK-001');
assert.deepEqual(restored.snapshot.finishRecords.map(row => row.finishId),
  ['I-101-101', 'I-101-102', 'I-101-103']);
assert.equal(restored.snapshot.materialRecords[0].name, '新名称');
assert.deepEqual(restored.snapshot.photoRecords, []);
assert.equal(restored.snapshot.project.building, 'B');
assert.equal(restored.snapshot.syncMeta.recordCursors.finish, 5);

// Multiple openings do not lose data; expected revisions reject stale writers.
const reopened = createRecordPersistence({ idbFactory: factory });
assert.deepEqual(await reopened.restoreProject('MOCK-001'), restored);
await assert.rejects(reopened.applyChanges('MOCK-001', { expectedRevision: 2 }), /revision/);
await assert.rejects(reopened.applyChanges('OTHER', { expectedRevision: 1 }), /初期化/);
await assert.rejects(reopened.applyChanges('MOCK-001', {
  expectedRevision: 3,
  puts: [{ type: 'finishRecords', record: { finishId: 'X' } }],
  deletes: [{ type: 'finishRecords', id: 'X' }]
}), /重複/);
await assert.rejects(reopened.applyChanges('MOCK-001', {
  expectedRevision: 3,
  orderByType: { finishRecords: ['I-101-101'] }
}), /順序/);
assert.deepEqual(await reopened.restoreProject('MOCK-001'), restored);

factory.failNext();
await assert.rejects(persistence.applyChanges('MOCK-001', {
  expectedRevision: 3,
  puts: [{ type: 'photoRecords', record: { photoId: 'PHOTO2', deleted: false } }],
  syncMeta: { recordCursors: { finish: 999 } }
}), /simulated storage failure/);
assert.deepEqual(await reopened.restoreProject('MOCK-001'), restored);
status = await persistence.applyChanges('MOCK-001', {
  expectedRevision: 3,
  puts: [{ type: 'photoRecords', record: { photoId: 'PHOTO2', deleted: false } }]
});
assert.equal(status.revision, 4);
assert.equal((await reopened.restoreProject('MOCK-001')).snapshot.photoRecords.length, 1);

// Separate projects remain isolated.
const second = { project: { projectId: 'MOCK-002' }, syncMeta: {},
  finishRecords: [], materialRecords: [], photoRecords: [] };
await persistence.initializeProject(second);
assert.deepEqual((await reopened.restoreProject('MOCK-002')).snapshot, second);
await assert.rejects(persistence.initializeProject({
  ...second, project: { projectId: 'MOCK-003' },
  finishRecords: [{ finishId: 'F1' }, { finishId: 'F1' }]
}), /重複/);

// C2 preparation: project+Record removal must be revision-guarded and atomic.
await assert.rejects(reopened.removeProject('MOCK-001', { expectedRevision: 3 }), /revision/);
assert.equal((await reopened.restoreProject('MOCK-001')).revision, 4);
factory.failNext();
await assert.rejects(reopened.removeProject('MOCK-001', { expectedRevision: 4 }), /simulated storage failure/);
assert.equal((await reopened.restoreProject('MOCK-001')).revision, 4);
await assert.rejects(reopened.removeProject('MOCK-001'), /revision/);
factory.takeWrites();
const removal = await reopened.removeProject('MOCK-001', { expectedRevision: 4 });
assert.equal(removal.removed, true);
assert.equal(removal.recordDeletes, 5);
assert.equal(await reopened.restoreProject('MOCK-001'), null);
assert.deepEqual((await reopened.restoreProject('MOCK-002')).snapshot, second);
const removedWrites = factory.takeWrites();
assert.equal(removedWrites.filter(x => x.startsWith('delete:records')).length, 5);
assert.equal(removedWrites.filter(x => x.startsWith('delete:projects')).length, 1);
assert.deepEqual(await reopened.removeProject('MOCK-001', { expectedRevision: 4 }), { removed:false, recordDeletes:0 });

// No automatic integration with current localStorage or sync.
const code = readFileSync(new URL('../src/js/projects/record-persistence-idb.js', import.meta.url), 'utf8');
assert.ok(!code.includes('localStorage.'));
assert.ok(!code.includes('saveProjectSnapshotWithStatus'));
assert.ok(!code.includes('putUnsent('));
console.log('v0.2.2.7 IndexedDB record persistence: update/delete/order, restart, atomic failure, stale revision, isolation PASS');
