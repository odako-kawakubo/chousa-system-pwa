/** 接続先の境界をモックで確認する。Firebase / Microsoft Graphへ接続しない。
 * 通常案件作成とFirestoreテスト区分の既存挙動を検証する。
 * OneDriveのテスト案件分離や実サーバー権限の確認には代用できない。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTemporaryProject,createFormalProjectFromOneDrive } from '../src/js/projects/project-factory.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function fn(source,name){
  const at=source.indexOf('function '+name+'(');
  assert.ok(at>=0,'missing function: '+name);
  const start=source.lastIndexOf('\n',at)+1;
  const end=source.indexOf('\n}',at);
  assert.ok(end>at,'missing boundary: '+name);
  return source.slice(start,end+2).replace(/^export /,'');
}
const repo=read('src/js/firestore/firestore-repository.js');
const constants=repo.slice(repo.indexOf('const RECORD_COLLECTIONS'),repo.indexOf('let repositoryWriteChain')).replace(/^export /gm,'');
const root={path:[]};
const ref=(parent,...parts)=>({path:[...parent.path,...parts]});
const reads=[],deletes=[],writes=[];
const deps={
  db:root,doc:ref,collection:ref,
  getDoc:async r=>{reads.push(r.path);return {exists:()=>true,data:()=>({projectId:'TEST-SAME-ID',environment:'production'})};},
  getDocs:async r=>{reads.push(r.path);return {docs:[{ref:ref(r,'dummy-record')}]};},
  writeBatch:()=>({delete:r=>deletes.push(r.path),commit:async()=>{}}),
  deleteDoc:async r=>{deletes.push(r.path);},
  writeWithQueue:async entry=>{writes.push(entry);return {ok:true};},
  syncDiagnosticLog:()=>{},
  canUseFirestore:()=>true,
  normalizeProjectBuildings:()=>({}),
  normalizeBoardSettings:()=>({})
};
const names=['projectRoot','projectDocRef','collectionRef','recordRef','finishChangeLogCollectionRef','projectSyncDeviceRef','normalizeProjectMetadataData','saveProjectMetadata','readProjectMetadata','deleteTestProjectCompletely'];
const api=new Function(...Object.keys(deps),constants+'\n'+names.map(n=>fn(repo,n)).join('\n')+'\nreturn {'+names.join(',')+'};')(...Object.values(deps));
const id='TEST-SAME-ID';
assert.deepEqual(api.projectDocRef(id,'test').path,['testProjects',id]);
assert.deepEqual(api.projectDocRef(id).path,['projects',id]);
for(const [type,name] of [['finish','finishRecords'],['material','materialRecords'],['photo','photoRecords']]){
  assert.deepEqual(api.recordRef(id,'test',type,'R').path,['testProjects',id,name,'R']);
  assert.deepEqual(api.recordRef(id,'production',type,'R').path,['projects',id,name,'R']);
}
assert.deepEqual(api.finishChangeLogCollectionRef(id,'test').path,['testProjects',id,'finishChangeLogs']);
assert.deepEqual(api.projectSyncDeviceRef(id,'test','D').path,['testProjects',id,'syncDevices','D']);
const testMetadata=await api.readProjectMetadata({projectId:id,environment:'test'});
assert.equal(testMetadata.environment,'test');
assert.deepEqual(reads.pop(),['testProjects',id]);
const liveMetadata=await api.readProjectMetadata({projectId:id});
assert.equal(liveMetadata.environment,'production');
assert.deepEqual(reads.pop(),['projects',id]);
await api.saveProjectMetadata({projectId:id,environment:'test'},{initializeChangeLog:true});
await api.saveProjectMetadata({projectId:id,environment:'production'});
await api.saveProjectMetadata({projectId:id,isSample:true});
assert.deepEqual(writes.map(w=>[w.projectId,w.environment,w.recordType]),[[id,'test','project'],[id,'production','project']]);
await api.deleteTestProjectCompletely(id);
assert.equal(reads.length,5);
assert.equal(deletes.length,6);
assert.ok([...reads,...deletes].every(p=>p[0]==='testProjects'&&p[1]===id));
assert.deepEqual(deletes.at(-1),['testProjects',id]);

const persistence=read('src/js/sync/project-record-persistence.js');
const removed=[];
const guardNames=['projectEnvironment','shouldSyncProject','deleteTestProjectFromFirestore'];
const guard=new Function('enqueue','deleteTestProjectCompletely',guardNames.map(n=>fn(persistence,n)).join('\n')+'\nreturn {'+guardNames.join(',')+'};')(run=>Promise.resolve().then(run),projectId=>{removed.push(projectId);return {ok:true};});
for(const p of [{projectId:id},{projectId:id,environment:'production'},{projectId:id,environment:'test',isSample:true}]){
  assert.equal((await guard.deleteTestProjectFromFirestore(p)).skipped,true);
}
assert.deepEqual(removed,[]);
await guard.deleteTestProjectFromFirestore({projectId:id,environment:'test'});
assert.deepEqual(removed,[id]);
assert.equal(guard.shouldSyncProject({projectId:id,isSample:true}),false);
assert.equal(guard.projectEnvironment({environment:'test'}),'test');
assert.equal(createTemporaryProject({projectName:'fixture',address:'fixture',deviceCode:'TEST'}).environment,'production');
assert.equal(createFormalProjectFromOneDrive({projectNo:'TEST-OFFLINE',projectName:'fixture'}).environment,'production');

// 同じIDのproduction/test未送信を混ぜないこと。別IDは必須の運用前提。
let raw=null;
const queue=new Function('localStorage',read('src/js/sync/unsent-queue.js').replace(/^export /gm,'')+';return {putUnsent,listUnsent};')({
  getItem:()=>raw,setItem:(_k,v)=>{raw=v;}
});
const entry={projectId:id,recordType:'material',recordId:'R',record:{name:'fixture'}};
queue.putUnsent({...entry,environment:'test'});
assert.throws(()=>queue.putUnsent({...entry,environment:'production'}),/環境区分が一致しません/);
assert.equal(queue.listUnsent()[0].environment,'test');

// 外部非接続サンプルのOneDrive接続入口は実通信へ進まない。
let phase;
const sampleConnect=new Function('getCurrentProject','getOneDriveConnectionState','getUsableSurveyRoot','stateFor','publish','getCurrentOneDriveState',
  'let inFlight=null;\n'+fn(read('src/js/onedrive/onedrive-project.js'),'connectCurrentProjectOneDrive')+'\nreturn connectCurrentProjectOneDrive;')(
  ()=>({projectId:'SAMPLE-FIXTURE',isSample:true}),
  ()=>{throw Error('sample must not access OneDrive');},
  ()=>{throw Error('sample must not access Graph');},
  value=>({phase:value}),state=>{phase=state.phase;},()=>({phase})
);
assert.equal((await sampleConnect()).phase,'unavailable');
console.log('Environment boundary: mocked Firestore routes, delete guard, queue collision and local sample PASS');
console.log('Live Firestore permissions and OneDrive test-root isolation remain unverified.');
