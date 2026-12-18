import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** 現行project-storeの実処理を外部非接続モックで実行。 */
const source=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8');
const body=source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
const key='chousa-local-projects-v0161b';
const entry=(id,name)=>({
  project:{projectId:id,projectName:name,environment:'production'},
  finishRecords:[{finishId:id+'-F1',roomName:'玄関',fieldEditedAt:{}}],
  materialRecords:[{materialId:'R001',name:'塗装',fieldEditedAt:{},samplePart:[]}],
  photoRecords:[],syncMeta:{hasSyncedOnce:true,recordCursors:{finish:1}}
});
function harness({initial=null,unavailable=false}={}){
  let saved=initial;
  let fail=false;
  const events=[];
  const storage={
    getItem(k){assert.equal(k,key);return saved;},
    setItem(k,value){assert.equal(k,key);if(fail)throw Error('quota');saved=value;events.push('local');}
  };
  const shared={inspect:async()=>({equal:true,projects:1,records:2,mismatches:0})};
  const deps={
   subscribeUnsentDurableChanges:()=>()=>{},
    sampleProject:{projectId:'SAMPLE',isSample:true},
    formatSampleProjectName:()=> 'sample',
    syncDiagnosticLog:(name,payload)=>events.push('log:'+name),
    scheduleParallelRecordMirror:()=>{events.push('mirror-queue');return Promise.resolve({status:'一致'});},
    getSharedParallelRecordMirror:()=>{events.push('shared-mirror');if(unavailable)throw Error('IDB unavailable');return shared;},
    scheduleSnapshotMirrorAudit:()=>{events.push('audit');return Promise.resolve({status:'matched'});},
    localStorage:storage
  };
  const compiled=new Function(...Object.keys(deps),body+'\nreturn {getProject,saveProjectSnapshotWithMirrorCheck,saveProjectSnapshotWithStatus,updateProjectSyncMetaWithStatus,getProjectSyncMeta};');
  return {api:compiled(...Object.values(deps)),events,storage,setFail:v=>{fail=v;},getRaw:()=>saved};
}
const a=harness();
const sample=entry('P-001','Test');
const saved=a.api.saveProjectSnapshotWithMirrorCheck({...sample,source:'initial-firestore-restore'});
assert.equal(saved.persisted,true);
assert.deepEqual(a.api.getProject('P-001').materialRecords,sample.materialRecords);
assert.deepEqual(a.events.filter(x=>x==='local'||x==='mirror-queue'),['local','mirror-queue']);
assert.ok(a.events.includes('shared-mirror'));
assert.ok(a.events.includes('audit'));
const persisted=a.getRaw();
const reboot=harness({initial:persisted});
assert.deepEqual(reboot.api.getProject('P-001'),a.api.getProject('P-001'),'restart/offline restore uses existing localStorage data');
assert.equal(reboot.api.getProjectSyncMeta('P-001').recordCursors.finish,1);
a.setFail(true);
const broken=a.api.saveProjectSnapshotWithMirrorCheck({...entry('P-001','Unsafe'),source:'catchup-full-type-replace'});
assert.equal(broken.persisted,false,'failed legacy persistence must block remote success');
assert.equal(a.api.getProject('P-001').project.projectName,'Test','failed write rolls back in-memory state');
assert.equal(a.getRaw(),persisted,'failed write preserves old persisted snapshot');
assert.equal(a.events.filter(x=>x==='audit').length,1,'failed legacy write does not start mirror audit');
assert.equal(a.events.filter(x=>x==='mirror-queue').length,1);
a.setFail(false);
const cursor=a.api.updateProjectSyncMetaWithStatus('P-001',{recordCursors:{finish:2}});
assert.equal(cursor.persisted,true);
assert.equal(a.api.getProjectSyncMeta('P-001').recordCursors.finish,2);
a.setFail(true);
const cursorFail=a.api.updateProjectSyncMetaWithStatus('P-001',{recordCursors:{finish:999}});
assert.equal(cursorFail.persisted,false);
assert.equal(a.api.getProjectSyncMeta('P-001').recordCursors.finish,2,'failed cursor write does not advance');
const noIdb=harness({unavailable:true});
const fallback=noIdb.api.saveProjectSnapshotWithMirrorCheck({...entry('P-002','Legacy'),source:'initial-firestore-restore'});
assert.equal(fallback.persisted,true,'IndexedDB not available must not invalidate durable localStorage');
assert.equal(noIdb.events.includes('audit'),false);
assert.ok(noIdb.events.includes('log:C2_MIRROR_AUDIT_ERROR'));
assert.equal(noIdb.api.getProject('P-002').project.projectName,'Legacy');
assert.match(readFileSync(new URL('../src/js/projects/project-controller.js',import.meta.url),'utf8'),/await saveProjectSnapshotWithVerifiedMirror/);
console.log('C2 store integration: durable original, actual remote save, offline/restart, quota rollback, cursor rollback and IDB fallback PASS');
