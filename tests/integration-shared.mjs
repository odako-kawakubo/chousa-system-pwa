/** Stable integration contract: main compatibility + configured OneDrive + version consistency. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = path => readFileSync(new URL(path, import.meta.url),'utf8');
const modalSource=read('../src/js/ui/modal.js');
const rootSource=read('../src/js/onedrive/onedrive-root.js');
const configSource=read('../src/config/microsoft-config.js');
const mainWorkflow=read('../.github/workflows/firebase-hosting-deploy.yml');
const legacyChecks=read('./run-legacy-regression.sh');
const sharedRunner=read('./run-regression.sh');
const appConfig=read('../src/config/app-config.js');
const version=JSON.parse(read('../src/version.json'));
const worker=read('../src/service-worker.js');

const fakeBody={style:{position:'relative',top:'5px',width:'90%',overflow:'auto'}};
const fakeRoot={style:{overflow:'scroll'}};
const elements=new Map();
for(const name of ['sharedProjectModal','photoPreviewModal','newProjectModal']){
  const values=new Set();
  elements.set(name,{classList:{
    add:x=>values.add(x),remove:x=>values.delete(x),contains:x=>values.has(x)
  }});
}
const fakeDocument={
  body:fakeBody,documentElement:fakeRoot,
  getElementById:id=>elements.get(id)||null
};
const calls=[];
const fakeWindow={scrollY:247,scrollTo:(x,y)=>calls.push([x,y])};
const modal=new Function('document','window',modalSource.replace(/^export /gm,'')+';return {openModal,closeModal};')(fakeDocument,fakeWindow);
modal.openModal('sharedProjectModal');
assert.equal(fakeBody.style.position,'fixed');
assert.equal(fakeBody.style.top,'-247px');
assert.equal(fakeRoot.style.overflow,'hidden');
assert.equal(elements.get('sharedProjectModal').classList.contains('open'),true);
modal.openModal('sharedProjectModal');
modal.closeModal('sharedProjectModal');
assert.deepEqual(calls,[[0,247]]);
assert.equal(fakeBody.style.position,'relative');
assert.equal(fakeBody.style.top,'5px');
assert.equal(fakeBody.style.width,'90%');
assert.equal(fakeBody.style.overflow,'auto');
assert.equal(fakeRoot.style.overflow,'scroll');
assert.equal(elements.get('sharedProjectModal').classList.contains('open'),false);
modal.openModal('photoPreviewModal');
assert.equal(fakeBody.style.position,'relative');
modal.closeModal('photoPreviewModal');
modal.openModal('newProjectModal');
assert.equal(fakeBody.style.position,'relative');
modal.closeModal('newProjectModal');

const config=new Function(configSource.replace(/^export /gm,'')+';return microsoftConfig;')();
assert.ok(config.surveyRootDriveId);
assert.ok(config.surveyRootItemId);
assert.equal('surveyRootUrl' in config,false);
const root=new Function('microsoftConfig',rootSource.replace(/^import[^\n]*\n/gm,'').replace(/^export /gm,'')+';return {getSurveyRoot,clearSurveyRoot,getCachedSurveyRoot};')(config);
const first=await root.getSurveyRoot();
assert.deepEqual({driveId:first.driveId,itemId:first.itemId,rootSource:first.rootSource},
  {driveId:config.surveyRootDriveId,itemId:config.surveyRootItemId,rootSource:'configured-id'});
first.name='tampered';
assert.notEqual((await root.getSurveyRoot()).name,'tampered');
root.clearSurveyRoot();
assert.equal(root.getCachedSurveyRoot(),null);
assert.ok(!/resolveSharedUrl|searchDriveFolders/.test(rootSource));

assert.ok(mainWorkflow.includes("branches:\n      - main"));
assert.ok(mainWorkflow.includes("run: bash tests/run-regression.sh"));
assert.ok(sharedRunner.includes("bash tests/run-legacy-regression.sh"));
assert.ok(legacyChecks.includes("surveyRootDriveId"));
assert.ok(legacyChecks.includes("surveyRootItemId"));
assert.ok(legacyChecks.includes("getDriveItem(candidate)"));
assert.ok(legacyChecks.includes("listDriveChildren(verified)"));
assert.ok(mainWorkflow.includes("deploy --only hosting --project odako-chousa-system-pwa"));
const configuredApp=new Function(appConfig.replace(/^export /gm,'')+';return appConfig;')();
assert.match(version.version,/^\d+\.\d+\.\d+(?:\.\d+)?$/);
assert.equal(configuredApp.version,version.version);
assert.equal(configuredApp.revision,version.revision);
assert.ok(worker.includes("const APP_CACHE = 'chousa-app-v" + version.version + "'"));
console.log('Shared integration: modal, OneDrive root and version consistency PASS');

// Actual queue module regression tests, with injected storage failures.
{
  let raw = null, failRead = false, failWrite = false;
  const storage = {
    getItem() { if (failRead) throw Error('read'); return raw; },
    setItem(_key, value) { if (failWrite) throw Error('quota'); raw = value; }
  };
  const source = read('../src/js/sync/unsent-queue.js');
  const q = new Function('localStorage', source.replace(/^export /gm, '') +
    ';return {putUnsent,listUnsent,removeUnsentIfMatching,acknowledgeUnsentEntries,replaceUnsentIfMatching,clearUnsentForProject};')(storage);
  const base = {projectId:'P',recordType:'material',recordId:'M'};
  assert.equal(q.listUnsent().length,0);
  const a = q.putUnsent({...base,record:{sampleCount:1}});
  const b = q.putUnsent({...base,record:{sampleCount:3}});
  assert.equal(q.listUnsent().length,1);
  assert.equal(q.removeUnsentIfMatching(a),false);
  assert.equal(q.listUnsent()[0].record.sampleCount,3);
  failWrite = true;
  assert.throws(()=>q.putUnsent({...base,record:{sampleCount:4}}),{name:'UnsentStorageError'});
  assert.throws(()=>q.removeUnsentIfMatching(b),{name:'UnsentStorageError'});
  assert.throws(()=>q.clearUnsentForProject('P'),{name:'UnsentStorageError'});
  assert.equal(q.listUnsent()[0].record.sampleCount,3);
  failWrite = false;
  assert.equal(q.removeUnsentIfMatching(b),true);
  const deleted=q.putUnsent({...base,operation:'delete'});
  const recreated=q.putUnsent({...base,record:{sampleCount:5}});
  assert.equal(q.removeUnsentIfMatching(deleted),false);
  assert.equal(q.removeUnsentIfMatching(recreated),true);
  const project={projectId:'P',recordType:'project',recordId:'P'};
  const initial=q.putUnsent({...project,record:{createdAt:'t',boardSettings:{a:1}},meta:{initializeChangeLog:true}});
  const changed=q.putUnsent({...project,record:{boardSettings:{b:2}},meta:{partialProjectMetadata:true}});
  assert.deepEqual(changed.record.boardSettings,{a:1,b:2});
  assert.equal(q.replaceUnsentIfMatching(initial,null),false);
  failWrite=true;
  assert.throws(()=>q.replaceUnsentIfMatching(changed,{record:changed.meta.subsequentPatch,meta:{partialProjectMetadata:true}}));
  assert.deepEqual(q.listUnsent()[0],changed);
  failWrite=false;
  assert.equal(q.replaceUnsentIfMatching(changed,{record:changed.meta.subsequentPatch,meta:{partialProjectMetadata:true}}),true);
  assert.deepEqual(q.listUnsent()[0].record,{boardSettings:{b:2}});
  const saved=raw;
  failRead=true;
  assert.throws(()=>q.listUnsent(),{name:'UnsentStorageError'});
  assert.throws(()=>q.putUnsent({...base,record:{}}),{name:'UnsentStorageError'});
  assert.equal(raw,saved);
  failRead=false;
  raw='{broken';
  assert.throws(()=>q.putUnsent({...base,record:{}}),{name:'UnsentStorageError'});
  assert.equal(raw,'{broken');
  raw='{}';
  assert.throws(()=>q.listUnsent(),{name:'UnsentStorageError'});
  raw=saved;
  const item=q.listUnsent()[0];
  assert.equal(q.acknowledgeUnsentEntries([{...item,environment:'test'}]),0);
  assert.equal(q.acknowledgeUnsentEntries([item]),1);
  console.log('Unsent queue regression: persistence, acknowledgement, replacement PASS');
}

// Sync status must remain readable even when the queue cannot be read.
{
  const source = read('../src/js/sync/sync-status.js').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  const status = new Function('listUnsent','getCurrentProject','getOpenProjectId','localStorage','navigator','getLocalSnapshotWriteError',
    source+';return {getSyncStatus};')(
    ()=>{throw Error('queue unreadable')}, ()=>({projectId:'P'}), ()=> 'P',
    {getItem:()=>null}, {onLine:true}, ()=>null);
  const state = status.getSyncStatus();
  assert.equal(state.unsentCount,null);
  assert.equal(state.lamp,'error');
  assert.ok(state.queueReadError);
  console.log('Sync status remains readable on queue failure PASS');
}

 // Delayed settings sends must read the current queue, never register a stale patch.
 {
   const source = read('../src/js/settings/settings-controller.js');
   const start = source.indexOf('function scheduleProjectMetadataPersist(');
   const end = source.indexOf('function currentBoardSettingsPayload(',start);
   assert.ok(start>=0 && end>start);
   let queued = {}, callback, sent, puts=0;
   const timers = new Map();
   const schedule = new Function('projectMetadataSaveTimers','putUnsent','window','syncQueuedProjectMetadataOnRecovery','refreshSyncStatusFields',
     source.slice(start,end)+';return scheduleProjectMetadataPersist;')(
     timers, entry=>{puts++; queued={...queued,...entry.record}},
     {setTimeout:fn=>{callback=fn;return 1},clearTimeout:()=>{},alert:()=>{}},
     async ()=>{sent={...queued};return {ok:true}}, ()=>{});
   schedule({projectId:'P'}, {projectName:'old'});
   queued.projectName='new';
   callback();
   assert.equal(puts,1);
   assert.equal(sent.projectName,'new');
   console.log('Delayed settings send preserves newer queued edit PASS');
 }

{
  const source = read('../src/js/firestore/firestore-repository.js');
  const helperStart = source.indexOf('function relatedOperationId(');
  const helperEnd = source.indexOf('async function commitRecordEntries(',helperStart);
  const start = source.indexOf('function writeWithQueue(');
  const end = source.indexOf('function normalizeBoardSettings(',start);
  assert.ok(helperStart>=0 && helperEnd>helperStart && start>=0 && end>start);
  const entries = new Map(), sent = [];
  let release;
  let chain = new Promise(resolve=>{release=resolve;});
  const api = new Function('putUnsent','listUnsent','enqueueRepositoryWrite','commitRecordEntries','isManualOffline','isNetworkOnline','syncDiagnosticLog','markError','beginFirestoreActivity','endFirestoreActivity','retryPastUnsent','PASSIVE_RETRY_LIMIT',
    (source.slice(helperStart,helperEnd)+source.slice(start,end)).replace(/^export /gm,'')+';return {saveFinishRecord,saveMaterialRecord,savePhotoRecord,deleteFinishRecord};')(
    entry=>{const saved=JSON.parse(JSON.stringify(entry));entries.set(entry.recordType+'|'+entry.recordId,saved);return saved;},
    ()=>[...entries.values()],
    run=>{const next=chain.then(run,run);chain=next.catch(()=>{});return next;},
    async batch=>{sent.push(...batch);for(const item of batch){const key=item.recordType+'|'+item.recordId;if(entries.get(key)===item)entries.delete(key);}return {ok:true,committedEntries:batch};},
    ()=>false,()=>true,()=>{},()=>{},()=>{},()=>{},async()=>({ok:true,sent:0}),3);
  const first=api.saveFinishRecord({projectId:'P',record:{finishId:'F',value:'old'}});
  const second=api.saveFinishRecord({projectId:'P',record:{finishId:'F',value:'new'}});
  const third=api.saveMaterialRecord({projectId:'P',record:{materialId:'M',name:'material'}});
  const fourth=api.savePhotoRecord({projectId:'P',record:{photoId:'X'}});
  assert.equal(entries.size,3);
  assert.equal(entries.get('finish|F').record.value,'new');
  assert.equal(sent.length,0);
  release();
  await Promise.all([first,second,third,fourth]);
  assert.equal(sent.filter(item=>item.recordType==='finish').length,1);
  assert.equal(sent.find(item=>item.recordType==='finish').record.value,'new');
  assert.equal(entries.size,0);
  console.log('Local queue persists immediately despite blocked network chain PASS');
}

{
  const source=read('../src/js/projects/project-store.js').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  let raw=null, fail=false;
  const api=new Function('sampleProject','formatSampleProjectName','syncDiagnosticLog','localStorage','subscribeUnsentDurableChanges',
    source+';return {saveProjectSnapshotWithStatus,requireProjectSnapshot,getProject};')(
    {projectId:'sample',isSample:true},()=>'',()=>{},
    {getItem:()=>raw,setItem:(_key,value)=>{if(fail)throw Error('quota');raw=value;}},()=>()=>{});
  const project={projectId:'P'};
  assert.equal(api.saveProjectSnapshotWithStatus({project}).persisted,true);
  const disk=raw;
  fail=true;
  assert.throws(()=>api.requireProjectSnapshot({project:{projectId:'Q'}}),{name:'ProjectSnapshotStorageError'});
  assert.equal(api.getProject('Q'),null);
  assert.equal(raw,disk);
  assert.equal(api.saveProjectSnapshotWithStatus({project,materialRecords:[{materialId:'M'}]}).persisted,false);
  assert.equal(api.getProject('P').materialRecords.length,0);
  assert.equal(raw,disk);
  fail=false;
  assert.equal(api.saveProjectSnapshotWithStatus({project,materialRecords:[{materialId:'M'}]}).persisted,true);
  assert.equal(JSON.parse(raw)[0].materialRecords[0].materialId,'M');
  console.log('Snapshot durability contract and recovery PASS');
}

{
  const source=read('../src/js/projects/project-session.js');
  const start=source.indexOf('export async function saveCurrentProjectSessionWithStatus(');
  const end=source.indexOf('function refreshDerivedFinishInputIds(',start);
  const close=source.indexOf('export async function closeProjectSession(');
  assert.ok(start>=0 && end>start && close>end);
  let persisted=false, pending=false, current={projectId:'P'}, resets=0, alerts=0, c8Reconciles=0, c8Closes=0;
  const records={exportSnapshot:()=>[]};
  const api=new Function('getCurrentProject','hasPendingMaterialEdits','saveProjectSnapshotWithStatus','finishRecordStore','materialRecordStore','photoRecordStore','resetFinishTableExternalRefresh','resetFinishTableScrollState','resetPhotoUiStateForProject','setCurrentProject','activateProjectSyncStatus','reconcileC8AppProjectSession','closeC8AppProjectSession','window',
    (source.slice(start,end)+source.slice(close)).replace(/^export /gm,'')+';return {saveCurrentProjectSessionWithStatus,closeProjectSession};')(
    ()=>current,()=>pending,options=>({snapshot:options,persisted}),records,records,records,
    ()=>resets++,()=>resets++,()=>resets++,value=>{current=value;},()=>{},async()=>{c8Reconciles++;},async()=>{c8Closes++;}, {alert:()=>alerts++});
  assert.equal(await api.closeProjectSession(),false);
  assert.equal(current.projectId,'P');
  assert.equal(resets,0);
  assert.equal(alerts,1);
  persisted=true;
  pending=true;
  assert.equal(await api.closeProjectSession(),false);
  assert.equal(current.projectId,'P');
  assert.equal(resets,0);
  pending=false;
  assert.equal(await api.closeProjectSession(),true);
  assert.equal(current,null);
  assert.equal(resets,3);
  assert.equal(c8Reconciles,1);
  assert.equal(c8Closes,1);
  assert.equal((await api.saveCurrentProjectSessionWithStatus()).skipped,true);
  console.log('Session close retains current data on snapshot failure or pending edit PASS');

  current={projectId:'P'};
  let resolveSave;
  const delayed=new Function('getCurrentProject','hasPendingMaterialEdits','saveProjectSnapshotWithStatus','finishRecordStore','materialRecordStore','photoRecordStore','resetFinishTableExternalRefresh','resetFinishTableScrollState','resetPhotoUiStateForProject','setCurrentProject','activateProjectSyncStatus','reconcileC8AppProjectSession','closeC8AppProjectSession','window',
    (source.slice(start,end)+source.slice(close)).replace(/^export /gm,'')+';return {closeProjectSession};')(
    ()=>current,()=>false,()=>new Promise(resolve=>{resolveSave=resolve;}),records,records,records,
    ()=>resets++,()=>resets++,()=>resets++,value=>{current=value;},()=>{},async()=>{},async()=>{}, {alert:()=>alerts++});
  const pendingClose=delayed.closeProjectSession();
  assert.equal(current.projectId,'P','a pending durable save cannot close the project');
  resolveSave({persisted:false});
  assert.equal(await pendingClose,false);
  assert.equal(current.projectId,'P','a failed asynchronous save retains the project');
  const successfulClose=delayed.closeProjectSession();
  assert.equal(current.projectId,'P');
  resolveSave({persisted:true});
  assert.equal(await successfulClose,true);
  assert.equal(current,null);

  current={projectId:'P'};
  const staleClose=delayed.closeProjectSession();
  current={projectId:'Q'};
  resolveSave({persisted:true});
  assert.equal(await staleClose,false);
  assert.equal(current.projectId,'Q','late save must not close a different project');

  current={projectId:'P'};
  const rejecting=new Function('getCurrentProject','hasPendingMaterialEdits','saveProjectSnapshotWithStatus','finishRecordStore','materialRecordStore','photoRecordStore','resetFinishTableExternalRefresh','resetFinishTableScrollState','resetPhotoUiStateForProject','setCurrentProject','activateProjectSyncStatus','reconcileC8AppProjectSession','closeC8AppProjectSession','window',
    (source.slice(start,end)+source.slice(close)).replace(/^export /gm,'')+';return {closeProjectSession};')(
    ()=>current,()=>false,async()=>{throw Error('quota');},records,records,records,
    ()=>resets++,()=>resets++,()=>resets++,value=>{current=value;},()=>{},async()=>{},async()=>{}, {alert:()=>alerts++});
  const oldError=console.error;
  try { console.error=()=>{}; assert.equal(await rejecting.closeProjectSession(),false); }
  finally { console.error=oldError; }
  assert.equal(current.projectId,'P','a rejected save cannot close the project');
}

{
  const source=read('../src/js/home/home-return-control.js').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  let persisted=false, navigations=0, click;
  const button={dataset:{},setAttribute(){},addEventListener(_name,handler){click=handler;}};
  const document={querySelector:()=>({querySelector:()=>null,prepend(){}}),createElement:()=>button};
  new Function('document','closeProjectSession','openHomePage',source+';ensureHomeReturnControl();')(
    document,()=>persisted,()=>navigations++);
  await click();
  assert.equal(navigations,0);
  persisted=true;
  await click();
  assert.equal(navigations,1);
  let finishClose;
  new Function('document','closeProjectSession','openHomePage',source+';ensureHomeReturnControl();')(
    document,()=>new Promise(resolve=>{finishClose=resolve;}),()=>navigations++);
  const first=click();
  assert.equal(button.disabled,true);
  await click();
  assert.equal(navigations,1,'double click cannot navigate before durable close');
  finishClose(false);
  await first;
  assert.equal(button.disabled,false);
  assert.equal(navigations,1);
  console.log('Home navigation requires successful session close PASS');
}

{
  const source=read('../src/js/projects/project-controller.js');
  const start=source.indexOf('export async function openProjectById(');
  const end=source.indexOf('\n/**',start);
  assert.ok(start>=0 && end>start);
  let resolveSave,stops=0,opens=0,alerts=0,currentId='P';
  const open=new Function('getCurrentProject','saveCurrentProjectSessionWithStatus',
    'stopProjectRecordStream','getProject','openProjectSession','markLocalOnly',
    'openFirestoreProjectSession','markError','console','window',
    source.slice(start,end).replace(/^export /,'')+';return openProjectById;')(
    ()=>({projectId:currentId}),()=>new Promise(resolve=>{resolveSave=resolve;}),
    ()=>stops++,()=>({project:{projectId:'T',isSample:true}}),()=>opens++,()=>{},
    async()=>{throw Error('network must not run');},()=>{},console,{alert:()=>alerts++});
  const blocked=open('T');
  assert.equal(stops,0,'a pending save keeps the current subscription');
  assert.equal(opens,0,'the target cannot open before saving');
  resolveSave({persisted:false});
  await blocked;
  assert.equal(stops,0);
  assert.equal(opens,0);
  assert.equal(alerts,1);
  const allowed=open('T');
  assert.equal(opens,0);
  resolveSave({persisted:true});
  await allowed;
  assert.equal(stops,1);
  assert.equal(opens,1);
  const stale=open('T');
  currentId='Q';
  resolveSave({persisted:true});
  await stale;
  assert.equal(stops,1,'a late save cannot stop a different project stream');
  assert.equal(opens,1);
  console.log('Project switching awaits the durable save before closing the old stream PASS');
}

{
  const source=read('../src/js/photos/photo-record-actions.js');
  const helper=source.slice(source.indexOf('function queuePhotoMetadataPersistence('),source.indexOf('export async function importPickedPhotoFiles('));
  const actions=source.slice(source.indexOf('export async function deletePhotos(')).replace(/^export /gm,'');
  let records=[
    {photoId:'A',photoType:'visual',isRepresentative:true,deleted:false,fieldEditedAt:{}},
    {photoId:'B',photoType:'visual',isRepresentative:false,deleted:false,fieldEditedAt:{}}
  ];
  const storedGroups=[], queuedGroups=[], removed=[];
  const clone=()=>records.map(record=>({...record,fieldEditedAt:{...(record.fieldEditedAt||{})}}));
  const store={
    get:id=>records.find(x=>x.photoId===id),
    getAll:()=>records,
    exportSnapshot:()=>clone(),
    replaceAll:snapshot=>{records=snapshot.map(record=>({...record}));},
    batch:fn=>fn(),
    markDeleted:id=>{
      records=records.map(x=>x.photoId===id?{...x,deleted:true,isRepresentative:false}:x);
      const active=records.find(x=>!x.deleted);
      if(active&&!records.some(x=>!x.deleted&&x.isRepresentative)) active.isRepresentative=true;
    },
    setRepresentative:id=>{records=records.map(x=>({...x,isRepresentative:!x.deleted&&x.photoId===id}));return true;},
    set:record=>{records=records.map(x=>x.photoId===record.photoId?record:x);return record;}
  };
  const api=new Function(
    'getCurrentProject','photoRecordStore','removePhotoPreview','touchFieldEditedAt',
    'updateCameraPhotoRecord','saveCameraPhotoRecords','persistPhotoForProject','queueRelatedRecordsForProject','syncDiagnosticLog',
    helper+actions+';return {deletePhotos,setRepresentativePhoto};'
  )(
    ()=>({projectId:'P'}),store,id=>removed.push(id),(meta,fields)=>({...meta,touched:fields}),
    async()=>{},async group=>storedGroups.push(group.map(x=>x.photoId)),
    ()=>new Promise(()=>{}),(project,entries,source)=>{queuedGroups.push({project,entries,source});return {queuedCount:entries.length};},()=>{}
  );
  const representative=await api.setRepresentativePhoto('B');
  assert.equal(representative.length,2);
  assert.deepEqual(storedGroups[0].sort(),['A','B']);
  assert.equal(queuedGroups[0].entries.length,2);
  const deleted=await api.deletePhotos(['B']);
  assert.equal(deleted.length,2);
  assert.deepEqual(storedGroups[1].sort(),['A','B']);
  assert.equal(queuedGroups[1].entries.length,2);
  assert.deepEqual(removed,['B']);
  assert.ok(queuedGroups.every(group=>group.project.projectId==='P'));
  console.log('Photo delete and representative changes persist and queue as atomic groups PASS');
}

// The adapter must invoke the local queue phase before waiting for older writes.
{
  const source=read('../src/js/sync/project-record-persistence.js');
  const start=source.indexOf('export async function persistProjectMetadataForProject(');
  const end=source.indexOf('export function readProjectMetadataForProject(',start);
  let release, registered=[];
  const blocked=new Promise(resolve=>{release=resolve;});
  const persist=new Function('shouldSyncProject','saveProjectMetadata','enqueue','reconcileC8AppProjectSession',
    source.slice(start,end).replace(/^export /gm,'')+';return persistProjectMetadataForProject;')(
    p=>!!p?.projectId&&!p.isSample,(project,options)=>{registered.push({project,options});return Promise.resolve({ok:true});},
    run=>blocked.then(run),async()=>({snapshot:{project:{projectId:'P'}}}));
  const request=persist({projectId:'P'},{initializeChangeLog:true});
  assert.equal(registered.length,1);
  assert.equal(registered[0].options.initializeChangeLog,true);
  release();
  assert.equal((await request).ok,true);
  console.log('Project metadata registers before prior network writes complete PASS');
}
// Reload fresh module instances using only persisted storage, without pagehide.
{
  const queueSource=read('../src/js/sync/unsent-queue.js').replace(/^export /gm,'');
  const projectSource=read('../src/js/projects/project-store.js').replace(/^import .*;$/gm,'').replace(/^export /gm,'');
  const disk=new Map();
  const storage={getItem:key=>disk.get(key)??null,setItem:(key,value)=>disk.set(key,value)};
  const loadQueue=()=>new Function('localStorage',queueSource+';return {putUnsent,listUnsent,acknowledgeUnsentEntries};')(storage);
  const loadProjects=()=>new Function('sampleProject','formatSampleProjectName','syncDiagnosticLog','localStorage','subscribeUnsentDurableChanges',
    projectSource+';return {saveProjectSnapshotWithStatus,getProject};')({projectId:'sample',isSample:true},()=>'',()=>{},storage,()=>()=>{});
  const project={projectId:'P'};
  const p=loadProjects();
  assert.equal(p.saveProjectSnapshotWithStatus({project,materialRecords:[{materialId:'M',sampleCount:0}]}).persisted,true);
  const q=loadQueue();
  const old=q.putUnsent({projectId:'P',recordType:'material',recordId:'M',record:{materialId:'M',sampleCount:1}});
  q.putUnsent({projectId:'P',recordType:'material',recordId:'M',record:{materialId:'M',sampleCount:3}});
  q.putUnsent({projectId:'P',recordType:'finish',recordId:'F',operation:'delete'});
  q.putUnsent({projectId:'P',recordType:'photo',recordId:'X',record:{photoId:'X'}});
  const restarted=loadQueue();
  assert.equal(loadProjects().getProject('P').materialRecords[0].sampleCount,0);
  assert.equal(restarted.listUnsent({projectId:'P'}).length,3);
  assert.equal(restarted.listUnsent().find(x=>x.recordType==='material').record.sampleCount,3);
  assert.equal(restarted.listUnsent().find(x=>x.recordType==='finish').operation,'delete');
  assert.equal(restarted.acknowledgeUnsentEntries([old]),0);
  console.log('Fresh module restart retains latest unsent records without pagehide PASS');
}

{
  const source=read('../src/js/photos/photo-local-store.js');
  const start=source.indexOf('export async function saveCapturedPhoto(');
  const end=source.indexOf('export async function updateCameraPhotoRecord(',start);
  assert.ok(start>=0 && end>start);
  let fail=true, notified=0, calls=[];
  const save=new Function('resolveProjectId','saveEditedPhotoLocally','publish',
    source.slice(start,end).replace(/^export /gm,'')+';return saveCapturedPhoto;')(
    id=>id||'P',async args=>{calls.push(args);if(fail)throw Error('transaction aborted');},()=>notified++);
  const record={photoId:'X',fileName:'x.jpg',capturedAt:'2026-01-01T00:00:00Z'};
  const originalBlob=new Blob(['original']),completedBlob=new Blob(['completed']);
  const input={record,originalBlob,completedBlob};
  await assert.rejects(save(input),/transaction aborted/);
  assert.equal(notified,0);
  fail=false;
  await save(input);
  assert.equal(calls.length,2);
  assert.deepEqual(calls[1].records,[record]);
  assert.equal(calls[1].originalBlob,originalBlob);
  assert.equal(calls[1].completedBlob,completedBlob);
  assert.equal(calls[1].projectId,'P');
  assert.equal(calls[1].editedAt,record.capturedAt);
  assert.equal(notified,1);
  console.log('Capture uses single local image/record transaction and publishes only on success PASS');
}

{
  const source=read('../src/js/sync/unsent-queue.js').replace(/^export /gm,'');
  let raw=null, writes=0, fail=false;
  const q=new Function('localStorage',source+';return {putUnsent,putUnsentBatch,listUnsent};')({
    getItem:()=>raw,setItem:(_key,value)=>{if(fail)throw Error('quota');raw=value;writes++;}
  });
  const entries=[
    {projectId:'P',recordType:'material',recordId:'M',record:{materialId:'M'}},
    {projectId:'P',recordType:'finish',recordId:'F',record:{finishId:'F',materialId:'M'}},
    {projectId:'P',recordType:'photo',recordId:'X',record:{photoId:'X',materialId:'M'}}
  ];
  fail=true;
  assert.throws(()=>q.putUnsentBatch(entries),{name:'UnsentStorageError'});
  assert.equal(q.listUnsent().length,0);
  fail=false;
  assert.throws(()=>q.putUnsentBatch([...entries,{projectId:'P'}]));
  assert.equal(q.listUnsent().length,0);
  assert.equal(writes,0);
  assert.equal(q.putUnsentBatch(entries).length,3);
  assert.equal(writes,1);
  assert.equal(q.listUnsent().length,3);
  console.log('Related record queue registration is all-or-nothing PASS');
}

{
  const source=read('../src/js/sync/project-record-persistence.js');
  const start=source.indexOf('export function queueRelatedRecordsForProject(');
  const end=source.indexOf('export const PROJECT_BULK_SYNC_BATCH_SIZE',start);
  let entries=[], sends=0, fail=true;
  let seq=0;
  const queue=new Function(
    'shouldSyncProject','projectEnvironment','relatedOperationWriteCost','RELATED_OPERATION_MAX_WRITES','nextRelatedOperationId','putUnsentBatch','syncQueuedRecordsOnRecovery','commitC8AppRecordEdits',
    source.slice(start,end).replace(/^export /gm,'')+';return queueRelatedRecordsForProject;'
  )(
    p=>!p.isSample,
    ()=> 'production',
    batch=>batch.reduce((n,e)=>n+(e.recordType==='finish'?2:1),0),
    450,
    ()=> 'G-'+(++seq),
    batch=>{if(fail)throw Error('quota');entries=batch;return batch;},
    ()=>{sends++;return new Promise(()=>{});},()=>Promise.resolve({})
  );
  const records=[{recordType:'material',recordId:'M',record:{materialId:'M'}},{recordType:'finish',recordId:'F',record:{finishId:'F',materialId:'M'}}];
  assert.throws(()=>queue({projectId:'P'},records),/quota/);
  assert.equal(sends,0);
  fail=false;
  const queued=queue({projectId:'P'},records);
  assert.equal(queued.queuedCount,2);
  await queued;
  assert.equal(entries.length,2);
  assert.equal(sends,1);
  console.log('Related record operation completes after durable queue registration PASS');
}


// Related operations must use the same sparse finish decision and roll back if durable queue registration fails.
{
  const sparseSource=read('../src/js/finish-table/finish-table-persistence.js');
  const sparseStart=sparseSource.indexOf('export function sparseFinishEntry(');
  const sparseEnd=sparseSource.indexOf('export function persistSparseFinishRecord(',sparseStart);
  assert.ok(sparseStart>=0 && sparseEnd>sparseStart);
  const sparse=new Function('finishRecordStore','shouldKeepSparseFinishRecord','hasKnownFinishRecord',
    sparseSource.slice(sparseStart,sparseEnd).replace(/^export /gm,'')+';return sparseFinishEntry;')(
      {getAll:()=>[]},
      record=>Boolean(record.keep),
      (_projectId,finishId)=>finishId==='KNOWN'
    );
  const project={projectId:'P'};
  assert.equal(sparse(project,{finishId:'EMPTY'},[]),null);
  assert.equal(sparse(project,{finishId:'SET',keep:true},[]).operation,'set');
  assert.equal(sparse(project,{finishId:'KNOWN'},[]).operation,'delete');
  assert.equal(sparse(project,{finishId:'RESET'},[],{finishId:'RESET',keep:true},[{finishId:'RESET',keep:true}]).operation,'delete');

  const opSource=read('../src/js/materials/material-operations.js');
  const opStart=opSource.indexOf('async function persistOperationSnapshotDiff(');
  const opEnd=opSource.indexOf('/**\n * active建材だけを建材No.順に並べて返す内部helper。',opStart);
  assert.ok(opStart>=0 && opEnd>opStart);
  const snapshots={
    finish:[{finishId:'F',materialId:'M'}],
    material:[{materialId:'M'}],
    photo:[]
  };
  let rolledBack=0;
  const fn=new Function(
    'getCurrentProject','finishRecordStore','materialRecordStore','photoRecordStore','recordMap','changedRecords','sparseFinishEntry','queueRelatedRecordsForProject','rollbackOperationSnapshot',
    opSource.slice(opStart,opEnd)+';return persistOperationSnapshotDiff;'
  )(
    ()=>project,
    {exportSnapshot:()=>snapshots.finish},
    {exportSnapshot:()=>snapshots.material},
    {exportSnapshot:()=>snapshots.photo},
    (records,idField)=>new Map(records.map(record=>[String(record[idField]||''),record])),
    (_before,after)=>after,
    (_project,record)=>({recordType:'finish',recordId:record.finishId,operation:'set',record}),
    ()=>{throw Error('quota');},
    ()=>{rolledBack++;}
  );
  await assert.rejects(fn({finishRecords:[],materialRecords:[],photoRecords:[]},'test-related-operation'),/操作前の状態へ戻しました/);
  assert.equal(rolledBack,1);
  console.log('Related sparse persistence and rollback regression PASS');
}

// Finish registration must suppress intermediate writes and commit final finish/material state together.
{
  const source=read('../src/js/finish-table/finish-table-cell-actions.js');
  const start=source.indexOf('export async function registerMaterialForCell(');
  assert.ok(start>=0);
  const body=source.slice(start);
  assert.ok(body.includes('persistFinish: false'));
  assert.ok(body.includes('persistMaterialDerived: false'));
  assert.ok(body.includes('queueRelatedRecordsForProject('));
  assert.ok(body.includes('materialRecordStore.exportSnapshot()'));
  assert.ok(body.includes('finishRecordStore.replaceAll(beforeFinishRecords)'));
  assert.ok(body.includes('materialRecordStore.replaceAll(beforeMaterialRecords)'));
  assert.ok(!body.includes('persistMaterialForProject('));
  console.log('Finish/material registration queues only after the related Store state is complete PASS');
}

// Room copy must batch finish sparse operations and derived material changes.
{
  const source=read('../src/js/finish-table/finish-table-room-copy.js');
  assert.ok(source.includes('finishStructureEntries(project, beforeFinish, afterFinish)'));
  assert.ok(source.includes('changedMaterialEntries(beforeMaterial)'));
  assert.ok(source.includes("refreshMaterialUsageDerivedFields('room-copy', { persist: false })"));
  assert.ok(source.includes("queueRelatedRecordsForProject(project, entries, source)"));
  assert.ok(source.includes('finishRecordStore.replaceAll(beforeFinish)'));
  assert.ok(source.includes('materialRecordStore.replaceAll(beforeMaterial)'));
  console.log('Room copy commits finish and derived material changes as one queue group PASS');
}


// Q-12: Undo/Redo must commit only changed Record IDs and preserve cursor on conflict.
{
  const persistence=read('../src/js/finish-table/finish-table-history-persistence.js');
  const history=read('../src/js/finish-table/finish-table-history.js');
  assert.ok(persistence.includes('queueRelatedRecordsForProject(project,[...finishEntries,...materialEntries],source)'));
  assert.ok(persistence.includes('planHistoryStep(entry,direction,current)'));
  assert.ok(!persistence.includes('finishRecordStore.replaceAll('));
  assert.ok(!persistence.includes('materialRecordStore.replaceAll('));
  assert.ok(persistence.includes("status:'deleted'"));
  assert.ok(persistence.includes("operation:'set'"));
  assert.ok(history.includes('peekUndo()'));
  assert.ok(history.includes('commitUndo(entry, actualSnapshot)'));
  const controller=read('../src/js/finish-table/finish-table-controller.js');
  assert.ok(controller.includes('persistUndoRedoSnapshotDiff(entry,direction,source)'));
  assert.ok(controller.includes('commitUndo(entry,result.snapshot)'));
  assert.ok(controller.includes('commitRedo(entry,result.snapshot)'));
  console.log('Q-12 diff-only Undo/Redo and cursor durability contract PASS');
}

// Completed-photo edits can affect representative records too; metadata must queue as one group.
{
  const source=read('../src/js/photos/photo-completed-update.js');
  assert.ok(source.includes('function queueMetadataGroup('));
  assert.ok(source.includes('queueRelatedRecordsForProject('));
  assert.ok(source.includes('const persistedRecords = ordered.map('));
  assert.ok(!source.includes('ordered.forEach((record) => {\n      queueMetadata('));
  console.log('Completed photo edit queues all affected metadata as one group PASS');
}


// Related operation metadata must survive newer edits and retry selection must not split a group.
{
  const queueSource=read('../src/js/sync/unsent-queue.js').replace(/^export /gm,'');
  let raw=null;
  const q=new Function('localStorage',queueSource+';return {putUnsent,putUnsentBatch,listUnsent};')({
    getItem:()=>raw,
    setItem:(_key,value)=>{raw=value;}
  });
  q.putUnsentBatch([
    {projectId:'P',recordType:'material',recordId:'M',record:{materialId:'M'},meta:{relatedOperationId:'G1'}},
    {projectId:'P',recordType:'finish',recordId:'F',record:{finishId:'F'},meta:{relatedOperationId:'G1'}}
  ]);
  q.putUnsent({projectId:'P',recordType:'finish',recordId:'F',record:{finishId:'F',value:'new'}});
  const after=q.listUnsent({projectId:'P'});
  assert.equal(after.find(x=>x.recordId==='F').meta.relatedOperationId,'G1');

  const repo=read('../src/js/firestore/firestore-repository.js');
  const helperStart=repo.indexOf('function relatedOperationId(');
  const helperEnd=repo.indexOf('async function commitRemoteRecordEntries(',helperStart);
  assert.ok(helperStart>=0 && helperEnd>helperStart);
  const legacyGroup=new Function(
    repo.slice(helperStart,helperEnd)+';return {entriesForPendingRecord};'
  )();
  // The retry selector has moved to the shared queue module so C8 and legacy
  // both use exactly the same group-safety behavior.
  const select=new Function('localStorage',
    queueSource+';return {selectUnsentRetryEntries};'
  )({getItem:()=>raw,setItem:(_key,value)=>{raw=value;}});
  const items=[
    {recordId:'A',meta:{}},
    {recordId:'B',meta:{relatedOperationId:'G2'}},
    {recordId:'C',meta:{relatedOperationId:'G2'}},
    {recordId:'D',meta:{}}
  ];
  assert.deepEqual(select.selectUnsentRetryEntries(items,items,50).map(x=>x.recordId),['A']);
  assert.deepEqual(select.selectUnsentRetryEntries(items,items.slice(1),1).map(x=>x.recordId),['B','C']);
  assert.deepEqual(legacyGroup.entriesForPendingRecord(items,items[1]).map(x=>x.recordId),['B','C']);
  console.log('Related operation grouping survives newer edits and retry boundaries PASS');
}

// queueRelatedRecordsForProject must stamp one operation id across the whole group.
{
  const source=read('../src/js/sync/project-record-persistence.js');
  const start=source.indexOf('export function queueRelatedRecordsForProject(');
  const end=source.indexOf('export const PROJECT_BULK_SYNC_BATCH_SIZE',start);
  let saved=[];
  let seq=0;
  const fn=new Function(
    'shouldSyncProject','projectEnvironment','relatedOperationWriteCost','RELATED_OPERATION_MAX_WRITES','nextRelatedOperationId','putUnsentBatch','syncQueuedRecordsOnRecovery','commitC8AppRecordEdits',
    source.slice(start,end).replace(/^export /gm,'')+';return queueRelatedRecordsForProject;'
  )(
    p=>!!p.projectId&&!p.isSample,
    ()=> 'production',
    entries=>entries.reduce((n,e)=>n+(e.recordType==='finish'?2:1),0),
    450,
    ()=> 'GROUP-'+(++seq),
    entries=>{saved=entries;return entries;},
    ()=>Promise.resolve({ok:true}),()=>Promise.resolve({})
  );
  const result=fn({projectId:'P'},[
    {recordType:'material',recordId:'M',record:{materialId:'M'}},
    {recordType:'finish',recordId:'F',record:{finishId:'F'}}
  ],'test-group');
  assert.equal(result.relatedOperationId,'GROUP-1');
  assert.equal(new Set(saved.map(x=>x.meta.relatedOperationId)).size,1);
  assert.ok(saved.every(x=>x.meta.relatedOperationSource==='test-group'));
  console.log('Related queue stamps one durable operation id across all entries PASS');
}


// Sampling location changes must persist material + all affected photo records together.
{
  const source=read('../src/js/photos/sampling-location-change.js');
  assert.ok(source.includes('async function commitReflectedChange('));
  assert.ok(source.includes('async function commitRetakeChange('));
  assert.ok(source.includes('savePhotoOperationLocally({'));
  assert.ok(source.includes('queueRelatedRecordsForProject('));
  assert.ok(source.includes("recordType:'material'"));
  assert.ok(source.includes('...photoEntries(changedPhotos)'));
  assert.ok(source.includes('restoreSamplingLocalState({'));
  assert.ok(!source.includes('persistPhotoForProject'));
  console.log('Sampling location related records use one local and remote commit path PASS');
}

// Room number/name changes must queue the carrier and all derived material changes together.
{
  const source=read('../src/js/finish-table/finish-table-room-actions.js');
  assert.ok(source.includes("const materialIds = new Set(records.map(record => record.materialId).filter(Boolean))"));
  assert.ok(source.includes("refreshMaterialUsageDerivedFields('room-common-edit', { persist: false, materialIds })"));
  assert.ok(source.includes('sparseFinishEntry(project, carrier'));
  assert.ok(source.includes('materialRecordStore.exportSnapshot()'));
  assert.ok(source.includes("queueRelatedRecordsForProject("));
  assert.ok(source.includes('finishRecordStore.replaceAll(beforeAllRecords)'));
  assert.ok(source.includes('materialRecordStore.replaceAll(beforeMaterialRecords)'));
  console.log('Room field change queues finish carrier and derived materials together PASS');
}

// Completed-photo queue failure must restore previous Store records and local blobs.
{
  const source=read('../src/js/photos/photo-completed-update.js');
  assert.ok(source.includes("const previousCompletedBlob = await getPhotoBlob(photoId, 'completed')"));
  assert.ok(source.includes('photoRecordStore.replaceAll(beforeRecords)'));
  assert.ok(source.includes('await savePhotoOperationLocally({'));
  assert.ok(source.includes('setLocalPhotoPreview(photoId, previousCompletedBlob)'));
  console.log('Completed photo queue failure restores previous local state PASS');
}


// Phase 4: received data must be durable before any cursor can advance.
{
  const store=read('../src/js/projects/project-store.js');
  assert.ok(store.includes('export function updateProjectSyncMetaWithStatus('));
  assert.ok(store.includes("SYNC_META_PERSIST_ROLLBACK"));
  assert.ok(store.includes('entry.syncMeta = previousSyncMeta;'));

  const syncMeta=read('../src/js/projects/project-sync-meta.js');
  assert.ok(syncMeta.includes('export function persistProjectSyncProgress('));
  assert.ok(syncMeta.includes('updateProjectSyncMetaWithStatus(projectId'));
  assert.ok(syncMeta.includes("SYNC_PROGRESS_PERSIST_FAILED"));

  const apply=read('../src/js/projects/project-record-apply.js');
  assert.ok(apply.includes('durable: saved.persisted'));
  assert.ok(apply.includes('finishCachePersisted'));

  const controller=read('../src/js/projects/project-controller.js');
  assert.ok(controller.includes("if (!restoredSave.persisted)"));
  assert.ok(controller.includes("if (!receiveApplyResult.durable)"));
  assert.ok(controller.includes("if (!progressResult.persisted)"));
  assert.ok(controller.includes("if (!applyResult.durable)"));
  console.log('Phase4 sync cursor durability and catchup race protections PASS');
}

// Phase 4: finish full restore must bracket full read with change-log catchup.
{
  const source=read('../src/js/sync/project-record-persistence.js');
  const start=source.indexOf("const finishPromise = typeModes.finish === 'delta'");
  const end=source.indexOf('// Firestoreで確認できたRecordだけから次cursorを作る。',start);
  const block=source.slice(start,end);
  assert.ok(block.includes('readLatestFinishChangeCursor'));
  assert.ok(block.includes("readProjectRecordsOnce({"));
  assert.ok(block.includes('readFinishChangeLog({'));
  assert.ok(block.indexOf('readLatestFinishChangeCursor') < block.indexOf("readProjectRecordsOnce({"));
  assert.ok(block.indexOf("readProjectRecordsOnce({") < block.lastIndexOf('readFinishChangeLog({'));
  assert.ok(source.includes("finishHistoryMode = finishCatchup.changes?.length ? 'rebuilt+catchup' : 'rebuilt'"));
  assert.ok(source.includes("change?.operation === 'delete' || change?.changeType === 'removed'"));
  console.log('Finish full restore catches up changes that happen during the full read PASS');
}

// Phase 4: local edits during full catchup must force a reread instead of being overwritten.
{
  const queue=read('../src/js/sync/unsent-queue.js');
  assert.ok(queue.includes('let queueRevision = 0;'));
  assert.ok(queue.includes('export function getUnsentQueueRevision()'));
  assert.ok(queue.includes('queueRevision += 1;'));

  const persistence=read('../src/js/sync/project-record-persistence.js');
  assert.ok(persistence.includes('unsentRevision: getUnsentQueueRevision()'));

  const controller=read('../src/js/projects/project-controller.js');
  assert.ok(controller.includes('for (let attempt = 1; attempt <= 3; attempt += 1)'));
  assert.ok(controller.includes("SYNC_CATCHUP_RETRY_LOCAL_EDIT"));
  assert.ok(controller.includes('currentUnsentRevision === Number(remote.unsentRevision || 0)'));
  assert.ok(controller.includes("ProjectCatchupLocalEditRaceError"));
  console.log('Catchup rereads before full replacement when unsent queue changes PASS');
}

// Phase 4: finish sparse-cache failure must not persist a newer finish cursor.
{
  const persistence=read('../src/js/sync/project-record-persistence.js');
  assert.ok(persistence.includes("return persistSparseCache();"));
  assert.ok(persistence.includes('finishCachePersisted'));
  assert.ok(persistence.includes("applyResult?.finishCachePersisted !== false"));

  const controller=read('../src/js/projects/project-controller.js');
  assert.ok(controller.includes("remote.finishCachePersisted === false"));
  assert.ok(controller.includes('durableFinishChangeCursor'));
  assert.ok(controller.includes('progressResult.finishChangeCursor'));
  console.log('Finish cursor stays behind when sparse-cache persistence fails PASS');
}

// Q-12: material created in this operation becomes a tombstone, not a physical delete.
{
  const source=read('../src/js/finish-table/finish-table-history-persistence.js');
  assert.ok(source.includes("next=stamp({...current,status:'deleted'},fields)"));
  assert.ok(source.includes("recordType:'material', recordId:update.id, operation:'set'"));
  assert.ok(!source.includes("recordType:'material',recordId:update.id,operation:'delete'"));
  console.log('Q-12 material tombstone delta remains syncable PASS');
}

// Phase 4: only confirmed finish baselines may be persisted and used for delta restore.
{
  const source=read('../src/js/sync/project-record-persistence.js');
  assert.ok(source.includes('const knownFinishBaselineProjects = new Set();'));
  assert.ok(source.includes('knownFinishBaselineProjects.forEach((projectId) => {'));
  assert.ok(source.includes('knownFinishBaselineProjects.add(String(projectId));'));
  assert.ok(source.includes('knownFinishBaselineProjects.add(id);'));
  assert.ok(source.includes('hasKnownFinishBaseline(projectId)'));
  assert.ok(source.includes('&& hasKnownFinishBaseline(projectId)'));
  console.log('Finish delta restore requires a confirmed sparse baseline PASS');
}

// Phase 4: received project metadata must roll back on local persistence failure.
{
  const store=read('../src/js/projects/project-store.js');
  assert.ok(store.includes('export function updateProjectFieldsWithStatus('));
  assert.ok(store.includes("PROJECT_FIELDS_PERSIST_ROLLBACK"));
  assert.ok(store.includes('entry.project = previousProject;'));

  const controller=read('../src/js/projects/project-controller.js');
  assert.ok(controller.includes('updateProjectFieldsWithStatus(project.projectId, project)'));
  assert.ok(controller.includes("受信した案件情報を端末へ保存できませんでした。"));
  assert.ok(controller.includes("markError(new Error('受信した案件情報を端末へ保存できませんでした。'))"));
  console.log('Received project metadata requires durable local persistence PASS');
}

// Phase 4: restart photo recovery must prefer durable IndexedDB edits and requeue them.
{
  const controller=read('../src/js/projects/project-controller.js');
  const start=controller.indexOf('async function recoverCommittedLocalPhotos(');
  const end=controller.indexOf('async function openFirestoreProjectSession(',start);
  const block=controller.slice(start,end);
  assert.ok(block.includes('getSavedCameraPhotosForProject(projectId)'));
  assert.ok(block.includes("if (!previous && localBlobUploadStatus !== 'pending') return;"));
  assert.ok(block.includes("mergeRecordByFieldEditedAt('photo', previous, local, { prefer: 'incoming' })"));
  assert.ok(block.includes("recordType: 'photo', recordId: id, operation: 'set', record: merged"));
  assert.ok(block.indexOf('await recoverCommittedLocalPhotos(target)') === -1);
  assert.ok(controller.indexOf('await recoverCommittedLocalPhotos(target)') < controller.indexOf('const syncMeta = target.syncMeta'));
  console.log('Phase4 sparse baseline, metadata durability and local photo recovery contracts PASS');
}


// Phase 4: offline restart restores Snapshot first, then overlays every unsent record type.
{
  const persistence=read('../src/js/sync/project-record-persistence.js');
  assert.ok(persistence.includes('export function restoreLocalProjectSnapshotWithUnsent('));
  assert.ok(persistence.includes("queued.filter((item) => item.recordType === 'material')"));
  assert.ok(persistence.includes("queued.filter((item) => item.recordType === 'photo')"));
  assert.ok(persistence.includes("queued.filter((item) => item.recordType === 'finish')"));
  assert.ok(persistence.includes('sparseFinishRecordsFromFull(target.finishRecords || [])'));
  assert.ok(persistence.includes('restoreFinishRecordsFromSparse('));

  const controller=read('../src/js/projects/project-controller.js');
  const recovery=controller.indexOf('await recoverCommittedLocalPhotos(target)');
  const overlay=controller.indexOf('target = restoreLocalProjectSnapshotWithUnsent(target)');
  const baseline=controller.indexOf('const syncMeta = target.syncMeta');
  assert.ok(recovery>=0 && overlay>recovery && baseline>overlay);
  console.log('Offline restart overlays unsent project material finish and photo records PASS');
}

// Phase 4: legacy full project metadata writes must not overwrite an existing remote project blindly.
{
  const source=read('../src/js/sync/project-record-persistence.js');
  const start=source.indexOf('async function syncQueuedProjectMetadata(');
  const end=source.indexOf('/**\n * M-04のremote merge完了後',start);
  const block=source.slice(start,end);
  assert.ok(block.includes('readProjectMetadataForProject(project)'));
  assert.ok(block.includes("reason: 'project-metadata-full-write-conflict'"));
  assert.ok(block.includes('subsequentPatch'));
  assert.ok(block.includes('partialProjectMetadata: true'));
  console.log('Project metadata recovery guards full-write conflicts PASS');
}


// Q-07: one durable replacement, no destructive gap, and recovery after Snapshot failure.
{
  const source=read('../src/js/sync/unsent-queue.js');
  let raw=null, writes=0, fail=false;
  const storage={
    getItem:()=>raw,
    setItem:(_key,value)=>{ if(fail) throw Error('quota'); raw=value; writes++; }
  };
  const q=new Function('localStorage',source.replace(/^export /gm,'')+
    ';return {putUnsent,listUnsent,replaceUnsentForProject};')(storage);
  const entry=(projectId,recordId,n)=>({
    projectId,environment:'production',recordType:'material',recordId,
    record:{materialId:recordId,sampleCount:n},meta:{relatedOperationId:'original'}
  });
  q.putUnsent(entry('P','old',1));
  q.putUnsent(entry('OTHER','other',3));
  const before=raw, count=writes;
  fail=true;
  assert.throws(()=>q.replaceUnsentForProject('P',[entry('P','new',2)]),{name:'UnsentStorageError'});
  assert.equal(raw,before);
  assert.equal(q.listUnsent({projectId:'P'})[0].recordId,'old');
  fail=false;
  assert.equal(q.replaceUnsentForProject('P',[entry('P','new',2)]).length,1);
  assert.equal(writes,count+1);
  assert.equal(q.listUnsent({projectId:'P'})[0].recordId,'new');
  assert.equal(q.listUnsent({projectId:'OTHER'})[0].recordId,'other');
  assert.throws(()=>q.replaceUnsentForProject('P',[entry('OTHER','wrong',1)]));
  assert.equal(q.listUnsent({projectId:'P'})[0].recordId,'new');

  const transferSource=read('../src/js/projects/project-transfer.js');
  const start=transferSource.indexOf('async function importProjectFile(file)');
  const end=transferSource.indexOf('\nfunction updateButtons()',start);
  assert.ok(start>0 && end>start);
  const messages=[], imported=[];
  let failSnapshot=false, active={projectId:'P',environment:'production'};
  const transfer=new Function('transferAvailable','validatePayload','getProject',
    'normalizeImportedPending','listUnsent','saveCurrentProjectSessionWithStatus',
    'applyPendingToRecords','requireProjectSnapshot','replaceUnsentForProject',
    'openProjectSession','showStatus','window',
    transferSource.slice(start,end)+';return importProjectFile;')(
      ()=>true,p=>p,()=>({project:active}),
      (_id,items)=>items.map(item=>({...item,projectId:'P',environment:'production'})),
      q.listUnsent,()=>({persisted:true}),
      (records,pending,type)=>{
        const map=new Map(records.map(r=>[r.materialId || r.finishId || r.photoId,r]));
        for(const item of pending.filter(p=>p.recordType===type)){
          if(item.operation==='delete')map.delete(item.recordId);
          else map.set(item.recordId,item.record);
        }
        return [...map.values()];
      },
      options=>{if(failSnapshot)throw Error('snapshot failed');return options;},
      q.replaceUnsentForProject,
      x=>imported.push(x),x=>messages.push(x),
      {confirm:()=>true}
    );
  const payload={
    project:{projectId:'P',environment:'production'},
    finishRecords:[],materialRecords:[{materialId:'remote',sampleCount:1}],
    photoRecords:[],syncBaseline:{},
    pendingWrites:[entry('P','remote',4)]
  };
  failSnapshot=true;
  await transfer({text:async()=>JSON.stringify(payload)});
  assert.equal(imported.length,0);
  assert.equal(q.listUnsent({projectId:'P'})[0].recordId,'new');
  assert.equal(q.listUnsent({projectId:'OTHER'}).length,1);
  failSnapshot=false;
  await transfer({text:async()=>JSON.stringify(payload)});
  assert.equal(imported.length,1);
  assert.deepEqual(imported[0].materialRecords.map(x=>x.materialId).sort(),['new','remote']);
  assert.equal(q.listUnsent({projectId:'P'}).length,2);
  console.log('Q-07 import queue atomic replace, rollback, local priority and project isolation PASS');
}

// Q-21: local Snapshot must be durable before successful remote commit acknowledgement.
{
  const source=read('../src/js/firestore/firestore-repository.js');
  const remoteStart=source.indexOf('async function commitRemoteRecordEntries(entries = [])');
  const remoteEnd=source.indexOf('\n/**',remoteStart);
  const start=source.indexOf('async function commitRecordEntries(entries = [])');
  const end=source.indexOf('\n/**',start);
  assert.ok(remoteStart>=0 && remoteEnd>remoteStart && start>=0 && end>start);
  let remoteCommits=0, acknowledgements=0, safe=false;
  const errors=[];
  const commit=new Function('writeBatch','db','appendRecordOperationToBatch',
    'acknowledgeUnsentEntries','markError','committedEntriesDurabilityGuard',
    source.slice(remoteStart,remoteEnd)+source.slice(start,end)+';return commitRecordEntries;')(
      ()=>({commit:async()=>{remoteCommits++;}}),{},()=>{},
      ()=>{assert.equal(safe,true);acknowledgements++;},e=>errors.push(e),
      async()=>{if(!safe)throw Error('snapshot failed');}
    );
  const entries=[{projectId:'P',environment:'production',recordType:'material',recordId:'M',
    operation:'set',record:{materialId:'M',sampleCount:2},meta:{}}];
  let res=await commit(entries);
  assert.equal(remoteCommits,1);
  assert.equal(acknowledgements,0);
  assert.ok(res.queueCleanupError);
  safe=true;
  res=await commit(entries);
  assert.equal(acknowledgements,1);
  assert.equal(res.queueCleanupError,null);

  const applySource=read('../src/js/projects/project-record-apply.js');
  assert.ok(applySource.includes("source: 'listener-confirm-unchanged'"));
  assert.ok(applySource.includes('durable: saved.persisted'));
  const persistSource=read('../src/js/sync/project-record-persistence.js');
  assert.ok(persistSource.includes('setCommittedEntriesDurabilityGuard(persistQueuedSnapshotBeforeAck)'));
  assert.ok(persistSource.includes('restoreLocalProjectSnapshotWithUnsent(original)'));
  console.log('Q-21 pre-ack Snapshot failure retains queue and unchanged listener durability PASS');
}
