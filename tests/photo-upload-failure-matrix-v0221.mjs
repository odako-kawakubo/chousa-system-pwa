/**
 * OneDrive写真の失敗注入。IDB・Graph・Firestoreは全てモック。
 * 全てのケースで、二重送信や未送信写真の誤完了を防ぐことを確認する。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const text = readFileSync(new URL('../src/js/photos/photo-onedrive-sync.js', import.meta.url),'utf8');
const source = text.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');

function createScenario(overrides = {}) {
  let record={photoId:'P-1',photoType:'sampling',fileName:'sample.jpg',fieldEditedAt:{}};
  const blob={photoId:'P-1',projectId:'PROJECT',variant:'completed',revision:'REV-1',
    uploadStatus:'pending',fileName:'sample.jpg',blob:new Blob(['bytes'])};
  let online=true, manualOffline=false, failedReferences=false, receiptFails=false, failVerification=false;
  let uploads=0, metadataWrites=0, receipts=0;
  let currentProject={projectId:'PROJECT'};
  const remote=new Map();
  const binding={driveId:'D',projectFolderId:'F',samplingFolderId:'F',samplingOriginalFolderId:'O'};
  const deps={
    photoRecordStore:{
      get:()=>record,getAll:()=>[record],
      set:x=>{record=x;return record;},subscribe:()=>()=>{}
    },
    assignPhotoProject:async()=>0,
    getPhotoBlobEntry:async()=>({...blob}),
    listPendingPhotoBlobEntries:async()=>blob.uploadStatus==='pending'?[{...blob}]:[],
    markPhotoBlobUploaded:async(_,__,item)=>{
      if(item.expectedRevision!==blob.revision)return null;
      blob.uploadStatus='uploaded';return {...blob};
    },
    rememberVerifiedPhotoUpload:async(_,__,item)=>{
      if(receiptFails)throw Error('IndexedDB receipt quota');
      receipts++;
      Object.assign(blob,{verifiedUploadRevision:item.expectedRevision,
        verifiedUploadDriveId:item.driveId,verifiedUploadItemId:item.itemId,
        verifiedUploadFileName:item.fileName});
    },
    recordPhotoBlobUploadError:async()=>({...blob}),
    subscribePhotoLocalStore:()=>()=>{},
    updateCameraPhotoRecord:async()=>{},
    getPhotoUploadFileName:x=>x.fileName,
    getCollisionPhotoFileName:(name,id,n)=>name.replace('.jpg','-'+id+'-'+n+'.jpg'),
    PHOTO_TYPES:{SAMPLING:'sampling'},
    getCurrentProject:()=>currentProject,
    getProjectSyncMeta:()=>({oneDriveBinding:binding}),
    subscribeProjects:()=>()=>{},
    getCurrentOneDriveState:()=>online?{phase:'formal'}:{phase:'disconnected'},
    subscribeOneDriveState:()=>()=>{},
    uploadDriveFile:async(folder,name)=>{
      uploads++;
      const item={driveId:'D',itemId:'REMOTE-1',webUrl:'https://example.invalid/item',
        name,file:{name}};
      remote.set(item.itemId,item);return item;
    },
    getDriveItem:async item=>failVerification?null:remote.get(item.itemId)||null,
    persistPhotoForProject:async()=>{
      metadataWrites++;return failedReferences?{ok:false}:{ok:true};
    },
    isManualOffline:()=>manualOffline,
    subscribeSyncStatus:()=>()=>{},
    touchFieldEditedAt:x=>x,
    syncDiagnosticLog:()=>{},
    console:{warn:()=>{}},
    window:{setTimeout:()=>{}}
  };
  const api = new Function(...Object.keys(deps),source+'\nreturn {uploadOneVariant,runCurrentProjectPhotoSync,uploadWithoutOverwriting};')
    (...Object.values({...deps,...overrides}));
  return {
    api,blob,binding,remote,
    counts:()=>({uploads,metadataWrites,receipts}),
    setOffline:x=>{manualOffline=x;},
    setConnected:x=>{online=x;},
    setReferenceFailure:x=>{failedReferences=x;},
    setReceiptFailure:x=>{receiptFails=x;},
    setVerificationFailure:x=>{failVerification=x;},
    changeRevision:x=>{blob.revision=x;},
    changeRecord:x=>{record={...record,...x};},
    changeProject:x=>{currentProject={projectId:x};}
  };
}

{
  const s=createScenario();
  s.setOffline(true);
  assert.equal((await s.api.runCurrentProjectPhotoSync()).reason,'manual-offline');
  s.setOffline(false);
  s.setConnected(false);
  assert.equal((await s.api.runCurrentProjectPhotoSync()).reason,'onedrive-unavailable');
  assert.equal(s.counts().uploads,0,'offline may not write remote');
  s.setConnected(true);
  await s.api.runCurrentProjectPhotoSync();
  assert.equal(s.counts().uploads,1);
  assert.equal(s.blob.uploadStatus,'uploaded');
  console.log('Offline pause, connection loss and connection recovery PASS');
}
{
  const s=createScenario();
  s.setReferenceFailure(true);
  await s.api.runCurrentProjectPhotoSync();
  assert.deepEqual(s.counts(),{uploads:1,metadataWrites:1,receipts:1});
  assert.equal(s.blob.uploadStatus,'pending');
  s.setReferenceFailure(false);
  await s.api.runCurrentProjectPhotoSync();
  assert.deepEqual(s.counts(),{uploads:1,metadataWrites:2,receipts:1},
    'Firestore retry must not duplicate OneDrive photo');
  assert.equal(s.blob.uploadStatus,'uploaded');
  console.log('Firestore metadata failure recovers using verified receipt PASS');
}
{
  const s=createScenario();
  s.setReceiptFailure(true);
  const result=await s.api.uploadOneVariant({projectId:'PROJECT'},s.binding,{...s.blob});
  assert.equal(result.ok,false);
  assert.equal(s.blob.uploadStatus,'pending');
  assert.deepEqual(s.counts(),{uploads:1,metadataWrites:0,receipts:0});
  console.log('IndexedDB receipt failure does not falsely mark photo uploaded PASS');
}
{
  const s=createScenario();
  s.setVerificationFailure(true);
  const result=await s.api.uploadOneVariant({projectId:'PROJECT'},s.binding,{...s.blob});
  assert.equal(result.ok,false);
  assert.equal(s.blob.uploadStatus,'pending');
  assert.equal(s.counts().metadataWrites,0);
  console.log('Unverifiable OneDrive file is not settled PASS');
}
{
  const s=createScenario();
  const old={...s.blob};
  s.changeRevision('REV-2');
  const result=await s.api.uploadOneVariant({projectId:'PROJECT'},s.binding,old);
  assert.equal(result.skipped,true);
  assert.equal(s.counts().uploads,0,'stale revision cannot overwrite new photo');
  console.log('Photo revision change skips stale upload PASS');
}
{
  const s=createScenario();
  s.changeRecord({deleted:true});
  const result=await s.api.uploadOneVariant({projectId:'PROJECT'},s.binding,{...s.blob});
  assert.equal(result.skipped,true);
  assert.equal(s.counts().uploads,0);
  console.log('Deleted photo cannot be uploaded PASS');
}
