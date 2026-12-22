/**
 * C8移行準備: 旧端末Snapshotと未送信キューを、案件単位でC8の独立DBへ検証保存。
 * 旧localStorageは変更せず、通常起動・送信・ACK・cursorの保存先も切り替えない。
 * 旧保存が変化した場合は切替候補と見なさず、次の試行で厳密な一致を再確認する。
 */
import { readLegacySnapshotForTransition } from './project-snapshot-transition.js';
import { createC8DurableProjectStore } from './project-c8-durable-store.js';
import { validateDurableSnapshot, equalSnapshot, equalQueue } from './project-atomic-reconciliation.js';

const SNAPSHOT_KEY = 'chousa-local-projects-v0161b';
const QUEUE_KEY = 'chousa-firestore-unsent-v0161c';

function readLegacySource(storage) {
  const source = readLegacySnapshotForTransition({storage});
  if (source.status !== 'valid') throw new Error(source.reason || '旧端末案件を読めません。');
  const queueRaw = storage.getItem(QUEUE_KEY);
  const queue = queueRaw === null ? [] : JSON.parse(queueRaw);
  if (!Array.isArray(queue)) throw new Error('未送信キューの形式が不正です。');
  const known = new Set(source.snapshots.map(row => row.project.projectId));
  if (queue.some(item => !known.has(item?.projectId))) {
    throw new Error('端末案件に存在しない未送信データがあります。');
  }
  for (const row of source.snapshots) {
    validateDurableSnapshot(row, queue.filter(item => item.projectId === row.project.projectId));
  }
  return {snapshotRaw:source.raw, queueRaw, snapshots:source.snapshots, queue};
}

function sameSource(storage, before) {
  return storage.getItem(SNAPSHOT_KEY) === before.snapshotRaw
    && storage.getItem(QUEUE_KEY) === before.queueRaw;
}

export function createC8LegacyTransition({
  storage = globalThis.localStorage,
  durable = createC8DurableProjectStore()
} = {}) {
  if (!storage || typeof storage.getItem !== 'function'
    || !durable || typeof durable.initializeFromLegacy !== 'function'
    || typeof durable.restore !== 'function') {
    throw new Error('C8移行準備の保存手段がありません。');
  }
  let running = Promise.resolve();
  function stageProject(projectId) {
    const task = running.catch(() => {}).then(async () => {
      const id = String(projectId || '');
      try {
        if (!id) throw new Error('案件IDがありません。');
        const before = readLegacySource(storage);
        const snapshot = before.snapshots.find(row => row.project.projectId === id);
        if (!snapshot) throw new Error('旧保存に対象案件がありません。');
        const unsent = before.queue.filter(item => item.projectId === id);
        // IDBの読み込み・初期化待ちの間に旧端末正本が変われば採用できない。
        if (!sameSource(storage, before)) throw new Error('移行準備中に旧保存が更新されました。');
        const staged = await durable.initializeFromLegacy(snapshot, unsent);
        if (!sameSource(storage, before)) throw new Error('移行準備中に旧保存が更新されました。');
        const restored = await durable.restore(id);
        if (!restored || restored.revision !== staged.revision
          || !equalSnapshot(restored.snapshot, snapshot)
          || !equalQueue(restored.unsent, unsent)
          || !sameSource(storage, before)) {
          throw new Error('旧保存とIndexedDBの内容が一致しません。');
        }
        return {status:'staged', projectId:id, revision:restored.revision,
          reason:'移行準備の一致を確認しました。使用中の保存先は変更していません。'};
      } catch (error) {
        return {status:'blocked', projectId:id,
          reason:error?.message || '移行準備を確認できません。'};
      }
    });
    running = task;
    return task;
  }
  return {stageProject};
}
