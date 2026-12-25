/**
 * G2 Q-10/Q-23: focused derived material recalculation and sparse restore.
 * Pure record fixtures only. No Firestore, OneDrive or browser storage.
 */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { createDefaultFinishRecords } from '../src/js/default/default-finish-data.js';
import {
  shouldKeepSparseFinishRecord,
  createFinishSparseContext,
  getRequiredStructureRecordIds,
  sparseFinishRecordsFromFull,
  restoreFinishRecordsFromSparse
} from '../src/js/sync/finish-sparse-structure.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

// The independent per-record predicate was the previous full-scan call pattern.
// It remains available for one-off edits, while snapshot conversion shares one index.
const whole=[
  ...createDefaultFinishRecords(),
  ...createDefaultFinishRecords('B')
].map((record,index)=>{
  if (record.areaCode==='I' && record.roomPosition==='101'
      && Number(record.position)===602) {
    return {...record,roomName:record.buildingId==='B'?'別棟機械室':'第一棟会議室',roomNo:'101号',
      roomNote:'復元用の備考'};
  }
  if (index%43===0) return {...record,materialId:'R'+String(index+1).padStart(3,'0')};
  return record;
});
const beginSlow=performance.now();
const perRecord=whole.filter(record=>record.status==='active')
  .filter(record=>shouldKeepSparseFinishRecord(record,whole))
  .map(record=>({...record}));
const slowMs=performance.now()-beginSlow;
const beginFast=performance.now();
const batched=sparseFinishRecordsFromFull(whole);
const fastMs=performance.now()-beginFast;
assert.deepEqual(batched,perRecord,'Q-23 indexed sparse selection must match per-record selection exactly');
const index=createFinishSparseContext(whole);
assert.deepEqual(index.requiredIds,getRequiredStructureRecordIds(whole));
assert.ok(batched.length>0);
console.log('G2 Q-23 sparse output identical: '+whole.length+' full Records, '+batched.length+' sparse Records; repeated '+slowMs.toFixed(2)+'ms, indexed '+fastMs.toFixed(2)+'ms PASS');

const restored=restoreFinishRecordsFromSparse(batched,['B']);
for(const [buildingId,name] of [['','第一棟会議室'],['B','別棟機械室']]){
  const room=restored.filter(record=>(record.buildingId||'')===buildingId
    && record.areaCode==='I' && record.roomPosition==='101');
  assert.ok(room.length>=12,'default room must be reconstructed');
  assert.ok(room.every(record=>record.roomName===name&&record.roomNo==='101号'
    && record.roomNote==='復元用の備考'),
    '602 carrier must populate all cells in only its building');
}
const unchanged=restored.filter(record=>record.areaCode==='I'&&record.roomPosition==='102');
assert.ok(unchanged.every(record=>record.roomName!== '別棟機械室'&&record.roomName!=='第一棟会議室'));
console.log('G2 Q-23 sparse restore 602 carrier and two-building isolation PASS');

// Expanded rows must be reconstructed from 603, and 603 must not replace 602 room labels.
const extra={
  finishId:'I-101-603',areaCode:'I',roomPosition:'101',buildingId:'',floor:1,
  position:603,status:'active',roomNo:'obsolete',roomName:'obsolete',
  roomNote:'obsolete',part:'',materialId:''
};
const extraRestore=restoreFinishRecordsFromSparse([...batched,extra],['B']);
assert.ok(extraRestore.some(record=>record.finishId==='I-101-103'));
assert.equal(extraRestore.find(record=>record.finishId==='I-101-603')?.roomName,'第一棟会議室');
console.log('G2 Q-23 extra row and 602 authority preserved PASS');

// Exercise the actual derived calculation with a counting location renderer.
// A normal cell update must read location display only for the affected material IDs.
const usageSource=read('src/js/finish-table/material-usage-derived.js');
const ds=usageSource.indexOf('export function deriveMaterialUsageChanges(');
const de=usageSource.indexOf('\nexport async function refreshMaterialUsageDerivedFields(',ds);
assert.ok(ds>=0 && de>ds);
let displayCalls=0;
const derive=new Function('materialUsageDisplay','touchFieldEditedAt',
 usageSource.slice(ds,de).replace(/^export /,'')+'\nreturn deriveMaterialUsageChanges;'
)(
  record=>{displayCalls++;return record.roomName;},
  (meta,fields)=>({...meta,...Object.fromEntries(fields.map(field=>[field,123]))})
);
const materials=Array.from({length:100},(_,i)=>({
  materialId:'R'+String(i+1).padStart(3,'0'),part:'',usageLocation:'',fieldEditedAt:{}
}));
const finishes=Array.from({length:1000},(_,i)=>({
  finishId:'F-'+i,materialId:materials[i%100].materialId,
  status:'active',part:'壁',roomName:'部屋'+Math.floor(i/100)
}));
const fullDerived=derive(finishes,materials,{touch:false});
const allCalls=displayCalls;
displayCalls=0;
const selectedIds=new Set(['R001','R002']);
const targeted=derive(finishes,materials,{touch:false,materialIds:selectedIds});
assert.deepEqual(targeted,fullDerived.filter(record=>selectedIds.has(record.materialId)));
assert.equal(allCalls,1000);
assert.equal(displayCalls,20);
console.log('G2 Q-10 same derived results with only '+displayCalls+'/'+allCalls+' room display calculations PASS');

// Verify the real cell editor passes both old and newly selected IDs to the calculator.
const cellSource=read('src/js/finish-table/finish-table-cell-actions.js');
const cellStart=cellSource.indexOf('async function writeCellPatch(');
const cellEnd=cellSource.indexOf('\nexport async function commitCellId(',cellStart);
assert.ok(cellStart>=0&&cellEnd>cellStart);
let cell={
  finishId:'F-01',materialId:'R001',part:'天井',status:'active',fieldEditedAt:{}
};
let captured=null;
const mock={
  cellFinishId:()=> 'F-01',
  finishRecordStore:{get:()=>cell,getAll:()=>[cell],set:next=>{cell=next;}},
  materialRecordStore:{getAll:()=>materials,batch:fn=>fn(),set:()=>{}},
  PERSISTED_FINISH_EDIT_FIELDS:new Set(['part','materialId','roomName']),
  touchFieldEditedAt:(meta)=>({...meta,materialId:1}),
  getCurrentProject:()=>({projectId:'G2-MOCK',environment:'test'}),
  sparseFinishEntry:()=>({recordType:'finish',recordId:'F-01',operation:'set',record:cell}),
  deriveMaterialUsageChanges:(_all,_materials,options)=>{captured=options.materialIds;return [];},
  queueRelatedRecordsForProject:(_project,entries)=>({queuedCount:entries.length}),
  refreshMaterialUsageDerivedFields:()=>{}
};
const writeCellPatch=new Function(...Object.keys(mock),
  cellSource.slice(cellStart,cellEnd)+'\nreturn writeCellPatch;')(...Object.values(mock));
await writeCellPatch({},1,1,{materialId:'R002'});
assert.deepEqual([...captured].sort(),['R001','R002']);
await writeCellPatch({},1,1,{roomName:'会議室'});
assert.equal(captured,null,'room label edit remains full-scope for safety');
console.log('G2 Q-10 cell edit scopes prior/new material, room label retains fallback PASS');
