import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Execute the actual project-store with injected external-free dependencies.
const source=readFileSync(new URL('../src/js/projects/project-store.js', import.meta.url),'utf8');
const body=source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
const projectId='C4-TEST';
const sample={project:{projectId,projectName:'test',environment:'production'},
  finishRecords:[{finishId:'F1',fieldEditedAt:{}}],materialRecords:[],photoRecords:[],
  syncMeta:{recordCursors:{finish:1}}};
const clone=value=>JSON.parse(JSON.stringify(value));
function harness({raw=null,missingIdb=false}={}){
 let saved=raw;
 let localFail=false;
 let idbFail=missingIdb;
 let wait=null;
 let queue=JSON.stringify([{key:projectId+'|finish|F1',projectId,recordType:'finish',recordId:'F1',operation:'set'}]);
 const events=[];
 const storage={
   getItem(k){if(k==='chousa-local-projects-v0161b')return saved;
     if(k==='chousa-firestore-unsent-v0161c')return queue;
     throw Error('unexpected storage key');},
   setItem(k,value){assert.equal(k,'chousa-local-projects-v0161b');if(localFail)throw Error('QuotaExceeded');saved=value;events.push('legacy');}
 };
 const deps={
  sampleProject:{projectId:'SAMPLE',isSample:true},
  formatSampleProjectName:()=> 'sample',
  syncDiagnosticLog:(name)=>events.push(name),
  scheduleParallelRecordMirror:()=>Promise.resolve({status:'一致'}),
  getSharedParallelRecordMirror:()=>({inspect:async()=>({equal:true,mismatches:0})}),
  scheduleSnapshotMirrorAudit:async()=>({status:'matched'}),
  createDefaultProjectStorageTransitionGate:()=>({
    async persistVerified(entries){
      assert.deepEqual(entries,JSON.parse(saved));
      const original=saved;
      const pending=queue;
      if(wait)await new Promise(resolve=>{wait=resolve;});
      if(idbFail)throw Error('IndexedDB write aborted');
      if(saved!==original||queue!==pending)throw Error('data changed during validation');
      return {persisted:true,verified:true};
    }
  }),
  localStorage:storage
 };
 const api=new Function(...Object.keys(deps),body+'\nreturn {getProject,saveProjectSnapshotWithVerifiedMirror,getProjectSyncMeta};')(...Object.values(deps));
 return {api,events,storage,getRaw:()=>saved,failLocal:v=>{localFail=v;},
  failIdb:v=>{idbFail=v;},delay:()=>{wait=true;},release:()=>{if(typeof wait==='function')wait();wait=null;},
  changeQueue:()=>{queue='[]';}
 };
}
const a=harness();
const ok=await a.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'initial-firestore-restore'});
assert.equal(ok.persisted,true);
assert.equal(ok.idbVerified,true);
assert.equal(a.api.getProject(projectId).finishRecords.length,1);
assert.ok(a.events.includes('C4_VERIFIED_SAVE_OK'));
const old=a.getRaw();
const offline=harness({raw:old,missingIdb:true});
assert.equal(offline.api.getProject(projectId).finishRecords.length,1,'offline/restart can still restore legacy snapshot');
const failed=await offline.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'catchup-full-type-replace'});
assert.equal(failed.persisted,false,'unverified IndexedDB must not report remote durability');
assert.equal(failed.localPersisted,true,'legacy copy remains recoverable');
assert.equal(offline.api.getProject(projectId).finishRecords.length,1);
assert.equal(offline.getRaw(),old);
offline.failIdb(false);
const resumed=await offline.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'catchup-full-type-replace'});
assert.equal(resumed.persisted,true,'recovery after IndexedDB is restored');
a.failLocal(true);
const quota=await a.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'initial-firestore-restore'});
assert.equal(quota.persisted,false);
assert.equal(a.getRaw(),old,'quota error must not overwrite previous snapshot');
a.failLocal(false);
a.delay();
const pending=a.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'initial-firestore-restore'});
for(let i=0;i<8;i++)await Promise.resolve();
a.changeQueue();
a.release();
const interrupted=await pending;
assert.equal(interrupted.persisted,false,'queue change during verification must fail closed');
assert.equal(interrupted.localPersisted,true);
assert.equal(a.api.getProject(projectId).finishRecords.length,1);

const controller=readFileSync(new URL('../src/js/projects/project-controller.js',import.meta.url),'utf8');
assert.match(controller,/const restoredSave = await saveProjectSnapshotWithVerifiedMirror\(restored\)/);
assert.match(controller,/const fullSave = await saveProjectSnapshotWithVerifiedMirror\(\{/);
assert.match(controller,/if \(!restoredSave\.persisted\)/);
assert.match(controller,/if \(!fullSave\.persisted\)/);
assert.match(controller,/if \(!progressResult\.persisted\)/);
assert.match(controller,/if \(!cursorResult\.persisted\)/);
assert.match(controller,/if \(!applyResult\.durable\)/);
assert.doesNotMatch(controller,/saveProjectSnapshotWithMirrorCheck/);
assert.match(source,/saveProjectSnapshotWithVerifiedMirror/);
assert.match(source,/C4_VERIFIED_SAVE_BLOCKED/);
console.log('C4 verified remote restore: await, quota, IDB failure/recovery, offline restart, pending queue race, cursor/ACK guards PASS');
