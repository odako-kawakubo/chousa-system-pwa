import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createProjectStorageTransitionGate } from '../src/js/projects/project-storage-transition-gate.js';

const legacyKey='chousa-local-projects-v0161b';
const queueKey='chousa-firestore-unsent-v0161c';
const clone = value => JSON.parse(JSON.stringify(value));
const entries=[
 {project:{projectId:'P-A',name:'A',environment:'production'},finishRecords:[{finishId:'F1',roomName:'玄関'}],materialRecords:[{materialId:'R001'}],photoRecords:[],syncMeta:{recordCursors:{finish:2}}},
 {project:{projectId:'P-B',name:'B',environment:'production'},finishRecords:[],materialRecords:[],photoRecords:[],syncMeta:{}}
];
const queue=[{key:'P-A|finish|F1',projectId:'P-A',recordType:'finish',recordId:'F1',operation:'set',record:{finishId:'F1'},environment:'production'}];
const raw={ [legacyKey]:JSON.stringify(entries),[queueKey]:JSON.stringify(queue) };
let writes=0;
const storage={
 getItem(key){ if(!(key in raw))return null;return raw[key]; },
 setItem(){writes++;throw Error('C3 must not modify legacy source');},
 removeItem(){writes++;throw Error('C3 must not delete legacy source');}
};
const db=new Map(entries.map(x=>[x.project.projectId,{snapshot:clone(x),revision:1}]));
let forceMissing=false;
let readFails=false;
const persistence={async restoreProject(id){
 if(readFails)throw Error('IndexedDB access denied');
 if(forceMissing && id==='P-B')return null;
 return clone(db.get(id)||null);
}};
let inspectWaiting=null;
let inspectMismatch=false;
const mirror={inspect(){
 if(inspectWaiting) return new Promise(resolve => {inspectWaiting=resolve;});
 return Promise.resolve({equal:!inspectMismatch,mismatches:inspectMismatch?1:0});
}};
let failPersist=false;
let saveDelay=null;
const gateway={async persistVerified(snapshots,{expectedSourceToken,readSourceToken}){
 assert.equal(expectedSourceToken,raw[legacyKey]);
 assert.equal(readSourceToken(),expectedSourceToken);
 if(saveDelay) await new Promise(resolve=>{saveDelay=resolve;});
 if(failPersist)throw Error('IDB write aborted');
 for(const item of snapshots)db.set(item.project.projectId,{snapshot:clone(item),revision:2});
 assert.equal(readSourceToken(),expectedSourceToken);
 return {persisted:true,projects:snapshots.length,writes:0};
}};
const gate=createProjectStorageTransitionGate({storage,persistence,mirror,gateway});
const good=await gate.restorePreferred();
assert.equal(good.source,'indexeddb');
assert.equal(good.status,'verified');
assert.deepEqual(good.snapshots,entries);
good.snapshots[0].project.name='different';
assert.equal(db.get('P-A').snapshot.project.name,'A','caller cannot mutate DB values');

forceMissing=true;
const missed=await gate.restorePreferred();
assert.equal(missed.source,'legacy');assert.equal(missed.status,'fallback');
assert.deepEqual(missed.snapshots,entries);
forceMissing=false;
readFails=true;
const unavailable=await gate.restorePreferred();
assert.equal(unavailable.source,'legacy');
assert.deepEqual(unavailable.snapshots,entries);
readFails=false;
inspectMismatch=true;
assert.equal((await gate.restorePreferred()).status,'fallback');
inspectMismatch=false;

inspectWaiting=true;
const pending=gate.restorePreferred();
await Promise.resolve();await Promise.resolve();
assert.equal(typeof inspectWaiting,'function');
raw[queueKey]=JSON.stringify([...queue,{...queue[0],key:'P-B|material|R001',projectId:'P-B',recordType:'material',recordId:'R001'}]);
inspectWaiting({equal:true,mismatches:0});
await assert.rejects(pending,/未送信キューが更新/);
inspectWaiting=null;
raw[queueKey]=JSON.stringify(queue);

inspectWaiting=true;
const changed=gate.restorePreferred();
await Promise.resolve();await Promise.resolve();
raw[legacyKey]=JSON.stringify([{...entries[0],project:{...entries[0].project,name:'edited'}},entries[1]]);
inspectWaiting({equal:true,mismatches:0});
await assert.rejects(changed,/Snapshotまたは未送信キューが更新/);
inspectWaiting=null;
raw[legacyKey]=JSON.stringify(entries);
assert.equal((await gate.restorePreferred()).status,'verified');

raw[legacyKey]='{invalid json';
await assert.rejects(gate.restorePreferred(),/旧Snapshotの検証に失敗/);
raw[legacyKey]=JSON.stringify(entries);
raw[queueKey]='[broken';
await assert.rejects(gate.restorePreferred());
raw[queueKey]=JSON.stringify([{...queue[0],key:'bad'}]);
await assert.rejects(gate.restorePreferred(),/未送信キューの要素/);
raw[queueKey]=JSON.stringify(queue);

const stored=await gate.persistVerified(entries);
assert.equal(stored.verified,true);assert.equal(stored.persisted,true);
assert.equal(writes,0);
await assert.rejects(gate.persistVerified([{...entries[0],project:{projectId:'wrong'}}]),/保存対象/);
failPersist=true;
await assert.rejects(gate.persistVerified(entries),/IDB write aborted/);
failPersist=false;
saveDelay=true;
const lateSave=gate.persistVerified(entries);
await Promise.resolve();await Promise.resolve();
assert.equal(typeof saveDelay,'function');
raw[queueKey]='[]';
saveDelay();
await assert.rejects(lateSave,/未送信キューが更新/);
saveDelay=null;
raw[queueKey]=JSON.stringify(queue);

const reopened=createProjectStorageTransitionGate({storage,persistence,mirror,gateway});
assert.equal((await reopened.restorePreferred()).source,'indexeddb','restart/offline-equivalent');
assert.deepEqual(raw[queueKey],JSON.stringify(queue),'no unsent ACK or mutation');
assert.equal(writes,0);
const source=readFileSync(new URL('../src/js/projects/project-storage-transition-gate.js',import.meta.url),'utf8');
assert.doesNotMatch(source,/\.setItem\(|\.removeItem\(|acknowledgeUnsentEntries\(/);
assert.match(source,/getSharedParallelRecordMirror\(\)/);
assert.match(readFileSync(new URL('../src/service-worker.js',import.meta.url),'utf8'),/project-storage-transition-gate\.js/);
const ui=readFileSync(new URL('../src/js/ui/sync-ui.js',import.meta.url),'utf8');
assert.match(ui,/checkPreferredProjectRestoreButton/);
assert.match(ui,/createDefaultProjectStorageTransitionGate\(\)\.restorePreferred\(\)/);
assert.match(ui,/copyPreferredProjectRestoreButton/);
assert.match(ui,/読取専用の検証/);
console.log('C3 guarded IndexedDB preference: matched, missing/stale fallback, unsent/source concurrency, persistence failure, offline restart and no legacy changes PASS');
