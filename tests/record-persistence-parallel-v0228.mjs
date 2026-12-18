import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createParallelRecordMirror, compareParallelRecordStorage, PARALLEL_SNAPSHOT_KEY }
  from '../src/js/projects/record-persistence-parallel.js';
const clone = value => JSON.parse(JSON.stringify(value));
function memoryPersistence() {
  const db = new Map();
  const logs = [];
  let fail = false;
  return {
    logs,
    corrupt() { db.get('B-P1').snapshot.finishRecords[0].label = 'corrupt'; },
    failNext() { fail = true; },
    async restoreProject(id) { return db.has(id) ? clone(db.get(id)) : null; },
    async initializeProject(snapshot) {
      if (fail) { fail = false; throw new Error('simulated database failure'); }
      const id = snapshot.project.projectId;
      if (db.has(id)) throw new Error('already initialized');
      db.set(id, { snapshot: clone(snapshot), revision: 1 });
      logs.push({ id, kind: 'init', count: ['finishRecords','materialRecords','photoRecords'].reduce((n,key)=>n+snapshot[key].length,0) });
      return { recordWrites: logs.at(-1).count };
    },
    async applyChanges(id, { expectedRevision, puts, deletes, orderByType, project, syncMeta }) {
      if (fail) { fail = false; throw new Error('simulated database failure'); }
      const state = db.get(id);
      assert.equal(state.revision, expectedRevision, 'revision');
      const next = clone(state.snapshot);
      const ids = { finishRecords: 'finishId', materialRecords: 'materialId', photoRecords: 'photoId' };
      for (const item of deletes) next[item.type] = next[item.type].filter(row => row[ids[item.type]] !== item.id);
      for (const item of puts) {
        const index = next[item.type].findIndex(row => row[ids[item.type]] === item.record[ids[item.type]]);
        if (index < 0) next[item.type].push(clone(item.record));
        else next[item.type][index] = clone(item.record);
      }
      for (const [type, order] of Object.entries(orderByType || {})) {
        next[type] = order.map(id => next[type].find(row => row[ids[type]] === id));
        assert.ok(next[type].every(Boolean));
      }
      if (project !== undefined) next.project = clone(project);
      if (syncMeta !== undefined) next.syncMeta = clone(syncMeta);
      db.set(id, { snapshot: next, revision: state.revision + 1 });
      logs.push({ id, kind: 'delta', puts: puts.length, deletes: deletes.length, orders: Object.keys(orderByType || {}).length });
      return { recordWrites: puts.length + deletes.length };
    }
  };
}
const fixture = id => ({
  project: { projectId: id, projectName: 'test', isSample: false },
  finishRecords: [{ finishId: 'F1', label: 'before' }, { finishId: 'F2', label: 'empty' }],
  materialRecords: [{ materialId: 'M1', name: 'material' }],
  photoRecords: [{ photoId: 'P1', path: 'sample' }],
  syncMeta: { finishChangeCursor: 1 }
});
let now = 0;
const persistence = memoryPersistence();
const mirror = createParallelRecordMirror({ persistence, clock: () => ++now });
const baseline = [fixture('B-P1'), fixture('B-P2')];
let result = await mirror.queue(baseline);
assert.equal(result.status, '一致');
assert.equal(result.writes, 8);
assert.equal((await mirror.inspect(baseline)).equal, true);
assert.deepEqual(persistence.logs.map(x=>[x.kind,x.count]), [['init',4],['init',4]]);
result = await mirror.queue(baseline);
assert.equal(result.writes, 0);
assert.equal(persistence.logs.length, 2);

const changed = clone(baseline);
changed[0].finishRecords[0].label = 'after';
changed[0].finishRecords.push({ finishId: 'F3', label: 'new' });
changed[0].finishRecords = [changed[0].finishRecords[2], changed[0].finishRecords[0], changed[0].finishRecords[1]];
changed[0].photoRecords = [];
changed[0].syncMeta.finishChangeCursor = 2;
result = await mirror.queue(changed);
assert.equal(result.status, '一致');
assert.equal(result.writes, 3, 'two puts and one delete');
assert.deepEqual(persistence.logs.at(-1), { id:'B-P1', kind:'delta', puts:2, deletes:1, orders:2 });
assert.equal((await mirror.inspect(changed)).equal, true);
assert.equal((await mirror.inspect(baseline)).equal, false);
const pending1 = clone(changed);
pending1[0].materialRecords[0].name = 'first';
const pending2 = clone(pending1);
pending2[0].materialRecords[0].name = 'second';
const [one, two] = await Promise.all([mirror.queue(pending1), mirror.queue(pending2)]);
assert.equal(one.status, '一致');
assert.equal(two.status, '一致');
assert.equal((await mirror.inspect(pending2)).equal, true, 'queued writes must commit in order');
persistence.failNext();
const failed = clone(pending2);
failed[0].materialRecords[0].name = 'failure-check';
result = await mirror.queue(failed);
assert.equal(result.status, '不一致・反映失敗');
assert.equal((await mirror.inspect(pending2)).equal, true, 'failed shadow write must keep last valid record');
assert.equal((await mirror.queue(failed)).status, '一致', 'retry shadow without touching source');
assert.equal((await mirror.inspect(failed)).equal, true);
persistence.corrupt();
assert.equal((await mirror.inspect(failed)).equal, false, 'must report mismatched shadow');

const storage = {
  getItem(key) { assert.equal(key, PARALLEL_SNAPSHOT_KEY); return JSON.stringify(failed); }
};
const independent = createParallelRecordMirror({ persistence: memoryPersistence(), clock: () => ++now });
const compared = await compareParallelRecordStorage({ storage, mirror: independent });
assert.equal(compared.equal, true);
assert.equal(compared.projects, 2);
assert.equal(compared.records, 8);
assert.equal(compared.writes, 8);
let reads = 0;
await assert.rejects(
  compareParallelRecordStorage({ storage: { getItem() { reads++; return JSON.stringify(failed) + (reads > 1 ? ' ' : ''); } },
    mirror: createParallelRecordMirror({ persistence: memoryPersistence() }) }),
  /更新されました/
);
await assert.rejects(mirror.queue([{ project: { projectId: 'B-P1' }, finishRecords: [{finishId:'F1'},{finishId:'F1'}], materialRecords:[], photoRecords:[] }])
  .then(x => { if (x.status !== '不一致・反映失敗') throw new Error('did not reject'); throw new Error(x.error); }), /重複/);
// C4 targeted path: keep full-queue behavior, but do not revisit unrelated projects.
const scopedPersistence=memoryPersistence();
const scopedMirror=createParallelRecordMirror({persistence:scopedPersistence,clock:()=>++now});
await scopedMirror.queue(baseline);
const changedOnly=clone(baseline);
changedOnly[1].finishRecords[0].label='targeted';
const initialWrites=scopedPersistence.logs.length;
const targeted=await scopedMirror.queue(changedOnly,{projectId:'B-P2'});
assert.equal(targeted.status,'一致');
assert.equal(targeted.projects,1);
assert.equal(targeted.records,4);
assert.equal(targeted.writes,1);
assert.equal(scopedPersistence.logs.length,initialWrites+1);
assert.equal(scopedPersistence.logs.at(-1).id,'B-P2','unrelated project must not be rewritten');
assert.equal((await scopedMirror.inspect(changedOnly)).equal,true);
const wrongTarget=await scopedMirror.queue(changedOnly,{projectId:'not-found'});
assert.equal(wrongTarget.status,'不一致・反映失敗');
assert.equal((await scopedMirror.inspect(changedOnly)).equal,true,'invalid scope must not alter data');

const store = readFileSync(new URL('../src/js/projects/project-store.js', import.meta.url),'utf8');
{
  const compile = source => {
    const sanitized = source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, '').replace(/^export /gm, '');
    return new Function('localStorage', 'sampleProject', 'formatSampleProjectName',
      'syncDiagnosticLog', 'scheduleParallelRecordMirror', 'subscribeUnsentDurableChanges',
      sanitized + '\nreturn { saveProjectSnapshotWithStatus };');
  };
  const saved = [];
  let mirrorCalls = 0;
  let reject = true;
  const storage = {
    setItem(_key, value) { if (reject) throw new Error('quota'); saved.push(value); },
    getItem() { return null; }
  };
  const projectStore = compile(store)(
    storage, { projectId: 'SAMPLE', isSample: true }, () => '',
    () => {}, () => { mirrorCalls++; }, () => () => {}
  );
  let localResult = projectStore.saveProjectSnapshotWithStatus({ project: { projectId: 'B-P1' }, finishRecords: [] });
  assert.equal(localResult.persisted, false);
  assert.equal(mirrorCalls, 0, 'localStorage failure must not schedule a shadow write');
  reject = false;
  localResult = projectStore.saveProjectSnapshotWithStatus({ project: { projectId: 'B-P1' }, finishRecords: [] });
  assert.equal(localResult.persisted, true);
  assert.equal(mirrorCalls, 1, 'only after localStorage success should shadow be scheduled');
  assert.equal(saved.length, 1);
}

const ui = readFileSync(new URL('../src/js/ui/sync-ui.js', import.meta.url),'utf8');
assert.match(store,/scheduleParallelRecordMirror\(payload, \{ projectId: mirrorProjectId \}\)/);
assert.ok(store.indexOf('localStorage.setItem(LOCAL_PROJECTS_KEY') < store.indexOf('scheduleParallelRecordMirror(payload, { projectId: mirrorProjectId })'));
for(const id of ['compareParallelRecordStorageButton','copyParallelRecordStorageButton','parallelRecordStorageFeedback']) {
  assert.ok(ui.includes('id="' + id + '"'), id);
}
assert.match(ui,/compareParallelRecordStorage\(\)/);
console.log('v0.2.2.8 B-stage parallel mirror: initial, delta, order, metadata, failure, restart and UI PASS');
