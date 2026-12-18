import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createC8ReadinessAssessment } from '../src/js/projects/project-c8-readiness.js';

const clone = value => JSON.parse(JSON.stringify(value));
const snapKey = 'chousa-local-projects-v0161b';
const queueKey = 'chousa-firestore-unsent-v0161c';
const entry = id => ({
  project: { projectId:id, projectName:id, environment:'test' },
  finishRecords:[{finishId:id+'-F1',roomName:'Room 1'},{finishId:id+'-F2',roomName:'Room 2'}],
  materialRecords:[{materialId:id+'-M1',name:'Wall'}],
  photoRecords:[{photoId:id+'-P1',name:'Photo'}],
  syncMeta:{recordCursors:{finish:7,material:2,photo:3}}
});
const unsent = (id,value='updated') => ({
  key:id+'|finish|'+id+'-F1',projectId:id,environment:'test',
  recordType:'finish',recordId:id+'-F1',operation:'set',
  record:{finishId:id+'-F1',roomName:value},meta:{relatedOperationId:'R1'}
});
const projects = [entry('A'),entry('B')];
let snapshotRaw = JSON.stringify(projects), queueRaw = JSON.stringify([unsent('A')]);
let readFailure = false, writeCount = 0;
const storage = {
  getItem(k) { if(readFailure)throw Error('storage unavailable');
    if(k===snapKey)return snapshotRaw;
    if(k===queueKey)return queueRaw;
    throw Error('unexpected key '+k);
  },
  setItem(){writeCount++;throw Error('read-only');},
  removeItem(){writeCount++;throw Error('read-only');}
};
const db = new Map([
  ['A',{snapshot:clone(projects[0]),revision:1,unsent:[unsent('A')]}],
  ['B',{snapshot:clone(projects[1]),revision:1,unsent:[]}]
]);
let failDb = false, pause = null;
const persistence = {
  async restore(id) {
    if(pause)await new Promise(resolve=>{pause=resolve;});
    if(failDb)throw Error('quota/aborted');
    return clone(db.get(id) || null);
  }
};
const assessment = createC8ReadinessAssessment({storage,persistence});
const good = await assessment.assess();
assert.deepEqual({status:good.status,projects:good.projects,checked:good.checked},
  {status:'verified',projects:2,checked:2},'full C5 snapshot, queue and cursor should match');
assert.match(good.reason,/切替は行っていません/);
assert.equal(writeCount,0);

const reopened=createC8ReadinessAssessment({storage,persistence});
assert.equal((await reopened.assess()).status,'verified','offline restart equivalent');
const previous=db.get('A');
db.set('A',{...previous,snapshot:{...clone(previous.snapshot),
  finishRecords:[...previous.snapshot.finishRecords].reverse()}});
assert.equal((await assessment.assess()).status,'blocked','record order mismatch must block');
db.set('A',previous);
db.set('A',{...previous,snapshot:{...clone(previous.snapshot),syncMeta:{recordCursors:{finish:100}}}});
assert.equal((await assessment.assess()).status,'blocked','cursor mismatch must block');
db.set('A',previous);
db.set('A',{...previous,unsent:[]});
assert.match((await assessment.assess()).reason,/未送信キュー/,'missing queued record must block');
db.set('A',previous);
const oldB=db.get('B');
db.delete('B');
assert.equal((await assessment.assess()).status,'blocked','C5 missing project must block');
db.set('B',oldB);
failDb=true;
assert.equal((await assessment.assess()).status,'blocked','IDB quota/abort must fail closed');
failDb=false;
readFailure=true;
assert.equal((await assessment.assess()).status,'blocked','localStorage read error must fail closed');
readFailure=false;
snapshotRaw='bad';
assert.equal((await assessment.assess()).status,'blocked','malformed legacy snapshot must block');
snapshotRaw=JSON.stringify(projects);
queueRaw=JSON.stringify([{...unsent('A'),key:'invalid'}]);
assert.equal((await assessment.assess()).status,'blocked','invalid queue key must block');
queueRaw=JSON.stringify([unsent('A'),unsent('A')]);
assert.equal((await assessment.assess()).status,'blocked','duplicate queue must block');
queueRaw=JSON.stringify([{...unsent('A'),environment:'production'}]);
assert.equal((await assessment.assess()).status,'blocked','environment mismatch must block');
queueRaw=JSON.stringify([{...unsent('UNKNOWN'),environment:'test'}]);
assert.equal((await assessment.assess()).status,'blocked','orphan queue must block');
queueRaw=JSON.stringify([unsent('A')]);

pause=true;
const pending=assessment.assess();
for(let i=0;i<6 && typeof pause!=='function';i++)await Promise.resolve();
assert.equal(typeof pause,'function','assessment should await C5 restore');
const resume=pause;
pause=null;
queueRaw=JSON.stringify([unsent('A','newer edit')]);
resume();
const changedQueue=await pending;
assert.equal(changedQueue.status,'blocked');
assert.match(changedQueue.reason,/照合中/);
queueRaw=JSON.stringify([unsent('A')]);

pause=true;
const pendingSnapshot=assessment.assess();
for(let i=0;i<6 && typeof pause!=='function';i++)await Promise.resolve();
assert.equal(typeof pause,'function');
const resume2=pause;pause=null;
snapshotRaw=JSON.stringify([entry('A'),{...entry('B'),project:{...entry('B').project,projectName:'New'}}]);
resume2();
const changedSnapshot=await pendingSnapshot;
assert.equal(changedSnapshot.status,'blocked');
assert.match(changedSnapshot.reason,/照合中/);
snapshotRaw=JSON.stringify(projects);

const latest=clone(projects);
latest[0].finishRecords[0].roomName='updated after edit';
snapshotRaw=JSON.stringify(latest);
assert.equal((await assessment.assess()).status,'blocked','new local edit without C5 shadow must block');
db.set('A',{...previous,snapshot:clone(latest[0])});
assert.equal((await assessment.assess()).status,'verified','after durable C5 shadow catches up readiness recovers');
snapshotRaw=JSON.stringify(projects);
db.set('A',previous);
assert.equal((await assessment.assess()).status,'verified');
assert.equal(writeCount,0,'assessment must never modify legacy source or ACK');

const src=readFileSync(new URL('../src/js/projects/project-c8-readiness.js',import.meta.url),'utf8');
assert.doesNotMatch(src,/\.setItem\(|\.removeItem\(|\.commit\(|\.initialize\(/);
const store=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8');
assert.match(store,/localStorage\.setItem\(LOCAL_PROJECTS_KEY, rawSnapshot\)/);
const sync=readFileSync(new URL('../src/js/sync/project-record-persistence.js',import.meta.url),'utf8');
assert.match(sync,/setCommittedEntriesDurabilityGuard\(persistQueuedSnapshotBeforeAck\)/);
console.log('C8 read-only C5 readiness: two-project snapshots, order, cursors, queue, restart, interrupted/mid-edit, quota/abort, rollback and legacy ACK preservation PASS');
