/**
 * v0.2.0.7 Q-01: material-list edits must not change visible Store until the
 * pending material write is durably queued. No real Firebase/OneDrive traffic.
 * Q-02 multi-record normalization remains outside this change.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as materialRecordStore from '../src/js/store/material-record-store.js';
import { createMaterialRecord, normalizeMaterialName, normalizeSampleParts, splitBaseNameAndSuffix } from '../src/js/records/material-record.js';
import { touchFieldEditedAt } from '../src/js/sync/field-edit-meta.js';
import { putUnsentBatch, listUnsent } from '../src/js/sync/unsent-queue.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const storageMap = new Map();
let failRead = false, failWrite = false, syncCalls = 0, idCounter = 0;
const syncSeen = [];
const syncPending = [];
let checkPending = () => false;
globalThis.localStorage = {
  getItem(key) { if (failRead) throw Error('simulated-read-failure'); return storageMap.has(key) ? storageMap.get(key) : null; },
  setItem(key, value) { if (failWrite) throw Error('simulated-quota-exceeded'); storageMap.set(key, value); },
  removeItem(key) { storageMap.delete(key); }
};

const queueSource = read('src/js/sync/project-record-persistence.js');
const queueStart = queueSource.indexOf('export function queueRelatedRecordsForProject(');
const queueEnd = queueSource.indexOf('export const PROJECT_BULK_SYNC_BATCH_SIZE', queueStart);
assert.ok(queueStart >= 0 && queueEnd > queueStart);
const queueBody = queueSource.slice(queueStart, queueEnd).replace(/^export /, '');
const queueRelatedRecordsForProject = new Function(
  'shouldSyncProject','relatedOperationWriteCost','RELATED_OPERATION_MAX_WRITES','commitC8AppRecordEdits',
  'nextRelatedOperationId','putUnsentBatch','projectEnvironment','syncQueuedRecordsOnRecovery',
  queueBody + '\nreturn queueRelatedRecordsForProject;'
)(
  project => Boolean(project?.projectId) && !project.isSample,
  entries => entries.reduce((n, e) => n + (e.recordType === 'finish' ? 2 : 1), 0),
  450,
  async () => {},
  projectId => projectId + ':mock:' + (++idCounter),
  putUnsentBatch,
  project => project.environment === 'test' ? 'test' : 'production',
  () => {
    syncCalls++;
    syncSeen.push(materialRecordStore.get('R001')?.note);
    syncPending.push(checkPending());
    return Promise.resolve({ok:false,reason:'network-offline'});
  }
);
const project = {projectId:'Q01-OFFLINE',isSample:false,environment:'test'};
let currentProject = project;
const listSource = read('src/js/materials/material-list-persistence.js');
const listStart = listSource.indexOf('const MATERIAL_META_FIELDS');
assert.ok(listStart >= 0);
const listBody = listSource.slice(listStart).replaceAll('export async function ', 'async function ').replaceAll('export function ', 'function ');
const {setAndPersistMaterialRecord, changedMaterialBusinessFields, hasPendingMaterialEdits} = new Function(
 'materialRecordStore','getCurrentProject','touchFieldEditedAt','queueRelatedRecordsForProject',
 'getMaterialDisplayNo','persistMaterialForProject',
 listBody + '\nreturn {setAndPersistMaterialRecord,changedMaterialBusinessFields,hasPendingMaterialEdits};'
)(materialRecordStore,()=>currentProject,touchFieldEditedAt,queueRelatedRecordsForProject,
  record=>record.materialNo,()=>{throw Error('old per-record save must not run on Q-01 direct edits');}
);
checkPending=()=>hasPendingMaterialEdits(project.projectId);

const sampleBase = createMaterialRecord({
  materialId:'R001',inputId:1,materialNo:1,status:'active',name:'既存建材A',
  note:'旧備考',analysisResult:'-',sampleCount:1,fieldEditedAt:{}
});
materialRecordStore.replaceAll([sampleBase],{notify:false});
const oldRef=materialRecordStore.get('R001');
let notifications=0;
const off=materialRecordStore.subscribe(()=>{notifications++});

assert.deepEqual(changedMaterialBusinessFields(oldRef,{...oldRef}),[]);
const noOp=await setAndPersistMaterialRecord(oldRef,{...oldRef},'material-note-edit');
assert.strictEqual(noOp,oldRef);
assert.equal(syncCalls,0);

const saved=await setAndPersistMaterialRecord(oldRef,{...oldRef,note:'変更済み'},'material-note-edit');
assert.equal(saved.materialId,'R001');
assert.equal(saved.note,'変更済み');
assert.ok(Number(saved.fieldEditedAt.note)>0);
assert.strictEqual(materialRecordStore.get('R001'),saved);
assert.equal(notifications,1);
assert.equal(syncCalls,1,'sync is scheduled, not required for offline edit');
assert.equal(syncSeen[0],'変更済み','network phase starts after Store publication');
assert.equal(syncPending[0],false,'ACK guard sees a settled material edit');
let pending=listUnsent({projectId:project.projectId});
assert.equal(pending.length,1);
assert.equal(pending[0].recordId,'R001');
assert.equal(pending[0].environment,'test');
assert.equal(pending[0].record.note,'変更済み');
assert.equal(pending[0].meta.relatedOperationSource,'material-note-edit');
console.log('Q-01 offline direct edit durably queued before Store publication PASS');

const previous=materialRecordStore.get('R001');
const previousQueue=storageMap.get('chousa-firestore-unsent-v0161c');
const beforeNotices=notifications;
failWrite=true;
await assert.rejects(setAndPersistMaterialRecord(previous,{...previous,note:'保存できない'},'material-note-edit'),/端末へ保存できませんでした/);
failWrite=false;
assert.strictEqual(materialRecordStore.get('R001'),previous,'failed edit never appears as saved');
assert.equal(notifications,beforeNotices,'failed edit must not notify Store subscribers');
assert.equal(storageMap.get('chousa-firestore-unsent-v0161c'),previousQueue,'queue must be unchanged on failed write');
assert.equal(listUnsent({projectId:project.projectId})[0].record.note,'変更済み');
console.log('Q-01 quota/write error keeps prior Store and prior durable queue PASS');

failRead=true;
await assert.rejects(setAndPersistMaterialRecord(previous,{...previous,note:'読込不可'},'material-note-edit'),/端末へ保存できませんでした/);
failRead=false;
assert.strictEqual(materialRecordStore.get('R001'),previous);
assert.equal(notifications,beforeNotices);
console.log('Q-01 queue read error keeps prior Store PASS');

currentProject={environment:'test',isSample:false};
await assert.rejects(setAndPersistMaterialRecord(previous,{...previous,note:'案件不明'},'material-note-edit'),/端末へ保存できませんでした/);
assert.strictEqual(materialRecordStore.get('R001'),previous);
currentProject=project;

// New edits on the same material replace the durable pending payload, not the material ID.
const renamed=await setAndPersistMaterialRecord(previous,{...previous,name:'既存建材B'},'material-name-edit');
assert.equal(renamed.materialId,'R001');
pending=listUnsent({projectId:project.projectId});
assert.equal(pending.length,1);
assert.equal(pending[0].record.name,'既存建材B');
assert.equal(pending[0].record.note,'変更済み');

// Simulated reboot while offline: the queued Record, including the stable R ID, is recoverable.
materialRecordStore.clearAll();
const recovered=listUnsent({projectId:project.projectId})[0].record;
materialRecordStore.replaceAll([recovered],{notify:false});
assert.equal(materialRecordStore.get('R001').note,'変更済み');
assert.equal(materialRecordStore.get('R001').name,'既存建材B');
console.log('Q-01 offline queued edits survive Store reset/restart; R ID stable PASS');

currentProject={projectId:'Q01-SAMPLE',isSample:true};
failWrite=true;
const samplePrior=materialRecordStore.get('R001');
const sampleNext=await setAndPersistMaterialRecord(samplePrior,{...samplePrior,note:'サンプル用'},'sample-test');
failWrite=false;
assert.equal(sampleNext.note,'サンプル用');
assert.equal(listUnsent({projectId:'Q01-SAMPLE'}).length,0,'sample must not reach Firestore queue');
assert.equal(syncCalls,2,'sample does not start network synchronization');
currentProject=project;
console.log('Q-01 sample remains isolated from external persistence PASS');

// Exercise actual edit-actions functions against the corrected persistence function.
const actionSource=read('src/js/materials/material-list-edit-actions.js');
function action(name,deps){
 const start=actionSource.indexOf('export async function '+name+'(');
 assert.ok(start>=0, name);
 const end=actionSource.indexOf('\nexport ',start+9);
 const body=actionSource.slice(start,end===-1?undefined:end).replace(/^export /,'');
 return new Function(...Object.keys(deps),body+'\nreturn '+name+';')(...Object.values(deps));
}
const deps={materialRecordStore,setAndPersistMaterialRecord,normalizeMaterialName,splitBaseNameAndSuffix,
 appendMaterialSystemMemo:(memo,line)=>memo+'\n'+line,
 normalizeSampleParts,applySingleRecordSamplingAutofill:()=>[],
 getMaterialUsageRoomOptions:()=>[],
 todayMaterialIsoDate:()=> '2026-12-03'};
const editName=action('updateMaterialNameValue',deps);
const editNote=action('updateMaterialNoteValue',deps);
const editAnalysis=action('updateMaterialAnalysisTextValue',deps);
const editParts=action('updateMaterialSampleParts',deps);
const editControl=action('updateMaterialControlValue',deps);
const snapshotBefore=materialRecordStore.get('R001');
failWrite=true;
for (const edit of [
 ()=>editName('R001','別の建材C'),
 ()=>editNote('R001','書きかけ備考'),
 ()=>editAnalysis('R001','analysisResult','含有'),
 ()=>editParts('R001',['壁']),
 ()=>editControl({dataset:{materialId:'R001',field:'level'},value:'地上'})
]) {
 await assert.rejects(edit(),/端末へ保存できませんでした/);
 assert.strictEqual(materialRecordStore.get('R001'),snapshotBefore);
}
failWrite=false;
console.log('Q-01 actual name/note/analysis/part/control edits reject storage failure PASS');

// The controller catches a storage rejection and restores the actual Store-backed row.
const controllerSource=read('src/js/materials/material-list-controller.js');
const guardStart=controllerSource.indexOf('async function runMaterialListEdit(');
const guardEnd=controllerSource.indexOf('\n/**',guardStart);
assert.ok(guardStart>=0 && guardEnd>guardStart);
let alertText='',repainted='',refreshed=0;
const runMaterialListEdit = new Function(
 'window','refreshMaterialRow','refreshMaterialList','refreshRecordView','console',
 controllerSource.slice(guardStart,guardEnd)+'\nreturn runMaterialListEdit;'
)(
 {alert: message=>alertText=message},
 materialId=>{repainted=materialId;return true;},
 ()=>{throw Error('full redraw unnecessary');},
 ()=>{refreshed++;},
 {error:()=>{}}
);
assert.equal(await runMaterialListEdit(async()=>{throw Error('テスト保存失敗');},'R001'),null);
assert.match(alertText,/テスト保存失敗/);
assert.equal(repainted,'R001');
assert.equal(refreshed,1);
assert.equal(await runMaterialListEdit(async()=>42,'R001'),42);
// A future IndexedDB commit may settle later. The visible Record must wait.
let resolveDeferred;
const deferredQueue=()=>new Promise(resolve=>{resolveDeferred=resolve;});
const deferredModule = new Function(
 'materialRecordStore','getCurrentProject','touchFieldEditedAt','queueRelatedRecordsForProject',
 'getMaterialDisplayNo','persistMaterialForProject',
 listBody + '\nreturn {setAndPersistMaterialRecord,hasPendingMaterialEdits};'
)(materialRecordStore,()=>currentProject,touchFieldEditedAt,deferredQueue,
  record=>record.materialNo,()=>{});
const deferredSave=deferredModule.setAndPersistMaterialRecord;
const beforeDeferred=materialRecordStore.get('R001');
const deferredEdit=deferredSave(beforeDeferred,{...beforeDeferred,note:'遅延確定'},'deferred-test');
assert.strictEqual(materialRecordStore.get('R001'),beforeDeferred);
assert.equal(deferredModule.hasPendingMaterialEdits(project.projectId),true);
resolveDeferred({queuedCount:1});
const afterDeferred=await deferredEdit;
assert.strictEqual(materialRecordStore.get('R001'),afterDeferred);
assert.equal(deferredModule.hasPendingMaterialEdits(project.projectId),false);
const pendingSwitch=deferredSave(afterDeferred,{...afterDeferred,note:'別案件へ移動中'},'deferred-switch');
currentProject={projectId:'OTHER',environment:'test'};
resolveDeferred({queuedCount:1});
await assert.rejects(pendingSwitch,/保存中に案件/);
assert.strictEqual(materialRecordStore.get('R001'),afterDeferred);
currentProject=project;
off();
console.log('Q-01 UI waits for durable save, blocks stale project state, and restores failure PASS');
