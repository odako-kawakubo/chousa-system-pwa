import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scheduleSnapshotMirrorAudit } from '../src/js/projects/project-snapshot-mirror-audit.js';

const key='chousa-local-projects-v0161b';
const sample=[{project:{projectId:'C2-1'},finishRecords:[{finishId:'F1'}],materialRecords:[],photoRecords:[],syncMeta:{}}];
let token=JSON.stringify(sample);
let reads=0;
const storage={
  getItem(received){assert.equal(received,key);reads++;return token;},
  setItem(){throw Error('read-only audit must not write');},
  removeItem(){throw Error('read-only audit must not delete');}
};
const logs=[];
const log=(name,item)=>logs.push({name,...item});
let resolveInspect;
const mirror={
  inspect(){return new Promise(resolve=>{resolveInspect=resolve;});},
  queue(){throw Error('audit must not enqueue new writes');}
};
const pending=scheduleSnapshotMirrorAudit({storage,mirror,log,source:'initial-firestore-restore'});
await Promise.resolve();
assert.equal(typeof resolveInspect,'function','the live mirror is inspected asynchronously');
assert.equal(reads,1);
resolveInspect({equal:true,projects:1,records:1,mismatches:0});
assert.equal((await pending).status,'matched');
assert.equal(logs.at(-1).status,'matched');

const mismatch=scheduleSnapshotMirrorAudit({storage,mirror:{inspect:async()=>({equal:false,projects:1,records:1,mismatches:1})},log});
assert.equal((await mismatch).status,'mismatched');
assert.equal(logs.at(-1).mismatches,1);

let resolveLate;
const change=scheduleSnapshotMirrorAudit({storage,mirror:{
  inspect(){return new Promise(resolve=>{resolveLate=resolve;});}
},log});
await Promise.resolve();
token=JSON.stringify([{...sample[0],project:{projectId:'C2-1',projectName:'new'}}]);
resolveLate({equal:true,projects:1,records:1,mismatches:0});
assert.equal((await change).status,'stale','a later edit invalidates the successful mirror comparison');
assert.equal(logs.at(-1).status,'stale');

token=JSON.stringify(sample);
assert.equal((await scheduleSnapshotMirrorAudit({storage,mirror:{
  inspect:async()=>{throw Error('IndexedDB unavailable');}
},log})).status,'error');
assert.equal(logs.at(-1).name,'C2_MIRROR_AUDIT_ERROR');
token=null;
assert.equal((await scheduleSnapshotMirrorAudit({storage,mirror,log})).status,'error');
token='not json';
assert.equal((await scheduleSnapshotMirrorAudit({storage,mirror,log})).status,'error');
token=JSON.stringify(sample);

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const store=read('src/js/projects/project-store.js');
const controller=read('src/js/projects/project-controller.js');
const gateway=read('src/js/projects/project-snapshot-async-gateway.js');
const parallel=read('src/js/projects/record-persistence-parallel.js');
const queue=read('src/js/sync/unsent-queue.js');
assert.match(store,/saveProjectSnapshotWithMirrorCheck\(options\)/);
assert.match(store,/scheduleSnapshotMirrorAudit\(/);
assert.match(store,/localStorage\.setItem\(LOCAL_PROJECTS_KEY,/);
assert.match(store,/if \(!result.persisted \|\| options\?\.project\?\.isSample\) return result/);
assert.match(controller,/await saveProjectSnapshotWithVerifiedMirror\(restored\)/);
assert.match(controller,/await saveProjectSnapshotWithVerifiedMirror\(\{/);
assert.doesNotMatch(controller,/saveProjectSnapshotWithStatus/);
assert.match(gateway,/getSharedParallelRecordMirror\(\)/);
assert.doesNotMatch(gateway,/createParallelRecordMirror\(/);
assert.match(parallel,/export function getSharedParallelRecordMirror\(/);
assert.match(queue,/localStorage\.setItem\(STORAGE_KEY,/);
assert.match(read('src/service-worker.js'),/\.\/js\/projects\/project-snapshot-mirror-audit\.js/);
assert.equal(JSON.parse(read('src/version.json')).version,'0.2.2.20');
console.log('C2 actual restore save audit: shared queue, stale rejection, mismatch, failure and legacy ACK independence PASS');
