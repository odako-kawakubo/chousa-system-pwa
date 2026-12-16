import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createC6ShadowBridge } from '../src/js/projects/project-c6-shadow-bridge.js';

const copy = x=>JSON.parse(JSON.stringify(x));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const token=e=>JSON.stringify([e.projectId,e.recordType,e.recordId]);
function fakePersistence(){
  const entries=new Map(), writes=[];
  let nextFail=false;
  const api={
    writes,
    failNext(){nextFail=true;},
    async restore(id){const value=entries.get(id);return value?copy(value):null;},
    async initialize(snapshot,{unsentEntries=[]}={}){
      const id=snapshot.project.projectId;
      if(entries.has(id))throw new Error('already initialized');
      if(nextFail){nextFail=false;throw new Error('simulated quota');}
      // C5復元のキー順序は旧localStorageと異なる。論理内容で比較すること。
      entries.set(id,{snapshot:{project:copy(snapshot.project),syncMeta:copy(snapshot.syncMeta),
        finishRecords:copy(snapshot.finishRecords),materialRecords:copy(snapshot.materialRecords),
        photoRecords:copy(snapshot.photoRecords)},unsent:copy(unsentEntries),revision:1});
      writes.push({id,init:true,records:snapshot.finishRecords.length+snapshot.materialRecords.length+snapshot.photoRecords.length});
      return {recordWrites:snapshot.finishRecords.length+snapshot.materialRecords.length+snapshot.photoRecords.length};
    },
    async commit(id,{expectedRevision,puts=[],deletes=[],orderByType=null,project,syncMeta,queuePuts=[],queueAcks=[]}={}){
      const before=entries.get(id);
      if(!before||before.revision!==expectedRevision)throw new Error('revision mismatch');
      const data=copy(before);
      for(const {type,record} of puts){
        const field={finishRecords:'finishId',materialRecords:'materialId',photoRecords:'photoId'}[type];
        const idx=data.snapshot[type].findIndex(r=>r[field]===record[field]);
        if(idx<0)data.snapshot[type].push(copy(record));
        else data.snapshot[type][idx]=copy(record);
      }
      for(const {type,id:recordId} of deletes){
        const field={finishRecords:'finishId',materialRecords:'materialId',photoRecords:'photoId'}[type];
        data.snapshot[type]=data.snapshot[type].filter(r=>r[field]!==recordId);
      }
      for(const [type,ids] of Object.entries(orderByType||{})){
        const field={finishRecords:'finishId',materialRecords:'materialId',photoRecords:'photoId'}[type];
        const byId=new Map(data.snapshot[type].map(r=>[r[field],r]));
        if(ids.length!==byId.size)throw new Error('invalid order');
        data.snapshot[type]=ids.map(k=>byId.get(k));
      }
      if(project!==undefined)data.snapshot.project=copy(project);
      if(syncMeta!==undefined)data.snapshot.syncMeta=copy(syncMeta);
      const queue=new Map(data.unsent.map(e=>[token(e),e]));
      for(const ack of queueAcks){
        if(!same(queue.get(token(ack)),ack))throw new Error('old ACK');
        queue.delete(token(ack));
      }
      for(const item of queuePuts)queue.set(token(item),copy(item));
      data.unsent=[...queue.values()];
      data.revision++;
      if(nextFail){nextFail=false;throw new Error('simulated quota');}
      entries.set(id,data);
      writes.push({id,init:false,records:puts.length+deletes.length,queuePuts:queuePuts.length,queueAcks:queueAcks.length});
      return {recordWrites:puts.length+deletes.length,revision:data.revision};
    }
  };
  return api;
}
function snapshot(id,count=2){
  return {project:{projectId:id,environment:'test'},
    finishRecords:Array.from({length:count},(_,i)=>({finishId:id+'-F'+i,name:'room-'+i})),
    materialRecords:[{materialId:'R001',name:'wall'}],photoRecords:[],
    syncMeta:{recordCursors:{finish:0}}};
}
function queued(id,value){
  const recordId=id+'-F0';
  return {projectId:id,environment:'test',recordType:'finish',recordId,
    key:[id,'finish',recordId].join('|'),operation:'set',record:{finishId:recordId,name:value},meta:{},queuedAt:1};
}
const persistence=fakePersistence();
let active=snapshot('TEST-A'),pending=[queued('TEST-A','old')];
const current=(expected,queue)=>same(expected,active)&&same(queue,pending);
const bridge=createC6ShadowBridge({persistence,isCurrent:current});
let response=await bridge.schedule(active,pending,'first');
assert.equal(response.status,'一致');
assert.deepEqual((await persistence.restore('TEST-A')).snapshot,active);
assert.deepEqual((await persistence.restore('TEST-A')).unsent,pending);
assert.equal(persistence.writes[0].records,3);

// One Record and updated unsent payload are applied by one revision-checked commit.
active={...active,finishRecords:active.finishRecords.map((r,i)=>i? r:{...r,name:'new'})};
pending=[queued('TEST-A','new')];
response=await bridge.schedule(active,pending,'edit');
assert.equal(response.status,'一致');
assert.deepEqual(persistence.writes[1],{id:'TEST-A',init:false,records:1,queuePuts:1,queueAcks:1});
assert.deepEqual((await persistence.restore('TEST-A')).snapshot,active);
assert.deepEqual((await persistence.restore('TEST-A')).unsent,pending);

// Repeated equivalent save should not re-write anything.
const writesBefore=persistence.writes.length;
response=await bridge.schedule(active,pending,'repeat');
assert.equal(response.status,'一致');
assert.equal(persistence.writes.length,writesBefore);

// Batching two quick synchronous saves: only the latest is accepted.
const prior=active;
active={...active,finishRecords:active.finishRecords.map((r,i)=>i? r:{...r,name:'second'})};
const oldTask=bridge.schedule(prior,pending,'stale');
const newTask=bridge.schedule(active,pending,'latest');
assert.equal((await oldTask).status,'更新中・対象外');
assert.equal((await newTask).status,'一致');
assert.equal((await persistence.restore('TEST-A')).snapshot.finishRecords[0].name,'second');

// Failure of IDB is isolated; old source remains intact, later retry can recover.
active={...active,finishRecords:active.finishRecords.map((r,i)=>i? r:{...r,name:'after-failure'})};
persistence.failNext();
response=await bridge.schedule(active,pending,'quota');
assert.equal(response.status,'不一致・反映失敗');
assert.equal((await persistence.restore('TEST-A')).snapshot.finishRecords[0].name,'second');
response=await bridge.schedule(active,pending,'retry');
assert.equal(response.status,'一致');
assert.equal((await persistence.restore('TEST-A')).snapshot.finishRecords[0].name,'after-failure');

// Queue disappearance (legacy ACK) is mirrored only when unchanged; no network calls.
pending=[];
response=await bridge.schedule(active,pending,'after-ack');
assert.equal(response.status,'一致');
assert.deepEqual((await persistence.restore('TEST-A')).unsent,[]);

// Invalid initial data cannot overwrite the old source.
active=snapshot('TEST-B');
pending=[];
const dup={...active,finishRecords:[active.finishRecords[0],active.finishRecords[0]]};
response=await bridge.schedule(dup,[],'invalid');
assert.equal(response.status,'不一致・反映失敗');
assert.equal(await persistence.restore('TEST-B'),null);
response=await bridge.schedule(active,[],'second-project');
assert.equal(response.status,'一致');
assert.equal((await persistence.restore('TEST-A')).snapshot.finishRecords[0].name,'after-failure');

// Offline restart equivalent with new bridge using unchanged persistence.
const reopened=createC6ShadowBridge({persistence,isCurrent:current});
response=await reopened.schedule(active,pending,'offline-reopen');
assert.equal(response.status,'一致');
assert.equal((await persistence.restore('TEST-B')).snapshot.finishRecords.length,2);

// Contract checks: old synchronous success remains source of truth.
const storeCode=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8');
assert.match(storeCode,/localStorage\.setItem\(LOCAL_PROJECTS_KEY, rawSnapshot\)/);
assert.match(storeCode,/c6ProjectId: project\.projectId/);
assert.match(storeCode,/scheduleC6ShadowAfterLegacySave\(target, source\)/);
assert.match(storeCode,/void c6ShadowBridge\.schedule\(/);
assert.doesNotMatch(storeCode,/await c6ShadowBridge\.schedule/);
console.log('C6 shadow integration: isolated init, one-record delta, queue replacement, stale saves, quota/retry, ACK snapshot, restart, two projects PASS');
