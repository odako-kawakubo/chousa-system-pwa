/**
 * C1: 端末Snapshotの復元入口と移行可否の読み取り専用判定。
 * Firestoreは業務上の正本、端末内の現行正本はlocalStorage。
 * C1は起動時の復元先・ACK/未送信キューを切替えず、IndexedDBも書き換えない。
 */
import { createRecordPersistence } from './record-persistence-idb.js';
import { PARALLEL_SNAPSHOT_KEY } from './record-persistence-parallel.js';

const TYPE_IDS = Object.freeze({
  finishRecords: 'finishId',
  materialRecords: 'materialId',
  photoRecords: 'photoId'
});
const copy = value => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function equalSnapshot(a, b) {
  return a && b && same(a.project, b.project) &&
    same(a.syncMeta || {}, b.syncMeta || {}) &&
    Object.keys(TYPE_IDS).every(type => same(a[type], b[type]));
}
const count = snapshot => Object.keys(TYPE_IDS).reduce((n, key) => n + snapshot[key].length, 0);

function validateEntry(entry) {
  const id = entry?.project?.projectId;
  if (typeof id !== 'string' || !id || entry.project.isSample) {
    throw new Error('端末Snapshotに不正な案件IDが含まれています。');
  }
  for (const [type, field] of Object.entries(TYPE_IDS)) {
    const rows = entry[type];
    if (!Array.isArray(rows)) throw new Error('端末SnapshotのRecord配列が不足しています。');
    const ids = rows.map(row => row?.[field]);
    if (ids.some(value => typeof value !== 'string' || !value) || new Set(ids).size !== ids.length) {
      throw new Error('端末SnapshotのRecord IDが不足・重複しています。');
    }
  }
}

/** localStorageの状態を完全に読み取る。欠損/破損を空配列として成功扱いしない。 */
export function readLegacySnapshotForTransition({ storage = globalThis.localStorage } = {}) {
  let raw;
  try {
    raw = storage?.getItem(PARALLEL_SNAPSHOT_KEY);
  } catch {
    return { status: 'unreadable', reason: 'localStorageを読み取れません。', raw: null, snapshots: [] };
  }
  if (raw === null || raw === undefined) {
    return { status: 'missing', reason: '従来の端末Snapshotがありません。', raw: null, snapshots: [] };
  }
  try {
    const entries = JSON.parse(raw);
    if (!Array.isArray(entries)) throw new Error('案件配列ではありません。');
    const ids = new Set();
    for (const entry of entries) {
      validateEntry(entry);
      if (ids.has(entry.project.projectId)) throw new Error('案件IDが重複しています。');
      ids.add(entry.project.projectId);
    }
    return { status: 'valid', reason: '', raw, snapshots: copy(entries) };
  } catch {
    return { status: 'invalid', reason: '従来の端末Snapshotが不正です。', raw, snapshots: [] };
  }
}

/** C2の判断材料を作るだけで、どちらの保存先も変更しない。 */
export async function assessSnapshotTransition({
  storage = globalThis.localStorage,
  persistence = createRecordPersistence()
} = {}) {
  const legacy = readLegacySnapshotForTransition({ storage });
  const base = { status: 'blocked', source: 'localStorage', projects: 0, records: 0,
    matched: 0, missing: 0, mismatched: 0, unreadable: 0, reason: '' };
  if (legacy.status !== 'valid') {
    return { ...base, reason: legacy.reason };
  }
  const report = { ...base, projects: legacy.snapshots.length,
    records: legacy.snapshots.reduce((n, snapshot) => n + count(snapshot), 0) };
  for (const snapshot of legacy.snapshots) {
    try {
      const restored = await persistence.restoreProject(snapshot.project.projectId);
      if (!restored?.snapshot) report.missing++;
      else if (!equalSnapshot(restored.snapshot, snapshot)) report.mismatched++;
      else report.matched++;
    } catch {
      report.unreadable++;
    }
  }
  // 読込途中に通常保存が発生したら、旧Snapshotとの比較結果を有効にしない。
  let after;
  try { after = storage.getItem(PARALLEL_SNAPSHOT_KEY); } catch { after = null; }
  if (after !== legacy.raw) {
    return { ...report, status: 'blocked', reason: '確認中に端末Snapshotが更新・消失しました。再確認してください。' };
  }
  if (report.missing || report.mismatched || report.unreadable) {
    report.reason = 'IndexedDBに欠損・不一致・読込失敗があります。切替できません。';
    return report;
  }
  // 空配列は両保存先の状態を確証できず、移行準備完了とはしない。
  if (!report.projects) {
    report.reason = '比較可能な案件がありません。切替は保留です。';
    return report;
  }
  return { ...report, status: 'ready', reason: '復元内容は一致。切替実行の許可ではありません。' };
}
