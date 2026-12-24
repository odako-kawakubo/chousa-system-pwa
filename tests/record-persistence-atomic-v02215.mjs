import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { createAtomicRecordStore, ATOMIC_RECORD_DB } from '../src/js/projects/record-persistence-atomic.js';
import { createC8DurableProjectStore, C8_PRIMARY_DB } from '../src/js/projects/project-c8-durable-store.js';
import { createC8LegacyTransition } from '../src/js/projects/project-c8-legacy-transition.js';
import { createC8ProjectSession } from '../src/js/projects/project-c8-session-runtime.js';
import { openC8Project } from '../src/js/projects/project-c8-opening.js';
import { restoreFinishRecordsFromSparse } from '../src/js/sync/finish-sparse-structure.js';
import { prepareUnsentBatch } from '../src/js/sync/unsent-queue.js';

function fakeIndexedDB(expectedDbName=ATOMIC_RECORD_DB) {
  const stores=new Map(),history=[];
  let failNext=false;
  return {
    failNext(){failNext=true;},
    takeWrites(){return history.splice(0);},
    open(name,version){
      assert.equal(name,expectedDbName);assert.equal(version,1);
      const request={};
      const db={
        objectStoreNames:{contains:n=>stores.has(n)},
        createObjectStore(n,{keyPath}){stores.set(n,{keyPath,entries:new Map()});},
        close(){},
        transaction(names,mode){
          const copies=new Map(names.map(n=>[n,new Map(stores.get(n).entries)]));
          let aborted=false;
          const writes=[];
          const tx={
            error:null,oncomplete:null,onabort:null,onerror:null,
            abort(){if(aborted)return;aborted=true;queueMicrotask(()=>tx.onabort?.());},
            objectStore(n){
              assert.ok(names.includes(n));
              const data=copies.get(n),keyPath=stores.get(n).keyPath;
              return {
                get(key){
                  const req={};
                  queueMicrotask(()=>{
                    if(aborted)return;
                    req.result=structuredClone(data.get(JSON.stringify(key)));
                    req.onsuccess?.();
                  });
                  return req;
                },
                getAll(){
                  const req={};
                  queueMicrotask(()=>{
                    if(aborted)return;
                    req.result=[...data.values()].map(x=>structuredClone(x));
                    req.onsuccess?.();
                  });
                  return req;
                },
                put(value){
                  assert.equal(mode,'readwrite');
                  const key=JSON.stringify(value[keyPath]);
                  data.set(key,structuredClone(value));
                  writes.push('put:'+n+':'+key);
                },
                delete(key){
                  assert.equal(mode,'readwrite');
                  data.delete(JSON.stringify(key));
                  writes.push('delete:'+n+':'+JSON.stringify(key));
                }
              };
            }
          };
          setTimeout(()=>{
            if(aborted)return;
            if(mode==='readwrite'&&failNext){
              failNext=false;tx.error=new Error('simulated quota/abort');tx.onabort?.();return;
            }
            if(mode==='readwrite'){
              for(const [name,data] of copies)stores.get(name).entries=data;
              history.push(...writes);
            }
            tx.oncomplete?.();
          },0);
          return tx;
        }
      };
      queueMicrotask(()=>{request.result=db;request.onupgradeneeded?.();request.onsuccess?.();});
      return request;
    }
  };
}

const clone=x=>JSON.parse(JSON.stringify(x));
const fixture=(projectId,count=2)=>({
  project:{projectId,environment:'test',name:projectId},
  syncMeta:{recordCursors:{finish:0},finishChangeCursor:null},
  finishRecords:Array.from({length:count},(_,i)=>({finishId:projectId+'-F'+i,name:'room-'+i,fieldEditedAt:{}})),
  materialRecords:[{materialId:'R001',name:'material'}],
  photoRecords:[{photoId:'P001',name:'photo'}]
});
const entry=(projectId,id,value)=>({
  projectId,environment:'test',recordType:'finish',recordId:id,
  key:[projectId,'finish',id].join('|'),operation:'set',record:{finishId:id,name:value},meta:{}
});
const factory=fakeIndexedDB(),store=createAtomicRecordStore({idbFactory:factory});
const initial=fixture('C5-A');
const queue0=entry('C5-A','C5-A-F0','queued-v1');
assert.equal(await store.restore('C5-A'),null);
let result=await store.initialize(initial,{unsentEntries:[queue0]});
assert.deepEqual([result.revision,result.recordWrites,result.queueWrites],[1,4,1]);
assert.deepEqual(await store.restore('C5-A'),{revision:1,snapshot:initial,unsent:[queue0]});
await assert.rejects(store.initialize(initial),/上書き/);
await assert.rejects(store.initialize({...initial,finishRecords:[initial.finishRecords[0],initial.finishRecords[0]]}),/重複/);
factory.takeWrites();

// One Record + queue + cursor: single readwrite tx, no unrelated Record put.
const changed={...initial.finishRecords[0],name:'changed'};
const queue1=entry('C5-A',changed.finishId,'queued-v2');
result=await store.commit('C5-A',{
  expectedRevision:1,
  puts:[{type:'finishRecords',record:changed}],
  queuePuts:[queue1],syncMeta:{recordCursors:{finish:9}}
});
assert.equal(result.revision,2);
assert.equal(result.recordWrites,1);
let writes=factory.takeWrites();
assert.equal(writes.filter(x=>x.startsWith('put:records')).length,1);
assert.equal(writes.filter(x=>x.startsWith('put:unsent')).length,1);
let restored=await store.restore('C5-A');
assert.equal(restored.snapshot.finishRecords[0].name,'changed');
assert.equal(restored.snapshot.finishRecords[1].name,'room-1');
assert.equal(restored.snapshot.syncMeta.recordCursors.finish,9);
assert.deepEqual(restored.unsent,[queue1]);
assert.equal(initial.finishRecords[0].name,'room-0');

// ACK older payload must not delete newer edits or advance the cursor.
await assert.rejects(store.commit('C5-A',{expectedRevision:2,queueAcks:[queue0],
  syncMeta:{recordCursors:{finish:100}}}),/ACK対象/);
assert.deepEqual(await store.restore('C5-A'),restored);
const reopened=createAtomicRecordStore({idbFactory:factory});
await assert.rejects(reopened.commit('C5-A',{expectedRevision:1,
  puts:[{type:'finishRecords',record:{finishId:'C5-A-F1',name:'stale'}}]}),/revision/);
assert.deepEqual(await reopened.restore('C5-A'),restored,'stale-tab write must leave original unchanged');

// Abort must rollback Record + queue + syncMeta atomically.
factory.failNext();
await assert.rejects(store.commit('C5-A',{expectedRevision:2,
  puts:[{type:'finishRecords',record:{finishId:'C5-A-F1',name:'aborted'}}],
  queuePuts:[entry('C5-A','C5-A-F1','aborted')],
  syncMeta:{recordCursors:{finish:999}}}),/simulated quota\/abort/);
assert.deepEqual(await store.restore('C5-A'),restored);
result=await reopened.commit('C5-A',{expectedRevision:2,queueAcks:[queue1],
  syncMeta:{recordCursors:{finish:10}}});
assert.equal(result.queueDeletes,1);
assert.deepEqual((await store.restore('C5-A')).unsent,[]);
assert.equal((await store.restore('C5-A')).snapshot.syncMeta.recordCursors.finish,10);

// C6: replacing an unsent payload must ACK old content and put new content atomically.
const firstQueue=entry('C5-A','C5-A-F1','queued-replacement-old');
result=await store.commit('C5-A',{expectedRevision:3,queuePuts:[firstQueue]});
assert.equal(result.revision,4);
const updatedQueue=entry('C5-A','C5-A-F1','queued-replacement-new');
factory.failNext();
await assert.rejects(store.commit('C5-A',{expectedRevision:4,
  queueAcks:[firstQueue],queuePuts:[updatedQueue],syncMeta:{recordCursors:{finish:222}}
}),/simulated quota/);
assert.deepEqual((await store.restore('C5-A')).unsent,[firstQueue]);
result=await store.commit('C5-A',{expectedRevision:4,
  queueAcks:[firstQueue],queuePuts:[updatedQueue]});
assert.equal(result.revision,5);
assert.deepEqual((await store.restore('C5-A')).unsent,[updatedQueue]);
await assert.rejects(store.commit('C5-A',{expectedRevision:5,
  queueAcks:[firstQueue],queuePuts:[entry('C5-A','C5-A-F1','invalid')] }),/ACK対象/);
assert.deepEqual((await store.restore('C5-A')).unsent,[updatedQueue]);

// A different project is not touched.
await store.initialize(fixture('C5-B',3));
const other=await store.restore('C5-B');
await assert.rejects(store.commit('C5-A',{expectedRevision:3,
  puts:[{type:'finishRecords',record:{finishId:'X'}}],
  deletes:[{type:'finishRecords',id:'X'}]}),/重複/);
assert.deepEqual(await store.restore('C5-B'),other);
await assert.rejects(store.commit('C5-A',{expectedRevision:3,queuePuts:[entry('C5-B','Z','wrong')]}),/不正/);
await assert.rejects(store.commit('C5-A',{expectedRevision:5,
  orderByType:{finishRecords:['C5-A-F0']}}),/順序/);

// 3 projects / 2372 Records: only one changed Record written.
const bulk=fakeIndexedDB(),bulkStore=createAtomicRecordStore({idbFactory:bulk});
const fullStart=performance.now();
for(const [id,count] of [['BULK-A',900],['BULK-B',900],['BULK-C',572]]){
  const snapshot=fixture(id,count);snapshot.materialRecords=[];snapshot.photoRecords=[];
  await bulkStore.initialize(snapshot);
}
const fullElapsed=Math.round((performance.now()-fullStart)*100)/100;
const baselineWrites=bulk.takeWrites();
assert.equal(baselineWrites.filter(x=>x.startsWith('put:records')).length,2372);
const started=performance.now();
const resultBulk=await bulkStore.commit('BULK-C',{expectedRevision:1,
  puts:[{type:'finishRecords',record:{finishId:'BULK-C-F40',name:'updated'}}],
  queuePuts:[entry('BULK-C','BULK-C-F40','updated')],
  syncMeta:{recordCursors:{finish:1}}});
const elapsed=Math.round((performance.now()-started)*100)/100;
assert.equal(resultBulk.recordWrites,1);
assert.equal(bulk.takeWrites().filter(x=>x.startsWith('put:records')).length,1);
assert.equal((await bulkStore.restore('BULK-C')).snapshot.finishRecords.length,572);
assert.equal((await bulkStore.restore('BULK-A')).snapshot.finishRecords.length,900);

// Offline equivalent: re-open factory with no network, no legacy source touched.
assert.equal((await createAtomicRecordStore({idbFactory:bulk}).restore('BULK-C')).unsent.length,1);
// C8 local index and cleanup must not drop unrelated or unacknowledged data.
const indexed=await store.listProjects();
assert.deepEqual(indexed.map(x=>x.project.projectId).sort(),['C5-A','C5-B']);
assert.equal(indexed.find(x=>x.project.projectId==='C5-A').revision,5);
await assert.rejects(store.removeIfSynced('C5-A',{expectedRevision:5}),/未送信/);
await assert.rejects(store.removeIfSynced('C5-B',{expectedRevision:2}),/revision/);
await assert.rejects(store.removeIfSynced('C5-B',{expectedRevision:1}),/同期/);
await store.commit('C5-B',{expectedRevision:1,
  syncMeta:{...other.snapshot.syncMeta,hasSyncedOnce:true}});
const syncedB=await store.restore('C5-B');
factory.failNext();
await assert.rejects(store.removeIfSynced('C5-B',{expectedRevision:2}),/quota\/abort/);
assert.deepEqual(await store.restore('C5-B'),syncedB,'aborted cleanup leaves all Records intact');
await store.removeIfSynced('C5-B',{expectedRevision:2});
assert.equal(await store.restore('C5-B'),null);
assert.deepEqual((await store.listProjects()).map(x=>x.project.projectId),['C5-A']);
assert.equal((await store.restore('C5-A')).unsent.length,1,'local cleanup never removes a different project');
// C8 gateway against the real C5 atomic engine (in-memory IndexedDB implementation).
assert.notEqual(C8_PRIMARY_DB,ATOMIC_RECORD_DB,'C8 primary must not share C6 mirror namespace');
const activeFactory=fakeIndexedDB(C8_PRIMARY_DB);
const liveAtomic=createAtomicRecordStore({idbFactory:activeFactory,dbName:C8_PRIMARY_DB});
const primary=createC8DurableProjectStore({persistence:liveAtomic});
const existingCloud=fixture('C8-REAL');
const cloudOpen=await primary.initializeFromFirestore(existingCloud);
assert.equal(cloudOpen.created,true);
const liveEdit=clone(existingCloud);
liveEdit.finishRecords[0].name='after-edit';
liveEdit.syncMeta.recordCursors.finish=42;
const liveQueue=entry('C8-REAL','C8-REAL-F0','after-edit');
const confirmed=await primary.replace({snapshot:liveEdit,queuePuts:[liveQueue],expectedRevision:1});
assert.equal(confirmed.revision,2);
assert.equal(confirmed.unsent.length,1);
assert.equal(confirmed.snapshot.finishRecords[0].name,'after-edit');
assert.equal(confirmed.snapshot.syncMeta.recordCursors.finish,42);
const afterReopen=await createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:activeFactory,dbName:C8_PRIMARY_DB})
}).restore('C8-REAL');
assert.deepEqual(afterReopen.snapshot,liveEdit,'C8 primary saves survive IndexedDB re-open');
assert.deepEqual(afterReopen.unsent,[liveQueue]);
activeFactory.failNext();
await assert.rejects(primary.commit('C8-REAL',{
  expectedRevision:2,queueAcks:[liveQueue],
  syncMeta:{recordCursors:{finish:55},hasSyncedOnce:true}
}),/simulated quota/);
assert.deepEqual(await primary.restore('C8-REAL'),afterReopen,'C8 aborted ACK preserves snapshot and queue');
const ackedReal=await primary.commit('C8-REAL',{
  expectedRevision:2,queueAcks:[liveQueue],
  syncMeta:{recordCursors:{finish:55},hasSyncedOnce:true}
});
assert.equal(ackedReal.revision,3);
assert.equal(ackedReal.unsent.length,0);
await primary.removeIfSynced('C8-REAL',{expectedRevision:3});
assert.equal(await primary.restore('C8-REAL'),null,'C8 local cleanup works through C5 transaction');
// The legacy transition must use a real C5 transaction through the isolated C8 DB.
const migrationFactory=fakeIndexedDB(C8_PRIMARY_DB);
const migrationStore=createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:migrationFactory,dbName:C8_PRIMARY_DB})
});
const migrationSnapshot=fixture('C8-LEGACY');
const migrationQueue=entry('C8-LEGACY','C8-LEGACY-F0','untransmitted');
const oldRaw=JSON.stringify([migrationSnapshot]);
const oldQueue=JSON.stringify([migrationQueue]);
let oldWrites=0;
const oldStorage={
  getItem:key=>key==='chousa-local-projects-v0161b'?oldRaw:
    key==='chousa-firestore-unsent-v0161c'?oldQueue:null,
  setItem(){oldWrites++;throw Error('old snapshot must remain unchanged');},
  removeItem(){oldWrites++;throw Error('old queue must remain unchanged');}
};
const migration=createC8LegacyTransition({storage:oldStorage,durable:migrationStore});
migrationFactory.failNext();
assert.match((await migration.stageProject('C8-LEGACY')).reason,/simulated quota/);
assert.equal(await migrationStore.restore('C8-LEGACY'),null);
assert.equal((await migration.stageProject('C8-LEGACY')).status,'staged');
const migrated=await createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:migrationFactory,dbName:C8_PRIMARY_DB})
}).restore('C8-LEGACY');
assert.deepEqual(migrated.snapshot,migrationSnapshot);
assert.deepEqual(migrated.unsent,[migrationQueue]);
assert.equal(oldWrites,0);
// C8 session: edit/queue, receive/cursor, ACK and crash recovery.
// None of these operations may write to the old localStorage source.
const session=createC8ProjectSession('C8-LEGACY',{durable:migrationStore});
assert.deepEqual((await session.open()).unsent,[migrationQueue]);
const edited=clone(migrationSnapshot);
edited.finishRecords[0].name='edited-offline';
const nextQueue=entry('C8-LEGACY','C8-LEGACY-F0','edited-offline');
const editResult=await session.edit(1,snapshot=>{
  snapshot.finishRecords[0].name='edited-offline';
  return {snapshot,queuePuts:[nextQueue]};
});
assert.equal(editResult.snapshot.finishRecords[0].name,'edited-offline');
assert.equal(editResult.unsent[0].record.name,'edited-offline');
assert.equal(typeof editResult.unsent[0].queuedAt,'number');
const savedQueue=editResult.unsent[0];
assert.deepEqual((await migrationStore.restore('C8-LEGACY')).unsent,[savedQueue]);
assert.equal((await session.acknowledge([migrationQueue])).stale,true);
assert.deepEqual((await migrationStore.restore('C8-LEGACY')).unsent,[savedQueue]);
const received=clone(edited);
received.materialRecords[0].name='remote-update';
received.syncMeta.recordCursors.finish=67;
await session.edit(2,snapshot=>{
  snapshot.materialRecords[0].name='remote-update';
  snapshot.syncMeta.recordCursors.finish=67;
  return {snapshot};
});
assert.equal((await migrationStore.restore('C8-LEGACY')).snapshot.syncMeta.recordCursors.finish,67);
const ackResult=await session.acknowledge([savedQueue],syncMeta=>({
  ...syncMeta,recordCursors:{...syncMeta.recordCursors,finish:68}
}));
assert.equal(ackResult.acknowledged,true);
assert.deepEqual(ackResult.state.unsent,[]);
assert.equal(ackResult.state.snapshot.syncMeta.recordCursors.finish,68);
await session.close();
const offlineSession=createC8ProjectSession('C8-LEGACY',{durable:migrationStore});
assert.equal((await offlineSession.open()).snapshot.materialRecords[0].name,'remote-update');
assert.equal(offlineSession.state().snapshot.syncMeta.recordCursors.finish,68);
const beforeAbort=await migrationStore.restore('C8-LEGACY');
const aborted=clone(beforeAbort.snapshot);
aborted.finishRecords[1].name='should-not-save';
migrationFactory.failNext();
await assert.rejects(offlineSession.edit(4,snapshot=>{
  snapshot.finishRecords[1].name='should-not-save';
  return {snapshot,queuePuts:[entry('C8-LEGACY','C8-LEGACY-F1','should-not-save')]};
}),/simulated quota/);
assert.equal(offlineSession.isBlocked(),true);
await assert.rejects(offlineSession.close(),/閉じられません/);
await assert.rejects(offlineSession.edit(4,snapshot=>({snapshot})),/再確認/);
assert.deepEqual(await migrationStore.restore('C8-LEGACY'),beforeAbort);
await offlineSession.open();
const parallel=createC8ProjectSession('C8-LEGACY',{durable:migrationStore});
await parallel.open();
await offlineSession.edit(4,snapshot=>{
  snapshot.finishRecords[1].name='should-not-save';
  return {snapshot,queuePuts:[entry('C8-LEGACY','C8-LEGACY-F1','should-save')]};
});
await assert.rejects(offlineSession.edit(4,snapshot=>({snapshot})),/編集元の案件revision/);
await assert.rejects(parallel.edit(4,snapshot=>({snapshot})),/revision/);
assert.equal(parallel.isBlocked(),true);
assert.deepEqual((await migrationStore.restore('C8-LEGACY')).snapshot,aborted);
assert.equal(oldWrites,0,'normal C8 session must not write localStorage');
const initialProjectQueue={projectId:'C8-LEGACY',environment:'test',recordType:'project',
  recordId:'C8-LEGACY',key:'C8-LEGACY|project|C8-LEGACY',operation:'set',
  record:{projectName:'old'},meta:{initializeChangeLog:true,partialProjectMetadata:false},queuedAt:1};
const preparedProjectQueue=prepareUnsentBatch([initialProjectQueue],[{
  projectId:'C8-LEGACY',environment:'test',recordType:'project',recordId:'C8-LEGACY',
  operation:'set',record:{projectName:'new'},meta:{partialProjectMetadata:true}
}]);
assert.deepEqual(preparedProjectQueue.queue[0].record,{projectName:'new'});
assert.deepEqual(preparedProjectQueue.queue[0].meta.subsequentPatch,{projectName:'new'});
assert.equal(preparedProjectQueue.queue[0].meta.partialProjectMetadata,false);
assert.deepEqual(initialProjectQueue.record,{projectName:'old'},'queue planning must not mutate its source');
// Firestore-first C8 opening through real atomic IndexedDB transactions:
// first full download, offline reopening and subsequent edit/ACK use one durable DB.
const firestoreFactory=fakeIndexedDB(C8_PRIMARY_DB);
const firestoreDurable=createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:firestoreFactory,dbName:C8_PRIMARY_DB})
});
let firestoreReads=0;
const firestoreSnapshot=fixture('C8-FIRESTORE');
const emptyLegacyStorage={
  getItem(){return null;},
  setItem(){throw Error('legacy write is forbidden');},
  removeItem(){throw Error('legacy delete is forbidden');}
};
const openFromFirestore=async loadFullSnapshot=>openC8Project({
  projectId:'C8-FIRESTORE',storage:emptyLegacyStorage,durable:firestoreDurable,loadFullSnapshot
});
const firstFirestoreOpen=await openFromFirestore(async id=>{
  firestoreReads++;
  assert.equal(id,'C8-FIRESTORE');
  return {complete:true,snapshot:firestoreSnapshot};
});
assert.equal(firstFirestoreOpen.source,'firestore');
assert.equal(firstFirestoreOpen.revision,1);
const queuedFirestore=entry('C8-FIRESTORE','C8-FIRESTORE-F0','offline-edited');
const committedFirestore=await firstFirestoreOpen.session.edit(1,snapshot=>{
  snapshot.finishRecords[0].name='offline-edited';
  return {snapshot,queuePuts:[queuedFirestore]};
});
assert.equal(committedFirestore.state.revision,2);
assert.equal(committedFirestore.state.unsent.length,1);
await firstFirestoreOpen.session.close();
const reopenedFirestore=await openFromFirestore(undefined);
assert.equal(reopenedFirestore.source,'indexeddb');
assert.equal(firestoreReads,1,'offline reopening may not redownload and overwrite pending changes');
assert.equal(reopenedFirestore.snapshot.finishRecords[0].name,'offline-edited');
assert.equal(reopenedFirestore.unsent.length,1);
const acknowledgedFirestore=await reopenedFirestore.session.acknowledge(reopenedFirestore.unsent);
assert.equal(acknowledgedFirestore.acknowledged,true);
assert.equal((await firestoreDurable.restore('C8-FIRESTORE')).unsent.length,0);
await reopenedFirestore.session.close();
// Finish sparse receive: actual C8 database transaction, offline restore
// and quota failure must keep the full finish structure and cursor together.
const finishFactory=fakeIndexedDB(C8_PRIMARY_DB);
const finishDurable=createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:finishFactory,dbName:C8_PRIMARY_DB})
});
const carrier={finishId:'I-101-602',areaCode:'I',roomPosition:'101',
  floor:1,position:602,roomNo:'1-1',roomName:'before',roomNote:'',
  part:'',status:'active',fieldEditedAt:{roomName:1}};
const addedRow={finishId:'I-101-603',areaCode:'I',roomPosition:'101',
  floor:1,position:603,roomNo:'1-1',roomName:'',roomNote:'',
  part:'',status:'active',fieldEditedAt:{}};
const finishBaseline={project:{projectId:'C8-FINISH',environment:'test'},
  finishRecords:restoreFinishRecordsFromSparse([carrier,addedRow]),
  materialRecords:[],photoRecords:[],syncMeta:{finishChangeCursor:null}};
await finishDurable.initializeFromFirestore(finishBaseline);
const finishSession=createC8ProjectSession('C8-FINISH',{durable:finishDurable});
await finishSession.open();
const finishReceived=await finishSession.receive(1,[{
  recordType:'finish',id:'I-101-602',changeType:'modified',
  record:{...carrier,roomName:'after',fieldEditedAt:{roomName:2}}
}],meta=>({...meta,finishChangeCursor:{updatedAt:20,changeId:'after'}}));
assert.equal(finishReceived.state.snapshot.finishRecords.find(r=>r.finishId==='I-101-101').roomName,'after');
assert.ok(finishReceived.state.snapshot.finishRecords.some(r=>r.finishId==='I-101-603'));
await finishSession.close();
const finishRestart=createC8ProjectSession('C8-FINISH',{durable:finishDurable});
const openedFinish=await finishRestart.open();
assert.equal(openedFinish.snapshot.syncMeta.finishChangeCursor.changeId,'after');
assert.equal(openedFinish.snapshot.finishRecords.find(r=>r.finishId==='I-101-101').roomName,'after');
const beforeFinishAbort=await finishDurable.restore('C8-FINISH');
finishFactory.failNext();
await assert.rejects(finishRestart.receive(openedFinish.revision,[{
  recordType:'finish',id:'I-101-602',changeType:'modified',
  record:{...carrier,roomName:'should-not-save',fieldEditedAt:{roomName:3}}
}],meta=>({...meta,finishChangeCursor:{updatedAt:30,changeId:'fail'}})),/simulated quota/);
assert.deepEqual(await finishDurable.restore('C8-FINISH'),beforeFinishAbort,
  'failed finish receive cannot commit new data or cursor');
assert.equal(finishRestart.isBlocked(),true);
// C8 project-metadata receive uses the actual atomic IndexedDB store:
// remote building additions and local metadata patches are one durable state.
const metadataFactory=fakeIndexedDB(C8_PRIMARY_DB);
const metadataDurable=createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:metadataFactory,dbName:C8_PRIMARY_DB})
});
const initialMetadata={project:{projectId:'C8-META',environment:'test',
  projectName:'before',buildings:{A:{name:'main'}},
  boardSettings:{fontSize:12,label:'before'}},
  finishRecords:restoreFinishRecordsFromSparse([]),
  materialRecords:[],photoRecords:[],syncMeta:{recordCursors:{finish:0}}};
await metadataDurable.initializeFromFirestore(initialMetadata);
const metadataSession=createC8ProjectSession('C8-META',{durable:metadataDurable});
await metadataSession.open();
const metadataEdit=await metadataSession.edit(1,snapshot=>({
  snapshot:{...snapshot,project:{...snapshot.project,projectName:'offline',
    boardSettings:{...snapshot.project.boardSettings,label:'local'}}},
  queuePuts:[{key:'C8-META|project|C8-META',projectId:'C8-META',
    environment:'test',recordType:'project',recordId:'C8-META',operation:'set',
    record:{projectName:'offline',boardSettings:{label:'local'}},
    meta:{partialProjectMetadata:true}}]
}));
assert.equal(metadataEdit.state.revision,2);
const metadataReceived=await metadataSession.receiveMetadata(2,{
  projectId:'C8-META',environment:'test',projectName:'remote',
  buildings:{B:{name:'second'}},boardSettings:{label:'remote',fontSize:20}
});
assert.equal(metadataReceived.state.snapshot.project.projectName,'offline');
assert.equal(metadataReceived.state.snapshot.project.boardSettings.label,'local');
assert.equal(metadataReceived.state.snapshot.project.boardSettings.fontSize,20);
assert.ok(metadataReceived.state.snapshot.finishRecords.some(row=>row.buildingId==='B'));
assert.deepEqual(metadataReceived.state.unsent,metadataEdit.state.unsent);
await metadataSession.close();
const metadataRestart=createC8ProjectSession('C8-META',{durable:metadataDurable});
const metadataReloaded=await metadataRestart.open();
assert.equal(metadataReloaded.snapshot.project.projectName,'offline');
assert.ok(metadataReloaded.snapshot.finishRecords.some(row=>row.buildingId==='B'));
assert.equal(metadataReloaded.unsent.length,1);
const metadataSaved=await metadataDurable.restore('C8-META');
metadataFactory.failNext();
await assert.rejects(metadataRestart.receiveMetadata(metadataReloaded.revision,{
  projectId:'C8-META',environment:'test',projectName:'should-not-persist',
  buildings:{C:{name:'third'}}
}),/simulated quota/);
assert.deepEqual(await metadataDurable.restore('C8-META'),metadataSaved,
  'failed metadata save cannot publish new buildings or remove pending data');
assert.equal(metadataRestart.isBlocked(),true);
// C8 real IDB multi-type edit integration: records + grouped unsent become
// durable together, survive restart and stay unchanged on transaction abort.
const editFactory=fakeIndexedDB(C8_PRIMARY_DB);
const editDurable=createC8DurableProjectStore({
  persistence:createAtomicRecordStore({idbFactory:editFactory,dbName:C8_PRIMARY_DB})
});
const editBaseline={project:{projectId:'C8-EDIT',environment:'test'},
  finishRecords:[{finishId:'C8-EDIT-F1',name:'old'}],
  materialRecords:[{materialId:'C8-EDIT-M1',name:'old'}],
  photoRecords:[{photoId:'C8-EDIT-P1',name:'old'}],
  syncMeta:{}};
const noLegacyWrites={
  getItem(){return null;},
  setItem(){throw new Error('旧保存への書込は禁止');},
  removeItem(){throw new Error('旧保存の削除は禁止');}
};
const editOpened=await openC8Project({projectId:'C8-EDIT',storage:noLegacyWrites,
  durable:editDurable,loadFullSnapshot:async()=>({complete:true,snapshot:editBaseline})});
assert.equal(editOpened.source,'firestore');
const editSession=editOpened.session;
const editCommitted=await editSession.editRecords(1,[
  {recordType:'finish',recordId:'C8-EDIT-F1',operation:'set',
    record:{finishId:'C8-EDIT-F1',name:'new'}},
  {recordType:'material',recordId:'C8-EDIT-M1',operation:'set',
    record:{materialId:'C8-EDIT-M1',name:'new'}},
  {recordType:'photo',recordId:'C8-EDIT-P1',operation:'set',
    record:{photoId:'C8-EDIT-P1',name:'new'}}
]);
assert.equal(editCommitted.state.revision,2);
assert.deepEqual(editCommitted.state.unsent.map(x=>x.recordType),['finish','material','photo']);
await editSession.close();
const editRestartOpened=await openC8Project({projectId:'C8-EDIT',storage:noLegacyWrites,
  durable:editDurable});
assert.equal(editRestartOpened.source,'indexeddb','offline restart does not fetch Firestore');
const editRestart=editRestartOpened.session;
assert.deepEqual(editRestart.state().snapshot.materialRecords[0],{materialId:'C8-EDIT-M1',name:'new'});
assert.equal(editRestart.state().unsent.length,3);
const groupedSent=await editRestart.sendPending(async entries=>{
  assert.deepEqual(entries.map(entry=>entry.recordType),['finish','material','photo']);
  return {remoteCommitted:true,sent:entries.length};
},{batchSize:1});
assert.equal(groupedSent.completed,true);
assert.equal((await editDurable.restore('C8-EDIT')).unsent.length,0);
const editReceived=await editRestart.receive(3,[{
  recordType:'material',id:'C8-EDIT-M1',changeType:'modified',
  record:{materialId:'C8-EDIT-M1',name:'remote',fieldEditedAt:{name:20}}
}],meta=>({...meta,recordCursors:{...(meta.recordCursors||{}),material:20}}));
assert.equal(editReceived.state.snapshot.materialRecords[0].name,'remote');
assert.equal(editReceived.state.snapshot.syncMeta.recordCursors.material,20);
await editRestart.close();
const editAfterNetwork=createC8ProjectSession('C8-EDIT',{durable:editDurable});
await editAfterNetwork.open();
assert.equal(editAfterNetwork.state().snapshot.materialRecords[0].name,'remote');
assert.equal(editAfterNetwork.state().snapshot.syncMeta.recordCursors.material,20);
assert.equal(editAfterNetwork.state().unsent.length,0);
const editBeforeAbort=await editDurable.restore('C8-EDIT');
editFactory.failNext();
await assert.rejects(editAfterNetwork.editRecords(editBeforeAbort.revision,[{
  recordType:'material',recordId:'C8-EDIT-M1',operation:'set',
  record:{materialId:'C8-EDIT-M1',name:'should-not-save'}
}]),/simulated quota/);
assert.deepEqual(await editDurable.restore('C8-EDIT'),editBeforeAbort);
assert.equal(editAfterNetwork.isBlocked(),true);
const source=readFileSync(new URL('../src/js/projects/record-persistence-atomic.js',import.meta.url),'utf8');
assert.doesNotMatch(source,/localStorage\.|firebase|firestore|acknowledgeUnsentEntries\(/);
console.log('C5 atomic store: initialize, delta, queue/cursor single transaction, stale writer, ACK guard, rollback, offline reopen, isolation PASS');
console.log('C5 mock 2372-Record initial save '+fullElapsed+' ms / 1-Record delta '+elapsed+' ms (fake IndexedDB; not a device-speed guarantee)');
