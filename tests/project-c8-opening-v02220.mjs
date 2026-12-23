import assert from 'node:assert/strict';
import { createC8DurableProjectStore } from '../src/js/projects/project-c8-durable-store.js';
import { openC8Project } from '../src/js/projects/project-c8-opening.js';

const clone = value => JSON.parse(JSON.stringify(value));
const projectSnapshot = id => ({
  project: { projectId:id, environment:'test' },
  finishRecords:[{finishId:id+'-F',value:'cloud'}],
  materialRecords:[],photoRecords:[],syncMeta:{hasSyncedOnce:true}
});
const queueItem = id => ({key:id+'|finish|'+id+'-F',projectId:id,recordType:'finish',recordId:id+'-F',operation:'set'});
function fixture() {
  const db=new Map();
  let rawSnapshot=null,rawQueue=null,writeOld=0,remoteCalls=0;
  let fail=false,onInit=null;
  const storage={
    getItem(k){if(k==='chousa-local-projects-v0161b')return rawSnapshot;if(k==='chousa-firestore-unsent-v0161c')return rawQueue;throw Error('unknown key');},
    setItem(){writeOld++;throw Error('legacy write forbidden');},
    removeItem(){writeOld++;throw Error('legacy delete forbidden');}
  };
  const persistence={
    async restore(id){return db.has(id)?clone(db.get(id)):null;},
    async initialize(snapshot,{unsentEntries=[]}={}){
      if(fail)throw Error('QuotaExceededError');
      const id=snapshot.project.projectId;
      if(db.has(id))throw Error('already exists');
      db.set(id,{snapshot:clone(snapshot),unsent:clone(unsentEntries),revision:1});
      onInit?.();
    },
    async commit(){throw Error('not used');},
    async listProjects(){return [];},
    async removeIfSynced(){throw Error('not used');}
  };
  const durable=createC8DurableProjectStore({persistence});
  const read=async id=>{remoteCalls++;return {complete:true,snapshot:projectSnapshot(id)};};
  const open=(id='A',opts={})=>openC8Project({projectId:id,storage,durable,loadFullSnapshot:read,...opts});
  return {open,storage,db,durable,read,get writes(){return writeOld;},get calls(){return remoteCalls;},
    set rawSnapshot(v){rawSnapshot=v;},set rawQueue(v){rawQueue=v;},
    failSave(){fail=true;},onInitialize(fn){onInit=fn}
  };
}

const online=fixture();
const first=await online.open();
assert.equal(first.source,'firestore');
assert.equal(first.snapshot.project.projectId,'A');
assert.equal(first.revision,1);
assert.equal(online.calls,1);
assert.equal(online.writes,0);
await first.session.close();
const offline=await online.open('A',{loadFullSnapshot:undefined});
assert.equal(offline.source,'indexeddb');
assert.equal(offline.revision,1);
assert.equal(online.calls,1);
await offline.session.close();

const missing=fixture();
await assert.rejects(()=>missing.open('A',{loadFullSnapshot:undefined}),/全件再取得/);
assert.equal(missing.db.size,0);

const pending=fixture();
pending.rawSnapshot=JSON.stringify([projectSnapshot('A')]);
pending.rawQueue=JSON.stringify([queueItem('A')]);
await assert.rejects(()=>pending.open(),/旧未送信データ/);
assert.equal(pending.calls,0);
assert.equal(pending.db.size,0);

const otherPending=fixture();
otherPending.rawSnapshot=JSON.stringify([projectSnapshot('B')]);
otherPending.rawQueue=JSON.stringify([queueItem('B')]);
assert.equal((await otherPending.open('A')).source,'firestore',
  'unrelated pending data is preserved, not migrated into the requested project');
assert.equal(otherPending.writes,0);

for(const value of ['not-json',JSON.stringify([queueItem('A'),queueItem('A')])]){
  const invalid=fixture();invalid.rawQueue=value;
  await assert.rejects(()=>invalid.open());
  assert.equal(invalid.db.size,0);
}
const corrupt=fixture();corrupt.rawSnapshot='bad';
await assert.rejects(()=>corrupt.open(),/不正/);
assert.equal(corrupt.db.size,0);

const partial=fixture();
await assert.rejects(()=>partial.open('A',{loadFullSnapshot:async()=>({complete:false,snapshot:projectSnapshot('A')})}),/完全/);
assert.equal(partial.db.size,0);
const wrong=fixture();
await assert.rejects(()=>wrong.open('A',{loadFullSnapshot:async()=>({complete:true,snapshot:projectSnapshot('B')})}),/完全/);
assert.equal(wrong.db.size,0);

const quota=fixture();quota.failSave();
await assert.rejects(()=>quota.open(),/QuotaExceededError/);
assert.equal(quota.db.size,0);

const raced=fixture();
raced.onInitialize(()=>{raced.rawQueue=JSON.stringify([queueItem('A')]);});
await assert.rejects(()=>raced.open(),/旧未送信データ/);
assert.ok(raced.db.has('A'),'unexposed IDB initialization is never treated as a successful open');
assert.equal(raced.writes,0);

console.log('C8 Firestore-first opening: IDB offline reuse, full-only remote init, legacy protection, cross-project independence, quota and race PASS');
