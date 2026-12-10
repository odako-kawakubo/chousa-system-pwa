/**
 * 端末Snapshot差分保存の実機ベンチマーク。
 * テスト用に複製したRecordだけを変更し、アプリの保存・同期には触れない。
 */
import { initializeDeltaMirror, compareDeltaSave, clearDeltaExperiment } from './snapshot-delta-experiment.js';

const SNAPSHOT_KEY = 'chousa-local-projects-v0161b';
const TYPES = ['finishRecords', 'materialRecords', 'photoRecords'];
const deepCopy = value => JSON.parse(JSON.stringify(value));

function makeSyntheticEdit(source, count) {
  const changed = deepCopy(source);
  let edited = 0;
  for (const project of changed) {
    for (const field of TYPES) {
      for (const record of project[field] || []) {
        if (edited >= count) break;
        // 検証用DBのみの人工変更。実案件のフィールド値は結果に出さない。
        record.systemMemo = String(record.systemMemo || '') + '[delta-test-' + (edited + 1) + ']';
        edited++;
      }
      if (edited >= count) break;
    }
    if (edited >= count) break;
  }
  if (!edited) throw new Error('検証可能なRecordがありません。');
  return { changed, edited };
}

export async function measureSnapshotDeltaExperiment({
  storage = localStorage, idbFactory = indexedDB,
  clock = () => performance.now()
} = {}) {
  const raw = storage.getItem(SNAPSHOT_KEY);
  if (!raw) throw new Error('検証する端末Snapshotがありません。');
  const baseline = JSON.parse(raw);
  if (!Array.isArray(baseline)) throw new Error('Snapshotの形式が不正です。');
  const recordCount = baseline.reduce((sum, entry) =>
    sum + TYPES.reduce((n, type) => n + (entry[type]?.length || 0), 0), 0);
  const reports = [];
  try {
    for (const size of [1, Math.min(10, recordCount)]) {
      if (storage.getItem(SNAPSHOT_KEY) !== raw) throw new Error('計測中に元Snapshotが更新されました。');
      const startInit = clock();
      await initializeDeltaMirror(baseline, { idbFactory });
      const initMs = Math.round((clock() - startInit) * 10) / 10;
      const { changed, edited } = makeSyntheticEdit(baseline, size);
      const startDelta = clock();
      const result = await compareDeltaSave(baseline, changed, { idbFactory });
      const deltaMs = Math.round((clock() - startDelta) * 10) / 10;
      if (!result.equal || result.recordWrites !== edited || result.recordsDeleted !== 0) {
        throw new Error('差分Record件数または復元内容が一致しません。');
      }
      reports.push({ edited, initMs, deltaMs, recordWrites: result.recordWrites, projectWrites: result.projectWrites });
    }
    if (storage.getItem(SNAPSHOT_KEY) !== raw) throw new Error('計測中に元Snapshotが更新されました。');
    return { equal: true, projectCount: baseline.length, recordCount, originalBytes: raw.length * 2, reports };
  } finally {
    // 検証専用領域だけを空にする。元localStorageと既存写真DBは変更しない。
    await clearDeltaExperiment({ idbFactory });
  }
}
