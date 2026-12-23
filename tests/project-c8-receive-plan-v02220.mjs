import assert from 'node:assert/strict';
import { planC8ReceivedRecords } from '../src/js/projects/project-c8-receive-plan.js';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';
import { createC8ProjectSession } from '../src/js/projects/project-c8-session-runtime.js';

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
assert.throws(()=>planC8ReceivedRecords(snap,q,[{recordType:'finish',id:'F1',changeType:'removed'}]),/未対応/);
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
console.log('C8 receive planner: material/photo field merge, pending preservation, cursor atomicity, unsupported finish guard, rollback PASS');
