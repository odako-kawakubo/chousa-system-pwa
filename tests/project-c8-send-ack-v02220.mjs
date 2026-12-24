import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';
import { createC8ProjectSession } from '../src/js/projects/project-c8-session-runtime.js';
import { selectUnsentRetryEntries } from '../src/js/sync/unsent-queue.js';
import { expectedAtomicCommit } from '../src/js/projects/project-atomic-reconciliation.js';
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
   async commit(_id,options){
     if(state.revision!==options.expectedRevision)throw Error('revision conflict');
     if(failAck)throw Error('QuotaExceededError');
     const next=expectedAtomicCommit(state,options);
     state={revision:state.revision+1,snapshot:next.snapshot,unsent:next.unsent};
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

// C8 edit bridge: UI can prepare three Record kinds, then publish only after
// the complete durable Snapshot + grouped queue transaction succeeds.
const sharedEdit=fixture();
await sharedEdit.session.open();
const preparedFinish={finishId:'I-101-101',part:'wall',materialId:'M1'};
const preparedMaterial={materialId:'M1',name:'edited'};
const preparedPhoto={photoId:'P1',fileName:'after.jpg'};
const edited=await sharedEdit.session.editRecords(1,[
 {recordType:'finish',recordId:'I-101-101',operation:'set',record:preparedFinish},
 {recordType:'material',recordId:'M1',operation:'set',record:preparedMaterial},
 {recordType:'photo',recordId:'P1',operation:'set',record:preparedPhoto}
]);
assert.equal(edited.snapshot.finishRecords[0].finishId,'I-101-101');
assert.equal(edited.snapshot.materialRecords[0].name,'edited');
assert.equal(edited.snapshot.photoRecords[0].fileName,'after.jpg');
assert.equal(edited.unsent.length,3);
const editGroup=edited.unsent.find(e=>e.recordId==='I-101-101').meta.relatedOperationId;
assert.ok(editGroup);
assert.equal(edited.unsent.filter(e=>e.meta?.relatedOperationId===editGroup).length,3);
assert.equal(sharedEdit.state.revision,2);
await sharedEdit.session.close();
const sharedRestart=createC8ProjectSession('A',{durable:sharedEdit.durable});
await sharedRestart.open();
assert.equal(sharedRestart.state().snapshot.photoRecords[0].fileName,'after.jpg');
const sentShared=await sharedRestart.sendPending(async items=>{
 assert.deepEqual(items.map(item=>item.recordType).sort(),['finish','material','photo']);
 return {remoteCommitted:true,sent:items.length};
},{batchSize:1});
assert.equal(sentShared.completed,true,'the related edit is never divided by batchSize');
assert.equal(sharedRestart.state().unsent.length,0);
await sharedRestart.close();

const mismatchedGroup=fixture();
await mismatchedGroup.session.open();
await assert.rejects(mismatchedGroup.session.editRecords(1,[
 {recordType:'material',recordId:'M1',operation:'set',record:{materialId:'M1'},meta:{relatedOperationId:'one'}},
 {recordType:'photo',recordId:'P1',operation:'set',record:{photoId:'P1'},meta:{relatedOperationId:'two'}}
]),/Operation ID/);
assert.equal(mismatchedGroup.state.revision,1);

const oversizedGroup=fixture();
await oversizedGroup.session.open();
await assert.rejects(oversizedGroup.session.editRecords(1,
 Array.from({length:226},(_,i)=>({recordType:'finish',recordId:'F'+i,
  operation:'set',record:{finishId:'F'+i,roomName:'edited'}}))
),/Firestore上限/);
assert.equal(oversizedGroup.state.revision,1);
assert.equal(oversizedGroup.state.unsent.length,1);

const finishReset=fixture();
await finishReset.session.open();
await finishReset.session.editRecords(1,[{recordType:'finish',recordId:'I-101-602',
 operation:'set',record:{finishId:'I-101-602',roomName:'temporary'}}]);
const resetResult=await finishReset.session.editRecords(2,[{recordType:'finish',
 recordId:'I-101-602',operation:'delete',
 record:{finishId:'I-101-602',roomName:''}}]);
assert.ok(resetResult.snapshot.finishRecords.some(e=>e.finishId==='I-101-602'),
  'full local finish cell remains when its sparse cloud record is deleted');
assert.equal(resetResult.unsent.find(e=>e.recordId==='I-101-602').operation,'delete');

const invalidEdit=fixture();
await invalidEdit.session.open();
await assert.rejects(invalidEdit.session.editRecords(1,[
 {recordType:'material',recordId:'M1',operation:'set',record:{materialId:'M1'}},
 {recordType:'material',recordId:'M1',operation:'set',record:{materialId:'M1'}}
]),/重複/);
assert.equal(invalidEdit.state.revision,1);
assert.equal(invalidEdit.session.isBlocked(),true);

const source=readFileSync(new URL('../src/js/firestore/firestore-repository.js',import.meta.url),'utf8');
const c8Start=source.indexOf('export function sendC8QueueBatch(entries = [])');
const c8End=source.indexOf('async function commitRecordEntries(',c8Start);
assert.ok(c8Start>=0 && c8End>c8Start);
let c8Writes=0;
const sendDirect=new Function('enqueueRepositoryWrite','canUseFirestore','commitRemoteRecordEntries',
  source.slice(c8Start,c8End).replace(/^export /,'')+';return sendC8QueueBatch;')(
  fn=>fn(),()=>true,async()=>{c8Writes++;}
);
assert.throws(()=>sendDirect([metadata]),/Firestore照合/);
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
