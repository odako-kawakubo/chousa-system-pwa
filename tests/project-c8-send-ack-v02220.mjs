import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';
import { createC8ProjectSession } from '../src/js/projects/project-c8-session-runtime.js';
import { selectUnsentRetryEntries } from '../src/js/sync/unsent-queue.js';
const clone = v=>JSON.parse(JSON.stringify(v));
const entry=(id,group='')=>({key:'A|material|'+id,projectId:'A',environment:'test',
 recordType:'material',recordId:id,operation:'set',record:{materialId:id,name:id},
 meta:group?{relatedOperationId:group}:{}});
function fixture(entries=[entry('M1')]){
 let state={revision:1,snapshot:{project:{projectId:'A',environment:'test'},
   finishRecords:[],materialRecords:entries.filter(e=>e.recordType==='material').map(e=>e.record),photoRecords:[],syncMeta:{}},
   unsent:clone(entries)};
 let failAck=false;
 const persistence={
   async restore(){return clone(state);},
   async initialize(){throw Error('unexpected initialize');},
   async commit(_id,{expectedRevision,queueAcks=[]}){
     if(state.revision!==expectedRevision)throw Error('revision conflict');
     if(failAck)throw Error('QuotaExceededError');
     for(const ack of queueAcks){
       const existing=state.unsent.find(x=>x.key===ack.key);
       if(JSON.stringify(existing)!==JSON.stringify(ack))throw Error('ACK mismatch');
     }
     state.unsent=state.unsent.filter(x=>!queueAcks.some(a=>a.key===x.key));
     state.revision++;
   },
   async listProjects(){return [];},
   async removeIfSynced(){throw Error('unexpected remove');}
 };
 const durable=createC8DurableProjectStore({persistence});
 return {session:createC8ProjectSession('A',{durable}),durable,
   get state(){return clone(state);},failAck(){failAck=true},
   concurrent(){state.revision++;state.unsent[0]={...state.unsent[0],record:{materialId:'M1',name:'newer'}};}
 };
}
const success=fixture();
await success.session.open();
const completed=await success.session.sendPending(async sent=>{
 assert.equal(sent.length,1);assert.equal(sent[0].recordId,'M1');
 return {remoteCommitted:true,sent:1};
});
assert.equal(completed.completed,true);
assert.equal(success.state.unsent.length,0);
assert.equal(success.state.revision,2);
await success.session.close();

const offline=fixture();
await offline.session.open();
const failure=await offline.session.sendPending(async()=>{throw Error('network-offline');});
assert.equal(failure.remoteCommitted,false);
assert.equal(failure.error.message,'network-offline');
assert.equal(offline.session.isBlocked(),false);
assert.equal(offline.state.unsent.length,1);
assert.equal((await offline.session.sendPending(async()=>({remoteCommitted:true,sent:1}))).sent,1);

const uncertain=fixture();
await uncertain.session.open();
const unconfirmed=await uncertain.session.sendPending(async()=>({remoteCommitted:false,sent:1}));
assert.equal(unconfirmed.remoteCommitted,false);
assert.equal(uncertain.state.unsent.length,1);

const ackFailed=fixture();
await ackFailed.session.open();
ackFailed.failAck();
await assert.rejects(ackFailed.session.sendPending(async()=>({remoteCommitted:true,sent:1})),/QuotaExceededError/);
assert.equal(ackFailed.session.isBlocked(),true);
assert.equal(ackFailed.state.unsent.length,1);
await assert.rejects(ackFailed.session.close(),/閉じられません/);

const concurrency=fixture();
await concurrency.session.open();
await assert.rejects(concurrency.session.sendPending(async()=>{
 concurrency.concurrent();return {remoteCommitted:true,sent:1};
}),/revision/);
assert.equal(concurrency.session.isBlocked(),true);
assert.equal(concurrency.state.unsent.length,1);

const grouped=fixture([entry('M1','group1'),entry('M2','group1'),entry('M3')]);
await grouped.session.open();
const result=await grouped.session.sendPending(async sent=>{
 assert.deepEqual(sent.map(x=>x.recordId),['M1','M2']);
 return {remoteCommitted:true,sent:2};
},{batchSize:1});
assert.equal(result.remaining,1);
assert.equal(grouped.state.unsent[0].recordId,'M3');
assert.deepEqual(selectUnsentRetryEntries([entry('M1','X'),entry('M2','X')],[entry('M1','X')],1)
 .map(x=>x.recordId),['M1','M2']);

// C8 must not send a full legacy project metadata snapshot over an existing
// remote project; only explicitly partial metadata patches are transportable.
const metadata={
  key:'A|project|A',projectId:'A',environment:'test',
  recordType:'project',recordId:'A',operation:'set',
  record:{projectName:'old copy'},meta:{partialProjectMetadata:false}
};
const fullMetadata=fixture([metadata]);
await fullMetadata.session.open();
let unsafeCalls=0;
const refused=await fullMetadata.session.sendPending(async()=>{
  unsafeCalls++;return {remoteCommitted:true,sent:1};
});
assert.equal(refused.remoteCommitted,false);
assert.match(refused.error.message,/Firestore側の照合/);
assert.equal(unsafeCalls,0,'unsafe full project write must never reach network');
assert.equal(fullMetadata.state.unsent.length,1);
assert.equal(fullMetadata.session.isBlocked(),false);

const partialMetadata=fixture([{
  ...metadata,record:{projectName:'changed'},meta:{partialProjectMetadata:true}
}]);
await partialMetadata.session.open();
const safeMetadata=await partialMetadata.session.sendPending(async items=>{
  assert.equal(items[0].meta.partialProjectMetadata,true);
  return {remoteCommitted:true,sent:items.length};
});
assert.equal(safeMetadata.completed,true);
assert.equal(partialMetadata.state.unsent.length,0);

const source=readFileSync(new URL('../src/js/firestore/firestore-repository.js',import.meta.url),'utf8');
const c8Start=source.indexOf('export function sendC8QueueBatch(entries = [])');
const c8End=source.indexOf('async function commitRecordEntries(',c8Start);
assert.ok(c8Start>=0 && c8End>c8Start);
let c8Writes=0;
const sendDirect=new Function('enqueueRepositoryWrite','canUseFirestore','commitRemoteRecordEntries',
  source.slice(c8Start,c8End).replace(/^export /,'')+';return sendC8QueueBatch;')(
  fn=>fn(),()=>true,async()=>{c8Writes++;}
);
await assert.rejects(sendDirect([metadata]),/Firestore照合/);
assert.equal(c8Writes,0);
assert.equal((await sendDirect([{
  ...metadata,record:{projectName:'changed'},meta:{partialProjectMetadata:true}
}])).remoteCommitted,true);
assert.equal(c8Writes,1);

const transport=source.split('export function sendC8QueueBatch')[1]?.split('async function commitRecordEntries')[0]||'';
assert.match(transport,/enqueueRepositoryWrite/);
assert.match(transport,/commitRemoteRecordEntries/);
assert.doesNotMatch(transport,/acknowledgeUnsentEntries|listUnsent|committedEntriesDurabilityGuard|localStorage/);
assert.match(source,/async function commitRecordEntries\(entries = \[\]\) \{[\s\S]*await commitRemoteRecordEntries\(entries\)/);
// Execute the actual sync adapter with an injected network boundary.
// This verifies the production function's project/environment/offline guard
// without contacting Firebase or the legacy localStorage queue.
const adapterSource=readFileSync(new URL('../src/js/sync/project-record-persistence.js',import.meta.url),'utf8');
const adapterStart=adapterSource.indexOf('export async function syncC8QueuedRecordsOnRecovery(');
const adapterEnd=adapterSource.indexOf('\n/**',adapterStart);
assert.ok(adapterStart>=0 && adapterEnd>adapterStart);
let connection=true;
const bridge=new Function('canUseFirestoreForProject','sendC8QueueBatch','BULK_SYNC_BATCH_SIZE',
  adapterSource.slice(adapterStart,adapterEnd).replace(/^export /,'')+
  ';return syncC8QueuedRecordsOnRecovery;')(()=>connection,
  async entries=>({remoteCommitted:true,sent:entries.length}),50);
const connected=fixture();
await connected.session.open();
await assert.rejects(bridge({projectId:'OTHER',environment:'test'},connected.session),/一致しません/);
await assert.rejects(bridge({projectId:'A',environment:'production'},connected.session),/一致しません/);
connection=false;
const offlineBridge=await bridge({projectId:'A',environment:'test'},connected.session);
assert.equal(offlineBridge.reason,'offline');
assert.equal(connected.state.unsent.length,1);
connection=true;
const onlineBridge=await bridge({projectId:'A',environment:'test'},connected.session);
assert.equal(onlineBridge.ok,true);
assert.equal(onlineBridge.completed,true);
assert.equal(connected.state.unsent.length,0);
await connected.session.close();
console.log('C8 remote send + IDB ACK: success, network/uncertain response, quota, concurrent edit, grouped batch PASS');
