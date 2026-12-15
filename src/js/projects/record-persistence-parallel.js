/**
 * B段階: localStorage正本を維持したまま、IndexedDBへ変更Recordだけを並行反映する。
 * 保存/同期の成否判定には使用しない。検証・復元のために業務データを上書きしない。
 */
import { createRecordPersistence } from './record-persistence-idb.js';

const TYPES = Object.freeze({
  finishRecords: 'finishId',
  materialRecords: 'materialId',
  photoRecords: 'photoId'
});
export const PARALLEL_SNAPSHOT_KEY = 'chousa-local-projects-v0161b';

const serialize = value => JSON.stringify(value);
const copy = value => JSON.parse(serialize(value));
const same = (a, b) => serialize(a) === serialize(b);
const recordCount = snapshot => Object.keys(TYPES).reduce((sum, type) => sum + snapshot[type].length, 0);
function validate(snapshot) {
  const id = snapshot?.project?.projectId;
  if (typeof id !== 'string' || !id || snapshot.project.isSample) throw new Error('並行保存対象の案件IDが不正です。');
  for (const [type, field] of Object.entries(TYPES)) {
    if (!Array.isArray(snapshot[type])) throw new Error(type + 'がありません。');
    const ids = snapshot[type].map(row => row?.[field]);
    if (ids.some(value => typeof value !== 'string' || !value) || new Set(ids).size !== ids.length) {
      throw new Error(type + 'のIDに欠損または重複があります。');
    }
  }
}
function equalSnapshot(a, b) {
  if (!a || !b) return false;
  return same(a.project, b.project) && same(a.syncMeta || {}, b.syncMeta || {}) &&
    Object.keys(TYPES).every(type => same(a[type], b[type]));
}
function changes(previous, next) {
  const puts = [];
  const deletes = [];
  const orderByType = {};
  for (const [type, field] of Object.entries(TYPES)) {
    const old = new Map(previous[type].map(record => [record[field], record]));
    const wanted = next[type].map(record => record[field]);
    const wantedIds = new Set(wanted);
    for (const record of next[type]) {
      if (!old.has(record[field]) || !same(old.get(record[field]), record)) puts.push({ type, record });
    }
    for (const id of old.keys()) if (!wantedIds.has(id)) deletes.push({ type, id });
    if (!same(previous[type].map(record => record[field]), wanted)) orderByType[type] = wanted;
  }
  return {
    puts, deletes,
    orderByType: Object.keys(orderByType).length ? orderByType : null,
    project: same(previous.project, next.project) ? undefined : next.project,
    syncMeta: same(previous.syncMeta || {}, next.syncMeta || {}) ? undefined : (next.syncMeta || {})
  };
}

export function createParallelRecordMirror({ persistence = createRecordPersistence(), clock = () => performance.now() } = {}) {
  let pending = Promise.resolve();
  let last = { status: '未実施', error: '', projects: 0, records: 0, writes: 0, elapsedMs: 0 };
  async function reconcileSnapshot(snapshot) {
    validate(snapshot);
    const id = snapshot.project.projectId;
    const saved = await persistence.restoreProject(id);
    if (!saved) {
      const result = await persistence.initializeProject(snapshot);
      const restored = await persistence.restoreProject(id);
      if (!equalSnapshot(restored?.snapshot, snapshot)) throw new Error('IndexedDB初期保存後のデータが一致しません。');
      return { writes: result.recordWrites, init: true };
    }
    const edits = changes(saved.snapshot, snapshot);
    const recordWrites = edits.puts.length + edits.deletes.length;
    if (recordWrites || edits.orderByType || edits.project || edits.syncMeta) {
      await persistence.applyChanges(id, { expectedRevision: saved.revision, ...edits });
    }
    const result = await persistence.restoreProject(id);
    if (!equalSnapshot(result?.snapshot, snapshot)) throw new Error('IndexedDB差分保存後のデータが一致しません。');
    return { writes: recordWrites, init: false };
  }
  function queue(snapshots, { projectId = null } = {}) {
    // C4では対象案件だけを確定する。従来のB段階・C3検証は全案件処理を維持する。
    // 処理開始前にSnapshotを固定し、旧同期書込との直列キューを共有する。
    const selected = projectId === null
      ? snapshots
      : snapshots.filter(snapshot => snapshot?.project?.projectId === projectId);
    if (projectId !== null && (typeof projectId !== 'string' || !projectId || selected.length !== 1)) {
      return Promise.resolve({ status: '不一致・反映失敗', error: '検証対象案件のSnapshotがありません。' });
    }
    const frozen = copy(selected);
    const task = pending.catch(() => {}).then(async () => {
      const start = clock();
      let writes = 0;
      for (const snapshot of frozen) {
        if (snapshot.project?.isSample) continue;
        const result = await reconcileSnapshot(snapshot);
        writes += result.writes;
      }
      last = {
        status: '一致', error: '', projects: frozen.length,
        records: frozen.reduce((count, snapshot) => count + recordCount(snapshot), 0),
        writes, elapsedMs: Math.round((clock() - start) * 10) / 10
      };
      return { ...last };
    }).catch(error => {
      last = { ...last, status: '不一致・反映失敗', error: error?.message || 'IndexedDB保存に失敗しました。' };
      return { ...last };
    });
    pending = task;
    return task;
  }
  async function inspect(snapshots) {
    await pending;
    const results = [];
    for (const snapshot of snapshots) {
      if (snapshot.project?.isSample) continue;
      validate(snapshot);
      const restored = await persistence.restoreProject(snapshot.project.projectId);
      results.push({
        projectId: snapshot.project.projectId,
        equal: equalSnapshot(restored?.snapshot, snapshot),
        revision: restored?.revision || 0,
        records: recordCount(snapshot)
      });
    }
    return { ...last, equal: results.every(row => row.equal) && results.length === snapshots.length,
      projects: results.length, records: results.reduce((n,row) => n + row.records, 0),
      mismatches: results.filter(row => !row.equal).length };
  }
  return { queue, inspect, getStatus: () => ({ ...last }) };
}

let singleton;
function getMirror() {
  if (!singleton) singleton = createParallelRecordMirror();
  return singleton;
}
/** localStorage保存成功の後にのみ呼び出す。戻り値を既存保存成否には使用しない。 */
export function scheduleParallelRecordMirror(snapshots, { projectId = null } = {}) {
  try {
    return getMirror().queue(snapshots, { projectId });
  } catch {
    return Promise.resolve({ status: '不一致・反映失敗' });
  }
}
/**
 * C2接続用: B段階で使用中の同一キューを共有する。
 * 別インスタンスによるrevision競合を回避し、通常保存の成功判定は変更しない。
 */
export function getSharedParallelRecordMirror() {
  return getMirror();
}

export function getParallelRecordMirrorStatus() {
  return singleton?.getStatus() || { status: '未実施', error: '', projects: 0, records: 0, writes: 0, elapsedMs: 0 };
}
/** 検証UI: 現行localStorageを読み取り、必要な差分だけを影へ反映して一致確認する。 */
export async function compareParallelRecordStorage({ storage = localStorage, mirror = getMirror() } = {}) {
  const raw = storage.getItem(PARALLEL_SNAPSHOT_KEY);
  if (!raw) throw new Error('比較対象の端末Snapshotがありません。');
  const snapshots = JSON.parse(raw);
  if (!Array.isArray(snapshots)) throw new Error('端末Snapshotが配列ではありません。');
  const result = await mirror.queue(snapshots);
  if (storage.getItem(PARALLEL_SNAPSHOT_KEY) !== raw) {
    throw new Error('比較中に元Snapshotが更新されました。再実行してください。');
  }
  if (result.status !== '一致') throw new Error(result.error || 'IndexedDB並行保存に失敗しました。');
  const inspected = await mirror.inspect(snapshots);
  if (storage.getItem(PARALLEL_SNAPSHOT_KEY) !== raw) {
    throw new Error('比較中に元Snapshotが更新されました。再実行してください。');
  }
  if (!inspected.equal) throw new Error('並行保存の復元内容が元Snapshotと一致しません。');
  return inspected;
}
