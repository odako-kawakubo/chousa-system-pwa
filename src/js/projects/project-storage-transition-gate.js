/**
 * C3: IndexedDB優先の読み取り・保存完了確認を、明示呼出しできる切替ゲート。
 *
 * 現行localStorageを削除・置換しない。初期化・同期ACK・カーソル更新も行わない。
 * 従来Snapshotと未送信キューが読めて、比較開始から終了まで変化せず、
 * IndexedDBの全案件が完全一致するときだけIndexedDBを採用する。
 * 不一致・IDB障害は旧Snapshotへ戻す。元データ破損・途中更新はfail closed。
 */
import { readLegacySnapshotForTransition } from './project-snapshot-transition.js';
import { createRecordPersistence } from './record-persistence-idb.js';
import { getSharedParallelRecordMirror, PARALLEL_SNAPSHOT_KEY } from './record-persistence-parallel.js';
import { createProjectSnapshotAsyncGateway } from './project-snapshot-async-gateway.js';

const QUEUE_KEY = 'chousa-firestore-unsent-v0161c';
const TYPES = ['finishRecords', 'materialRecords', 'photoRecords'];
const clone = value => JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const equalEntry = (a, b) => !!a && !!b &&
  same(a.project, b.project) && same(a.syncMeta || {}, b.syncMeta || {}) &&
  TYPES.every(type => same(a[type], b[type]));

function readGuard(storage) {
  const legacy = readLegacySnapshotForTransition({ storage });
  if (legacy.status !== 'valid') throw new Error('旧Snapshotの検証に失敗しました: ' + legacy.reason);
  const pendingRaw = storage.getItem(QUEUE_KEY);
  const pending = pendingRaw === null ? [] : JSON.parse(pendingRaw);
  if (!Array.isArray(pending)) throw new Error('未送信キューが正しくありません。');
  const seen = new Set();
  for (const item of pending) {
    if (!item || typeof item.projectId !== 'string' || !item.projectId ||
      typeof item.recordType !== 'string' || !item.recordType ||
      typeof item.recordId !== 'string' || !item.recordId ||
      item.key !== [item.projectId, item.recordType, item.recordId].join('|') ||
      seen.has(item.key) || !['set','delete'].includes(item.operation)) {
      throw new Error('未送信キューの要素が不正です。');
    }
    seen.add(item.key);
  }
  return { legacy, pendingRaw, pending: clone(pending) };
}

function stable(storage, before) {
  return storage.getItem(PARALLEL_SNAPSHOT_KEY) === before.legacy.raw &&
    storage.getItem(QUEUE_KEY) === before.pendingRaw;
}

export function createProjectStorageTransitionGate({
  storage = globalThis.localStorage,
  persistence,
  mirror,
  gateway
} = {}) {
  if (!storage || !persistence || !mirror || !gateway) throw new Error('C3保存ゲートの依存関係が不足しています。');
  let pending = Promise.resolve();
  function serial(work) {
    const result = pending.catch(() => {}).then(work);
    pending = result;
    return result;
  }
  function restorePreferred() {
    return serial(async () => {
      const before = readGuard(storage);
      if (!before.legacy.snapshots.length) {
        return { source: 'legacy', status: 'empty', snapshots: [], reason: '案件がないため切替しません。' };
      }
      let result;
      try {
        const inspection = await mirror.inspect(before.legacy.snapshots);
        if (!inspection.equal || inspection.mismatches) throw new Error('IndexedDBの保存内容が一致しません。');
        const loaded = [];
        for (const item of before.legacy.snapshots) {
          const saved = await persistence.restoreProject(item.project.projectId);
          if (!equalEntry(saved?.snapshot, item)) throw new Error('IndexedDB復元内容が旧Snapshotと一致しません。');
          loaded.push(clone(saved.snapshot));
        }
        result = { source: 'indexeddb', status: 'verified', snapshots: loaded, reason: '' };
      } catch (error) {
        result = {
          source: 'legacy', status: 'fallback',
          snapshots: clone(before.legacy.snapshots),
          reason: error?.message || 'IndexedDB復元に失敗しました。'
        };
      }
      // 新旧データの変更中に以前の復元結果を返してはならない。
      if (!stable(storage, before)) throw new Error('復元中にSnapshotまたは未送信キューが更新されました。再試行してください。');
      return result;
    });
  }

  function persistVerified(snapshots) {
    return serial(async () => {
      const before = readGuard(storage);
      if (!same(snapshots, before.legacy.snapshots)) {
        throw new Error('保存対象が現在の旧Snapshotと一致しません。');
      }
      // gatewayは共通B段階保存キューで書込を確定・再読込検証する。
      const saved = await gateway.persistVerified(before.legacy.snapshots, {
        expectedSourceToken: before.legacy.raw,
        readSourceToken: () => storage.getItem(PARALLEL_SNAPSHOT_KEY)
      });
      if (!stable(storage, before)) {
        throw new Error('保存中にSnapshotまたは未送信キューが更新されました。');
      }
      return { ...saved, source: 'indexeddb', verified: true };
    });
  }
  return { restorePreferred, persistVerified };
}

export function createDefaultProjectStorageTransitionGate() {
  const persistence = createRecordPersistence();
  const mirror = getSharedParallelRecordMirror();
  return createProjectStorageTransitionGate({
    persistence, mirror,
    gateway: createProjectSnapshotAsyncGateway({ persistence, mirror })
  });
}
