/**
 * v0.1.9.11F: 写真の複数棟ID互換・所属・表示導線の回帰検証。
 * iPad実機とFirebase / OneDriveの実接続確認は別段階。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  createPhotoRecord, getVisualPhotoRoomKey, getVisualPhotoTargetKey,
  getPhotoRepresentativeGroupKey, PHOTO_TYPES
} from '../src/js/records/photo-record.js';
import { classifyOrphanPhotos } from '../src/js/photos/photo-orphan-classifier.js';
import { getCollisionPhotoFileName, getPhotoFileBase } from '../src/js/photos/photo-filename.js';
import * as photoRecordStore from '../src/js/store/photo-record-store.js';
import { mergeRecordByFieldEditedAt, RECORD_MERGE_FIELDS } from '../src/js/sync/record-field-merge.js';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
let passed=0;
function test(name,fn){fn();passed++;console.log('PASS',name);}
const visual = (photoId,buildingId,partSlot=3) => createPhotoRecord({
  photoId,photoType:'visual',buildingId,areaCode:'I',roomPosition:'101',roomNo:'1-1',partSlot,part:'壁'
});
const a = visual('A','','3');
const b = visual('B','B',3);
const legacyA=visual('legacy-A',undefined,3);

test('既存A棟のグループキーは新モデルでも不変',()=>{
  assert.equal(getVisualPhotoRoomKey(a),'I|101');
  assert.equal(getVisualPhotoRoomKey({areaCode:'I',roomPosition:'101',buildingId:'A'}),'I|101');
  assert.equal(getVisualPhotoTargetKey(a),'visual|I|101|3');
  assert.equal(getVisualPhotoTargetKey(legacyA),getVisualPhotoTargetKey(a));
});
test('B棟以降は同じ部屋番号・部位でも独立',()=>{
  assert.equal(getVisualPhotoRoomKey(b),'B|I|101');
  assert.equal(getVisualPhotoTargetKey(b),'visual|B|I|101|3');
  assert.notEqual(getPhotoRepresentativeGroupKey(a),getPhotoRepresentativeGroupKey(b));
});
test('その他の実部位の区別も維持',()=>{
  assert.notEqual(getVisualPhotoTargetKey({...b,partSlot:5,part:'梁'}),
    getVisualPhotoTargetKey({...b,partSlot:5,part:'柱'}));
});
test('B棟の写真だけをA棟の部屋へ誤所属させない',()=>{
  const finish=(buildingId)=>({status:'active',buildingId,areaCode:'I',roomPosition:'101',position:301,part:'壁'});
  assert.deepEqual(classifyOrphanPhotos([a,b],[finish('')],[]).map(x=>x.photo.photoId),['B']);
  assert.deepEqual(classifyOrphanPhotos([a,b],[finish('B')],[]).map(x=>x.photo.photoId),['A']);
  assert.equal(classifyOrphanPhotos([a,b],[finish(''),finish('B')],[]).length,0);
});
test('写真レコードをFirestoreへ保存する際にB棟IDを保持',()=>{
  const serializer=read('src/js/firestore/record-serializer.js');
  assert.match(serializer,/record\.photoType === 'visual'[\s\S]*record\.buildingId\s*\?\s*\{ buildingId:/);
});
test('カメラ・写真取込・看板編集の棟ID伝搬が接続されている',()=>{
  const camera=read('src/js/camera/camera-controller.js');
  const state=read('src/js/camera/camera-state.js');
  const actions=read('src/js/photos/photo-record-actions.js');
  const persistence=read('src/js/photos/photo-board-editor-persistence.js');
  const form=read('src/js/photos/photo-board-editor-form.js');
  assert.match(camera,/buildingId: snapshot\.buildingId/);
  assert.match(state,/buildingId: room\.buildingId \|\| ''/);
  assert.match(actions,/buildingId: context\.buildingId/);
  assert.match(persistence,/buildingId: entry\.draft\.buildingId/);
  assert.match(form,/entry\.draft\.buildingId = room\?\.buildingId/);
});
test('写真タブの棟切替と採取場所選択は共通部屋IDを使う',()=>{
  const controller=read('src/js/photos/photo-controller.js');
  const renderer=read('src/js/photos/photo-renderer.js');
  const model=read('src/js/photos/photo-view-model.js');
  assert.match(renderer,/data-photo-building-select/);
  const interactions=read('src/js/photos/photo-interactions.js');
  assert.match(interactions,/event\.target\.matches\('\[data-photo-building-select\]'\)/);
  assert.doesNotMatch(controller,/root\.addEventListener\('change'/);
  assert.match(controller,/nextRoomKey: normalizeRoomId/);
  assert.match(model,/\$\{option\.buildingId \|\| 'A'\}：\$\{option\.selectDisplay\}/);
});
test('ビューワ・比較画面で棟IDを参照する',()=>{
  const viewer=read('src/js/photos/photo-viewer-data.js');
  const compare=read('src/js/photos/photo-compare-data.js');
  assert.match(viewer,/String\(item\.buildingId \|\| ''\) === String\(photo\.buildingId \|\| ''\)/);
  assert.match(compare,/buildingId: record\.buildingId \|\| ''/);
  assert.match(compare,/buildingId: photo\.buildingId \|\| ''/);
});
test('棟IDの表記ゆれは写真レコードと検索キーで同一視',()=>{
  assert.equal(visual('test-a','a').buildingId,'');
  assert.equal(visual('test-b','b').buildingId,'B');
  assert.equal(getVisualPhotoTargetKey({ ...b, buildingId:'b' }),getVisualPhotoTargetKey(b));
});
test('同じ部屋・部位でもA棟とB棟の写真検索結果を分離',()=>{
  photoRecordStore.replaceAll([a,b],{notify:false});
  try {
    const criteria={areaCode:'I',roomPosition:'101',partSlot:3};
    assert.deepEqual(photoRecordStore.findVisual(criteria).map(p=>p.photoId),['A']);
    assert.deepEqual(photoRecordStore.findVisual({...criteria,buildingId:'B'}).map(p=>p.photoId),['B']);
  } finally { photoRecordStore.clearAll(); }
});
test('同期マージは棟変更を編集確定時刻に基づき判定',()=>{
  assert.ok(RECORD_MERGE_FIELDS.photo.includes('buildingId'));
  const local={...a,buildingId:'',fieldEditedAt:{buildingId:100}};
  const incoming={...a,buildingId:'B',fieldEditedAt:{buildingId:200}};
  assert.equal(mergeRecordByFieldEditedAt('photo',local,incoming).record.buildingId,'B');
  assert.equal(mergeRecordByFieldEditedAt('photo',incoming,local).record.buildingId,'B');
});
test('部屋情報の写真看板再生成は棟別共通部屋IDで対象を限定',()=>{
  const regen=read('src/js/photos/room-photo-regeneration.js');
  assert.match(regen,/roomLocationKey\(photo\) === room\.key/);
});
test('棟切替は共通イベント管理に統合し仕上表の配色を再利用',()=>{
  const css=read('src/css/finish-table.css');
  const photoCss=read('src/css/photos.css');
  const renderer=read('src/js/photos/photo-renderer.js');
  for(const id of ['B','C','D','E','F','G','H','I','J']){
    assert.ok(css.includes(`:is(.finish-table, .photo-target-list)[data-building-id="${id}"]`));
  }
  assert.match(photoCss,/justify-content:space-between/);
  assert.match(photoCss,/var\(--finish-building-header-bg/);
  assert.match(renderer,/data-building-id="/);
});
test('目視の撮影対象と取込先がいずれも棟IDを引き継ぐ',()=>{
  const controller=read('src/js/photos/photo-controller.js');
  const camera=read('src/js/camera/camera-state.js');
  const actions=read('src/js/photos/photo-record-actions.js');
  assert.match(controller,/function externalImportContext\([\s\S]*?buildingId: view\.activeRoom\.buildingId/);
  assert.match(controller,/function buildCameraOptions\([\s\S]*?buildingId: room\.buildingId/);
  assert.match(camera,/function createCaptureSnapshot\([\s\S]*?buildingId: room\.buildingId/);
  assert.match(actions,/buildingId: context\.buildingId/);
});
test('外部取込IDは同一ミリ秒でも重複せず従来のI-接頭辞を維持',()=>{
  const actions=read('src/js/photos/photo-record-actions.js');
  assert.match(actions,/lastImportPhotoTimestamp = Math\.max\(Date\.now\(\), lastImportPhotoTimestamp \+ 1\)/);
  assert.match(actions,/return `I-\$\{getDeviceCode\(\)\}-\$\{lastImportPhotoTimestamp\}`/);
});
// 実際の登録関数を、通信を返さないテスト用アダプターで動作検証する。
{
  const calls=[];
  const project={projectId:'TEST-PHOTO-REGRESSION',environment:'test'};
  let localFailure=false;
  const blob=new Blob(['photo']);
  const deps={
    photoRecordStore:{set(record){calls.push(['store',record.photoId]);return record;}},
    createPhotoRecord,PHOTO_TYPES,
    async saveCapturedPhoto({record}){
      calls.push(['local',record.photoId]);
      if(localFailure)throw Error('local-save-failed');
    },
    async updateCameraPhotoRecord(record){calls.push(['local-record',record.photoId]);},
    setLocalPhotoPreview(id){calls.push(['preview',id]);},
    getDeviceCode:()=> 'TEST',
    getCurrentProject:()=>project,
    touchFieldEditedAt:()=>({}),
    persistPhotoForProject(p,record,reason){
      calls.push(['metadata',p,record.photoId,reason]);
      return new Promise(()=>{}); // 通信未完了でも操作は完了する。
    },
    syncDiagnosticLog:()=>{}
  };
  const actions=read('src/js/photos/photo-record-actions.js');
  const api=new Function(...Object.keys(deps),
    actions.replace(/^import[^\n]*\n/gm,'').replace(/^export /gm,'')+
    ';return {importPickedPhotoFiles,registerCapturedPhoto};')(...Object.values(deps));
  const imported=await api.importPickedPhotoFiles({
    photoType:PHOTO_TYPES.VISUAL,buildingId:'B',areaCode:'I',
    roomPosition:'101',roomNo:'1-1',partSlot:3,part:'壁'
  },[blob]);
  assert.equal(imported.length,1);
  assert.equal(imported[0].buildingId,'B');
  assert.deepEqual(calls.map(c=>c[0]),['local','preview','store','local-record','metadata']);
  assert.deepEqual(calls.at(-1),['metadata',project,imported[0].photoId,'photo-import-save']);
  calls.length=0;
  const captured=await api.registerCapturedPhoto({record:b,originalBlob:blob,completedBlob:blob});
  assert.equal(captured.photoId,b.photoId);
  assert.deepEqual(calls.map(c=>c[0]),['local','store','preview','metadata']);
  assert.deepEqual(calls.at(-1),['metadata',project,b.photoId,'photo-camera-save']);
  calls.length=0;
  localFailure=true;
  await assert.rejects(api.registerCapturedPhoto({record:b,originalBlob:blob,completedBlob:blob}),/local-save-failed/);
  assert.deepEqual(calls.map(c=>c[0]),['local']);
  calls.length=0;
  await assert.rejects(api.importPickedPhotoFiles({photoType:PHOTO_TYPES.VISUAL},[blob]),/local-save-failed/);
  assert.deepEqual(calls.map(c=>c[0]),['local']);
  passed++;console.log('PASS 撮影・外部取込はローカル保存後に案件を固定して通信を待たず同期');
}
test('看板編集・再生成は同じローカル一括確定経路へ集約',()=>{
  const editor=read('src/js/photos/photo-board-editor-persistence.js');
  const shared=read('src/js/photos/photo-completed-update.js');
  const local=read('src/js/photos/photo-local-store.js');
  assert.match(editor,/await persistCompletedPhotoUpdate\(/);
  assert.match(shared,/await saveEditedPhotoLocally\(/);
  assert.match(local,/db\.transaction\(\[BLOB_STORE, RECORD_STORE\], 'readwrite'\)/);
  assert.match(shared,/photoRecordStore\.planSet\(/);
  assert.match(shared,/notifyEditedPhotoSaved\(\)/);
  assert.doesNotMatch(editor,/await persistPhotoForProject\(/);
  assert.match(editor,/before\.buildingId \|\| 'A'/);
});
test('看板編集は複数棟の場合だけA棟にも識別名を表示',()=>{
  const source=read('src/js/photos/photo-board-editor-form.js');
  assert.match(source,/multipleBuildings \? `\$\{room\.buildingId \|\| 'A'\}：` : ''/);
});
test('写真比較の部屋表示は仕上表の共通部屋情報を使用',()=>{
  const source=read('src/js/photos/photo-compare-data.js');
  assert.match(source,/findRoomByLocationKey\(key\) \|\| record/);
});
test('代表写真の移動予定をStoreへ適用せず安全に計算する',()=>{
  const photos=[visual('old-A',''),visual('remain-A',''),visual('old-B','B')];
  photoRecordStore.replaceAll(photos,{notify:false});
  try {
    const before=photoRecordStore.getAll().map((p)=>[p.photoId,p.isRepresentative]);
    const planned=photoRecordStore.planSet({...photoRecordStore.get('old-A'),buildingId:'B'});
    assert.deepEqual(photoRecordStore.getAll().map((p)=>[p.photoId,p.isRepresentative]),before);
    assert.equal(planned.record.buildingId,'B');
    assert.equal(planned.changed.find((p)=>p.photoId==='remain-A').isRepresentative,true);
    assert.equal(planned.changed.find((p)=>p.photoId==='old-B').isRepresentative,false);
  } finally { photoRecordStore.clearAll(); }
});
test('目視写真名はA棟互換・B棟識別・採取既存形式',()=>{
  const filename=read('src/js/photos/photo-filename.js');
  assert.match(filename,/buildingId && buildingId !== 'A'/);
  assert.match(filename,/\$\{buildingId\}棟_/);
  assert.match(filename,/fields\.photoType === PHOTO_TYPES\.SAMPLING/);
});
test('撮影・編集・自動再生成の看板で棟と外部表示を共用',()=>{
  const board=read('src/js/camera/camera-board.js');
  const capture=read('src/js/camera/camera-capture.js');
  const editor=read('src/js/photos/photo-board-editor.js');
  const regen=read('src/js/photos/room-photo-regeneration.js');
  assert.match(board,/buildingPrefix/);
  assert.match(board,/data\.areaCode === 'E'/);
  assert.ok(board.includes('`　${buildingPrefix}${locationLabel}`'));
  assert.match(capture,/buildingId: room\.buildingId/);
  assert.match(capture,/showBuildingName:/);
  assert.match(editor,/buildingId: entry\.record\.photoType === PHOTO_TYPES\.VISUAL/);
  assert.match(regen,/showBuildingName: projectBuildingIds\(getCurrentProject\(\)\)\.length > 1/);
});
// 現行の関連レコード一括キューを検証。通信失敗とローカルキュー失敗を区別する。
{
  const project={projectId:'TEST-PHOTO-EDIT',environment:'test'};
  const calls=[];
  const original=new Blob(['old']);
  const edited=new Blob(['new']);
  let savedBlob=original;
  let failQueue=false;
  const deps={
    photoRecordStore,
    getCurrentProject:()=>project,
    getPhotoBlob:async()=>savedBlob,
    async saveEditedPhotoLocally(input){calls.push('local');savedBlob=input.completedBlob;},
    async savePhotoOperationLocally(input){calls.push('rollback');savedBlob=input.blobUpdates[0].completedBlob;},
    setLocalPhotoPreview:()=>{},
    notifyEditedPhotoSaved:()=>{},
    touchFieldEditedAt:fields=>fields||{},
    queueRelatedRecordsForProject(p,entries,source){
      calls.push('queue');
      assert.equal(p,project);
      assert.equal(source,'photo-edit-test');
      assert.ok(entries.some(entry=>entry.recordId===b.photoId&&entry.recordType==='photo'));
      if(failQueue)throw Error('queue-save-failed');
      return {queuedCount:entries.length};
    }
  };
  const source=read('src/js/photos/photo-completed-update.js');
  const persist=new Function(...Object.keys(deps),
    source.replace(/^import[^\n]*\n/gm,'').replace(/^export /gm,'')+
    ';return persistCompletedPhotoUpdate;')(...Object.values(deps));
  photoRecordStore.replaceAll([b],{notify:false});
  try {
    const prepared={photo:b,projectId:project.projectId,completedBlob:edited};
    const result=await persist(prepared,{fileName:'updated.jpg'},'photo-edit-test');
    assert.deepEqual(calls,['local','queue']);
    assert.equal(result.fileName,'updated.jpg');
    assert.equal(savedBlob,edited);
    calls.length=0;
    failQueue=true;
    await assert.rejects(persist({...prepared,completedBlob:new Blob(['third'])},{fileName:'rejected.jpg'},'photo-edit-test'),/queue-save-failed/);
    assert.deepEqual(calls,['local','queue','rollback']);
    assert.equal(photoRecordStore.get(b.photoId).fileName,'updated.jpg');
    assert.equal(savedBlob,edited);
    const persistence=read('src/js/sync/project-record-persistence.js');
    const queue=persistence.slice(persistence.indexOf('export function queueRelatedRecordsForProject('),persistence.indexOf('export const PROJECT_BULK_SYNC_BATCH_SIZE'));
    assert.ok(queue.indexOf('putUnsentBatch(')>=0&&queue.indexOf('putUnsentBatch(')<queue.indexOf('void syncQueuedRecordsOnRecovery(project)'));
  } finally {photoRecordStore.clearAll();}
  passed++;console.log('PASS 完成写真はローカル確定後に一括キュー登録し、キュー保存失敗時のみ復元');
}
test('同名写真だけにphotoIdを付け通常ファイル名を維持する',()=>{
  const regular=getPhotoFileBase({photoType:'visual',buildingId:'B',roomNo:'1-1',part:'壁'})+'.jpg';
  assert.equal(regular,'B棟_1-1-壁-5.jpg');
  assert.equal(getCollisionPhotoFileName(regular,'I-DEVICE-123'),'B棟_1-1-壁-5_I-DEVICE-123.jpg');
  assert.equal(getCollisionPhotoFileName(regular,'I-DEVICE-123',2),'B棟_1-1-壁-5_I-DEVICE-123_2.jpg');
});
test('OneDriveでの同名新規送信は失敗させ識別名で再試行する',()=>{
  const sync=read('src/js/photos/photo-onedrive-sync.js');
  const client=read('src/js/onedrive/onedrive-client.js');
  assert.match(sync,/getCollisionPhotoFileName\(fileName, entry\.photoId/);
  assert.match(sync,/conflictBehavior: 'fail'/);
  assert.match(sync,/error\?\.status === 409/);
  assert.match(client,/options\.conflictBehavior === 'fail'/);
  assert.match(client,/options\.existingItemId/);
});
test('送信中に更新された画像は旧版で送信済みにしない',()=>{
  const local=read('src/js/photos/photo-local-store.js');
  const sync=read('src/js/photos/photo-onedrive-sync.js');
  assert.match(local,/revision: preserveOriginalUpload/);
  assert.match(local,/upload\.expectedRevision/);
  assert.match(sync,/isCurrentUpload\(entry, record, fileName\)/);
  assert.match(sync,/reason: 'changed-during-upload'/);
  assert.match(sync,/reason: 'changed-before-settlement'/);
});
test('再起動時の写真復元は案件IDと写真の編集時刻で絞る',()=>{
  const local=read('src/js/photos/photo-local-store.js');
  const controller=read('src/js/projects/project-controller.js');
  assert.match(local,/getSavedCameraPhotosForProject\(projectId\)/);
  assert.match(local,/String\(entry\.projectId \|\| ''\) === id/);
  assert.match(controller,/await recoverCommittedLocalPhotos\(target\)/);
  assert.match(controller,/mergeRecordByFieldEditedAt\('photo', previous, local/);
  assert.match(controller,/putUnsent\(\{/);
  assert.match(controller,/if \(previous && localEditedAt <= previousEditedAt\) return/);
});
console.log('v0.1.9.11F: '+passed+' tests passed');
