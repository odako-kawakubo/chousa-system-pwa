/**
 * v0.2.2.7 A段階実機検証。業務SnapshotやFirestoreに触れない固定の専用案件のみ使用。
 * 実行後の記録はIndexedDBに残すので、再読み込み・圏外から同じ結果を読める。
 */
import { createRecordPersistence } from './record-persistence-idb.js';

export const A_STAGE_TEST_PROJECT_ID = '__SHIRABE_A_STAGE_TEST_V0227__';
const EXPECTED_VERSION = 'A-0227';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const base = () => ({
  project: { projectId: A_STAGE_TEST_PROJECT_ID, isSample: true, environment: 'test',
    testOnly: EXPECTED_VERSION, building: 'A棟' },
  finishRecords: [
    { finishId: 'TEST-F001', floor: '1', roomName: '', materialId: '', fieldEditedAt: {} },
    { finishId: 'TEST-F002', floor: '1', roomName: '玄関', materialId: '' }
  ],
  materialRecords: [{ materialId: 'TEST-M001', name: '板材', samplePart: [] }],
  photoRecords: [{ photoId: 'TEST-P001', originalPath: 'test-only', deleted: false }],
  syncMeta: { testOnly: EXPECTED_VERSION, checkpoint: 0 }
});
function expected() {
  const next = base();
  next.project.building = 'B棟';
  next.finishRecords = [
    { ...next.finishRecords[0], roomName: '作業室' },
    { finishId: 'TEST-F003', floor: '2', roomName: '', materialId: '' },
    next.finishRecords[1]
  ];
  next.materialRecords[0].name = '板材（変更）';
  next.photoRecords = [];
  next.syncMeta.checkpoint = 1;
  return next;
}
function assertState(result, stage) {
  if (!result || result.snapshot?.project?.testOnly !== EXPECTED_VERSION) {
    throw new Error('A段階専用の検証データではありません。');
  }
  const reference = stage === 'completed' ? expected() : base();
  const matches = ['project', 'finishRecords', 'materialRecords', 'photoRecords', 'syncMeta']
    .every(field => same(result.snapshot[field], reference[field]));
  if (!matches || result.revision !== (stage === 'completed' ? 2 : 1)) {
    throw new Error('保存・復元したRecordまたは順序が一致しません。');
  }
}
function report(state, ms, online) {
  return {
    ok: true, state, projectCount: 1,
    recordCount: 4, writeCount: 4,
    revision: 2, elapsedMs: ms,
    networkOnline: online
  };
}

/** 初期保存→1件更新・追加・削除・順序変更→全件復元までの検証。 */
export async function runAStageDeviceTest({
  persistence = createRecordPersistence(), clock = () => performance.now(),
  online = () => navigator.onLine
} = {}) {
  const began = clock();
  let current = await persistence.restoreProject(A_STAGE_TEST_PROJECT_ID);
  if (!current) {
    await persistence.initializeProject(base());
    current = await persistence.restoreProject(A_STAGE_TEST_PROJECT_ID);
  }
  if (current?.revision === 2) {
    assertState(current, 'completed');
    return report('already-completed', Math.round((clock() - began) * 10) / 10, online());
  }
  assertState(current, 'initial');
  const target = expected();
  await persistence.applyChanges(A_STAGE_TEST_PROJECT_ID, {
    expectedRevision: 1,
    puts: [
      { type: 'finishRecords', record: target.finishRecords[0] },
      { type: 'finishRecords', record: target.finishRecords[1] },
      { type: 'materialRecords', record: target.materialRecords[0] }
    ],
    deletes: [{ type: 'photoRecords', id: 'TEST-P001' }],
    orderByType: { finishRecords: target.finishRecords.map(row => row.finishId) },
    project: target.project, syncMeta: target.syncMeta
  });
  const saved = await persistence.restoreProject(A_STAGE_TEST_PROJECT_ID);
  assertState(saved, 'completed');
  return report('completed', Math.round((clock() - began) * 10) / 10, online());
}

/** 別起動・圏外でも保存結果を復元できるか確認する。ネットワークには一切接続しない。 */
export async function verifyAStageDeviceTest({
  persistence = createRecordPersistence(), clock = () => performance.now(),
  online = () => navigator.onLine
} = {}) {
  const began = clock();
  const state = await persistence.restoreProject(A_STAGE_TEST_PROJECT_ID);
  assertState(state, 'completed');
  return report('restored', Math.round((clock() - began) * 10) / 10, online());
}
