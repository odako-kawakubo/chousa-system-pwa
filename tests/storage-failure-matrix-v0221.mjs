/**
 * 端末容量警告・写真保全の異常系マトリクス。
 * すべてモック。Firestore / OneDrive / 実端末のデータは触らない。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
function compile(path, names, dependencies) {
  const js = source(path).replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, '').replace(/^export /gm, '');
  return new Function(...Object.keys(dependencies), js + '\nreturn {' + names.join(',') + '}')(...Object.values(dependencies));
}

const BASE = '2026-09-01T00:00:00Z';
const entry = (id, changes = {}) => ({
  project: { projectId: id, projectNo: id, projectName: '案件' + id, environment: 'production', ...changes.project },
  finishRecords: [{ updatedAt: BASE }],
  materialRecords: [],
  photoRecords: [{ photoId: id + '-PHOTO', completedItemId: 'REMOTE-' + id }],
  syncMeta: { hasSyncedOnce: true, ...changes.syncMeta }
});

function harness(options = {}) {
  const entries = new Map([['P', entry('P')], ['CURRENT', entry('CURRENT')]]);
  let active = 'CURRENT';
  let unsent = 0;
  let pending = 0;
  let snapshotPersists = true;
  let photoReadFails = false;
  let photoDeleteFails = false;
  let queueReadFails = false;
  const events = [];
  const deps = {
    getCurrentProject: () => ({ projectId: active }),
    getProject: id => entries.get(id),
    getProjectList: () => [...entries.values()].map(v => v.project),
    removeProjectWithStatus: id => {
      events.push('snapshot-remove:' + id);
      if (!snapshotPersists) return { removed: false, persisted: false };
      entries.delete(id);
      return { removed: true, persisted: true };
    },
    listUnsent: () => {
      if (queueReadFails) throw Error('unsent queue unreadable');
      return unsent ? [{ projectId: 'P' }] : [];
    },
    inspectProjectPhotoBlobs: async (id, ids) => {
      if (photoReadFails) throw Error('IndexedDB unavailable');
      assert.deepEqual(ids, [id + '-PHOTO']);
      return { photoIds: ['P-PHOTO'], pendingCount: pending, count: 1 };
    },
    deleteLocalPhotoData: async ids => {
      events.push('photo-delete:' + ids.join(','));
      if (photoDeleteFails) throw Error('IDB transaction aborted');
    },
    clearProjectBoardSettings: id => events.push('board-clear:' + id)
  };
  const api = compile('src/js/projects/project-storage-cleanup.js',
    ['projectLastChangedAt', 'sortCleanupCandidates', 'inspectCleanupCandidate', 'listCleanupCandidates', 'cleanLocalProject'], deps);
  return {
    api, entries, events,
    setUnsent: v => { unsent = v; },
    setPending: v => { pending = v; },
    setActive: v => { active = v; },
    setSnapshotPersistence: v => { snapshotPersists = v; },
    setPhotoReadFailure: v => { photoReadFails = v; },
    setPhotoDeleteFailure: v => { photoDeleteFails = v; },
    setQueueReadFailure: v => { queueReadFails = v; }
  };
}

{
  const test = harness();
  const ordered = test.api.sortCleanupCandidates([
    { projectId: 'unknown', lastChangedAt: 0, bytes: 500 },
    { projectId: 'latestBig', lastChangedAt: 2000, bytes: 9999 },
    { projectId: 'oldSmall', lastChangedAt: 1000, bytes: 1 },
    { projectId: 'oldBig', lastChangedAt: 1000, bytes: 10 }
  ]);
  assert.deepEqual(ordered.map(x => x.projectId), ['oldBig', 'oldSmall', 'latestBig', 'unknown']);
  assert.equal(test.api.projectLastChangedAt({project:{},photoRecords:[{capturedAt:BASE,
    fieldEditedAt:{board:Date.parse('2026-11-05T12:00:00Z')}}]}),
  Date.parse('2026-11-05T12:00:00Z'));
  console.log('Oldest edit, capacity tie-break and unknown dates PASS');
}

{
  const test = harness();
  assert.equal((await test.api.inspectCleanupCandidate('CURRENT')).canDelete, false);
  test.setUnsent(1);
  assert.equal((await test.api.inspectCleanupCandidate('P')).canDelete, false);
  test.setUnsent(0);
  test.setPending(1);
  assert.equal((await test.api.inspectCleanupCandidate('P')).canDelete, false);
  test.setPending(0);
  test.entries.get('P').syncMeta = {};
  assert.equal((await test.api.inspectCleanupCandidate('P')).canDelete, false);
  test.entries.get('P').syncMeta = {hasSyncedOnce:true};
  test.setPhotoReadFailure(true);
  await assert.rejects(test.api.cleanLocalProject('P'), /IndexedDB unavailable/);
  test.setPhotoReadFailure(false);
  test.setQueueReadFailure(true);
  await assert.rejects(test.api.cleanLocalProject('P'), /unsent queue unreadable/);
  assert.deepEqual(test.events, []);
  console.log('Active, unsent, pending, unverified and unreadable storage blocks PASS');
}

{
  const test = harness();
  const before = await test.api.inspectCleanupCandidate('P');
  assert.equal(before.canDelete, true);
  test.setPending(1);
  await assert.rejects(test.api.cleanLocalProject('P'), /未送信写真/);
  assert.ok(test.entries.has('P'));
  test.setPending(0);
  test.setUnsent(1);
  await assert.rejects(test.api.cleanLocalProject('P'), /未送信レコード/);
  assert.deepEqual(test.events, []);
  console.log('Changed sync state after candidate selection blocks deletion PASS');
}

{
  const test = harness();
  test.setSnapshotPersistence(false);
  await assert.rejects(test.api.cleanLocalProject('P'), /案件一覧の端末保存に失敗/);
  assert.ok(test.entries.has('P'));
  assert.deepEqual(test.events, ['snapshot-remove:P']);
  console.log('Snapshot quota rollback avoids photo deletion PASS');
}

{
  const test = harness();
  test.setPhotoDeleteFailure(true);
  await assert.rejects(test.api.cleanLocalProject('P'), /一部の端末データを削除できませんでした/);
  assert.deepEqual(test.events, ['snapshot-remove:P','photo-delete:P-PHOTO']);
  assert.equal(test.entries.has('P'), false);
  console.log('Photo deletion failure is surfaced; orphan cleanup requires recovery PASS');
}

{
  const test = harness();
  const report = { local: {projects:[{projectId:'P',bytes:8192}]},
    photos: {projects:[{projectId:'P',bytes:2097152}]} };
  test.setPhotoReadFailure(true);
  const rows = await test.api.listCleanupCandidates(report);
  const target = rows.find(row => row.projectId === 'P');
  assert.equal(target.canDelete, false);
  assert.equal(target.bytes, 2105344);
  test.setPhotoReadFailure(false);
  await test.api.cleanLocalProject('P');
  assert.deepEqual(test.events,['snapshot-remove:P','photo-delete:P-PHOTO','board-clear:P']);
  assert.ok(!test.entries.has('P'));
  console.log('Read errors fail closed and successful cleanup uses only local stores PASS');
}

{
  const test = harness();
  // A cloud item ID may be missing even when local upload status says uploaded.
  // It is a warning, not an automatic hard stop, and requires explicit consent.
  delete test.entries.get('P').photoRecords[0].completedItemId;
  const candidate = await test.api.inspectCleanupCandidate('P');
  assert.equal(candidate.canDelete, true);
  assert.equal(candidate.unverifiedPhotoCount, 1);
  await assert.rejects(test.api.cleanLocalProject('P'), /注意事項の確認/);
  assert.deepEqual(test.events, []);
  await test.api.cleanLocalProject('P', {allowUnverifiedPhotos:true});
  assert.deepEqual(test.events,
    ['snapshot-remove:P','photo-delete:P-PHOTO','board-clear:P']);
  console.log('Missing cloud photo ID requires explicit user consent, not a hard block PASS');
}

{
  const test = harness();
  delete test.entries.get('P').photoRecords[0].completedItemId;
  test.setPending(1);
  await assert.rejects(test.api.cleanLocalProject('P', {allowUnverifiedPhotos:true}), /未送信写真/);
  assert.deepEqual(test.events, []);
  test.setPending(0);
  test.setUnsent(1);
  await assert.rejects(test.api.cleanLocalProject('P', {allowUnverifiedPhotos:true}), /未送信レコード/);
  assert.deepEqual(test.events, []);
  console.log('Consent never bypasses known pending photos or record queue PASS');
}

{
  const code = source('src/js/photos/photo-onedrive-sync.js');
  const tests = source('tests/device-storage-photo-resume-v0221.mjs');
  assert.match(tests, /metadata retry must never reupload/);
  assert.match(tests, /unknown 409 must not trigger an alternate upload/);
  assert.match(code, /rememberVerifiedPhotoUpload/);
  console.log('Verified receipt and unknown 409 behavior covered in photo regression PASS');
}
