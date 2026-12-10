import assert from 'node:assert/strict';
import { buildSnapshotMirror, restoreSnapshotMirror, compareSnapshotMirror } from '../src/js/projects/snapshot-mirror-comparison.js';

const sample = [{
  project: { projectId: 'MOCK-1', buildings: [{ buildingId: 'A' }] },
  finishRecords: [
    { finishId: 'A-1', roomNo: '1', materialId: '', fieldEditedAt: {} },
    { finishId: 'A-2', roomNo: '', materialId: '', fieldEditedAt: {} },
    { finishId: 'B-1', roomNo: '5', roomName: '', floor: 4 }
  ],
  materialRecords: [{ materialId: 'R001', name: 'mock', fieldEditedAt: { name: 100 } }],
  photoRecords: [{ photoId: 'PH1', originalPath: 'test-path', completedPath: '', fieldEditedAt: { originalPath: 200 } }],
  syncMeta: { cursor: 18 }
}, {
  project: { projectId: 'MOCK-2' },
  finishRecords: [],
  materialRecords: [{ materialId: 'R003' }],
  photoRecords: []
}];

const mirror = buildSnapshotMirror(sample);
assert.equal(mirror.records.length, 6);
assert.deepEqual(restoreSnapshotMirror(mirror.projects, mirror.records), sample);
assert.deepEqual(sample[0].finishRecords[1], { finishId: 'A-2', roomNo: '', materialId: '', fieldEditedAt: {} });
assert.deepEqual(restoreSnapshotMirror(mirror.projects, mirror.records).map(item => item.project.projectId), ['MOCK-1', 'MOCK-2']);
const damaged = mirror.records.filter(item => item.record?.finishId !== 'A-2');
assert.throws(() => restoreSnapshotMirror(mirror.projects, damaged), /連番/);

function fakeIndexedDB() {
  const stores = new Map();
  return { open(name, version) {
    assert.equal(name, 'chousa-snapshot-comparison-v1');
    assert.equal(version, 1);
    const request = {};
    const db = {
      objectStoreNames: { contains: key => stores.has(key) },
      createObjectStore(key, options) { stores.set(key, { keyPath: options.keyPath, values: new Map() }); },
      close() {},
      transaction(names, mode) {
        const tx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(storeName) {
            assert.ok(names.includes(storeName));
            const store = stores.get(storeName);
            return {
              clear() { assert.equal(mode, 'readwrite'); store.values.clear(); },
              put(value) {
                assert.equal(mode, 'readwrite');
                store.values.set(JSON.stringify(value[store.keyPath]), structuredClone(value));
              },
              getAll() {
                const q = {};
                queueMicrotask(() => {
                  q.result = [...store.values.values()].map((row) => structuredClone(row));
                  q.onsuccess?.();
                });
                return q;
              }
            };
          },
          abort() { queueMicrotask(() => tx.onabort?.()); }
        };
        if (mode === 'readwrite') setTimeout(() => tx.oncomplete?.(), 0);
        return tx;
      }
    };
    queueMicrotask(() => {
      request.result = db;
      request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }};
}

const raw = JSON.stringify(sample);
const storage = {
  getItem(key) {
    assert.equal(key, 'chousa-local-projects-v0161b');
    return raw;
  },
  setItem() { throw new Error('Original snapshot must be read-only'); },
  removeItem() { throw new Error('Original snapshot must not be removed'); }
};
const report = await compareSnapshotMirror({ storage, idbFactory: fakeIndexedDB(), clock: () => 12 });
assert.equal(report.equal, true);
assert.equal(report.projectCount, 2);
assert.equal(report.recordCount, 6);
assert.equal(report.originalBytes, raw.length * 2);
assert.equal(raw, JSON.stringify(sample));
const unavailable = { open() {
  const request = {};
  queueMicrotask(() => { request.error = new Error('unavailable'); request.onerror?.(); });
  return request;
}};
await assert.rejects(compareSnapshotMirror({ storage, idbFactory: unavailable }), /比較用IndexedDB/);
assert.equal(raw, JSON.stringify(sample));
console.log('Shadow IndexedDB snapshot round-trip, failure and read-only source PASS');
