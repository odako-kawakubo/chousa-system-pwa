/**
 * Q-09: 仕上表の構造追加・疎保存・ID上限の回帰検証。
 * 実際の疎構造復元モジュールを使用する。通信・ブラウザストレージはモック。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createDefaultFinishRecords } from '../src/js/default/default-finish-data.js';
import { createFinishRecord, computeFinishId, computeCellPosition, buildFloorRoomPosition,
  roomIndexFromRoomPosition, rowFromPosition } from '../src/js/records/finish-record.js';
import { INITIAL_ROW_COUNT, INTERNAL_PARTS, EXTERNAL_PARTS } from '../src/js/finish-table/finish-table-constants.js';
import { roomIdFor } from '../src/js/records/room-id.js';
import { restoreFinishRecordsFromSparse, getRequiredStructureRecordIds,
  createFinishSparseContext, defaultRoomFieldsForRecord } from '../src/js/sync/finish-sparse-structure.js';

const read = path => readFileSync(new URL('../'+path, import.meta.url),'utf8');
function compile(path, names, deps) {
  const code = read(path).replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'')
    .replace(/^export /gm,'');
  return new Function(...Object.keys(deps),code+'\nreturn {'+names.join(',')+'};')(...Object.values(deps));
}
function recordStore(records=[]) {
  const map = new Map(records.map(record=>[record.finishId,record]));
  return {
    exportSnapshot:()=>[...map.values()].map(record=>({...record,fieldEditedAt:{...(record.fieldEditedAt||{})}})),
    getAll:()=>[...map.values()], get:id=>map.get(id),
    set:record=>map.set(record.finishId,record),
    remove:id=>map.delete(id),
    batch:mutate=>mutate(),
    replaceAll:next=>{map.clear();next.forEach(record=>map.set(record.finishId,record));}
  };
}
let project={projectId:'Q09-SAFE-TEST',environment:'test',isSample:false};
let buildingId='';
const queued=[];
let failStorage=false;
const store=recordStore(createDefaultFinishRecords());
const persistence=compile('src/js/finish-table/finish-table-persistence.js',
  ['commitAddedFinishStructure','roomCarrierRecord','finishStructureEntries'],{
    computeCellPosition,
    finishRecordStore:store,INITIAL_ROW_COUNT,
    getCurrentProject:()=>project,
    deleteFinishForProject:()=>{},persistFinishForProject:()=>{},
    hasKnownFinishRecord:()=>false,
    queueRelatedRecordsForProject:(p,entries,source)=>{
      if(failStorage)throw Error('quota-exceeded');
      queued.push({projectId:p.projectId,entries,source});
      return {queuedCount:entries.length};
    },
    shouldKeepSparseFinishRecord:()=>false,
    getRequiredStructureRecordIds,createFinishSparseContext,defaultRoomFieldsForRecord
  });
const actions=compile('src/js/finish-table/finish-table-structure-actions.js',
  ['addNormalFloor','addBasementFloor','addStairs','addRoof','addExternalRoom',
    'addRoomToFloor','addInputRow','buildFloorRoomSeed','buildFlatRoomSeed'],{
    computeCellPosition,buildFloorRoomPosition,roomIndexFromRoomPosition,
    rowFromPosition,createFinishRecord,finishRecordStore:store,roomIdFor,
    INITIAL_ROW_COUNT,INTERNAL_PARTS,EXTERNAL_PARTS,
    getState:()=>({activeBuildingId:buildingId}),
    commitAddedFinishStructure:persistence.commitAddedFinishStructure
  });
function recordKey(entry){return entry.entries.map(x=>x.recordId);}
function persisted(){
  const ids=new Map();
  for(const operation of queued){
    for(const entry of operation.entries){
      if(entry.operation==='delete')ids.delete(entry.recordId);
      else ids.set(entry.recordId,entry.record);
    }
  }
  return [...ids.values()];
}
function assertRestored(predicate,message,buildings=[]){
  const restored=restoreFinishRecordsFromSparse(persisted(),buildings);
  assert.ok(restored.some(predicate),message);
  return restored;
}
function stable(){
  return store.exportSnapshot().map(r=>[r.finishId,r.roomName,r.roomNo]).sort((a,b)=>a[0].localeCompare(b[0]));
}
async function assertQueueIsAtomic(action){
  const old=stable(),count=queued.length;
  failStorage=true;
  await assert.rejects(action(),/quota-exceeded/);
  failStorage=false;
  assert.deepEqual(stable(),old,'queue failure must not mutate Store');
  assert.equal(queued.length,count,'failed writes must not leave related operation');
}

// 2階段に3件追加。先頭3番ではなく最後の5番が復元の根拠になる。
assert.equal(await actions.addStairs(3),'stairs-group');
assert.deepEqual(recordKey(queued.at(-1)),['S-005-602']);
for(const i of [3,4,5]){
  assertRestored(r=>r.finishId===computeFinishId('S',String(i).padStart(3,'0'),602),`stairs #${i} restore`);
}
await assertQueueIsAtomic(()=>actions.addStairs(1));
assert.equal(await actions.addRoof(3),'roof-group');
assert.deepEqual(recordKey(queued.at(-1)),['R-005-602']);
assertRestored(r=>r.finishId==='R-005-602','roof #5');
console.log('Q-09 stairs/roof multi-add last-marker and atomic failure PASS');

// 外部5番の初期値との表示差分も疎保存し、別端末では「面5」へ戻さない。
await actions.addExternalRoom();
assert.deepEqual(recordKey(queued.at(-1)),['E-005-602']);
assertRestored(r=>r.finishId==='E-005-602'&&r.roomNo==='E-5','custom external label');
console.log('Q-09 external area suffix/room name restoration PASS');

// 4階に4室、B1階に3室、既存4階に1室追加。復元と同時保存を確認。
assert.equal(await actions.addNormalFloor(4),'floor-I-4');
assert.deepEqual(recordKey(queued.at(-1)),['I-404-602']);
assertRestored(r=>r.finishId==='I-404-602','4F four rooms');
assert.equal(await actions.addBasementFloor(3),'floor-B-1');
assert.deepEqual(recordKey(queued.at(-1)),['B-103-602']);
assertRestored(r=>r.finishId==='B-103-602','B1F three rooms');
await actions.addRoomToFloor('floor-I-4');
assert.deepEqual(recordKey(queued.at(-1)),['I-405-602']);
assertRestored(r=>r.finishId==='I-405-602','4F fifth room');
console.log('Q-09 floors and appended rooms sparse restoration PASS');

// 既存部屋の6部位に3行目を追加。1つの603で全6部位の行が復元できる。
await actions.addInputRow('I-101');
assert.deepEqual(recordKey(queued.at(-1)),['I-101-603']);
const afterRow=assertRestored(r=>r.finishId==='I-101-103','row3 part1');
for(let part=1;part<=6;part++)assert.ok(afterRow.some(r=>r.finishId===`I-101-${part}03`));
await assertQueueIsAtomic(()=>actions.addInputRow('I-101'));
console.log('Q-09 row marker 603 and six-part reconstruction PASS');

// 欠番があっても既存部屋を再利用せず最大IDの次を選ぶ。
for(const r of [...store.getAll()].filter(r=>r.areaCode==='I'&&r.floor===1&&r.roomPosition==='107')){
  store.remove(r.finishId);
}
await actions.addRoomToFloor('floor-I-1');
assert.deepEqual(recordKey(queued.at(-1)),['I-111-602']);
console.log('Q-09 room gaps cannot overwrite reused position IDs PASS');

// 行数99を超えると、次部位の位置IDに衝突するため拒否する。
for(let part=1;part<=6;part++) {
  store.set(createFinishRecord({areaCode:'I',roomPosition:'101',floor:1,roomNo:'1-1',
    position:computeCellPosition(part,99)}));
}
const beforeLimit=stable(),qcount=queued.length;
await assert.rejects(actions.addInputRow('I-101'),/上限99/);
assert.deepEqual(stable(),beforeLimit);
assert.equal(queued.length,qcount);
assert.throws(()=>actions.buildFloorRoomSeed('I',7,100),/99/);
assert.throws(()=>actions.buildFlatRoomSeed('S',100),/99/);

// 実際の既存最大数が99であれば、UI入力が1でも追加を拒否する。
store.set(createFinishRecord({areaCode:'I',roomPosition:'199',floor:1,roomNo:'1-99',position:602}));
await assert.rejects(actions.addRoomToFloor('floor-I-1'),/99/);
store.set(createFinishRecord({areaCode:'S',roomPosition:'099',roomNo:'S-99',position:602}));
await assert.rejects(actions.addStairs(1),/99/);
assert.equal(queued.length,qcount);
console.log('Q-09 ID capacity (room 99 / row 99) and unchanged queue PASS');

// 位置が不正な既存Recordから「件数+1」で採番しない。
store.remove('S-099-602');
store.set(createFinishRecord({areaCode:'S',roomPosition:'100',roomNo:'S-100',position:602}));
await assert.rejects(actions.addStairs(1),/既存位置ID/);
store.remove('S-100-602');
console.log('Q-09 malformed legacy room indexes rejected before mutation PASS');

// 複数棟は同じ番号でも独立した名前空間へ保存・復元する。
buildingId='B';
const copy=createDefaultFinishRecords('B');
copy.forEach(record=>store.set(record));
await actions.addStairs(2);
assert.deepEqual(recordKey(queued.at(-1)),['B-S-004-602']);
assertRestored(r=>r.finishId==='B-S-004-602','B stair restore',['B']);
assert.equal(store.get('S-004-602').roomNo,'S-4');
await assertQueueIsAtomic(()=>actions.addRoof(1));
console.log('Q-09 building-specific IDs and no cross-building mutation PASS');

// オフラインサンプルはネット同期キューを使わず端末だけの動作を保つ。
const oldQueued=queued.length,oldStore=stable();
project={projectId:'SAMPLE-TEST',isSample:true};
await actions.addRoof(1);
assert.equal(queued.length,oldQueued);
assert.notDeepEqual(stable(),oldStore);
console.log('Q-09 offline sample structure addition remains local-only PASS');

// 旧コードの非同期単発markerを残さず、全追加経路が共通コミット関数を使う。
const actionsSource=read('src/js/finish-table/finish-table-structure-actions.js');
const persistenceSource=read('src/js/finish-table/finish-table-persistence.js');
assert.doesNotMatch(actionsSource,/persistAddedStructureMarker|persistFinishForProject/);
assert.match(persistenceSource,/queueRelatedRecordsForProject\(project, entries, source\)/);
assert.match(actionsSource,/commitAddedFinishStructure\(records,/);
console.log('Q-09 all structural actions use durable shared commit contract PASS');


// 97部屋の一括追加をUndo/Redoしても、空欄全件で450件キュー上限を超えない。
{
  project={projectId:'Q09-BULK',environment:'test',isSample:false};
  buildingId='';
  const bulkStore=recordStore(createDefaultFinishRecords());
  const bulkQueue=[];
  const queueBulk=(p,entries,source)=>{
    if(entries.length>450)throw Error('bulk-limit-exceeded');
    bulkQueue.push({projectId:p.projectId,entries,source});
    return {queuedCount:entries.length};
  };
  const bulkPersist=compile('src/js/finish-table/finish-table-persistence.js',
    ['commitAddedFinishStructure'],{
      computeCellPosition,finishRecordStore:bulkStore,INITIAL_ROW_COUNT,
      getCurrentProject:()=>project,deleteFinishForProject:()=>{},
      persistFinishForProject:()=>{},hasKnownFinishRecord:()=>false,
      queueRelatedRecordsForProject:queueBulk,
      shouldKeepSparseFinishRecord:()=>false,
      getRequiredStructureRecordIds,defaultRoomFieldsForRecord
    });
  const bulkActions=compile('src/js/finish-table/finish-table-structure-actions.js',
    ['addStairs'],{
      computeCellPosition,buildFloorRoomPosition,roomIndexFromRoomPosition,rowFromPosition,
      createFinishRecord,finishRecordStore:bulkStore,roomIdFor,
      INITIAL_ROW_COUNT,INTERNAL_PARTS,EXTERNAL_PARTS,
      getState:()=>({activeBuildingId:''}),
      commitAddedFinishStructure:bulkPersist.commitAddedFinishStructure
    });
  const before=bulkStore.exportSnapshot();
  await bulkActions.addStairs(97);
  const after=bulkStore.exportSnapshot();
  assert.equal(after.length-before.length,97*12);
  assert.deepEqual(bulkQueue[0].entries.map(e=>e.recordId),['S-099-602']);
  const materialStore={exportSnapshot:()=>[],set:()=>{},remove:()=>{}};
  const photoStore={exportSnapshot:()=>[]};
  const historyPersist=compile('src/js/finish-table/finish-table-history-persistence.js',
    ['persistUndoRedoSnapshotDiff'],{
      finishRecordStore:bulkStore,materialRecordStore:materialStore,photoRecordStore:photoStore,
      getCurrentProject:()=>project,
      touchFieldEditedAt:()=>({}),queueRelatedRecordsForProject:queueBulk,
      hasKnownFinishRecord:()=>false,
      getRequiredStructureRecordIds,defaultPartForRecord:record=> {
        const part=Math.floor(Number(record.position)/100);
        return part>=5?'':(record.areaCode==='E'?EXTERNAL_PARTS:INTERNAL_PARTS)[part-1]||'';
      },
      defaultRoomFieldsForRecord,
      sparseFinishEntry:(_p,record,all)=>{
        if(getRequiredStructureRecordIds(all).has(record.finishId)){
          return {recordType:'finish',recordId:record.finishId,operation:'set',record};
        }
        return null;
      },
      runRecordTransaction:mutate=>mutate(),isLocalHistoryStamp:()=>true
    });
  const entry={
    projectId:project.projectId,
    before:{finish:before,material:[]},after:{finish:after,material:[]},
    undoExpected:{finish:after,material:[]},
    redoExpected:{finish:before,material:[]}
  };
  const undone=historyPersist.persistUndoRedoSnapshotDiff(entry,'undo','q09-bulk-undo');
  assert.equal(undone.finishCount,1);
  assert.deepEqual(bulkQueue.at(-1).entries.map(e=>[e.recordId,e.operation]),[['S-099-602','delete']]);
  assert.equal(bulkStore.getAll().length,before.length);
  entry.redoExpected=undone.snapshot;
  const redone=historyPersist.persistUndoRedoSnapshotDiff(entry,'redo','q09-bulk-redo');
  assert.equal(redone.finishCount,1);
  assert.deepEqual(bulkQueue.at(-1).entries.map(e=>[e.recordId,e.operation]),[['S-099-602','set']]);
  assert.equal(bulkStore.getAll().length,after.length);
  console.log('Q-09 bulk 97-room addition and sparse Undo/Redo within queue limit PASS');
}
