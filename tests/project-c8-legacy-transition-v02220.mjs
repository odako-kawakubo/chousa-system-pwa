import assert from 'node:assert/strict';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';
import { createC8LegacyTransition } from '../src/js/projects/project-c8-legacy-transition.js';
import { expectedAtomicCommit } from '../src/js/projects/project-atomic-reconciliation.js';

const clone = value => JSON.parse(JSON.stringify(value));
const SNAPSHOT = 'chousa-local-projects-v0161b';
const QUEUE = 'chousa-firestore-unsent-v0161c';
const snapshot = id => ({
  project:{projectId:id,environment:'test'}, syncMeta:{recordCursors:{finish:8}},
  finishRecords:[{finishId:id+'-F',value:id}],materialRecords:[],photoRecords:[]
});
const queued = id => ({
  key:id+'|finish|'+id+'-F',projectId:id,environment:'test',
  recordType:'finish',recordId:id+'-F',operation:'set',
  record:{finishId:id+'-F',value:'offline'},meta:{}
});
function fixture() {
  let raw = JSON.stringify([snapshot('A'),snapshot('B')]);
  let queueRaw = JSON.stringify([queued('A'),queued('B')]);
  let writes = 0,failRead = false;
  const db = new Map();
  let onInitialize = null, failInitialize = false;
  const storage = {
    getItem(key) {
      if (failRead) throw Error('localStorage read failure');
      if (key === SNAPSHOT) return raw;
      if (key === QUEUE) return queueRaw;
      throw Error('unexpected key');
    },
    setItem(){writes++;throw Error('legacy write forbidden');},
    removeItem(){writes++;throw Error('legacy delete forbidden');}
  };
  const persistence = {
    async restore(id) {return db.has(id) ? clone(db.get(id)) : null;},
    async initialize(value,{unsentEntries=[]}={}) {
      if (failInitialize) {failInitialize=false;throw Error('QuotaExceededError');}
      if (db.has(value.project.projectId)) throw Error('already exists');
      db.set(value.project.projectId,{snapshot:clone(value),unsent:clone(unsentEntries),revision:1});
      if (onInitialize) {const callback=onInitialize;onInitialize=null;callback();}
    },
    async commit(id, options) {
      const before=db.get(id);
      if (!before || before.revision !== options.expectedRevision) throw Error('stale revision');
      db.set(id,{...expectedAtomicCommit(before,options),revision:before.revision+1});
    },
    async listProjects(){return [];},
    async removeIfSynced(){throw Error('remove forbidden');}
  };
  const durable=createC8DurableProjectStore({persistence});
  const transition=createC8LegacyTransition({storage,durable});
  return {
    transition,durable,db,
    get queueRaw(){return queueRaw;},set queueRaw(value){queueRaw=value;},
    get raw(){return raw;},set raw(value){raw=value;},
    get writes(){return writes;},
    failReads(value){failRead=value;},
    failNextInitialize(){failInitialize=true;},
    duringInitialize(callback){onInitialize=callback;}
  };
}
const clean=fixture();
const first=await clean.transition.stageProject('A');
assert.equal(first.status,'staged');
assert.deepEqual((await clean.durable.restore('A')).unsent,[queued('A')]);
assert.equal((await clean.durable.restore('A')).snapshot.syncMeta.recordCursors.finish,8);
assert.equal((await clean.transition.stageProject('B')).status,'staged');
assert.deepEqual((await clean.durable.restore('B')).unsent,[queued('B')]);
assert.equal((await clean.transition.stageProject('A')).status,'staged',
  'repeat/restart may reuse only an identical IDB copy');
assert.equal(clean.writes,0,'old local data is never changed');

clean.queueRaw=JSON.stringify([{...queued('A'),record:{finishId:'A-F',value:'newer'}},queued('B')]);
const caughtUp=await clean.transition.stageProject('A');
assert.equal(caughtUp.status,'staged','an initialized C8 project must catch up to the stable legacy queue');
assert.deepEqual((await clean.durable.restore('A')).unsent,
  [{...queued('A'),record:{finishId:'A-F',value:'newer'}}]);
assert.equal(caughtUp.revision,2,'catch-up commits exactly one new C8 revision');
const interrupted=fixture();
interrupted.duringInitialize(()=>{interrupted.queueRaw=JSON.stringify([queued('B')]);});
assert.equal((await interrupted.transition.stageProject('A')).status,'blocked',
  'a queue ACK during IDB initialization invalidates the staging result');
assert.equal(interrupted.writes,0);
const quota=fixture();
quota.failNextInitialize();
assert.match((await quota.transition.stageProject('A')).reason,/QuotaExceededError/);
assert.equal(await quota.durable.restore('A'),null,'quota failure preserves absent IDB');
assert.equal((await quota.transition.stageProject('A')).status,'staged',
  'legacy data can be retried after quota recovery');

for (const invalid of [
  {raw:'broken'},
  {raw:JSON.stringify([snapshot('A'),snapshot('A')])},
  {queueRaw:'broken'},
  {queueRaw:JSON.stringify([queued('A'),queued('A')])},
  {queueRaw:JSON.stringify([queued('UNKNOWN')])},
  {queueRaw:JSON.stringify([{...queued('A'),environment:'production'}])}
]) {
  const state=fixture();
  Object.assign(state,invalid);
  assert.equal((await state.transition.stageProject('A')).status,'blocked');
  assert.equal(await state.durable.restore('A'),null);
  assert.equal(state.writes,0);
}
const unreadable=fixture();
unreadable.failReads(true);
assert.equal((await unreadable.transition.stageProject('A')).status,'blocked');
assert.equal(unreadable.writes,0);
console.log('C8 legacy staging: snapshot + unsent atomic initialization, restart, quota, conflict, changed source, malformed data, read failure PASS');
