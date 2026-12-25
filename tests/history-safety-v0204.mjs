/**
 * Q-12: Undo/Redo must never replace the entire shared Store.
 * External services are mocked; no user data is touched.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { touchFieldEditedAt } from '../src/js/sync/field-edit-meta.js';

function read(path){return readFileSync(new URL('../'+path,import.meta.url),'utf8');}
function compile(path, names, deps={}){
 const source=read(path).replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
 return new Function(...Object.keys(deps),source+'\nreturn {'+names.join(',')+'};')(...Object.values(deps));
}
function store(initial,idField){
 const map=new Map(initial.map(r=>[r[idField],r]));
 return {
  exportSnapshot:()=>[...map.values()].map(r=>({...r,fieldEditedAt:{...(r.fieldEditedAt||{})}})),
  get:id=>map.get(id), set:r=>{map.set(r[idField],r);},
  remove:id=>map.delete(id),
  batch:cb=>cb()
 };
}
const finish=(id,roomName='before',roomNote='',opts={})=>({
 finishId:id,areaCode:'I',roomPosition:id==='A'?'101':'102',floor:1,
 roomNo:'1-1',roomName,roomNote,part:'壁',materialId:'',materialName:'',
 inputId:'',status:'active',fieldEditedAt:{},...opts
});
const mat=(id,status='active')=>({
 materialId:id,name:'建材A',status,analysisRequired:true,fieldEditedAt:{}
});
let project={projectId:'P1'};
let f=store([finish('A')],'finishId');
let m=store([mat('M1')],'materialId');
const queued=[];
let queueFailure=false;
let photoRecords=[];
const history=compile('src/js/finish-table/finish-table-history.js',
 ['recordHistory','canUndo','canRedo','peekUndo','peekRedo','commitUndo','commitRedo','resetHistory','getRemoteHistoryEpoch','markRemoteHistoryMutation','isLocalHistoryStamp']);
const persistence=compile('src/js/finish-table/finish-table-history-persistence.js',
 ['persistUndoRedoSnapshotDiff','planHistoryStep'],{
  finishRecordStore:f, materialRecordStore:m,
  photoRecordStore:{exportSnapshot:()=>photoRecords.map(photo=>({...photo}))},
  getCurrentProject:()=>project,
  touchFieldEditedAt,
  isLocalHistoryStamp:history.isLocalHistoryStamp,
  hasKnownFinishRecord:()=>true,
  getRequiredStructureRecordIds:()=>new Set(),
  defaultPartForRecord:record=>record.part,
  defaultRoomFieldsForRecord:record=>({
    roomNo:record.roomNo,roomName:record.roomName,roomNote:record.roomNote
  }),
  queueRelatedRecordsForProject:(p,entries,source)=>{
   if(queueFailure)throw Error('storage-full');
   queued.push({project:p.projectId,source,entries});
   return {queuedCount:entries.length};
  },
  sparseFinishEntry:(_p,record)=>({recordType:'finish',recordId:record.finishId,operation:'set',record}),
  runRecordTransaction:mutate=>mutate()
 });

const snapshot=()=>({finish:f.exportSnapshot(),material:m.exportSnapshot()});
function apply(direction){
 const entry=direction==='undo'?history.peekUndo():history.peekRedo();
 const result=persistence.persistUndoRedoSnapshotDiff(entry,direction,'test-history-'+direction);
 if(direction==='undo')history.commitUndo(entry,result.snapshot);
 else history.commitRedo(entry,result.snapshot);
 return result;
}
// Single local edit (device A).
let before=snapshot();
f.set({...f.get('A'),roomName:'local',fieldEditedAt:{roomName:100}});
history.recordHistory(before,snapshot(),'P1');
// Other device changes another field on same record and adds a new room/material.
f.set({...f.get('A'),roomNote:'remote',fieldEditedAt:{roomName:100,roomNote:200}});
f.set(finish('B','remote-room'));
m.set(mat('M2'));
let result=apply('undo');
assert.equal(f.get('A').roomName,'before');
assert.equal(f.get('A').roomNote,'remote');
assert.equal(f.get('B').roomName,'remote-room');
assert.ok(m.get('M2'));
assert.equal(queued.at(-1).entries.length,1);
assert.equal(queued.at(-1).entries[0].recordId,'A');
assert.equal(history.canRedo(),true);
result=apply('redo');
assert.equal(f.get('A').roomName,'local');
assert.equal(f.get('A').roomNote,'remote');
assert.ok(f.get('B'));
assert.equal(history.canUndo(),true);
console.log('Q-12 remote unrelated room/material and same-record different-field preservation PASS');

// Same field remote conflict: abort atomically and leave history cursor intact.
const qBefore=queued.length;
f.set({...f.get('A'),roomName:'REMOTE-OVERRIDE',fieldEditedAt:{roomName:300,roomNote:200}});
assert.throws(()=>apply('undo'),{code:'HISTORY_CONFLICT'});
assert.equal(queued.length,qBefore);
assert.equal(f.get('A').roomName,'REMOTE-OVERRIDE');
assert.equal(f.get('B').roomName,'remote-room');
assert.equal(history.canUndo(),true);
// 別端末が同じ値で再確定した場合も、新しい時刻を自分のUndoで上書きしない。
f.set({...f.get('A'),roomName:'local',fieldEditedAt:{roomName:999999,roomNote:200}});
assert.throws(()=>apply('undo'),{code:'HISTORY_CONFLICT'});
assert.equal(f.get('A').roomName,'local');
console.log('Q-12 same-field remote edit conflict fail-closed PASS');

// 次の独立テストは明示的な旧値から開始する（前テストの同値更新を引き継がない）。
f.set({...f.get('A'),roomName:'REMOTE-OVERRIDE',fieldEditedAt:{roomName:500,roomNote:200}});

// New independent operation: queue write failure cannot move Store or history.
history.resetHistory();
before=snapshot();
f.set({...f.get('A'),roomName:'next'});
history.recordHistory(before,snapshot(),'P1');
queueFailure=true;
assert.throws(()=>apply('undo'),/storage-full/);
assert.equal(f.get('A').roomName,'next');
assert.equal(history.canRedo(),false);
queueFailure=false;
apply('undo');
assert.equal(f.get('A').roomName,'REMOTE-OVERRIDE');
assert.equal(history.canRedo(),true);
console.log('Q-12 queue capacity/failure leaves Store and history unchanged PASS');

// Multi-step Undo/Redo remains possible after new edit stamps from previous history.
history.resetHistory();
before=snapshot();
f.set({...f.get('A'),roomName:'ONE'});
history.recordHistory(before,snapshot(),'P1');
before=snapshot();
f.set({...f.get('A'),roomName:'TWO'});
history.recordHistory(before,snapshot(),'P1');
apply('undo');
assert.equal(f.get('A').roomName,'ONE');
apply('undo');
assert.equal(f.get('A').roomName,'REMOTE-OVERRIDE');
apply('redo');apply('redo');
assert.equal(f.get('A').roomName,'TWO');
assert.equal(f.get('A').roomNote,'remote');
console.log('Q-12 multiple Undo/Redo cycles PASS');

// Structural add: remove only local new ids, retain a separate remotely created room.
history.resetHistory();
before=snapshot();
f.set(finish('LOCAL-ROOM','temporary','',{roomPosition:'990'})); 
history.recordHistory(before,snapshot(),'P1');
f.set(finish('REMOTE-ROOM','remote-added','',{roomPosition:'991'}));
photoRecords=[{photoId:'REMOTE-PHOTO',photoType:'visual',areaCode:'I',roomPosition:'990',buildingId:''}];
assert.throws(()=>apply('undo'),{code:'HISTORY_CONFLICT'}); // 写真を持つ部屋のUndoは不可
assert.ok(f.get('LOCAL-ROOM'));
photoRecords=[];
apply('undo');
assert.equal(f.get('LOCAL-ROOM'),undefined);
assert.ok(f.get('REMOTE-ROOM'));
assert.equal(queued.at(-1).entries.length,1);
assert.equal(queued.at(-1).entries[0].operation,'delete');
apply('redo');
assert.ok(f.get('LOCAL-ROOM'));
assert.ok(f.get('REMOTE-ROOM'));
console.log('Q-12 structural records are changed by own IDs only PASS');

// New material Undo tombstones and Redo revives; referencing from remote blocks deletion.
history.resetHistory();
before=snapshot();
m.set(mat('NEW-MATERIAL'));
history.recordHistory(before,snapshot(),'P1');
f.set({...f.get('B'),materialId:'NEW-MATERIAL'});
assert.throws(()=>apply('undo'),{code:'HISTORY_CONFLICT'});
assert.equal(m.get('NEW-MATERIAL').status,'active');
f.set({...f.get('B'),materialId:''});
photoRecords=[{photoId:'SAMPLING-PHOTO',photoType:'sampling',materialId:'NEW-MATERIAL'}];
assert.throws(()=>apply('undo'),{code:'HISTORY_CONFLICT'});
photoRecords=[];
apply('undo');
assert.equal(m.get('NEW-MATERIAL').status,'deleted');
assert.equal(queued.at(-1).entries.at(-1).operation,'set');
assert.equal(queued.at(-1).entries.at(-1).record.status,'deleted');
apply('redo');
assert.equal(m.get('NEW-MATERIAL').status,'active');
console.log('Q-12 new-material dependency guard and tombstone sync PASS');

// 入力行追加のUndoは、同じ部屋に写真があっても部屋自体を消さない限り許可する。
history.resetHistory();
before=snapshot();
f.set(finish('ROW-ADD','before','',{roomPosition:'101',position:602}));
history.recordHistory(before,snapshot(),'P1');
photoRecords=[{photoId:'EXISTING-ROOM-PHOTO',photoType:'visual',areaCode:'I',roomPosition:'101'}];
apply('undo');
assert.equal(f.get('ROW-ADD'),undefined);
assert.ok(f.get('A'));
photoRecords=[];
console.log('Q-12 photograph links block room/material deletion but not row Undo PASS');

// Project switch guard, even if callers forget to reset in a racing callback.
history.resetHistory();
before=snapshot();
f.set({...f.get('A'),roomNote:'project-switch-test'});
history.recordHistory(before,snapshot(),'P1');
const latest=history.peekUndo();
project={projectId:'P2'};
const beforeSwitch=snapshot();
assert.throws(()=>apply('undo'),/案件が切り替わった/);
assert.deepEqual(snapshot(),beforeSwitch);
project={projectId:'P1'};
history.resetHistory();
assert.equal(history.canUndo(),false);
assert.equal(history.canRedo(),false);
assert.equal(latest.projectId,'P1');
console.log('Q-12 project-switch history guard PASS');

// Source contracts: never restore both whole Stores during Undo and keep input edit capture.
const controller=read('src/js/finish-table/finish-table-controller.js');
const editor=read('src/js/finish-table/finish-table-edit-session.js');
const adapter=read('src/js/finish-table/finish-table-history-persistence.js');
assert.match(controller,/peekUndo\(\)/);
assert.match(controller,/commitUndo\(entry,result.snapshot\)/);
assert.doesNotMatch(adapter,/\.replaceAll\(/);
assert.match(editor,/recordHistory\(before, getUndoableSnapshot\(\)/);
assert.match(adapter,/queueRelatedRecordsForProject\(project,\[\.\.\.finishEntries,\.\.\.materialEntries\],source\)/);
console.log('Q-12 controller and edit paths use diff-based history PASS');


// 通常blur入力の記録はStore確定後でなければ差分を捉えられない。
{
  history.resetHistory();
  let field='before';
  let refreshed=0,updates=0;
  const snapshotInput=()=>({
    finish:[{finishId:'F-INPUT',roomName:field,fieldEditedAt:{}}],material:[]
  });
  const edit=compile('src/js/finish-table/finish-table-edit-session.js',[
    'configureFinishTableEditSession','beginFinishEdit','completeCellEdit',
    'commitBlurredEdit','resetFinishTableEditSession'
  ],{
    setFocusedInputKey:()=>{},
    runRecordTransaction:mutate=>mutate(),
    recordHistory:history.recordHistory,
    getRemoteHistoryEpoch:history.getRemoteHistoryEpoch,
    getCurrentProject:()=>({projectId:'P1'}),
    closeCandidatePopup:()=>{},
    restoreDynamicRegisterButton:()=>{}
  });
  edit.configureFinishTableEditSession({
    getUndoableSnapshot:snapshotInput,
    onHistoryChanged:()=>updates++,
    onRefresh:()=>refreshed++
  });
  const input={value:'after',dataset:{inputKey:'F-INPUT'}};
  edit.beginFinishEdit(input);
  await edit.commitBlurredEdit(input,()=>{field='after';});
  assert.equal(history.peekUndo().before.finish[0].roomName,'before');
  assert.equal(history.peekUndo().after.finish[0].roomName,'after');
  assert.equal(refreshed,1);
  assert.equal(updates,1);

  // 明示確定もStore更新後のsnapshotを記録する。
  history.resetHistory();
  edit.beginFinishEdit(input);
  await edit.completeCellEdit(input,()=>{field='explicit';});
  assert.equal(history.peekUndo().before.finish[0].roomName,'after');
  assert.equal(history.peekUndo().after.finish[0].roomName,'explicit');
  edit.resetFinishTableEditSession();

  // フォーカス中に遠隔変更が届いたら、その差分を自分のUndoと誤認しない。
  history.resetHistory();
  edit.beginFinishEdit(input);
  history.markRemoteHistoryMutation();
  await edit.commitBlurredEdit(input,()=>{field='local-after-remote';});
  assert.equal(field,'local-after-remote');
  assert.equal(history.canUndo(),false);

  // リモート変更後の明示確定も同じガードが必要。
  edit.beginFinishEdit(input);
  history.markRemoteHistoryMutation();
  edit.completeCellEdit(input,()=>{field='explicit-after-remote';});
  assert.equal(history.canUndo(),false);
  edit.resetFinishTableEditSession();
  const interaction=read('src/js/finish-table/finish-table-interactions.js');
  assert.match(interaction,/commitBlurredEdit\(input, \(\) =>/);
  assert.doesNotMatch(interaction,/finalizePendingEdit/);
  const remote=read('src/js/projects/project-record-apply.js');
  assert.match(remote,/markRemoteHistoryMutation\(\)/);
  console.log('Q-12 blur and explicit field edit commit after mutation, remote epoch safety PASS');
}
