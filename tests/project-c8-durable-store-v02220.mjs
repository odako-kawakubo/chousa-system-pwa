import assert from 'node:assert/strict';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';

const clone=x=>JSON.parse(JSON.stringify(x));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const token=e=>JSON.stringify([e.projectId,e.recordType,e.recordId]);
const fields={finishRecords:'finishId',materialRecords:'materialId',photoRecords:'photoId'};
function fakeAtomicStore(){
  const db=new Map(),writes=[];
  let quota=false,brokenRead=false;
  const result={
    writes,
    failNext(){quota=true;},
    failReads(value){brokenRead=value;},
    async restore(id){
      if(brokenRead)throw Error('IndexedDB read failed');
      return db.has(id)?clone(db.get(id)):null;
    },
    async listProjects(){
      if(brokenRead)throw Error('IndexedDB read failed');
      return [...db.values()].map(x=>({
        project:clone(x.snapshot.project),syncMeta:clone(x.snapshot.syncMeta),revision:x.revision
      }));
    },
    async initialize(snapshot,{unsentEntries=[]}={}){
      const id=snapshot.project.projectId;
      if(db.has(id))throw Error('already initialized');
      if(quota){quota=false;throw Error('quota abort');}
      db.set(id,{snapshot:clone(snapshot),unsent:clone(unsentEntries),revision:1});
      writes.push({kind:'initialize',id});
      return {revision:1};
    },
    async commit(id,{expectedRevision,puts=[],deletes=[],orderByType=null,project,syncMeta,queuePuts=[],queueAcks=[]}={}){
      const current=db.get(id);
      if(!current||current.revision!==expectedRevision)throw Error('revision mismatch');
      const next=clone(current);
      for(const item of deletes){
        next.snapshot[item.type]=next.snapshot[item.type].filter(x=>x[fields[item.type]]!==item.id);
      }
      for(const item of puts){
        const array=next.snapshot[item.type],field=fields[item.type];
        const ix=array.findIndex(x=>x[field]===item.record[field]);
        if(ix<0)array.push(clone(item.record));else array[ix]=clone(item.record);
      }
      for(const [type,ids] of Object.entries(orderByType||{})){
        const map=new Map(next.snapshot[type].map(x=>[x[fields[type]],x]));
        if(ids.length!==map.size||ids.some(x=>!map.has(x)))throw Error('invalid record order');
        next.snapshot[type]=ids.map(id=>map.get(id));
      }
      if(project!==undefined)next.snapshot.project=clone(project);
      if(syncMeta!==undefined)next.snapshot.syncMeta=clone(syncMeta);
      const queue=new Map(next.unsent.map(item=>[token(item),item]));
      for(const item of queueAcks){
        if(!equal(queue.get(token(item)),item))throw Error('stale ACK');
        queue.delete(token(item));
      }
      for(const item of queuePuts)queue.set(token(item),clone(item));
      next.unsent=[...queue.values()];
      next.revision++;
      if(quota){quota=false;throw Error('quota abort');}
      db.set(id,next);
      writes.push({kind:'commit',id,records:puts.length+deletes.length,
        queued:queuePuts.length,acked:queueAcks.length});
      return {revision:next.revision};
    },
    async removeIfSynced(id,{expectedRevision}={}){
      const current=db.get(id);
      if(!current||current.revision!==expectedRevision)throw Error('revision mismatch');
      if(current.unsent.length)throw Error('unsent data present');
      if(!(current.snapshot.syncMeta?.hasSyncedOnce || Number(current.snapshot.syncMeta?.lastSyncedAt||0)>0))throw Error('unsynced cloud data');
      if(quota){quota=false;throw Error('quota abort');}
      db.delete(id);
      writes.push({kind:'remove',id});
      return {removed:true};
    }
  };
  return result;
}
const fixture=(id)=>({
  project:{projectId:id,environment:'test',name:'Remote '+id},syncMeta:{recordCursors:{finish:0}},
  finishRecords:[{finishId:id+'-F1',name:'existing'},{finishId:id+'-F2',name:'second'}],
  materialRecords:[{materialId:'R001',name:'material'}],photoRecords:[{photoId:id+'-P1'}]
});
const queue=(id,value)=>({
  key:id+'|finish|'+id+'-F1',projectId:id,environment:'test',
  recordType:'finish',recordId:id+'-F1',operation:'set',
  record:{finishId:id+'-F1',name:value},meta:{},queuedAt:1
});
const persistence=fakeAtomicStore();
const store=createC8DurableProjectStore({persistence});
const a=fixture('A'),b=fixture('B');
assert.equal(await store.restore('A'),null);
const first=await store.initializeFromFirestore(a);
assert.equal(first.created,true);
assert.equal(first.revision,1);
const duplicate=await store.initializeFromFirestore({...a,finishRecords:[]});
assert.equal(duplicate.created,false,'a repeated cloud load must not overwrite a local project');
assert.deepEqual((await store.restore('A')).snapshot,a);
assert.deepEqual((await store.listLocalProjects()).map(x=>x.project.projectId),['A']);

const pending=queue('A','local edit');
await assert.rejects(store.replace({snapshot:a,unsent:[],expectedRevision:1}),/全件置換は禁止/);
const changed=clone(a);
changed.finishRecords[0].name='local edit';
changed.finishRecords.reverse();
changed.syncMeta.recordCursors.finish=12;
const saved=await store.replace({snapshot:changed,queuePuts:[pending],expectedRevision:1});
assert.equal(saved.revision,2);
assert.equal(saved.changed,true);
assert.deepEqual(saved.snapshot,changed,'record order and sync cursor saved together');
assert.deepEqual(saved.unsent,[pending],'queue transaction committed with record');
assert.deepEqual(persistence.writes.at(-1),
  {kind:'commit',id:'A',records:1,queued:1,acked:0});
const same=await store.replace({snapshot:changed,queuePuts:[pending],expectedRevision:2});
assert.equal(same.revision,2);
assert.equal(same.changed,false,'identical state requires no C5 write');
await assert.rejects(store.replace({snapshot:a,expectedRevision:1}),/revision/);
assert.deepEqual((await store.restore('A')).snapshot,changed);

const before=await store.restore('A');
persistence.failNext();
await assert.rejects(store.replace({snapshot:{...changed,syncMeta:{recordCursors:{finish:100}}},
  expectedRevision:2}),/quota abort/);
assert.deepEqual(await store.restore('A'),before,
  'transaction abort preserves record, queue and cursor as one unit');

const old=queue('A','older edit');
await assert.rejects(store.commit('A',{expectedRevision:2,queueAcks:[old],
  syncMeta:{recordCursors:{finish:999}}}),/未送信ACK対象/);
assert.deepEqual(await store.restore('A'),before);
const settled=await store.commit('A',{expectedRevision:2,queueAcks:[pending],
  syncMeta:{recordCursors:{finish:14},hasSyncedOnce:true}});
assert.equal(settled.revision,3);
assert.deepEqual(settled.unsent,[]);
assert.equal(settled.snapshot.syncMeta.recordCursors.finish,14);

// A transaction that reports a new revision but loses its ACK or cursor is not durable.
const brokenPersistence=fakeAtomicStore();
const brokenStore=createC8DurableProjectStore({persistence:brokenPersistence});
await brokenStore.initializeFromLegacy(a,[pending]);
const incompleteCommit=brokenPersistence.commit.bind(brokenPersistence);
brokenPersistence.commit=(id,options)=>incompleteCommit(id,{
  ...options,queueAcks:[],syncMeta:undefined
});
await assert.rejects(brokenStore.commit('A',{expectedRevision:1,
  queueAcks:[pending],syncMeta:{recordCursors:{finish:99}}}),/再確認できません/);
assert.deepEqual((await brokenStore.restore('A')).unsent,[pending]);
assert.equal((await brokenStore.restore('A')).snapshot.syncMeta.recordCursors.finish,0);

await store.initializeFromFirestore(b);
const bState=await store.restore('B');
await store.replace({snapshot:{...settled.snapshot,finishRecords:[]},
  expectedRevision:3});
assert.equal((await store.restore('A')).snapshot.finishRecords.length,0);
assert.deepEqual(await store.restore('B'),bState,'unrelated project is untouched');

const idbReopen=createC8DurableProjectStore({persistence});
assert.equal((await idbReopen.restore('A')).revision,4,
  'offline restart uses only IndexedDB; no localStorage or network');
assert.equal((await idbReopen.restore('B')).revision,1);
await store.replace({snapshot:b,queuePuts:[queue('B','pending')],expectedRevision:1});
await assert.rejects(store.removeIfSynced('B',{expectedRevision:2}),/unsent/);
assert.deepEqual((await store.restore('B')).unsent,[queue('B','pending')]);
persistence.failNext();
await assert.rejects(store.removeIfSynced('A',{expectedRevision:4}),/quota abort/);
assert.equal((await store.restore('A')).revision,4);
await store.removeIfSynced('A',{expectedRevision:4});
assert.equal(await store.restore('A'),null);
assert.deepEqual((await store.listLocalProjects()).map(x=>x.project.projectId),['B']);

await assert.rejects(store.replace({snapshot:{...b,project:{...b.project,isSample:true}},
  expectedRevision:2}),/保存対象/);
await assert.rejects(store.replace({snapshot:b,queuePuts:[{...queue('B','x'),key:'wrong'}],
  expectedRevision:2}),/環境・操作・キー/);
persistence.failReads(true);
await assert.rejects(store.initializeFromFirestore(fixture('C')),/read failed/,
  'unreadable IndexedDB must never be treated as missing and overwritten');
assert.ok((await (async()=>{persistence.failReads(false);return store.restore('B');})()).unsent.length);
console.log('C8 IndexedDB primary: cloud bootstrap, revision, atomic Record/queue/cursor, ACK, rollback, restart, local cleanup, isolation, fail closed PASS');
