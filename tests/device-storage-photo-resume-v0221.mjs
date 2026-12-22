/**
 * v0.2.2.1 offline storage and OneDrive receipt regressions.
 * Mocked stores and Graph only; no actual network or user data.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measureLocalStorage, measurePhotoRecordFields } from '../src/js/projects/device-storage-usage.js';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
function compile(path,exports,deps){
  const source = read(path).replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
  return new Function(...Object.keys(deps),source+'\nreturn {'+exports.join(',')+'};')(...Object.values(deps));
}

{
  const data = new Map([
    ['chousa-local-projects-v0161b',JSON.stringify([
      {project:{projectId:'P1'},finishRecords:[{id:1}],materialRecords:[],photoRecords:[]},
      {project:{projectId:'P2'},finishRecords:[],materialRecords:[],photoRecords:[{id:2}]}
    ])],
    ['chousa-firestore-unsent-v0161c','[{}]'],
    ['chousa-sync-diagnostic-log','[]']
  ]);
  globalThis.localStorage={
    get length(){return data.size;},
    key:i=>[...data.keys()][i]??null,
    getItem:key=>data.get(key)??null
  };
  const measured=measureLocalStorage();
  assert.equal(measured.projects.length,2);
  assert.ok(measured.totalBytes>measured.entries[0].bytes);
  assert.equal(measured.projects.find(x=>x.projectId==='P2').photoCount,1);
  assert.equal(measured.projects.find(x=>x.projectId==='P2').photoDetail.recordCount,1);
  const breakdown=measured.projects.find(x=>x.projectId==='P1');
  assert.ok(breakdown.parts.finish > 0);
  assert.ok(breakdown.parts.project > 0);
  assert.equal(Object.values(breakdown.parts).reduce((sum,n)=>sum+n,0),breakdown.bytes);
  assert.ok(breakdown.sparse && breakdown.sparse.potentialSavings>=0);
  delete globalThis.localStorage;
  console.log('Storage read-only per-project and unsent/log breakdown PASS');
}
{
  let saved = null, writes = 0;
  const storage = {
    getItem:key=>key==='chousa-local-projects-v0161b'?saved:null,
    setItem:(key,value)=>{
      writes++;
      if (value.length > 600) throw Object.assign(Error('The quota has been exceeded.'),{name:'QuotaExceededError'});
      saved=value;
    }
  };
  const projects = compile('src/js/projects/project-store.js',
    ['saveProjectSnapshotWithStatus','getLocalSnapshotWriteError'],{
      localStorage:storage,
      sampleProject:{projectId:'SAMPLE',isSample:true},
      formatSampleProjectName:()=> 'sample',
      syncDiagnosticLog:()=>{},
      subscribeUnsentDurableChanges:()=>()=>{}
    });
  const oversized=projects.saveProjectSnapshotWithStatus({
    project:{projectId:'P1'},
    finishRecords:[{finishId:'X',name:'X'.repeat(700)}]
  });
  assert.equal(oversized.persisted,false);
  assert.ok(projects.getLocalSnapshotWriteError());
  const recovered=projects.saveProjectSnapshotWithStatus({
    project:{projectId:'P1'},
    finishRecords:[{finishId:'X',name:'short'}]
  });
  assert.equal(recovered.persisted,true);
  assert.equal(projects.getLocalSnapshotWriteError(),null);
  console.log('Quota error persists until a successful snapshot save PASS');
}
{
  let currentProject={projectId:'P1'},writes=0,checks=0,failReference=true;
  let record={photoId:'PHOTO-1',photoType:'sampling',fileName:'sample.jpg',fieldEditedAt:{}};
  const blob={photoId:'PHOTO-1',variant:'completed',projectId:'P1',revision:'R1',
    uploadStatus:'pending',fileName:'sample.jpg',blob:new Blob(['image'])};
  const receipts=[];
  const remote=new Map();
  const getDriveItem=async(ref)=>{checks++;return remote.get(ref.itemId)||null;};
  const deps={
    photoRecordStore:{
      get:id=>id===record.photoId?record:null,
      getAll:()=>[record],
      set:r=>{record=r;return r;},
      subscribe:()=>()=>{}
    },
    getPhotoBlobEntry:async()=>({...blob}),
    listPendingPhotoBlobEntries:async()=>blob.uploadStatus==='pending'?[{...blob}]:[],
    markPhotoBlobUploaded:async(_id,_variant,upload)=>{
      if(blob.revision!==upload.expectedRevision)return null;
      blob.uploadStatus='uploaded';
      return {...blob};
    },
    rememberVerifiedPhotoUpload:async(_id,_variant,upload)=>{
      assert.equal(upload.expectedRevision,'R1');
      blob.verifiedUploadRevision='R1';
      blob.verifiedUploadDriveId=upload.driveId;
      blob.verifiedUploadItemId=upload.itemId;
      blob.verifiedUploadFileName=upload.fileName;
      receipts.push({...upload});
    },
    recordPhotoBlobUploadError:async()=>blob,
    subscribePhotoLocalStore:()=>()=>{},
    updateCameraPhotoRecord:async()=>{},
    assignPhotoProject:async()=>0,
    getPhotoUploadFileName:r=>r.fileName,
    getCollisionPhotoFileName:(name,id,n)=>name.replace('.jpg','_'+id+'_'+n+'.jpg'),
    PHOTO_TYPES:{SAMPLING:'sampling'},
    getCurrentProject:()=>currentProject,
    getProjectSyncMeta:()=>({oneDriveBinding:{driveId:'D',projectFolderId:'P',
      samplingFolderId:'F',samplingOriginalFolderId:'O'}}),
    subscribeProjects:()=>()=>{},
    getCurrentOneDriveState:()=>({phase:'formal'}),
    subscribeOneDriveState:()=>()=>{},
    uploadDriveFile:async(_folder,name)=>{
      writes++;
      const item={file:{},driveId:'D',itemId:'REMOTE-'+writes,name,webUrl:'https://example.invalid/'+writes};
      remote.set(item.itemId,item);
      return item;
    },
    getDriveItem,
    persistPhotoForProject:async()=>{
      if(failReference)return {ok:false};
      return {ok:true};
    },
    isManualOffline:()=>false,
    subscribeSyncStatus:()=>()=>{},
    touchFieldEditedAt:(old)=>old||{},
    syncDiagnosticLog:()=>{},
    console:{warn:()=>{}},
    window:{setTimeout:()=>{}}
  };
  const api=compile('src/js/photos/photo-onedrive-sync.js',
    ['uploadOneVariant','runCurrentProjectPhotoSync','uploadWithoutOverwriting'],deps);
  const firstUnderQuota=await api.runCurrentProjectPhotoSync();
  assert.equal(firstUnderQuota.ok,true,'photo upload may proceed while project snapshot is over quota');
  assert.equal(writes,1,'photo backup must not be blocked by unrelated localStorage failures');
  assert.equal(receipts.length,1,'verified OneDrive receipt is saved before metadata retry');
  assert.equal(blob.uploadStatus,'pending','metadata failure must keep photo pending');
  failReference=false;
  const resumed=await api.runCurrentProjectPhotoSync();
  assert.equal(resumed.ok,true);
  assert.equal(writes,1,'metadata retry must never reupload');
  assert.equal(blob.uploadStatus,'uploaded');
  assert.ok(checks>=2);
  // Another device may have created an unknown identical filename. Do not
  // generate numbered copies unless another known local photo owns the name.
  let collisions=0;
  deps.uploadDriveFile=async()=>{collisions++;throw Object.assign(Error('exists'),{status:409});};
  // compile captures dependencies once, so use separate compiled instance.
  const unsafe=compile('src/js/photos/photo-onedrive-sync.js',['uploadWithoutOverwriting'],deps);
  await assert.rejects(
    unsafe.uploadWithoutOverwriting({driveId:'D',itemId:'F'},'unknown.jpg',
      {photoId:'NEW',variant:'completed',blob:new Blob(['new']),uploadedFileName:''}),
    /自動再送を停止/
  );
  assert.equal(collisions,1,'unknown 409 must not trigger an alternate upload');
  console.log('Quota-safe photo backup, verified receipt retry and unknown collision fail-closed PASS');
}

{
  const renderer=read('src/js/settings/settings-renderer.js');
  const ui=read('src/js/ui/sync-ui.js');
  const deviceCard=renderer.match(/<h3>端末<\/h3>[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(deviceCard,/data-setting-device-name/);
  assert.match(deviceCard,/data-action="open-device-storage"/);
  assert.ok(deviceCard.indexOf('data-action="open-device-storage"') > deviceCard.indexOf('data-setting-device-name'));
  assert.doesNotMatch(ui,/headerStorageUsageButton/);
  assert.match(ui,/document\.getElementById\('settings'\)\?\.addEventListener\('click'/);
  assert.match(ui,/maybeShowStorageWarning/);
  assert.match(ui,/data-action="open-device-storage"/);
  console.log('Settings device storage entry and automatic quota warning retained PASS');
}

{
  const records = [
    { photoId: 'SECRET-PHOTO-ID', photoType: 'visual', oneDriveDriveId: 'SECRET-DRIVE', boardDate: '', fieldEditedAt: { name: 123 }, deleted: false },
    { photoId: 'P2', photoType: 'sampling', originalPath: 'SECRET-PATH', systemMemo: '', sampleNo: '', unknownLegacyField: 'SECRET-UNKNOWN' }
  ];
  const original = JSON.stringify(records);
  const result = measurePhotoRecordFields(records);
  assert.equal(JSON.stringify(records), original, 'diagnostics must not mutate photo records');
  assert.equal(result.bytes, 2 * original.length);
  assert.equal(result.bytes, result.structuralBytes + result.categories.reduce((sum, row) => sum + row.bytes, 0));
  assert.ok(result.fields.find(x => x.name === 'fieldEditedAt')?.bytes > 0);
  assert.ok(result.categories.find(x => x.name === 'OneDrive参照')?.bytes > 0);
  assert.ok(result.emptyFieldBytes > 0 && result.emptyFieldCount >= 3);
  const safeOutput = JSON.stringify(result);
  for (const sensitive of ['SECRET-PHOTO-ID', 'SECRET-DRIVE', 'SECRET-PATH', 'SECRET-UNKNOWN']) {
    assert.ok(!safeOutput.includes(sensitive), 'personal data must not appear in diagnostics');
  }
  assert.deepEqual(measurePhotoRecordFields([]).bytes, 4);
  console.log('Photo field/group byte accounting, empties and value privacy PASS');
}
