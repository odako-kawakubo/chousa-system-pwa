/**
 * G1 Q-02/Q-06/Q-08: offline queue is the durable commit boundary.
 * Uses mock Store and persistence; never reaches Firebase or OneDrive.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL('../'+path, import.meta.url), 'utf8');

const materialSource = read('src/js/materials/material-list-persistence.js');
const begin = materialSource.indexOf('export async function commitMaterialRecordBatch(');
const stop = materialSource.indexOf('/** 分析結果など非同期', begin);
assert.ok(begin >= 0 && stop > begin);
let records = [{materialId:'R001',materialNo:2,part:'旧部位',usageLocation:'旧室'}];
let fail = false, batches = [], publications = 0;
const project = {projectId:'G1-TEST',environment:'test'};
const materialRecordStore = {
  getAll:()=>records,
  get:id=>records.find(record=>record.materialId===id),
  batch:fn=>{publications++;fn();},
  set:record=>{records=records.filter(r=>r.materialId!==record.materialId).concat(record);},
};
const queueRelatedRecordsForProject = (_project, entries, source) => {
  if (fail) throw Error('quota');
  batches.push({entries,source});
  return {queuedCount:entries.length};
};
const commitMaterialRecordBatch = new Function(
  'getCurrentProject','queueRelatedRecordsForProject','materialRecordStore',
  materialSource.slice(begin,stop).replaceAll('export async function ', 'async function ').replaceAll('export function ', 'function ')+'\nreturn commitMaterialRecordBatch;'
)(()=>project,queueRelatedRecordsForProject,materialRecordStore);

fail=true;
await assert.rejects(commitMaterialRecordBatch([{...records[0],materialNo:1}],'test'),/端末へ保存できませんでした/);
assert.equal(records[0].materialNo,2);
assert.equal(publications,0);
fail=false;
await commitMaterialRecordBatch([{...records[0],materialNo:1}],'material-number-normalize');
assert.equal(records[0].materialNo,1);
assert.equal(batches.at(-1).entries[0].recordId,'R001');
assert.equal(publications,1);
console.log('G1 Q-02 batch failure leaves Store unchanged PASS');

// A delayed durable write must not publish analysis results or start network sync.
const asyncStart = materialSource.indexOf('export async function commitMaterialRecordBatchDurably(');
const asyncEnd = materialSource.indexOf('/** Store更新前', asyncStart);
assert.ok(asyncStart >= 0 && asyncEnd > asyncStart);
const pending = new Set();
let settleQueue, syncStarted = 0;
const asyncBatch = new Function('getCurrentProject','queueRelatedRecordsForProject',
  'materialRecordStore','pendingMaterialEdits','hasPendingMaterialEdits',
  materialSource.slice(asyncStart,asyncEnd).replace(/^export /,'')+'\nreturn commitMaterialRecordBatchDurably;'
)(()=>project, () => new Promise(resolve => { settleQueue = resolve; }), materialRecordStore,
  pending, id => [...pending].some(key => key.startsWith(`${id}|`)));
const beforeAsync = records[0];
const nextAsync = {...beforeAsync, analysisResult:'含有'};
const waiting = asyncBatch([nextAsync], 'analysis-result-import');
assert.equal(records[0], beforeAsync);
assert.equal(pending.size, 1);
await Promise.resolve();
assert.equal(records[0], beforeAsync);
settleQueue({queuedCount:1,startSync:()=>{syncStarted++;}});
await waiting;
assert.equal(records[0].analysisResult, '含有');
assert.equal(syncStarted, 1);
assert.equal(pending.size, 0);

const rejected = new Function('getCurrentProject','queueRelatedRecordsForProject',
  'materialRecordStore','pendingMaterialEdits','hasPendingMaterialEdits',
  materialSource.slice(asyncStart,asyncEnd).replace(/^export /,'')+'\nreturn commitMaterialRecordBatchDurably;'
)(()=>project, () => Promise.reject(Error('quota')), materialRecordStore,
  pending, id => [...pending].some(key => key.startsWith(`${id}|`)));
await assert.rejects(rejected([{...records[0], analysisResult:'不含有'}]), /端末へ保存できませんでした/);
assert.equal(records[0].analysisResult, '含有');
assert.equal(pending.size, 0);
console.log('G1 Q-06 delayed/rejected analysis batch does not publish early PASS');

// Derived material records must be computed from the candidate finish state.
const usageSource=read('src/js/finish-table/material-usage-derived.js');
const ds=usageSource.indexOf('export function deriveMaterialUsageChanges(');
const de=usageSource.indexOf('\nexport async function refreshMaterialUsageDerivedFields(',ds);
assert.ok(ds>=0&&de>ds);
const deriveMaterialUsageChanges=new Function('materialUsageDisplay','touchFieldEditedAt',
 usageSource.slice(ds,de).replace(/^export /,'')+'\nreturn deriveMaterialUsageChanges;'
)((record)=>record.roomName,(meta,fields)=>({...meta,[fields[0]]:123}));
const beforeFinish=[{finishId:'F1',status:'active',materialId:'R001',part:'天井',roomName:'101'}];
const afterFinish=[{...beforeFinish[0],part:'壁',roomName:'102'}];
const material={materialId:'R001',part:'天井',usageLocation:'101',fieldEditedAt:{}};
const derived=deriveMaterialUsageChanges(afterFinish,[material]);
assert.equal(derived.length,1);
assert.equal(derived[0].part,'壁');
assert.equal(derived[0].usageLocation,'102');
assert.equal(material.part,'天井');
console.log('G1 Q-08 derivation prepares changes without mutating Store PASS');

const cellSource=read('src/js/finish-table/finish-table-cell-actions.js');
const cs=cellSource.indexOf('async function writeCellPatch(');
const ce=cellSource.indexOf('\nexport async function commitCellId(',cs);
assert.ok(cs>=0&&ce>cs);
let finish=beforeFinish[0], materialInStore={...material}, failRelated=false;
const deps={
  cellFinishId:()=> 'F1',
  finishRecordStore:{
    get:()=>finish, getAll:()=>[finish],set:value=>{finish=value;}
  },
  materialRecordStore:{
    getAll:()=>[materialInStore],
    batch:fn=>fn(),
    set:value=>{materialInStore=value;}
  },
  PERSISTED_FINISH_EDIT_FIELDS:new Set(['part','materialId','roomName']),
  touchFieldEditedAt:(meta)=>({...meta,part:1}),
  getCurrentProject:()=>project,
  sparseFinishEntry:(_p,next)=>({recordType:'finish',recordId:next.finishId,operation:'set',record:next}),
  deriveMaterialUsageChanges:(all)=>deriveMaterialUsageChanges(all,[materialInStore]),
  queueRelatedRecordsForProject:(_p,entries,source)=>{
    if(failRelated)throw Error('storage-full');
    batches.push({entries,source});
    return {queuedCount:entries.length};
  },
  refreshMaterialUsageDerivedFields:()=>{},
};
const writeCellPatch=new Function(...Object.keys(deps),
 cellSource.slice(cs,ce)+'\nreturn writeCellPatch;')(...Object.values(deps));
failRelated=true;
await assert.rejects(writeCellPatch({},5,1,{part:'壁',roomName:'102'}),/storage-full/);
assert.equal(finish.part,'天井');
assert.equal(materialInStore.part,'天井');
failRelated=false;
await writeCellPatch({},5,1,{part:'壁',roomName:'102'});
assert.equal(finish.part,'壁');
assert.equal(materialInStore.part,'壁');
assert.deepEqual(batches.at(-1).entries.map(e=>e.recordType),['finish','material']);
console.log('G1 Q-08 finish/material share one durable batch PASS');

// Q-06 analysis import must no longer publish per-record before saving.
const analysis=read('src/js/analysis/analysis-import-controller.js');
const as=analysis.indexOf('async function applyMatches()');
const ae=analysis.indexOf('async function handleFile(',as);
assert.ok(as>=0&&ae>as);
const applyBlock=analysis.slice(as,ae);
assert.match(applyBlock,/await commitMaterialRecordBatchDurably\(\[\.\.\.updates\.values\(\)\]/);
assert.doesNotMatch(applyBlock,/persistMaterialForProject/);
assert.doesNotMatch(applyBlock,/materialRecordStore\.set\(/);
console.log('G1 Q-06 analysis import uses batch persistence before Store PASS');
