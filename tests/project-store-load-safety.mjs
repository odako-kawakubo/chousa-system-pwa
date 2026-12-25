/** 端末の案件データが壊れているとき、空の一覧で上書きしないことを確認する。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source=readFileSync(new URL('../src/js/projects/project-store.js',import.meta.url),'utf8');
const body=source.replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm,'').replace(/^export /gm,'');
const KEY='chousa-local-projects-v0161b';
const entry=(id)=>({
  project:{projectId:id,projectName:id,environment:'production'},
  finishRecords:[{finishId:id+'-F',fieldEditedAt:{}}],materialRecords:[],photoRecords:[],syncMeta:{}
});
function harness(initial){
  let saved=initial,fail=false;
  const deps={
    sampleProject:{projectId:'SAMPLE',isSample:true},formatSampleProjectName:()=>'sample',syncDiagnosticLog:()=>{},
    localStorage:{getItem:k=>k===KEY?saved:null,setItem:(k,v)=>{assert.equal(k,KEY);if(fail)throw Error('QuotaExceeded');saved=v;}}
  };
  const api=new Function(...Object.keys(deps),body+'\nreturn {getProject,saveProjectSnapshotWithStatus,getLocalSnapshotWriteError};')(...Object.values(deps));
  return {api,raw:()=>saved,fail:v=>{fail=v;}};
}
for (const invalid of [
  '{broken json','{}',
  JSON.stringify([entry('DUPLICATE'),entry('DUPLICATE')]),
  JSON.stringify([{...entry('MISSING'),finishRecords:null}]),
  JSON.stringify([{...entry('RECORD'),finishRecords:[{finishId:'F'},{finishId:'F'}]}])
]) {
  const h=harness(invalid);
  assert.ok(h.api.getLocalSnapshotWriteError()?.message,'読込失敗を起動直後に示す');
  assert.equal(h.api.saveProjectSnapshotWithStatus(entry('NEW')).persisted,false);
  assert.equal(h.raw(),invalid,'元データを1バイトも変えない');
}
const h=harness(JSON.stringify([entry('A')]));
const before=h.raw();
h.fail(true);
assert.equal(h.api.saveProjectSnapshotWithStatus({...entry('A'),finishRecords:[]}).persisted,false);
assert.equal(h.raw(),before);
assert.equal(h.api.getProject('A').finishRecords.length,1,'容量不足なら変更前へ戻す');
console.log('Project store: damaged data and quota failure keep the original PASS');
