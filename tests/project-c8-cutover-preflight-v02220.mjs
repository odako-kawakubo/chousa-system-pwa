import assert from 'node:assert/strict';
import { createC8ProjectCutoverPreflight } from '../src/js/projects/project-c8-cutover-preflight.js';

const snapKey='chousa-local-projects-v0161b';
const queueKey='chousa-firestore-unsent-v0161c';
const snapshot=id=>({project:{projectId:id,environment:'test'},
  finishRecords:[{finishId:id+'-F'}],materialRecords:[{materialId:id+'-M'}],
  photoRecords:[{photoId:id+'-P'}],syncMeta:{cursor:9}});
let raw=JSON.stringify([snapshot('A'),snapshot('B')]);
let queue='[]', readFails=false, writes=0;
const storage={
  getItem(key){if(readFails)throw Error('read denied');
    if(key===snapKey)return raw;
    if(key===queueKey)return queue;
    throw Error('unexpected '+key);
  },
  setItem(){writes++;throw Error('read only');},
  removeItem(){writes++;throw Error('read only');}
};
let outcome={status:'verified',checked:2};
let callCount=0;
let during=null;
const assessment={async assess(){callCount++;if(during)await during();return outcome;}};
const gate=createC8ProjectCutoverPreflight({storage,assessment});
const good=await gate.assessProject('A');
assert.equal(good.status,'candidate');
assert.equal(good.checked,2);
assert.match(good.reason,/切替は実行していません/);
assert.equal(await gate.assessProject('B').then(x=>x.status),'candidate');
assert.equal((await gate.assessProject('')).status,'blocked');
assert.equal((await gate.assessProject('unknown')).status,'blocked');
outcome={status:'blocked',reason:'C5 mismatch'};
assert.match((await gate.assessProject('A')).reason,/C5 mismatch/);
outcome={status:'verified',checked:2};
queue=null;
assert.equal((await gate.assessProject('A')).status,'blocked','missing queue storage must block');
queue='[]';
raw='broken';
assert.equal((await gate.assessProject('A')).status,'blocked','invalid legacy snapshot must block');
raw=JSON.stringify([snapshot('A'),snapshot('A')]);
assert.equal((await gate.assessProject('A')).status,'blocked','duplicate project ids must block');
raw=JSON.stringify([snapshot('A'),snapshot('B')]);
readFails=true;
assert.equal((await gate.assessProject('A')).status,'blocked','storage failure must block');
readFails=false;
during=async()=>{queue=JSON.stringify([{key:'changed'}]);};
assert.match((await gate.assessProject('A')).reason,/変化しました/,'queue change during await must block');
during=null;queue='[]';
during=async()=>{raw=JSON.stringify([snapshot('A'),{...snapshot('B'),syncMeta:{cursor:10}}]);};
assert.match((await gate.assessProject('A')).reason,/変化しました/,'other project change during await must block');
during=null;raw=JSON.stringify([snapshot('A'),snapshot('B')]);
assert.equal((await gate.assessProject('A')).status,'candidate','reassessment after stabilization');
assert.equal(writes,0,'preflight must not write or remove source data');
assert.ok(callCount>=5);
console.log('C8 per-project fail-closed cutover preflight PASS');
