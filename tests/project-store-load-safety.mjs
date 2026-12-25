/** 端末の保存データを読み込めていないとき、空の一覧で上書きしないことを確認する。 */
import assert from 'node:assert/strict';
import { createFakeLocalData, compileProjectStore } from './helpers/fake-local-data.mjs';

const entry=(id,finish=1)=>({
  project:{projectId:id,projectName:id,environment:'production'},
  finishRecords:Array.from({length:finish},(_,i)=>({finishId:id+'-F'+i,fieldEditedAt:{}})),
  materialRecords:[],photoRecords:[],syncMeta:{}
});
const EXPORTS=['getProject','saveProjectSnapshotWithStatus','requireProjectSnapshot','removeProjectWithStatus'];
const fake=createFakeLocalData();
fake.disk.snapshot.A=entry('A');
const before=JSON.stringify(fake.disk.snapshot);
const store=compileProjectStore(EXPORTS,fake);

fake.disk.ready=false;
assert.equal(store.saveProjectSnapshotWithStatus(entry('NEW')).persisted,false);
assert.equal(store.getProject('NEW'),null);
assert.equal(JSON.stringify(fake.disk.snapshot),before,'元データを変えない');
fake.disk.ready=true;

fake.disk.failWrite=true;
assert.equal(store.saveProjectSnapshotWithStatus(entry('A',0)).persisted,false);
assert.equal(store.getProject('A').finishRecords.length,1,'受け付けられなければ変更前へ戻す');
fake.disk.failWrite=false;

fake.disk.failFlush=true;
await assert.rejects(store.requireProjectSnapshot(entry('A',0)),{name:'ProjectSnapshotStorageError'});
assert.equal(store.getProject('A').finishRecords.length,1);
await assert.rejects(store.requireProjectSnapshot(entry('B')),{name:'ProjectSnapshotStorageError'});
assert.equal(store.getProject('B'),null,'作成に失敗した案件を一覧へ残さない');
assert.equal((await store.removeProjectWithStatus('A')).removed,false);
assert.ok(store.getProject('A'),'削除を保存できなければ案件を残す');
assert.ok(fake.disk.snapshot.A);
fake.disk.failFlush=false;
assert.equal((await store.removeProjectWithStatus('A')).removed,true);
assert.equal(fake.disk.snapshot.A,undefined);
console.log('Project store: unread, refused and unfinished saves keep the original PASS');
