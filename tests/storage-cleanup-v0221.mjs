/**
 * 端末容量の整理候補、削除前の安全判定、最終変更日順の回帰テスト。
 * 端末/Firestore/OneDriveへの実書込なし。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const compile = (path, symbols, deps) => {
  const source = read(path)
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, '')
    .replace(/^export /gm, '');
  return new Function(...Object.keys(deps), source + '\nreturn {' + symbols.join(',') + '};')(...Object.values(deps));
};

const entries = new Map();
for (const [id, day, size] of [
  ['OLD','2026-08-01T10:00:00Z',12],
  ['BIG','2026-12-01T10:00:00Z',250],
  ['ACTIVE','2026-10-01T10:00:00Z',8],
  ['PENDING','2026-09-01T10:00:00Z',2],
  ['UNSENT','2026-09-15T10:00:00Z',3],
  ['NOSYNC','2026-09-05T10:00:00Z',3],
  ['TEST','2026-08-15T10:00:00Z',3]
]) {
  entries.set(id, {
    project:{projectId:id,projectNo:id,projectName:'案件'+id, environment:id==='TEST'?'test':'production'},
    finishRecords:[{updatedAt:day, fieldEditedAt:{}}],
    materialRecords:[],photoRecords:[{photoId:'PHOTO-'+id,completedItemId:'CLOUD-'+id}],
    syncMeta:id==='NOSYNC'?{}:{hasSyncedOnce:true},
    bytes:size
  });
}
const pending = new Set(['PENDING']);
const unsent = new Set(['UNSENT']);
const deletions = [];
let photoDeletes = 0;
const deps = {
  getCurrentProject:()=>({projectId:'ACTIVE'}),
  getProject:id=>entries.get(id),
  getProjectList:()=>[...entries.values()].map(x=>x.project),
  removeProjectWithStatus:id=>{deletions.push(id);entries.delete(id);return {removed:true,persisted:true};},
  listUnsent:({projectId})=>unsent.has(projectId)?[{projectId}]:[],
  inspectProjectPhotoBlobs:async(id)=>({photoIds:['PHOTO-'+id],pendingCount:pending.has(id)?1:0,count:1}),
  deleteLocalPhotoData:async(ids)=>{photoDeletes+=ids.length;},
  clearProjectBoardSettings:()=>{}
};
const api=compile('src/js/projects/project-storage-cleanup.js',
  ['projectLastChangedAt','sortCleanupCandidates','inspectCleanupCandidate','listCleanupCandidates','cleanLocalProject'],deps);
const report={
  local:{projects:[...entries.values()].map(e=>({projectId:e.project.projectId,bytes:e.bytes}))},
  photos:{projects:[]}
};
const sorted=await api.listCleanupCandidates(report);
assert.equal(sorted[0].projectId,'OLD','most stale project must come first even if small');
assert.equal(sorted.find(x=>x.projectId==='BIG').bytes,250,'large recently edited project is not prioritized');
assert.ok(sorted.findIndex(x=>x.projectId==='BIG') > sorted.findIndex(x=>x.projectId==='OLD'));
for (const id of ['ACTIVE','PENDING','UNSENT','NOSYNC','TEST']) {
  assert.equal(sorted.find(x=>x.projectId===id).canDelete,false,id+' must be protected');
  await assert.rejects(api.cleanLocalProject(id));
}
assert.equal(deletions.length,0,'blocked candidates cannot delete');
assert.equal(photoDeletes,0,'blocked photos cannot delete');
await api.cleanLocalProject('OLD');
assert.deepEqual(deletions,['OLD']);
assert.equal(photoDeletes,1);
assert.ok(!entries.has('OLD'));
assert.equal(sorted.find(x=>x.projectId==='OLD').unverifiedPhotoCount,0);
assert.equal(api.projectLastChangedAt({
  project:{},
  finishRecords:[{updatedAt:'2026-09-01T00:00:00Z',fieldEditedAt:{name:Date.parse('2026-12-02T00:00:00Z')}}]
}),Date.parse('2026-12-02T00:00:00Z'),'field edits take priority');
console.log('Oldest-edited ordering, sync guards, safe local deletion and date derivation PASS');

const syncSource=read('src/js/ui/sync-ui.js');
assert.match(syncSource,/listCleanupCandidates\(report\)/);
assert.match(syncSource,/deleteSelectedStorageCandidates\(\)/);
assert.match(syncSource,/STORAGE_LOCAL_WARNING_BYTES/);
assert.match(read('src/service-worker.js'),/project-storage-cleanup\.js/);
console.log('Capacity warning UI and offline precache contract PASS');
