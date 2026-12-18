import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  putUnsentBatch, acknowledgeUnsentEntries, listUnsent, getUnsentQueueRevision,
  subscribeUnsentDurableChanges, UnsentStorageError
} from '../src/js/sync/unsent-queue.js';

const SNAPSHOT='chousa-local-projects-v0161b';
const QUEUE='chousa-firestore-unsent-v0161c';
const raw=new Map();
let failQueue=false;
const storage={
  getItem:key=>raw.has(key)?raw.get(key):null,
  setItem(key,value){if(key===QUEUE && failQueue)throw Error('quota exceeded');raw.set(key,value);},
  removeItem:key=>raw.delete(key)
};
globalThis.localStorage=storage;
const events=[];
const detach=subscribeUnsentDurableChanges(ids=>events.push([...ids]));
const entry=(projectId,id)=>({projectId,recordType:'finish',recordId:id,
  environment:'test',operation:'set',record:{finishId:id,value:'a'}});
const rev=getUnsentQueueRevision();
const batch=putUnsentBatch([entry('A','F1'),entry('B','F2')]);
assert.equal(getUnsentQueueRevision(),rev+1);
assert.deepEqual(events.at(-1),['A','B']);
assert.equal(listUnsent().length,2);
const stale={...batch[0],record:{finishId:'F1',value:'stale'}};
assert.equal(acknowledgeUnsentEntries([stale]),0,'outdated ACK cannot remove newer data');
assert.equal(events.length,1,'no durable mutation means no notification');
assert.equal(acknowledgeUnsentEntries([batch[0]]),1);
assert.deepEqual(events.at(-1),['A']);
assert.equal(listUnsent().length,1);
failQueue=true;
assert.throws(()=>putUnsentBatch([entry('A','F3')]),UnsentStorageError);
assert.equal(events.length,2,'failed queue write must never notify');
assert.equal(listUnsent().length,1);
failQueue=false;
detach();

const mirror=[];
let callback=null;
const source=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8')
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'')
  .replace(/^export /gm,'');
const deps={
  localStorage:storage,
  sampleProject:{projectId:'SAMPLE',isSample:true},
  formatSampleProjectName:()=> 'sample',
  syncDiagnosticLog:()=>{},
  scheduleParallelRecordMirror:()=>Promise.resolve({status:'一致',projects:1}),
  getSharedParallelRecordMirror:()=>({}),
  scheduleSnapshotMirrorAudit:()=>Promise.resolve(),
  createC6ShadowBridge:()=>({schedule(snapshot,queue,reason){
    mirror.push({projectId:snapshot.project.projectId,queue:JSON.parse(JSON.stringify(queue)),reason});
    return Promise.resolve({status:'一致'});
  }}),
  subscribeUnsentDurableChanges:fn=>{callback=fn;return ()=>{};}
};
const api=new Function(...Object.keys(deps),source+
  '\nreturn {saveProjectSnapshotWithStatus,getProjectSyncMeta};')(...Object.values(deps));
const p={projectId:'C',environment:'test'};
assert.equal(api.saveProjectSnapshotWithStatus({
  project:p,finishRecords:[{finishId:'F-C'}],materialRecords:[],photoRecords:[],
  syncMeta:{recordCursors:{finish:10}},source:'seed'
}).persisted,true);
const before=mirror.length;
const queued=putUnsentBatch([entry('C','F-C')]);
callback(['C']);
assert.equal(mirror.length,before+1);
assert.equal(mirror.at(-1).queue.length,1,'queue-only mutation must be mirrored');
assert.deepEqual(api.getProjectSyncMeta('C'),{recordCursors:{finish:10}});
assert.equal(acknowledgeUnsentEntries(queued),1);
callback(['C']);
assert.equal(mirror.at(-1).queue.length,0,'ACK queue deletion must also be mirrored');
assert.equal(mirror.at(-1).reason,'unsent-queue-durable');
assert.equal(raw.has(SNAPSHOT),true,'legacy recovery snapshot must remain intact');
assert.equal(listUnsent({projectId:'B'}).length,1,'unrelated project queue unchanged');
console.log('C8 durable queue notifications: commit, ACK, stale ACK, quota rollback, C5 refresh, unrelated project preservation PASS');
