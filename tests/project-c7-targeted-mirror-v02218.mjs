import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const storeSource=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8');
const stripped=storeSource.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
const key='chousa-local-projects-v0161b';
const queueKey='chousa-firestore-unsent-v0161c';
const copy=x=>JSON.parse(JSON.stringify(x));
const row=(id,count=2)=>({
  project:{projectId:id,projectName:id,environment:'production',isSample:false},
  finishRecords:Array.from({length:count},(_,i)=>({finishId:id+'-F'+i,roomName:'test'})),
  materialRecords:[{materialId:id+'-M1',name:'Wall',updatedAt:'before'}],
  photoRecords:[],syncMeta:{recordCursors:{finish:1}}
});
function harness(initial=null){
 let legacy=initial,failLegacy=false,failMirror=false;
 const mirrorReads=[],mirrorFailures=[],shadow=[];
 const mirrorDb=new Map();
 let queue='[]';
 const localStorage={
  getItem(k){if(k===key)return legacy;if(k===queueKey)return queue;throw Error('unexpected key '+k);},
  setItem(k,v){assert.equal(k,key);if(failLegacy)throw Error('quota');legacy=v;}
 };
 const scheduleParallelRecordMirror=(snapshots,{projectId=null}={})=>{
   const selected=projectId===null?snapshots:snapshots.filter(x=>x.project.projectId===projectId);
   mirrorReads.push({projectId,provided:snapshots.length,visited:selected.length,
     records:selected.reduce((n,x)=>n+x.finishRecords.length+x.materialRecords.length+x.photoRecords.length,0)});
   if(failMirror){mirrorFailures.push(projectId);return Promise.resolve({status:'不一致・反映失敗'});}
   selected.forEach(x=>mirrorDb.set(x.project.projectId,copy(x)));
   return Promise.resolve({status:'一致',projects:selected.length});
 };
 const deps={
   subscribeUnsentDurableChanges:()=>()=>{},
  localStorage,sampleProject:{projectId:'SAMPLE',isSample:true},formatSampleProjectName:()=> 'sample',
  syncDiagnosticLog:()=>{},scheduleParallelRecordMirror,
  createC6ShadowBridge:()=>({schedule(snapshot,q,source){shadow.push({id:snapshot.project.projectId,source,queue:copy(q)});return Promise.resolve({status:'一致'});}}),
  getSharedParallelRecordMirror:()=>({inspect:async()=>({equal:true})}),
  scheduleSnapshotMirrorAudit:()=>Promise.resolve()
 };
 const api=new Function(...Object.keys(deps),stripped+ '\nreturn {getProject,getProjectSyncMeta,saveProjectSnapshotWithStatus,saveProjectSnapshotWithVerifiedMirror,updateProjectFieldsWithStatus,updateProjectSyncMetaWithStatus,removeProjectWithStatus};')(...Object.values(deps));
 return {api,mirrorReads,mirrorFailures,mirrorDb,shadow,getLegacy:()=>legacy,
  setFailLegacy:x=>failLegacy=x,setFailMirror:x=>failMirror=x,setQueue:x=>queue=x};
}
const h=harness();
const a=row('A',1000), b=row('B',1000);
assert.equal(h.api.saveProjectSnapshotWithStatus({...a,source:'first'}).persisted,true);
assert.equal(h.api.saveProjectSnapshotWithStatus({...b,source:'second'}).persisted,true);
assert.deepEqual(h.mirrorReads.map(x=>x.projectId),['A','B']);
assert.deepEqual(h.mirrorReads.map(x=>x.visited),[1,1]);
assert.equal(JSON.parse(h.getLegacy()).length,2,'legacy still stores all projects');

const updated=copy(a);updated.materialRecords[0].name='New';
assert.equal(h.api.saveProjectSnapshotWithStatus({...updated,source:'edit'}).persisted,true);
assert.deepEqual(h.mirrorReads.at(-1),{projectId:'A',provided:2,visited:1,records:1001});
assert.equal(h.mirrorDb.get('B').materialRecords[0].name,'Wall','unrelated mirror untouched');
assert.equal(JSON.parse(h.getLegacy()).find(x=>x.project.projectId==='B').finishRecords.length,1000);
assert.equal(h.shadow.at(-1).id,'A','C6 bridge remains independently scheduled');
const finishEdit=copy(updated);
finishEdit.finishRecords[0].roomName='revised room';
assert.equal(h.api.saveProjectSnapshotWithStatus({...finishEdit,source:'finish-edit'}).persisted,true);
assert.equal(h.mirrorReads.at(-1).projectId,'A','finish edit targets one project');
const photoEdit=copy(finishEdit);
photoEdit.photoRecords.push({photoId:'A-P1',materialId:'A-M1'});
assert.equal(h.api.saveProjectSnapshotWithStatus({...photoEdit,source:'photo-edit'}).persisted,true);
assert.equal(h.mirrorReads.at(-1).projectId,'A','photo edit targets one project');
assert.equal(h.mirrorReads.at(-1).records,1002,'scope includes changed project photo');
assert.equal(h.mirrorDb.get('B').photoRecords.length,0,'unrelated photo records not rewritten');

const meta=h.api.updateProjectSyncMetaWithStatus('B',{recordCursors:{finish:4}});
assert.equal(meta.persisted,true);
assert.equal(h.mirrorReads.at(-1).projectId,'B','cursor update scoped to B');
assert.deepEqual(h.mirrorDb.get('B').syncMeta.recordCursors,{finish:4});
assert.equal(h.shadow.at(-1).id,'B');
const fields=h.api.updateProjectFieldsWithStatus('A',{projectName:'Renamed'});
assert.equal(fields.persisted,true);
assert.equal(h.mirrorReads.at(-1).projectId,'A','metadata update scoped to A');
assert.equal(h.mirrorDb.get('A').project.projectName,'Renamed');
const beforeFailure=h.getLegacy(),previousCalls=h.mirrorReads.length,previousShadow=h.shadow.length;
h.setFailLegacy(true);
assert.equal(h.api.saveProjectSnapshotWithStatus({...row('A',1000),source:'quota'}).persisted,false);
assert.equal(h.getLegacy(),beforeFailure,'quota rollback leaves all local snapshots intact');
assert.equal(h.mirrorReads.length,previousCalls,'failed legacy write does not schedule B mirror');
assert.equal(h.shadow.length,previousShadow,'failed legacy write does not schedule C6');
assert.equal(h.api.updateProjectSyncMetaWithStatus('B',{recordCursors:{finish:999}}).persisted,false);
assert.equal(h.api.getProjectSyncMeta('B').recordCursors.finish,4,'failed cursor write does not advance');
h.setFailLegacy(false);

h.setFailMirror(true);
const failShadow=h.api.saveProjectSnapshotWithStatus({...updated,source:'idb-failure'});
assert.equal(failShadow.persisted,true,'B shadow failure cannot invalidate successful legacy save');
assert.equal(h.mirrorFailures.at(-1),'A');
assert.equal(h.api.getProject('A').materialRecords[0].name,'New');
h.setFailMirror(false);
assert.equal(h.api.saveProjectSnapshotWithStatus({...updated,source:'retry'}).persisted,true);
assert.equal(h.mirrorReads.at(-1).projectId,'A');

const restart=harness(h.getLegacy());
assert.equal(restart.api.getProject('B').syncMeta.recordCursors.finish,4,'offline restart restores previous cursor');
assert.equal(restart.api.getProject('A').materialRecords[0].name,'New','offline restart restores edited material');
const verified=await h.api.saveProjectSnapshotWithVerifiedMirror({...row('C',372),source:'initial-firestore-restore'});
assert.equal(verified.persisted,true);
assert.equal(verified.idbVerified,true,'full restore C4 must retain same-scoped verification');
assert.equal(h.mirrorReads.at(-1).projectId,'C');
assert.equal(h.mirrorReads.at(-1).records,373);
assert.equal(JSON.parse(h.getLegacy()).reduce((n,x)=>n+x.finishRecords.length,0),2372,'mock workload holds 2372 finish records');
const scopedVisits=h.mirrorReads.slice(2).filter(x=>x.projectId!==null);
assert.ok(scopedVisits.every(x=>x.visited===1),'normal saves cannot revisit unrelated B projects');
// Project removal deliberately retains pre-C7 all-remaining mirror path.
const removed=h.api.removeProjectWithStatus('C');
assert.equal(removed.persisted,true);
assert.equal(h.mirrorReads.at(-1).projectId,null,'removal stays on legacy full mirror path');
assert.equal(h.mirrorReads.at(-1).visited,2);
assert.equal(JSON.parse(h.getLegacy()).some(x=>x.project.projectId==='C'),false);
assert.match(storeSource,/localStorage\.setItem\(LOCAL_PROJECTS_KEY, rawSnapshot\)/,'legacy durability guard must remain');
const syncSource=readFileSync(new URL('../src/js/sync/project-record-persistence.js',import.meta.url),'utf8');
assert.match(syncSource,/setCommittedEntriesDurabilityGuard\(persistQueuedSnapshotBeforeAck\)/);
assert.match(syncSource,/if \(!saved\.persisted\)/);
console.log('C7 real project-store: targeted B mirror for normal/field/cursor, C6 handoff, 2372 rows, rollback, IDB failure, restart, C4, delete fallback PASS');
