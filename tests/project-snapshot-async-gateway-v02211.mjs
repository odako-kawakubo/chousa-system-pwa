import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProjectSnapshotAsyncGateway } from '../src/js/projects/project-snapshot-async-gateway.js';
const copy = value => JSON.parse(JSON.stringify(value));
const entry = id => ({
  project: { projectId:id, isSample:false },
  finishRecords:[{finishId:id+'-F',label:'ok'}],
  materialRecords:[{materialId:id+'-M',name:'test'}],
  photoRecords:[],
  syncMeta:{ recordCursors: {finish:1}, hasSyncedOnce:true }
});
const original = [entry('C2-A'), entry('C2-B')];
let sourceToken = 'original-snapshot';
const db = new Map();
let delayResolve = null;
let fail = false;
const events = [];
const persistence = {
  async restoreProject(id) {
    const item = db.get(id);
    return item ? copy(item) : null;
  },
  async removeProject(id,{expectedRevision}) {
    const item=db.get(id);
    if (!item) return {removed:false,recordDeletes:0};
    if (expectedRevision !== item.revision) throw Error('revision conflict');
    db.delete(id);
    events.push('removed:'+id);
    return {removed:true,recordDeletes:2};
  }
};
const mirror = {
  async queue(entries) {
    events.push('write-start');
    if (delayResolve) await new Promise(resolve => { delayResolve = resolve; });
    if (fail) return {status:'不一致・反映失敗',error:'mock IDB error'};
    for (const value of entries) {
      const old=db.get(value.project.projectId);
      db.set(value.project.projectId,{snapshot:copy(value),revision:(old?.revision||0)+1});
    }
    events.push('write-finished');
    return {status:'一致',writes:entries.length};
  },
  async inspect(entries) {
    const equal=entries.every(value=>JSON.stringify(db.get(value.project.projectId)?.snapshot)===JSON.stringify(value));
    return {equal,mismatches:equal?0:1};
  }
};
const gateway = createProjectSnapshotAsyncGateway({persistence,mirror});
const input=copy(original);
let outcome = await gateway.persistVerified(input, {
  expectedSourceToken:sourceToken, readSourceToken:()=>sourceToken
});
assert.deepEqual(outcome,{persisted:true,writes:2,projects:2});
input[0].finishRecords[0].label='caller-mutation';
assert.deepEqual(await gateway.restoreVerified(original), original, 'caller mutation cannot alter committed snapshot');
assert.equal((await gateway.restoreVerified(original)).length,2);
await assert.rejects(gateway.restoreVerified([{...entry('C2-A'),finishRecords:[]}]),/一致/);
await assert.rejects(gateway.restoreVerified([{...entry('C2-A'),project:{projectId:'C2-B'}}]),/一致/);
await assert.rejects(gateway.persistVerified(original,{
  expectedSourceToken:'stale',readSourceToken:()=>sourceToken
}),/保存開始前/);

delayResolve = true;
const waiting = gateway.persistVerified(original,{expectedSourceToken:sourceToken,readSourceToken:()=>sourceToken});
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(events.at(-1),'write-start');
let released = false;
// The write must not report success before the asynchronous completion signal.
waiting.then(()=>{released=true;});
await Promise.resolve();
assert.equal(released,false);
// Pull the resolver out through a dedicated controllable mirror for the next test.
assert.equal(typeof delayResolve,'function');
delayResolve();
await waiting;
delayResolve=null;

fail=true;
await assert.rejects(gateway.persistVerified(original,{
  expectedSourceToken:sourceToken,readSourceToken:()=>sourceToken
}),/mock IDB error/);
fail=false;
sourceToken='changed-before-read';
let calls=0;
await assert.rejects(gateway.persistVerified(original,{
  expectedSourceToken:sourceToken,
  readSourceToken:()=>++calls===1?sourceToken:'newer-token'
}),/保存確認中/);
sourceToken='stable';
assert.throws(() => gateway.removeVerified('C2-A',{expectedRevision:3}),/安全確認/);
await assert.rejects(gateway.removeVerified('C2-A',{
  expectedRevision:3,canRemove:async()=>false
}),/拒否/);
assert.ok(db.has('C2-A'));
await assert.rejects(gateway.removeVerified('C2-A',{
  expectedRevision:99,canRemove:async()=>true
}),/revision/);
assert.ok(db.has('C2-A'));
const revision=db.get('C2-A').revision;
const deleted=await gateway.removeVerified('C2-A',{
  expectedRevision:revision,canRemove:async id=>id==='C2-A'
});
assert.deepEqual(deleted,{removed:true,recordDeletes:2});
assert.equal(await persistence.restoreProject('C2-A'),null);
assert.ok(await persistence.restoreProject('C2-B'));
assert.deepEqual(events.slice(-1),['removed:C2-A']);

assert.throws(()=>createProjectSnapshotAsyncGateway({persistence}),/保存API/);
assert.throws(()=>gateway.persistVerified([],{expectedSourceToken:'a',readSourceToken:()=> 'a'}),/1件以上/);
const source=readFileSync(new URL('../src/js/projects/project-snapshot-async-gateway.js',import.meta.url),'utf8');
assert.doesNotMatch(source,/saveProjectSnapshotWithStatus|acknowledgeUnsentEntries|updateProjectSyncMetaWithStatus/);
assert.match(source,/createRecordPersistence\(\)/);
assert.match(source,/getSharedParallelRecordMirror/);
assert.doesNotMatch(source,/createParallelRecordMirror\(/);
const sw=readFileSync(new URL('../src/service-worker.js',import.meta.url),'utf8');
assert.match(sw,/\.\/js\/projects\/project-snapshot-async-gateway\.js/);
console.log('C2 async gateway: completion awaits verified restoration, stale source rejection, delete guards and isolation PASS');
