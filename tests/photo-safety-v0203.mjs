/**
 * v0.2.0.3 Photo integrity regressions.
 * Browser, IndexedDB, OneDrive Graph and Firestore are intentionally mocked.
 * No production services are contacted.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPhotoRecord, PHOTO_TYPES } from '../src/js/records/photo-record.js';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
function compile(path, exports, deps) {
  const source = read(path).replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, '').replace(/^export /gm, '');
  return new Function(...Object.keys(deps), source + '\nreturn {' + exports.join(',') + '};')(...Object.values(deps));
}
function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

{
  let project={projectId:'P1'};
  let binding={
    driveId:'DRIVE', visualFolderId:'VISUAL', visualOriginalFolderId:'ORIGINAL',
    samplingFolderId:'SAMPLING', samplingOriginalFolderId:'SAMPLING-ORIGINAL'
  };
  let children=[
    {file:{},name:'E-6-外壁-5_03.jpg',driveId:'DRIVE',itemId:'FOUND'}
  ];
  const folders=[], reads=[];
  let thumbnailFail=true;
  const api=compile('src/js/photos/photo-remote-reader.js',
    ['hasRemoteCompletedPhoto','resolvePhotoRemoteReference','fetchRemoteCompletedPhotoWithReference',
      'fetchRemoteOriginalPhotoWithReference','fetchRemotePhotoThumbnail','photoRemoteErrorMessage'],{
    getCurrentProject:()=>project,
    getProjectSyncMeta:()=>({oneDriveBinding:binding}),
    PHOTO_TYPES,
    getPhotoUploadFileName:record=>record.fileName,
    getCollisionPhotoFileName:(name,id,n)=>name.replace('.jpg','_'+id+(n>1?'_'+n:'')+'.jpg'),
    listDriveChildren:async folder=>{folders.push(folder);return children;},
    downloadDriveFile:async (ref)=>{
      reads.push(['file',ref]);
      if(ref.itemId==='STALE')throw Object.assign(Error('not found'),{status:404});
      return new Blob([ref.itemId]);
    },
    downloadDriveThumbnail:async ref=>{
      reads.push(['thumbnail',ref]);
      if(thumbnailFail)throw Object.assign(Error('not generated'),{status:404});
      return new Blob(['thumbnail']);
    }
  });
  const photo={photoId:'ID-1',photoType:PHOTO_TYPES.VISUAL,fileName:'E-6-外壁-5_03.jpg'};
  assert.equal(api.hasRemoteCompletedPhoto(photo),true);
  let result=await api.fetchRemoteCompletedPhotoWithReference(photo);
  assert.equal(result.ref.itemId,'FOUND');
  assert.equal(await result.blob.text(),'FOUND');
  assert.deepEqual(folders[0],{driveId:'DRIVE',itemId:'VISUAL'});
  const thumb=await api.fetchRemotePhotoThumbnail(photo);
  assert.equal(await thumb.text(),'FOUND'); // thumbnail 404 falls back to full image
  thumbnailFail=false;
  assert.equal(await (await api.fetchRemotePhotoThumbnail(photo)).text(),'thumbnail');

  const direct={...photo,oneDriveDriveId:'DRIVE',completedItemId:'DIRECT'};
  folders.length=0;
  result=await api.fetchRemoteCompletedPhotoWithReference(direct);
  assert.equal(result.ref.itemId,'DIRECT');
  assert.equal(folders.length,0); // direct reference needs no folder scan

  result=await api.fetchRemoteCompletedPhotoWithReference({...direct,completedItemId:'STALE'});
  assert.equal(result.ref.itemId,'FOUND'); // verified missing item can recover by unique name

  children=[{file:{},name:'E-6-外壁-5_03.jpg',driveId:'DRIVE',itemId:'A'},
    {file:{},name:'E-6-外壁-5_03_ID-1.jpg',driveId:'DRIVE',itemId:'B'}];
  await assert.rejects(api.resolvePhotoRemoteReference(photo),{code:'PHOTO_REFERENCE_AMBIGUOUS'});
  children=[];
  await assert.rejects(api.resolvePhotoRemoteReference(photo),{code:'PHOTO_REFERENCE_NOT_FOUND'});
  binding={};
  await assert.rejects(api.resolvePhotoRemoteReference(photo),{code:'PHOTO_BINDING_MISSING'});
  assert.equal(api.photoRemoteErrorMessage({status:403}),'OneDriveの写真を読む権限がありません。');
  project={projectId:'SAMPLE',isSample:true};
  assert.equal(api.hasRemoteCompletedPhoto(photo),false);
  console.log('Q-photo-remote unique OneDrive lookup / thumbnail fallback / error boundaries PASS');
}

{
  let project={projectId:'P1'};
  const saved=[];
  let local={projectId:'P2',blob:new Blob(['wrong-project'])};
  let failCache=false;
  const photo={photoId:'IMAGE1',photoType:'visual',fileName:'test.jpg'};
  const api=compile('src/js/photos/photo-viewer-source.js',['resolveViewerCompletedPhoto'],{
    getCurrentProject:()=>project,
    getPhotoBlobEntry:async ()=>local,
    fetchRemoteCompletedPhotoWithReference:async ()=>({
      blob:new Blob(['correct-image']),ref:{driveId:'D',itemId:'COMPLETE'}
    }),
    saveRemoteCompletedPhoto:async input=>{saved.push(input);if(failCache)throw Error('Quota exceeded');}
  });
  const resolved=await api.resolveViewerCompletedPhoto(photo);
  assert.equal(await resolved.text(),'correct-image');
  assert.equal(saved[0].record.completedItemId,'COMPLETE');
  assert.equal(saved[0].projectId,'P1');
  local=null; failCache=true;
  const second=await api.resolveViewerCompletedPhoto({...photo,photoId:'IMAGE2'});
  assert.equal(await second.text(),'correct-image'); // cache error does not hide a fetched image
  console.log('Q-photo-viewer nonmatching cache isolation / recovered ref / quota failure PASS');
}

{
  let project={projectId:'P1',environment:'test'};
  const originalProject=project;
  const other={projectId:'P2',environment:'test'};
  const saved=[],stored=[],previews=[],queued=[];
  let switchDuringFirstSave=true,failLocal=false;
  const api=compile('src/js/photos/photo-record-actions.js',
    ['importPickedPhotoFiles','registerCapturedPhoto'],{
    PHOTO_TYPES,createPhotoRecord,
    photoRecordStore:{set:r=>{stored.push(r);return r;}},
    saveCapturedPhoto:async ({record,projectId})=>{
      saved.push({photoId:record.photoId,projectId});
      if(failLocal)throw Error('local-save-failed');
      if(switchDuringFirstSave){project=other;switchDuringFirstSave=false;}
    },
    setLocalPhotoPreview:id=>previews.push(id),
    removePhotoPreview:()=>{},
    getDeviceCode:()=> 'TEST',
    getCurrentProject:()=>project,
    touchFieldEditedAt:()=>({}),
    persistPhotoForProject:(p,r,reason)=>{
      queued.push({projectId:p.projectId,photoId:r.photoId,reason});
      return Promise.resolve({ok:true});
    },
    syncDiagnosticLog:()=>{}
  });
  const context={photoType:PHOTO_TYPES.VISUAL,buildingId:'B',areaCode:'I',roomPosition:'101',
    roomNo:'1-1',partSlot:3,part:'壁',projectId:'P1'};
  const files=[new Blob(['a']),new Blob(['b'])];
  await api.importPickedPhotoFiles(context,files);
  assert.deepEqual(saved.map(x=>x.projectId),['P1','P1']);
  assert.deepEqual(queued.map(x=>x.projectId),['P1','P1']);
  assert.equal(stored.length,0);
  assert.equal(previews.length,0);
  await assert.rejects(api.importPickedPhotoFiles(context,files),/案件が切り替わりました/);
  assert.equal(saved.length,2);

  const capture=createPhotoRecord({photoId:'CAPTURE1',photoType:PHOTO_TYPES.VISUAL,
    areaCode:'I',roomPosition:'101',partSlot:3,part:'壁'});
  await api.registerCapturedPhoto({record:capture,originalBlob:files[0],completedBlob:files[0],project:originalProject});
  assert.equal(saved.at(-1).projectId,'P1');
  assert.equal(queued.at(-1).projectId,'P1');
  assert.equal(stored.length,0);

  project=originalProject;
  await api.registerCapturedPhoto({record:capture,originalBlob:files[0],completedBlob:files[0]});
  assert.equal(stored.at(-1).photoId,'CAPTURE1');
  assert.equal(previews.at(-1),'CAPTURE1');
  failLocal=true; const oldQueued=queued.length,oldStored=stored.length;
  await assert.rejects(api.registerCapturedPhoto({record:capture,originalBlob:files[0],completedBlob:files[0]}),/local-save-failed/);
  assert.equal(queued.length,oldQueued);
  assert.equal(stored.length,oldStored);
  assert.match(read('src/js/camera/camera-controller.js'),/project: captureProject/);
  console.log('Q-11 import multi-photo and camera project switching / local-failure isolation PASS');
}

{
  const source=read('src/js/photos/photo-board-editor.js');
  const begin=source.indexOf('function setEditorImageStatus(');
  const end=source.indexOf('/**\n * 原画像とdraft看板',begin);
  assert.ok(begin>=0 && end>begin);
  const selected=source.slice(begin,end);
  const decoded=[];
  const revoked=[];
  let nextUrl=0;
  const resource={
    createObjectURL:()=> 'blob:mock-'+(++nextUrl),
    revokeObjectURL:url=>revoked.push(url)
  };
  class MockImage {
    decode(){const item=deferred();decoded.push(item);return item.promise;}
  }
  const api=new Function('URL','Image','resolveEditorOriginalPhoto','Blob',`
    let originalImage=null,originalUrl='',renderToken=0,editorSessionRevision=1,imageLoadRevision=0;
    let root={querySelector:()=>null};
    let clearCount=0;
    let canvas={width:200,height:100,getContext:()=>({clearRect:()=>clearCount++})};
    ${selected}
    return {load:loadOriginalImageForEntry_,clear:clearEditorImage,session:()=>{editorSessionRevision++;imageLoadRevision++;clearEditorImage();},
      state:()=>({originalImage,originalUrl,clearCount,renderToken})};
  `)(resource,MockImage,async ()=>new Blob(['original']),Blob);
  const a=api.load({record:{photoId:'A'}});
  await Promise.resolve();await Promise.resolve();
  assert.equal(decoded.length,1);
  api.session();
  decoded.shift().resolve();
  assert.equal(await a,false);
  assert.equal(api.state().originalImage,null);
  assert.deepEqual(revoked,['blob:mock-1']);

  const b=api.load({record:{photoId:'B'}});
  await Promise.resolve();await Promise.resolve();
  assert.equal(decoded.length,1);
  decoded.shift().resolve();
  assert.equal(await b,true);
  assert.ok(api.state().originalImage);
  api.clear();
  assert.equal(api.state().originalImage,null);
  assert.ok(api.state().clearCount>=2);
  assert.match(source,/setEditorImageStatus\('元画像を読み込んでいます/);
  console.log('Q-photo-board stale decode cannot replace next editor session PASS');
}

{
  const thumb=read('src/js/photos/photo-preview-manager.js');
  const viewer=read('src/js/photos/photo-viewer.js');
  const renderer=read('src/js/photos/photo-renderer.js');
  const interactions=read('src/js/photos/photo-interactions.js');
  assert.match(thumb,/remoteThumbnailErrors\.set\(photoId/);
  assert.match(thumb,/export function retryPhotoThumbnail/);
  assert.match(renderer,/data-photo-retry=/);
  assert.match(interactions,/retryPhotoThumbnail\?\./);
  assert.match(viewer,/showViewerDownloadError/);
  assert.match(viewer,/data-photo-viewer-retry/);
  console.log('Photo thumbnail / full viewer error and retry wiring PASS');
}
