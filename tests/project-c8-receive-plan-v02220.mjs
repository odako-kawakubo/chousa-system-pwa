import assert from 'node:assert/strict';
import { planC8ReceivedRecords, planC8ReceivedMetadata } from '../src/js/projects/project-c8-receive-plan.js';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';
import { createC8ProjectSession } from '../src/js/projects/project-c8-session-runtime.js';
import { restoreFinishRecordsFromSparse } from '../src/js/sync/finish-sparse-structure.js';

const clone=v=>JSON.parse(JSON.stringify(v));
const snap={project:{projectId:'A',environment:'test'},
  materialRecords:[{materialId:'M1',name:'local',part:'wall',fieldEditedAt:{name:9,part:1}}],
  photoRecords:[{photoId:'P1',fileName:'before.jpg',originalItemId:'safe'}],
  finishRecords:[{finishId:'F1',part:'wall'}],
  syncMeta:{recordCursors:{material:3,photo:2}}};
const q=[{projectId:'A',recordType:'material',recordId:'M1',operation:'set',
  key:'A|material|M1',environment:'test',record:clone(snap.materialRecords[0])}];
const incoming=[
 {recordType:'material',id:'M1',changeType:'modified',
  record:{materialId:'M1',name:'remote',part:'ceiling',fieldEditedAt:{name:5,part:12}}},
 {recordType:'photo',id:'P1',changeType:'removed'},
 {recordType:'photo',id:'P2',changeType:'added',
  record:{photoId:'P2',fileName:'after.jpg',deleted:false}}
];
const plan=planC8ReceivedRecords(snap,q,incoming,meta=>({
 ...meta,recordCursors:{...meta.recordCursors,material:12,photo:13}
}));
assert.equal(plan.snapshot.materialRecords[0].name,'local','newer offline field wins');
assert.equal(plan.snapshot.materialRecords[0].part,'ceiling','newer remote field wins');
assert.equal(plan.snapshot.photoRecords.length,2,'photo query removed is not deletion');
assert.equal(plan.queuePuts.length,1,'merged unsent is requeued');
assert.equal(plan.queuePuts[0].record.part,'ceiling');
assert.equal(plan.snapshot.syncMeta.recordCursors.material,12);
assert.equal(snap.materialRecords[0].part,'wall','input snapshot untouched');
assert.deepEqual(q[0].record,snap.materialRecords[0],'pending input untouched');
// Finish Record is represented by sparse cloud entries. The full table
// (including room 602 carrier and added 603 row marker) must be reconstructed.
const finishCarrier={finishId:'I-101-602',areaCode:'I',roomPosition:'101',
  floor:1,position:602,roomNo:'1-1',roomName:'既存',roomNote:'',part:'',
  status:'active',fieldEditedAt:{roomName:5}};
const extraRow={finishId:'I-101-603',areaCode:'I',roomPosition:'101',
  floor:1,position:603,roomNo:'1-1',roomName:'',roomNote:'',part:'',
  status:'active',fieldEditedAt:{}};
const fullFinish=restoreFinishRecordsFromSparse([finishCarrier,extraRow]);
const finishSnapshot={...clone(snap),finishRecords:fullFinish};
const incomingCarrier={...finishCarrier,roomName:'更新',fieldEditedAt:{roomName:12}};
const finishApplied=planC8ReceivedRecords(finishSnapshot,[],[
  {recordType:'finish',id:'I-101-602',changeType:'modified',record:incomingCarrier}
],meta=>({...meta,finishChangeCursor:{changeId:'next',updatedAt:12}}));
assert.ok(finishApplied.snapshot.finishRecords.some(row=>row.finishId==='I-101-603'),
  'extra row structure survives sparse rebuild');
assert.equal(finishApplied.snapshot.finishRecords.find(row=>row.finishId==='I-101-101').roomName,'更新',
  '602 room name propagates to all cells');
assert.equal(finishApplied.snapshot.syncMeta.finishChangeCursor.changeId,'next');
assert.equal(finishApplied.queuePuts.length,0);

const pendingFinish={projectId:'A',environment:'test',recordType:'finish',
  recordId:'I-101-602',key:'A|finish|I-101-602',operation:'set',
  record:{...finishCarrier,roomName:'オフライン',fieldEditedAt:{roomName:20}}};
const pendingFinishSnapshot={...clone(finishSnapshot),
  finishRecords:finishSnapshot.finishRecords.map(row=>row.finishId==='I-101-602'
    ? {...row,roomName:'オフライン',fieldEditedAt:{roomName:20}}:row)};
const protectedFinish=planC8ReceivedRecords(pendingFinishSnapshot,[pendingFinish],[
  {recordType:'finish',id:'I-101-602',changeType:'modified',record:incomingCarrier},
  {recordType:'finish',id:'I-101-602',changeType:'removed'}
]);
assert.equal(protectedFinish.snapshot.finishRecords.find(row=>row.finishId==='I-101-101').roomName,
  'オフライン','local unsent wins remote and removed cannot erase it');
assert.equal(protectedFinish.skipped,1);

const finishRemoved=planC8ReceivedRecords(finishSnapshot,[],[
  {recordType:'finish',id:'I-101-602',changeType:'removed'}
]);
assert.equal(finishRemoved.snapshot.finishRecords.find(row=>row.finishId==='I-101-101').roomName,
  '','deleting sparse room-carrier record restores default room name');
assert.ok(finishRemoved.snapshot.finishRecords.some(row=>row.finishId==='I-101-603'));
assert.throws(()=>planC8ReceivedRecords(snap,q,[{recordType:'unknown',id:'F1',changeType:'removed'}]),/未対応/);
assert.throws(()=>planC8ReceivedRecords(snap,q,[{recordType:'photo',id:'P1',changeType:'modified',record:{photoId:'WRONG'}}]),/一致しません/);
assert.throws(()=>planC8ReceivedRecords(snap,q,[],()=>Promise.resolve({})),/同期的/);

const memory=new Map([['A',{revision:1,snapshot:clone(snap),unsent:clone(q)}]]);
let fail=false;
const persistence={
 async restore(id){return memory.has(id)?clone(memory.get(id)):null;},
 async initialize(){throw Error('not used');},
 async commit(){throw Error('not used');},
 async listProjects(){return [];},
 async removeIfSynced(){throw Error('not used');}
};
const durable=createC8DurableProjectStore({persistence});
durable.replace=async({snapshot,queuePuts,expectedRevision})=>{
 if(fail)throw Error('QuotaExceededError');
 const before=memory.get('A');
 assert.equal(before.revision,expectedRevision);
 const combined=new Map(before.unsent.map(x=>[x.key,x]));
 for(const put of queuePuts)combined.set(put.key,put);
 const after={snapshot:clone(snapshot),unsent:clone([...combined.values()]),revision:expectedRevision+1};
 memory.set('A',after);
 return {changed:true,...clone(after)};
};
const session=createC8ProjectSession('A',{durable});
await session.open();
const result=await session.receive(1,incoming,meta=>({
 ...meta,recordCursors:{...meta.recordCursors,material:12,photo:13}
}));
assert.equal(result.applied,2);
assert.equal(result.skipped,1);
assert.equal(result.state.snapshot.syncMeta.recordCursors.material,12);
assert.equal(result.state.unsent[0].record.part,'ceiling');
await session.close();
const retry=createC8ProjectSession('A',{durable});
await retry.open();
assert.equal(retry.state().snapshot.materialRecords[0].part,'ceiling');
const saved=clone(memory.get('A'));
fail=true;
await assert.rejects(()=>retry.receive(2,[{
 recordType:'material',id:'M1',changeType:'modified',
 record:{materialId:'M1',name:'incoming',part:'roof',fieldEditedAt:{name:15,part:15}}
}]),/QuotaExceeded/);
assert.deepEqual(memory.get('A'),saved,'capacity failure cannot advance cursor or data');
assert.equal(retry.isBlocked(),true);
await assert.rejects(()=>retry.close(),/閉じられません/);
console.log('C8 receive planner: finish sparse structure and room carrier, material/photo merge, pending protection, cursor, rollback PASS');

// Remote project metadata + local offline edits + new building: a single
// pure snapshot plan, without modifying the underlying pending queue.
const localProject={
  projectId:'A',environment:'test',projectName:'offline-title',
  buildings:{B:{name:'local-B'}},boardSettings:{label:'local'}
};
const metadataBaseline={...clone(snap),project:{
  projectId:'A',environment:'test',projectName:'before',
  buildings:{A:{name:'main'}},boardSettings:{label:'before',fontSize:12}
}};
const pendingMetadata={key:'A|project|A',projectId:'A',environment:'test',
  recordType:'project',recordId:'A',operation:'set',
  record:{projectName:localProject.projectName,buildings:localProject.buildings,
    boardSettings:localProject.boardSettings},
  meta:{partialProjectMetadata:true}};
const remoteMetadata={projectId:'A',environment:'test',projectName:'cloud-title',
  buildings:{C:{name:'remote-C'}},boardSettings:{label:'remote',fontSize:18}};
const plannedMetadata=planC8ReceivedMetadata(metadataBaseline,[pendingMetadata],remoteMetadata);
assert.equal(plannedMetadata.snapshot.project.projectName,'offline-title');
assert.equal(plannedMetadata.snapshot.project.boardSettings.label,'local');
assert.equal(plannedMetadata.snapshot.project.boardSettings.fontSize,18);
assert.deepEqual(Object.keys(plannedMetadata.snapshot.project.buildings),['A','C','B']);
assert.deepEqual(plannedMetadata.addedBuildings,['C','B']);
assert.ok(plannedMetadata.snapshot.finishRecords.some(row=>row.buildingId==='B'));
assert.ok(plannedMetadata.snapshot.finishRecords.some(row=>row.buildingId==='C'));
assert.equal(metadataBaseline.project.projectName,'before');
assert.equal(pendingMetadata.record.projectName,'offline-title');
assert.throws(()=>planC8ReceivedMetadata(metadataBaseline,[],{projectId:'WRONG'}),/一致しません/);
assert.throws(()=>planC8ReceivedMetadata(metadataBaseline,[],{environment:'production'}),/一致しません/);
