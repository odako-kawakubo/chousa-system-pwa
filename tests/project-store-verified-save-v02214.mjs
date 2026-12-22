import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

// Actual project-store, with external services and IDB mirror replaced by observable mocks.
const source=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8');
const body=source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
const key='chousa-local-projects-v0161b';
const queueKey='chousa-firestore-unsent-v0161c';
const clone=value=>JSON.parse(JSON.stringify(value));
const entry=(id,count=1)=>({
  project:{projectId:id,projectName:id,environment:'production'},
  finishRecords:Array.from({length:count},(_,i)=>({finishId:id+'-F'+i,fieldEditedAt:{}})),
  materialRecords:[],photoRecords:[],syncMeta:{recordCursors:{finish:1}}
});
function harness({initial=null,missingIdb=false}={}){
 let saved=initial, failLocal=false, failIdb=missingIdb, release=null;
 let pending='[]', selectedId=null;
 const events=[], queued=[];
 const storage={
   getItem(k){if(k===key)return saved;if(k===queueKey)return pending;throw Error('unexpected key '+k);},
   setItem(k,value){assert.equal(k,key);if(failLocal)throw Error('QuotaExceeded');saved=value;events.push('legacy');}
 };
 const deps={
   subscribeUnsentDurableChanges:()=>()=>{},
   sampleProject:{projectId:'SAMPLE',isSample:true},
   formatSampleProjectName:()=> 'sample',
   syncDiagnosticLog:(name,data)=>events.push({name,data}),
   scheduleParallelRecordMirror:(snapshots,{projectId}={})=>{
     queued.push({projectId,projectCount:snapshots.length});
     return (async()=>{
       if(release)await new Promise(resolve=>{release=resolve;});
       if(failIdb)return {status:'不一致・反映失敗',error:'IndexedDB write aborted'};
       const chosen=snapshots.filter(x=>x.project.projectId===projectId);
       if(chosen.length!==1)return {status:'不一致・反映失敗',error:'wrong target'};
       selectedId=projectId;
       return {status:'一致',projects:1,records:chosen[0].finishRecords.length,writes:1,elapsedMs:0.5};
     })();
   },
   getSharedParallelRecordMirror:()=>({inspect:async()=>({equal:true})}),
   scheduleSnapshotMirrorAudit:()=>{throw Error('C2 redundant audit must not execute on C4');},
   localStorage:storage
 };
 const api=new Function(...Object.keys(deps),body+'\nreturn {getProject,saveProjectSnapshotWithVerifiedMirror,getProjectSyncMeta,getLocalSnapshotWriteError};')(...Object.values(deps));
 return {api,events,queued,getRaw:()=>saved,getSelected:()=>selectedId,failLocal:v=>{failLocal=v;},
   failIdb:v=>{failIdb=v;},delay:()=>{release=true;},resume:()=>{if(typeof release==='function')release();release=null;},
   changeQueue:()=>{pending='[{"changed":true}]';},
   changeSnapshot:()=>{saved=JSON.stringify([{...entry('C4-TEST'),project:{projectId:'C4-TEST',projectName:'changed'}}]);}
 };
}
const a=harness();
const sample=entry('C4-TEST');
const ok=await a.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'initial-firestore-restore'});
assert.equal(ok.persisted,true);
assert.equal(ok.idbVerified,true);
assert.equal(a.queued.length,1,'C4 must enqueue just once');
assert.equal(a.queued[0].projectId,'C4-TEST');
assert.equal(a.getSelected(),'C4-TEST');
assert.ok(a.events.some(x=>x.name==='C4_VERIFIED_SAVE_OK'));
const original=a.getRaw();
const reboot=harness({initial:original,missingIdb:true});
assert.equal(reboot.api.getProject('C4-TEST').finishRecords.length,1,'offline restart retains legacy snapshot');
const idbFailure=await reboot.api.saveProjectSnapshotWithVerifiedMirror({...sample,source:'catchup-full-type-replace'});
assert.equal(idbFailure.persisted,false);
assert.equal(idbFailure.localPersisted,true);
assert.equal(reboot.getRaw(),original);
reboot.failIdb(false);
assert.equal((await reboot.api.saveProjectSnapshotWithVerifiedMirror({...sample})).persisted,true);
a.failLocal(true);
assert.equal((await a.api.saveProjectSnapshotWithVerifiedMirror({...sample})).persisted,false);
assert.equal(a.getRaw(),original,'quota error must keep previous data');
assert.equal(a.queued.length,1,'quota failure must not enqueue IDB');
a.failLocal(false);
a.delay();
const pending=a.api.saveProjectSnapshotWithVerifiedMirror({...sample});
a.changeQueue();
a.resume();
assert.equal((await pending).persisted,false,'unsent queue race must reject success');
a.delay();
const changed=a.api.saveProjectSnapshotWithVerifiedMirror({...sample});
a.changeSnapshot();
a.resume();
assert.equal((await changed).persisted,false,'other tab/local write invalidates verification');

// A broken legacy source must remain untouched across startup and attempted edits.
for (const invalid of [
  '{broken json',
  '{}',
  JSON.stringify([entry('DUPLICATE'),entry('DUPLICATE')]),
  JSON.stringify([{...entry('MISSING'),finishRecords:null}]),
  JSON.stringify([{...entry('RECORD'),finishRecords:[{finishId:'F'},{finishId:'F'}]}])
]) {
  const damaged=harness({initial:invalid});
  assert.match(damaged.api.getLocalSnapshotWriteError()?.message||'',/不正|重複|形式/,
    'startup should expose the read failure before another edit');
  const result=await damaged.api.saveProjectSnapshotWithVerifiedMirror({...entry('NEW'),source:'offline-edit'});
  assert.equal(result.persisted,false,'unreadable startup cannot claim durable edit');
  assert.equal(damaged.getRaw(),invalid,'startup must preserve the original bytes');
  assert.equal(damaged.queued.length,0,'no IDB shadow from a rejected edit');
  assert.match(damaged.api.getLocalSnapshotWriteError()?.message||'',/端末Snapshotを読み取れませんでした/);
}

// Three projects / 2372 records: still one mirror job, limited to the selected project.
const many=harness({initial:JSON.stringify([entry('OTHER-A',1000),entry('OTHER-B',1000)])});
const benchmarkStart=performance.now();
const measured=await many.api.saveProjectSnapshotWithVerifiedMirror({...entry('TARGET-C',372),source:'catchup-full-type-replace'});
const benchmarkMs=Math.round((performance.now()-benchmarkStart)*100)/100;
assert.equal(measured.persisted,true);
assert.equal(many.queued.length,1);
assert.deepEqual(many.queued[0],{projectId:'TARGET-C',projectCount:3});
assert.equal(many.getSelected(),'TARGET-C');
assert.equal(measured.idbVerified,true);
assert.equal(JSON.parse(many.getRaw()).reduce((sum,x)=>sum+x.finishRecords.length,0),2372);
assert.equal(many.events.filter(x=>x.name==='C4_VERIFIED_SAVE_OK').length,1);
assert.ok(Number.isFinite(benchmarkMs));
const controller=readFileSync(new URL('../src/js/projects/project-controller.js',import.meta.url),'utf8');
assert.match(controller,/const restoredSave = await saveProjectSnapshotWithVerifiedMirror\(restored\)/);
assert.match(controller,/const fullSave = await saveProjectSnapshotWithVerifiedMirror\(\{/);
assert.match(controller,/if \(!restoredSave\.persisted\)/);
assert.match(controller,/if \(!fullSave\.persisted\)/);
assert.match(controller,/if \(!progressResult\.persisted\)/);
assert.match(controller,/if \(!cursorResult\.persisted\)/);
assert.match(controller,/if \(!applyResult\.durable\)/);
assert.match(source,/latestParallelMirrorTask/);
assert.doesNotMatch(source,/createDefaultProjectStorageTransitionGate/);
console.log('C4 optimized: one targeted queue, no extra full audit, quota, IDB/recovery, queue/source races PASS');
console.log('C4 mock 3 projects / 2372 records scheduling and validation: '+benchmarkMs+' ms (mock only, not device latency)');
