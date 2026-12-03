/**
 * Q-22 同一案件への2端末オフライン建材登録・同期・復元の安全性。
 * Firestore通信と業務データは一切使用しない。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createUniqueMaterialId, legacyMaterialInputId, reconcileMaterialNumbers
} from '../src/js/records/material-identity.js';
import { createMaterialRecord, colorForInputId, normalizeMaterialName, splitBaseNameAndSuffix, nextMaterialSuffix } from '../src/js/records/material-record.js';
import { serializeMaterialRecord } from '../src/js/firestore/record-serializer.js';
import { mergeRecordByFieldEditedAt } from '../src/js/sync/record-field-merge.js';
import { touchFieldEditedAt } from '../src/js/sync/field-edit-meta.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const records=new Set();
for(let i=0;i<100;i++){
  const id=createUniqueMaterialId();
  assert.match(id,/^M-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
  assert.equal(legacyMaterialInputId(id),0);
  records.add(id);
}
assert.equal(records.size,100);
assert.equal(legacyMaterialInputId('R001'),1);
assert.equal(legacyMaterialInputId('R123'),123);
console.log('Q-22 100 offline cryptographically unique material IDs PASS');

const create=(materialId,inputId,materialNo,name,status='active')=>
  createMaterialRecord({materialId,inputId,materialNo,name,status});
const legacy=create('R001',1,1,'既存建材A');
const a=create(createUniqueMaterialId(),2,2,'断熱材A');
const b=create(createUniqueMaterialId(),2,2,'断熱材A');
// 2端末が同じ古いSnapshotからオフライン登録しても、内部IDが異なる。
assert.notEqual(a.materialId,b.materialId);
const simulatedServer=new Map([
  [legacy.materialId,serializeMaterialRecord(legacy,{updatedAt:'server'})],
  [a.materialId,serializeMaterialRecord(a,{updatedAt:'server'})],
  [b.materialId,serializeMaterialRecord(b,{updatedAt:'server'})]
]);
assert.equal(simulatedServer.size,3);
assert.equal(simulatedServer.get(a.materialId).inputId,2);
assert.equal(simulatedServer.get(b.materialId).inputId,2);
assert.equal(simulatedServer.get(b.materialId).sortOrder,2);

function hydrateSaved(rawRecords){
  const source=read('src/js/sync/project-record-persistence.js');
  const start=source.indexOf('function inputIdFromMaterialId(');
  const end=source.indexOf('/**\n * finish配列',start);
  assert.ok(start>=0&&end>start);
  const fn=new Function('legacyMaterialInputId','createMaterialRecord','colorForInputId','reconcileMaterialNumbers',
    source.slice(start,end)+'\nreturn hydrateMaterialRecords;'
  )(legacyMaterialInputId,createMaterialRecord,colorForInputId,reconcileMaterialNumbers);
  return fn(rawRecords);
}
const merged=hydrateSaved([...simulatedServer.values()]);
assert.equal(merged.length,3);
assert.deepEqual([...new Set(merged.map(r=>r.materialId))].length,3);
assert.equal(merged.find(r=>r.materialId==='R001').inputId,1);
assert.equal(new Set(merged.map(r=>r.inputId)).size,3);
assert.equal(new Set(merged.map(r=>r.materialNo)).size,3);
assert.equal(new Set(merged.map(r=>r.name)).size,3);
assert.ok(merged.some(r=>r.name==='断熱材A'));
assert.ok(merged.some(r=>r.name==='断熱材B'));
assert.deepEqual(
  hydrateSaved(merged).map(r=>[r.materialId,r.inputId,r.materialNo,r.name]),
  merged.map(r=>[r.materialId,r.inputId,r.materialNo,r.name]),
  '同期後の再起動でも番号や名称が動かない'
);
const map=new Map(merged.map(r=>[r.materialId,r]));
const finishA={finishId:'I-101-101',materialId:a.materialId,inputId:'2'};
const finishB={finishId:'I-102-101',materialId:b.materialId,inputId:'2'};
const receivedA={...finishA,inputId:String(map.get(finishA.materialId).inputId)};
const receivedB={...finishB,inputId:String(map.get(finishB.materialId).inputId)};
assert.notEqual(receivedA.inputId,receivedB.inputId);
assert.equal(receivedA.materialId,finishA.materialId);
assert.equal(receivedB.materialId,finishB.materialId);
console.log('Q-22 2-device same-number/same-name collision resolves without merging material or finish links PASS');

// 旧R番号を移行せず、後から追加した新建材だけ番号をずらす。
const legacyR2=create('R002',2,2,'既存建材B');
const afterLegacy=reconcileMaterialNumbers([b,legacyR2,legacy,a]).records;
assert.equal(afterLegacy.find(r=>r.materialId==='R002').inputId,2);
assert.equal(afterLegacy.find(r=>r.materialId==='R002').materialNo,2);
assert.equal(new Set(afterLegacy.map(r=>r.inputId)).size,4);
assert.equal(new Set(afterLegacy.map(r=>r.materialNo)).size,4);
console.log('Q-22 legacy R identifiers retain original input numbers PASS');

// 削除済み番号も新規建材に再利用せず、オフライン登録後の再登録と同様。
const deleted=create('R020',20,10,'過去建材A','deleted');
const future=create(createUniqueMaterialId(),20,10,'新規建材A');
const corrected=reconcileMaterialNumbers([deleted,future]).records;
assert.equal(corrected.find(r=>r.materialId==='R020').inputId,20);
assert.notEqual(corrected.find(r=>r.materialId===future.materialId).inputId,20);

// 片方だけ受信→全件受信の順でも、最後は同一materialId群へ収束する。
const first=reconcileMaterialNumbers([legacy,a]).records;
assert.equal(first.find(r=>r.materialId===a.materialId).inputId,2);
const whole=reconcileMaterialNumbers([...first,b]).records;
assert.deepEqual(
  whole.map(r=>r.materialId).sort(),
  [legacy.materialId,a.materialId,b.materialId].sort()
);
assert.equal(new Set(whole.map(r=>r.inputId)).size,3);
console.log('Q-22 partial sync to full sync restores unique input numbers PASS');

// 通信先の変更をフィールド単位でマージし、inputIdを業務項目として保護。
const correctedB=merged.find(r=>r.materialId!==legacy.materialId && r.inputId!==2);
if(correctedB){
  const updated={...correctedB,fieldEditedAt:touchFieldEditedAt(correctedB.fieldEditedAt,['inputId','materialNo'])};
  const oldRemote={...updated,inputId:2,fieldEditedAt:{inputId:0,materialNo:0}};
  const merge=mergeRecordByFieldEditedAt('material',updated,oldRemote,{prefer:'incoming'});
  assert.equal(merge.record.inputId,updated.inputId);
}
console.log('Q-22 corrected inputId survives older remote field merge PASS');

// 実コードの新規採番2経路と、受信後の durable snapshot → 修正番号再送を検査。
const cell=read('src/js/finish-table/finish-table-cell-actions.js');
const operations=read('src/js/materials/material-operations.js');
const apply=read('src/js/projects/project-record-apply.js');
const persist=read('src/js/sync/project-record-persistence.js');
const serial=read('src/js/firestore/record-serializer.js');
assert.match(cell,/materialId: createUniqueMaterialId\(\)/);
assert.match(operations,/const materialId = createUniqueMaterialId\(\)/);
assert.doesNotMatch(cell,/nextMaterialId\(materialRecordStore/);
assert.doesNotMatch(operations,/nextMaterialId\(materialRecordStore/);
assert.match(persist,/inputIdFromMaterialId\(materialId, index, raw\)/);
assert.match(persist,/return reconcileMaterialNumbers\(hydrated\)\.records/);
assert.match(serial,/inputId: Number\(record\.inputId\)/);
assert.match(apply,/const identityCorrections = \[\]/);
assert.match(apply,/if\(saved\.persisted\)/);
assert.match(apply,/persistMaterialForProject\(project,record,'material-identity-reconcile'\)/);
assert.match(apply,/finishRecordStore\.set\(\{\.\.\.record,inputId\}\)/);
console.log('Q-22 all production material create/re-register, hydrate, merge and sync guard contracts PASS');


// 実際のproject-record-apply関数へ、別端末のmaterial deltaを流す。
// 確定した番号のみ永続snapshotのあと再送し、仕上表の内部materialIdは触らない。
{
  const applySource=read('src/js/projects/project-record-apply.js');
  const compile=deps=>new Function(...Object.keys(deps),
    applySource.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'')
      .replace(/^export /gm,'')+'\nreturn applyProjectRecordChanges;'
  )(...Object.values(deps));

  function simulateReceive(persisted) {
    const project={projectId:'Q22-MOCK',environment:'test'};
    const materialMap=new Map([legacy,a].map(record=>[record.materialId,{...record}]));
    const finishMap=new Map([
      ['F-A',{finishId:'F-A',materialId:a.materialId,inputId:'2',status:'active'}],
      ['F-B',{finishId:'F-B',materialId:b.materialId,inputId:'2',status:'active'}]
    ]);
    const saved=[],sent=[];
    const materialStore={
      exportSnapshot:()=>[...materialMap.values()],
      get:id=>materialMap.get(id),
      getAll:()=>[...materialMap.values()],
      replaceAll:items=>{materialMap.clear();items.forEach(item=>materialMap.set(item.materialId,item));}
    };
    const finishStore={
      exportSnapshot:()=>[...finishMap.values()],
      getAll:()=>[...finishMap.values()],
      get:id=>finishMap.get(id),
      batch:fn=>fn(),
      set:item=>{finishMap.set(item.finishId,item);},
      replaceAll:items=>{finishMap.clear();items.forEach(item=>finishMap.set(item.finishId,item));}
    };
    const photoStore={exportSnapshot:()=>[],get:()=>null};
    const apply=compile({
      getCurrentProject:()=>project,
      saveProjectSnapshotWithStatus:(_input)=>{saved.push(_input);return {persisted};},
      refreshProjectViewsForChanges:()=>{},
      hydrateIncomingMaterialRecord:(record,current)=>{
        const records=[...(current||[])];
        if(record)records.push(record);
        return hydrateSaved(records);
      },
      hydrateIncomingPhotoRecord:()=>null,
      applyKnownFinishChange:()=>true,
      restoreKnownFinishRecords:()=>[],
      persistFinishForProject:()=>{},
      persistMaterialForProject:(project,record,source)=>{
        sent.push({materialId:record.materialId,record,source});
        return Promise.resolve({ok:true});
      },
      persistPhotoForProject:()=>{},
      listUnsent:()=>[],
      putUnsent:()=>{},
      mergeRecordByFieldEditedAt,
      sameMergedBusinessRecord:()=>false,
      markRemoteHistoryMutation:()=>{},
      touchFieldEditedAt,
      legacyMaterialInputId,
      finishRecordStore:finishStore,
      refreshMaterialUsageDerivedFields:()=>{},
      materialRecordStore:materialStore,
      photoRecordStore:photoStore,
      syncDiagnosticLog:()=>{},
      resolveVisualPhotoMetadata:()=>{},
      sameProjectFieldEditedAt:()=>false,
      getProjectRecordCursors:()=>({}),
      createEmptyProjectViewImpact:()=>({}),
      registerFinishProjectViewImpact:()=>{},
      registerMaterialProjectViewImpact:()=>{},
      registerPhotoProjectViewImpact:()=>{},
      serializeProjectViewImpact:()=>({})
    });
    const result=apply(project,[{
      recordType:'material',changeType:'added',id:b.materialId,
      record:serializeMaterialRecord(b,{updatedAt:'server'})
    }]);
    assert.equal(result.persisted,persisted);
    assert.equal(saved.length,1);
    const materials=materialStore.exportSnapshot();
    assert.equal(materials.length,3);
    assert.equal(new Set(materials.map(r=>r.inputId)).size,3);
    assert.equal(new Set(materials.map(r=>r.name)).size,3);
    assert.equal(materialStore.get('R001').inputId,1);
    for(const record of finishStore.exportSnapshot()){
      assert.equal(
        String(record.inputId),
        String(materialStore.get(record.materialId).inputId)
      );
      assert.ok([a.materialId,b.materialId].includes(record.materialId));
    }
    if(persisted){
      assert.ok(sent.length>=1,'修正された番号は保存成功後に再送する');
      assert.ok(sent.every(item=>item.source==='material-identity-reconcile'));
      assert.ok(sent.every(item=>item.record.materialId===item.materialId));
    }else {
      assert.equal(sent.length,0,'Snapshot永続化失敗時に競合解決の再送を開始しない');
    }
  }
  simulateReceive(true);
  simulateReceive(false);
  console.log('Q-22 real listener apply: local/remote linked IDs and durable-before-sync PASS');
}


// 登録操作の実関数を独立端末モック上で実行。IDの発行→finishとmaterialの
// 関連一括キュー→保存失敗ロールバックまでを確認する。
{
  const source=read('src/js/finish-table/finish-table-cell-actions.js');
  const start=source.indexOf('export function registerMaterialForCell(');
  assert.ok(start>0);
  const body=source.slice(start).replace(/^export /,'');
  function registerOnDevice({fail=false}={}){
    const project={projectId:'Q22-DEVICE',environment:'test'};
    const materials=new Map([[legacy.materialId,{...legacy}]]);
    const finished=new Map([['F-REG',{
      finishId:'F-REG',materialId:'',inputId:'',materialName:'',part:'',status:'active'
    }]]);
    const queued=[];
    const materialStore={
      getAll:()=>[...materials.values()],
      get:id=>materials.get(id),
      findByName:name=>[...materials.values()].find(r=>r.status==='active'&&r.name===name),
      exportSnapshot:()=>[...materials.values()],
      set:r=>{materials.set(r.materialId,r);},
      replaceAll:items=>{materials.clear();items.forEach(r=>materials.set(r.materialId,r));}
    };
    const finishStore={
      exportSnapshot:()=>[...finished.values()],
      get:id=>finished.get(id),
      replaceAll:items=>{finished.clear();items.forEach(r=>finished.set(r.finishId,r));}
    };
    const deps={
      findRepresentativeByRoomKey:()=>({finishId:'F-REG'}),
      normalizeCandidateMaterialInput:normalizeMaterialName,
      getCurrentProject:()=>project,
      finishRecordStore:finishStore,
      materialRecordStore:materialStore,
      splitBaseNameAndSuffix,nextMaterialSuffix,
      nextInputIdForMaterials:()=>Math.max(...materialStore.getAll().map(r=>r.inputId))+1,
      nextMaterialNoForMaterials:()=>2,
      createMaterialRecord,createUniqueMaterialId,touchFieldEditedAt,
      cellFinishId:()=> 'F-REG',
      writeCellPatch:(_anchor,_part,_row,patch)=>{
        finished.set('F-REG',{...finished.get('F-REG'),...patch});
      },
      applySingleRecordSamplingAutofill:()=>[],
      getMaterialUsageRoomOptions:()=>[],
      sparseFinishEntry:(_project,cell)=>({
        recordType:'finish',recordId:cell.finishId,operation:'set',record:cell
      }),
      queueRelatedRecordsForProject:(_project,entries)=>{
        if(fail) throw Error('queue-unavailable');
        queued.push(entries);
        return {queuedCount:entries.length};
      }
    };
    const register=new Function(...Object.keys(deps),body+'\nreturn registerMaterialForCell;')(
      ...Object.values(deps)
    );
    if(fail){
      assert.throws(()=>register('I-101',1,1,'断熱材',fn=>fn()),/queue-unavailable/);
      assert.deepEqual([...materials.keys()],[legacy.materialId]);
      assert.equal(finished.get('F-REG').materialId,'');
      return null;
    }
    const result=register('I-101',1,1,'断熱材',fn=>fn());
    assert.match(result.materialId,/^M-/);
    assert.equal(result.inputId,2);
    assert.equal(result.materialNo,2);
    assert.equal(result.name,'断熱材A');
    assert.equal(finished.get('F-REG').materialId,result.materialId);
    assert.equal(queued.length,1);
    assert.equal(queued[0].length,2);
    assert.deepEqual(queued[0].map(e=>e.recordType),['material','finish']);
    return result;
  }
  const deviceA=registerOnDevice(),deviceB=registerOnDevice();
  assert.notEqual(deviceA.materialId,deviceB.materialId);
  const corrected=reconcileMaterialNumbers([legacy,deviceA,deviceB]).records;
  assert.equal(corrected.length,3);
  assert.equal(new Set(corrected.map(r=>r.inputId)).size,3);
  assert.equal(new Set(corrected.map(r=>r.name)).size,3);
  registerOnDevice({fail:true});
  console.log('Q-22 actual finish registration on 2 disconnected devices + atomic rollback PASS');
}
