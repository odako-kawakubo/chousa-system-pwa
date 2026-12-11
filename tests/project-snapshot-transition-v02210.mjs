import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  readLegacySnapshotForTransition, assessSnapshotTransition
} from '../src/js/projects/project-snapshot-transition.js';

const copy = obj => JSON.parse(JSON.stringify(obj));
const project = id => ({
  project: { projectId: id, projectName: 'test', isSample: false },
  finishRecords: [
    { finishId: id + '-F1', label: 'A' }, { finishId: id + '-F2', label: 'B' }
  ],
  materialRecords: [{ materialId: id + '-M1', name: 'sample' }],
  photoRecords: [{ photoId: id + '-P1', status: 'stored' }],
  syncMeta: { finishChangeCursor: 8, lastSyncedAt: 6 }
});
const source = [project('C1-1'), project('C1-2')];
const raw = JSON.stringify(source);
const storage = (value = raw) => ({
  getItem(key) { assert.equal(key, 'chousa-local-projects-v0161b'); return value; },
  setItem() { throw new Error('C1 MUST NOT write legacy storage'); },
  removeItem() { throw new Error('C1 MUST NOT delete legacy storage'); }
});
function mockDb(snapshots = source) {
  const map = new Map(snapshots.map(entry => [entry.project.projectId, copy(entry)]));
  let fail = false;
  const obj = {
    map,
    setFail(value) { fail = value; },
    async restoreProject(id) {
      if (fail) throw new Error('mock IDB blocked');
      const snap = map.get(id);
      if (!snap) return null;
      // IndexedDB restore has project, syncMeta, finish, material, photo property order.
      return { revision: 2, snapshot: {
        project: copy(snap.project),
        syncMeta: copy(snap.syncMeta),
        finishRecords: copy(snap.finishRecords),
        materialRecords: copy(snap.materialRecords),
        photoRecords: copy(snap.photoRecords)
      } };
    },
    initializeProject() { throw new Error('C1 MUST NOT initialize DB'); },
    applyChanges() { throw new Error('C1 MUST NOT modify IDB'); }
  };
  return obj;
}
assert.equal(readLegacySnapshotForTransition({storage: storage()}).status, 'valid');
assert.equal(readLegacySnapshotForTransition({storage: storage(null)}).status, 'missing');
assert.equal(readLegacySnapshotForTransition({storage: storage('broken')}).status, 'invalid');
assert.equal(readLegacySnapshotForTransition({storage: storage('{}')}).status, 'invalid');
assert.equal(readLegacySnapshotForTransition({
  storage: { getItem() { throw new Error('denied'); } }
}).status, 'unreadable');
const duplicate = [project('C1-1'), project('C1-1')];
assert.equal(readLegacySnapshotForTransition({storage:storage(JSON.stringify(duplicate))}).status, 'invalid');
const duplicateRecord = [project('C1-1')];
duplicateRecord[0].finishRecords[1].finishId = duplicateRecord[0].finishRecords[0].finishId;
assert.equal(readLegacySnapshotForTransition({storage:storage(JSON.stringify(duplicateRecord))}).status, 'invalid');

const db = mockDb();
const ok = await assessSnapshotTransition({storage:storage(),persistence:db});
assert.equal(ok.status, 'ready');
assert.equal(ok.source, 'localStorage');
assert.deepEqual([ok.projects,ok.records,ok.matched,ok.missing,ok.mismatched,ok.unreadable],
  [2,8,2,0,0,0]);
assert.equal(db.map.size,2);

const restartedDb = mockDb();
const restarted = await assessSnapshotTransition({storage:storage(),persistence:restartedDb});
assert.equal(restarted.status, 'ready', 'after re-creating runtime, existing snapshots remain readable');

db.map.delete('C1-2');
const missing = await assessSnapshotTransition({storage:storage(),persistence:db});
assert.deepEqual([missing.status,missing.missing], ['blocked',1]);
db.map.set('C1-2',copy(source[1]));
db.map.get('C1-2').materialRecords[0].name = 'stale';
const mismatch = await assessSnapshotTransition({storage:storage(),persistence:db});
assert.deepEqual([mismatch.status,mismatch.mismatched], ['blocked',1]);
db.setFail(true);
const unreadable = await assessSnapshotTransition({storage:storage(),persistence:db});
assert.deepEqual([unreadable.status,unreadable.unreadable], ['blocked',2]);
assert.equal((await assessSnapshotTransition({storage:storage(null),persistence:db})).status, 'blocked');
assert.equal((await assessSnapshotTransition({storage:storage('not JSON'),persistence:db})).status, 'blocked');
assert.equal((await assessSnapshotTransition({storage:storage('[]'),persistence:db})).status, 'blocked');

let reads=0;
const racingStorage = {
  getItem() { return ++reads === 1 ? raw : raw + ' '; }
};
const raced = await assessSnapshotTransition({storage:racingStorage,persistence:mockDb()});
assert.equal(raced.status,'blocked');
assert.match(raced.reason,/更新・消失/);

const fsRead = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const ui=fsRead('src/js/ui/sync-ui.js');
const sw=fsRead('src/service-worker.js');
const store=fsRead('src/js/projects/project-store.js');
const queue=fsRead('src/js/sync/unsent-queue.js');
const transition=fsRead('src/js/projects/project-snapshot-transition.js');
assert.match(ui,/id="assessSnapshotTransitionButton"/);
assert.match(ui,/assessSnapshotTransition\(\)/);
assert.match(ui,/copySnapshotTransitionButton/);
assert.match(sw,/\.\/js\/projects\/project-snapshot-transition\.js/);
assert.match(transition,/restoreProject\(/);
assert.doesNotMatch(transition,/applyChanges\(/);
assert.doesNotMatch(transition,/initializeProject\(/);
assert.match(store,/localStorage\.setItem\(LOCAL_PROJECTS_KEY,/);
assert.match(store,/loadLocalProjects\(\)/);
assert.match(queue,/localStorage\.setItem\(STORAGE_KEY,/);
assert.equal(JSON.parse(fsRead('src/version.json')).version,'0.2.2.10');
console.log('C1 read-only migration readiness: legacy valid/invalid/missing, IDB match/stale/missing/unreadable, restart, concurrency and no writes PASS');
