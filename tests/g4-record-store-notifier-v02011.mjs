/**
 * G4 Q-18: 3 Storeが共有する通知管理の互換性を確認。
 * 外部通信・ストレージ・DOMを使用しない。
 */
import assert from 'node:assert/strict';
import { createRecordStoreNotifier } from '../src/js/store/record-store-notifier.js';
import * as finish from '../src/js/store/finish-record-store.js';
import * as material from '../src/js/store/material-record-store.js';
import * as photo from '../src/js/store/photo-record-store.js';

{
  const bus = createRecordStoreNotifier();
  const calls = [];
  const offA = bus.subscribe(() => calls.push('A'));
  const offB = bus.subscribe(() => calls.push('B'));
  bus.notify();
  assert.deepEqual(calls, ['A','B']);
  calls.length = 0;
  bus.batch(() => {
    bus.notify();
    bus.batch(() => bus.notify());
    assert.deepEqual(calls, [], 'nested batch must defer notifications');
  });
  assert.deepEqual(calls, ['A','B']);
  calls.length = 0;
  bus.batch(() => {});
  assert.deepEqual(calls, [], 'no mutation means no notification');
  assert.throws(() => bus.batch(() => {
    bus.notify();
    throw Error('business-error');
  }), /business-error/);
  assert.deepEqual(calls, ['A','B'], 'exception must flush a pending notification');
  calls.length = 0;
  offA();
  bus.notify();
  assert.deepEqual(calls, ['B']);
  offB();
  offB();
  calls.length = 0;
  bus.notify();
  assert.deepEqual(calls, []);
}
console.log('G4 notifier: ordered subscribe, unsubscribe, nested batch, exception PASS');

finish.clearAll();
material.clearAll();
photo.clearAll();
let finishCalls = 0, materialCalls = 0, photoCalls = 0;
const offFinish = finish.subscribe(() => { finishCalls++; });
const offMaterial = material.subscribe(() => { materialCalls++; });
const offPhoto = photo.subscribe(() => { photoCalls++; });

const f = { finishId:'F-101', materialId:'', status:'active', roomName:'', part:'' };
finish.batch(() => {
  finish.set(f);
  finish.batch(() => finish.set({...f, roomName:'会議室'}));
  assert.equal(finishCalls,0);
});
assert.equal(finishCalls,1);
assert.equal(finish.get('F-101').roomName,'会議室');
assert.equal(materialCalls,0);
assert.equal(photoCalls,0);
const finishSnapshot = finish.exportSnapshot();
assert.notEqual(finishSnapshot[0],finish.get('F-101'));
finish.replaceAll([{ ...f, roomName:'事務所' }], {notify:false});
assert.equal(finishCalls,1);
assert.equal(finish.getAll().length,1);
finish.remove('does-not-exist');
assert.equal(finishCalls,1);
finish.remove('F-101');
assert.equal(finishCalls,2);
finish.clearAll();
assert.equal(finishCalls,2);
console.log('G4 finish: blank Record, nested batch, replaceAll notify:false PASS');

material.set({materialId:'R001',inputId:1,name:'塗材',status:'active'});
assert.equal(materialCalls,1);
assert.equal(material.findByInputId(1)?.materialId,'R001');
assert.equal(material.findByName('塗材')?.materialId,'R001');
material.batch(()=>{
  material.set({materialId:'R002',inputId:2,name:'吹付材',status:'active'});
  material.set({materialId:'R003',inputId:3,name:'ボード',status:'active'});
});
assert.equal(materialCalls,2);
assert.equal(material.getAll().length,3);
material.replaceAll([{materialId:'R008',inputId:8,name:'塗材',status:'active'}],{notify:false});
assert.equal(materialCalls,2);
assert.equal(material.get('R001'),undefined);
material.clearAll();
assert.equal(materialCalls,2);
console.log('G4 material: R ID, name/input lookup, batch, silent restore PASS');

const visual = id => ({
  photoId:id,photoType:'visual',areaCode:'I',roomPosition:'101',
  buildingId:'',partSlot:1,part:'天井',roomNo:'101'
});
const p1=photo.set(visual('P001'));
const p2=photo.set(visual('P002'));
assert.equal(photoCalls,2);
assert.equal(p1.isRepresentative,true);
assert.equal(p2.isRepresentative,false);
const beforePlan=photoCalls;
const plan=photo.planSet({...visual('P002'),isRepresentative:true});
assert.equal(photoCalls,beforePlan);
assert.ok(plan.changed.some(p=>p.photoId==='P002' && p.isRepresentative));
assert.equal(photo.get('P002').isRepresentative,false);
assert.equal(photo.setRepresentative('P002'),true);
assert.equal(photoCalls,3);
assert.equal(photo.get('P002').isRepresentative,true);
assert.equal(photo.get('P001').isRepresentative,false);
assert.equal(photo.markDeleted('P002'),true);
assert.equal(photoCalls,4);
assert.equal(photo.get('P001').isRepresentative,true);
assert.equal(photo.get('P002').deleted,true);
photo.replaceAll([
  {...visual('P001'),isRepresentative:true},
  {...visual('P003'),isRepresentative:true}
],{notify:false});
assert.equal(photoCalls,4);
assert.equal(photo.getActive().filter(p=>p.isRepresentative).length,1);
photo.clearAll();
assert.equal(photoCalls,4);
console.log('G4 photo: representative, planSet, soft delete, silent restore PASS');

offFinish();offMaterial();offPhoto();
finish.clearAll();material.clearAll();photo.clearAll();
