/**
 * Q-22 revised: single material-registration owner per project.
 * Three-person field workflow: one operator owns finish/material registration;
 * photographers and drawing operators consume the existing immutable R IDs.
 * No Firestore/OneDrive or browser storage is accessed in this test.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  nextMaterialId, createMaterialRecord, normalizeMaterialName,
  splitBaseNameAndSuffix, nextMaterialSuffix
} from '../src/js/records/material-record.js';
import { touchFieldEditedAt } from '../src/js/sync/field-edit-meta.js';
import { createPhotoRecord } from '../src/js/records/photo-record.js';
import { serializeMaterialRecord } from '../src/js/firestore/record-serializer.js';

const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

assert.equal(nextMaterialId([]),'R001');
assert.equal(nextMaterialId(['R001','R002','R003']),'R004');
assert.equal(nextMaterialId(['R001','R009','R004']),'R010');
assert.equal(nextMaterialId(['R001','R002','R002']),'R003');
assert.equal(nextMaterialId(['R099']),'R100');
console.log('Q-22 R-series allocation from entire project record history PASS');

const source=read('src/js/finish-table/finish-table-cell-actions.js');
const start=source.indexOf('export async function registerMaterialForCell(');
assert.ok(start>=0);
const body=source.slice(start).replace(/^export /,'');
const project={projectId:'Q22-OPERATIONS-SAMPLE',isSample:false,environment:'test'};
const base=[createMaterialRecord({
  materialId:'R015',inputId:15,materialNo:1,name:'既存塗材A',status:'active'
})];
const materialMap=new Map(base.map(r=>[r.materialId,r]));
const finishMap=new Map([
  ['F-01',{finishId:'F-01',materialId:'',inputId:'',materialName:'',part:'',status:'active'}],
  ['F-02',{finishId:'F-02',materialId:'',inputId:'',materialName:'',part:'',status:'active'}],
  ['F-03',{finishId:'F-03',materialId:'',inputId:'',materialName:'',part:'',status:'active'}]
]);
let target='F-01',failQueue=false;
const queues=[];
const materialStore={
  getAll:()=>[...materialMap.values()],
  get:id=>materialMap.get(id),
  findByName:name=>[...materialMap.values()].find(r=>r.status==='active'&&r.name===name),
  set:r=>materialMap.set(r.materialId,r),
  exportSnapshot:()=>[...materialMap.values()].map(r=>({...r})),
  replaceAll:rs=>{materialMap.clear();rs.forEach(r=>materialMap.set(r.materialId,r));}
};
const finishStore={
  exportSnapshot:()=>[...finishMap.values()].map(r=>({...r})),
  get:id=>finishMap.get(id),
  replaceAll:rs=>{finishMap.clear();rs.forEach(r=>finishMap.set(r.finishId,r));}
};
const deps={
  findRepresentativeByRoomKey:()=>({finishId:target}),
  normalizeCandidateMaterialInput:normalizeMaterialName,
  getCurrentProject:()=>project,
  finishRecordStore:finishStore,materialRecordStore:materialStore,
  splitBaseNameAndSuffix,nextMaterialSuffix,nextMaterialId,
  nextInputIdForMaterials:()=>Math.max(0,...materialStore.getAll().map(r=>Number(r.inputId)||0))+1,
  nextMaterialNoForMaterials:()=>{
    const used=new Set(materialStore.getAll().filter(r=>r.status==='active').map(r=>r.materialNo));
    let n=1;while(used.has(n))n++;return n;
  },
  createMaterialRecord,touchFieldEditedAt,
  cellFinishId:()=>target,
  writeCellPatch:(_anchor,_part,_row,patch)=>{
    finishMap.set(target,{...finishMap.get(target),...patch});
  },
  applySingleRecordSamplingAutofill:()=>[],
  getMaterialUsageRoomOptions:()=>[],
  sparseFinishEntry:(_p,cell)=>({
    recordType:'finish',recordId:cell.finishId,operation:'set',record:cell
  }),
  queueRelatedRecordsForProject:(_project,entries,source)=>{
    if(failQueue)throw Error('mock-storage-full');
    queues.push({entries,source});
    return {queuedCount:entries.length};
  }
};
const register=new Function(...Object.keys(deps),body+'\nreturn registerMaterialForCell;')(...Object.values(deps));
const ownerMutate=fn=>fn();

target='F-01';
const first=await register('I-101',1,1,'配管保温材',ownerMutate);
assert.equal(first.materialId,'R016');
assert.equal(first.inputId,16);
assert.equal(finishMap.get('F-01').materialId,'R016');
assert.deepEqual(queues.at(-1).entries.map(e=>e.recordType),['material','finish']);
assert.equal(queues.at(-1).entries[0].recordId,'R016');

// 写真担当は登録済みR番号を参照して撮影するだけ。R採番はしない。
const taken=createPhotoRecord({photoType:'sampling',materialId:first.materialId,photoId:'PHOTO-01'});
assert.equal(taken.materialId,first.materialId);
assert.equal(materialMap.size,2,'photo capture must not issue another material ID');

target='F-02';
const second=await register('I-102',1,1,'天井ボード',ownerMutate);
assert.equal(second.materialId,'R017');
assert.equal(finishMap.get('F-02').materialId,'R017');
assert.equal(taken.materialId,'R016','photo reference remains stable');

// 既存建材へ2つ目の部屋を紐付けても新規採番しない。
target='F-03';
const reused=await register('I-103',1,1,'配管保温材A',ownerMutate);
assert.equal(reused.materialId,first.materialId);
assert.equal(materialMap.size,3);
assert.equal(queues.at(-1).entries.some(e=>e.recordType==='material'),false);
assert.equal(finishMap.get('F-03').materialId,'R016');
console.log('Q-22 one owner registers R016/R017, photo and other rooms reuse R IDs PASS');

// 削除済みのR番号も履歴に含め、再登録時に再利用しない。
materialStore.set({...materialStore.get('R017'),status:'deleted'});
assert.equal(nextMaterialId(materialStore.getAll().map(r=>r.materialId)),'R018');
const snapshot=materialStore.exportSnapshot();
assert.equal(nextMaterialId(snapshot.map(r=>r.materialId)),'R018','offline restart preserves highest R ID');
const saved=serializeMaterialRecord(first,{updatedAt:'mock'});
assert.equal(saved.materialId,'R016');
assert.equal(saved.sortOrder,first.materialNo);
console.log('Q-22 deleted ID not reused, offline snapshot and serializer preserve R format PASS');

// 端末の未送信保存が失敗した場合は仕上表と建材を両方ロールバック。
const beforeMaterial=materialStore.exportSnapshot(),beforeFinish=finishStore.exportSnapshot();
target='F-02';
failQueue=true;
await assert.rejects(register('I-102',2,1,'耐火パネル',ownerMutate),/mock-storage-full/);
failQueue=false;
assert.deepEqual(materialStore.exportSnapshot(),beforeMaterial);
assert.deepEqual(finishStore.exportSnapshot(),beforeFinish);
console.log('Q-22 registration queue failure rolls back both linked Record stores PASS');

// 運用前提: 同一案件の建材登録は1端末が担当し、写真/図面は採番せず参照する。
const operations=read('src/js/materials/material-operations.js');
const persistence=read('src/js/sync/project-record-persistence.js');
const apply=read('src/js/projects/project-record-apply.js');
assert.match(source,/materialId: nextMaterialId\(materialRecordStore\.getAll\(\)\.map\(/);
assert.match(operations,/const materialId = nextMaterialId\(materialRecordStore\.getAll\(\)\.map\(/);
assert.doesNotMatch(source,/createUniqueMaterialId/);
assert.doesNotMatch(operations,/createUniqueMaterialId/);
assert.doesNotMatch(persistence,/reconcileMaterialNumbers/);
assert.doesNotMatch(apply,/identityCorrections/);
assert.doesNotMatch(read('src/service-worker.js'),/material-identity\.js/);
assert.equal(JSON.parse(read('src/version.json')).version, '0.2.2.20');
console.log('Q-22 operating-rule R-series only; obsolete UUID/number-reconcile paths absent PASS');
