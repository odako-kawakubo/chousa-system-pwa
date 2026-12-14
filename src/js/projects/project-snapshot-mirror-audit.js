/**
 * C2後半: 既存の通常保存が確定した後だけ実行する非同期の照合監査。
 * Firestore ACK・カーソル・未送信キューの成否は旧localStorage保存結果が判定し、
 * IndexedDB監査失敗は報告のみ。監査は影保存と同一の直列キューを使用する。
 */
import { PARALLEL_SNAPSHOT_KEY } from './record-persistence-parallel.js';

export function scheduleSnapshotMirrorAudit({
  storage = globalThis.localStorage,
  mirror,
  log = () => {},
  source = ''
} = {}) {
  let original;
  let snapshots;
  try {
    if (!mirror || typeof mirror.inspect !== 'function') throw new Error('並行保存監査APIがありません。');
    original = storage.getItem(PARALLEL_SNAPSHOT_KEY);
    if (original === null) throw new Error('端末Snapshotがありません。');
    snapshots = JSON.parse(original);
    if (!Array.isArray(snapshots)) throw new Error('端末Snapshotが案件配列ではありません。');
  } catch (error) {
    const result = { status: 'error', source, error: error?.message || String(error) };
    log('C2_MIRROR_AUDIT_ERROR', result);
    return Promise.resolve(result);
  }

  return Promise.resolve().then(() => mirror.inspect(snapshots)).then(report => {
    // 検証中の編集・案件切替によって旧結果を成功として記録しない。
    const changed = storage.getItem(PARALLEL_SNAPSHOT_KEY) !== original;
    const result = {
      status: changed ? 'stale' : report.equal ? 'matched' : 'mismatched',
      source, projects: report.projects, records: report.records,
      mismatches: report.mismatches
    };
    log('C2_MIRROR_AUDIT', result);
    return result;
  }).catch(error => {
    const result = { status: 'error', source, error: error?.message || String(error) };
    log('C2_MIRROR_AUDIT_ERROR', result);
    return result;
  });
}
