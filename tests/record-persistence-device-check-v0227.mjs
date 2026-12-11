import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  A_STAGE_TEST_PROJECT_ID, runAStageDeviceTest, verifyAStageDeviceTest
} from '../src/js/projects/record-persistence-device-check.js';

function memoryAdapter() {
  let saved = null;
  let shouldFail = false;
  let initCount = 0;
  let updateCount = 0;
  return {
    failNext() { shouldFail = true; },
    stats() { return { initCount, updateCount }; },
    async initializeProject(snapshot) {
      initCount++;
      if (saved) throw Error('already initialized');
      saved = { snapshot: structuredClone(snapshot), revision: 1 };
      return { revision: 1 };
    },
    async restoreProject(id) {
      assert.equal(id, A_STAGE_TEST_PROJECT_ID);
      return saved ? structuredClone(saved) : null;
    },
    async applyChanges(id, { expectedRevision, puts, deletes, orderByType, project, syncMeta }) {
      assert.equal(id, A_STAGE_TEST_PROJECT_ID);
      assert.equal(expectedRevision, 1);
      assert.equal(saved?.revision, 1);
      if (shouldFail) { shouldFail = false; throw new Error('simulated transaction abort'); }
      assert.equal(puts.length, 3);
      assert.equal(deletes.length, 1);
      assert.equal(deletes[0].id, 'TEST-P001');
      assert.deepEqual(orderByType.finishRecords, ['TEST-F001', 'TEST-F003', 'TEST-F002']);
      const next = structuredClone(saved.snapshot);
      const idFields = { finishRecords: 'finishId', materialRecords: 'materialId', photoRecords: 'photoId' };
      for (const item of puts) {
        const field = idFields[item.type];
        const index = next[item.type].findIndex(record => record[field] === item.record[field]);
        if (index >= 0) next[item.type][index] = structuredClone(item.record);
        else next[item.type].push(structuredClone(item.record));
      }
      for (const item of deletes) next[item.type] = next[item.type].filter(record => record[idFields[item.type]] !== item.id);
      next.finishRecords = orderByType.finishRecords.map(id => next.finishRecords.find(r => r.finishId === id));
      next.project = structuredClone(project);
      next.syncMeta = structuredClone(syncMeta);
      saved = { snapshot: next, revision: 2 };
      updateCount++;
      return { revision: 2 };
    }
  };
}

const adapter = memoryAdapter();
const options = { persistence: adapter, clock: () => 10, online: () => true };
await assert.rejects(verifyAStageDeviceTest(options), /専用/);
adapter.failNext();
await assert.rejects(runAStageDeviceTest(options), /simulated transaction abort/);
assert.equal((await adapter.restoreProject(A_STAGE_TEST_PROJECT_ID)).revision, 1);
const completed = await runAStageDeviceTest(options);
assert.equal(completed.ok, true);
assert.equal(completed.state, 'completed');
assert.equal(completed.revision, 2);
assert.equal(completed.recordCount, 4);
assert.equal(completed.writeCount, 4);
const unchanged = await runAStageDeviceTest(options);
assert.equal(unchanged.state, 'already-completed');
assert.deepEqual(adapter.stats(), { initCount: 1, updateCount: 1 });
const offline = await verifyAStageDeviceTest({ ...options, online: () => false });
assert.equal(offline.state, 'restored');
assert.equal(offline.networkOnline, false);
const freshBrowserContext = await verifyAStageDeviceTest({ persistence: adapter, clock: () => 300, online: () => true });
assert.equal(freshBrowserContext.ok, true);
const original = await adapter.restoreProject(A_STAGE_TEST_PROJECT_ID);
original.snapshot.finishRecords[0].roomName = 'corrupted';
await assert.rejects(verifyAStageDeviceTest({
  persistence: { ...adapter, restoreProject: async () => original },
  clock: () => 10, online: () => true
}), /一致/);
const ui = readFileSync(new URL('../src/js/ui/sync-ui.js', import.meta.url), 'utf8');
for (const id of [
  'runRecordPersistenceDeviceTestButton',
  'verifyRecordPersistenceDeviceTestButton',
  'copyRecordPersistenceDeviceTestButton',
  'recordPersistenceDeviceTestFeedback'
]) assert.ok(ui.includes('id="' + id + '"'), id);
assert.match(ui, /runRecordPersistenceDeviceTest\(true\)/);
assert.match(ui, /navigator\.clipboard\?\.writeText/);
assert.match(ui, /verifyAStageDeviceTest/);
console.log('v0.2.2.7 A-stage device test controls, repeat, failure, reload, offline and data integrity PASS');
