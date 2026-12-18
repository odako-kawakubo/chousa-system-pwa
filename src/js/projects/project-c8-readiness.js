/**
 * C8前半：旧端末Snapshot・未送信キューとC5 IndexedDBの読取結果を検証する。
 *
 * 通常起動、保存成功判定、Firestore ACK・カーソル、旧データの削除には接続しない。
 * "verified" は切替の安全性を証明せず、後続段階で検討可能な状態だけを示す。
 */
import { readLegacySnapshotForTransition } from './project-snapshot-transition.js';
import { createAtomicRecordStore } from './record-persistence-atomic.js';

const SNAPSHOT_KEY = 'chousa-local-projects-v0161b';
const QUEUE_KEY = 'chousa-firestore-unsent-v0161c';
const TYPES = ['finishRecords', 'materialRecords', 'photoRecords'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const queueKey = item => [item.projectId, item.recordType, item.recordId].join('|');
const equalSnapshot = (left, right) => Boolean(left && right
  && same(left.project, right.project)
  && same(left.syncMeta || {}, right.syncMeta || {})
  && TYPES.every(type => same(left[type], right[type])));

function readSource(storage) {
  const legacy = readLegacySnapshotForTransition({ storage });
  if (legacy.status !== 'valid' || !legacy.snapshots.length) {
    throw new Error(legacy.reason || '比較する端末案件がありません。');
  }
  const queueRaw = storage.getItem(QUEUE_KEY);
  const queue = queueRaw === null ? [] : JSON.parse(queueRaw);
  if (!Array.isArray(queue)) throw new Error('未送信キューの形式が不正です。');
  const ids = new Map(legacy.snapshots.map(item => [item.project.projectId, item.project]));
  const seen = new Set();
  for (const item of queue) {
    if (!item || typeof item.projectId !== 'string' || !ids.has(item.projectId)
      || typeof item.recordType !== 'string' || !item.recordType
      || typeof item.recordId !== 'string' || !item.recordId
      || item.key !== queueKey(item) || seen.has(item.key)
      || !['set', 'delete'].includes(item.operation)) {
      throw new Error('未送信キューの案件・キー・操作が不正です。');
    }
    if ((item.environment || 'production') !== (ids.get(item.projectId).environment || 'production')) {
      throw new Error('未送信キューの環境区分が一致しません。');
    }
    seen.add(item.key);
  }
  return { snapshots: legacy.snapshots, snapshotRaw: legacy.raw, queueRaw, queue };
}

function sourceIsCurrent(storage, before) {
  return storage.getItem(SNAPSHOT_KEY) === before.snapshotRaw
    && storage.getItem(QUEUE_KEY) === before.queueRaw;
}

function equalUnsent(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
  const stored = new Map(left.map(item => [queueKey(item), item]));
  return stored.size === left.length && right.every(item => same(stored.get(queueKey(item)), item));
}

/**
 * 注入したC5永続化のrestoreだけを使用する。結果は呼出し時点の診断値であり
 * 切替許可証ではない（タブ再開・DB削除・他端末更新で即座に失効し得る）。
 */
export function createC8ReadinessAssessment({
  storage = globalThis.localStorage,
  persistence
} = {}) {
  if (!storage || !persistence || typeof persistence.restore !== 'function') {
    throw new Error('C8照合用の読み取り手段がありません。');
  }
  let running = Promise.resolve();
  function assess() {
    const task = running.catch(() => {}).then(async () => {
      let before;
      try {
        before = readSource(storage);
      } catch (error) {
        return { status: 'blocked', projects: 0, checked: 0,
          reason: error?.message || '旧データを確認できません。' };
      }
      let checked = 0;
      let failure = '';
      try {
        for (const item of before.snapshots) {
          const id = item.project.projectId;
          const restored = await persistence.restore(id);
          if (!restored || !Number.isSafeInteger(restored.revision) || restored.revision < 1
            || !equalSnapshot(restored.snapshot, item)) {
            throw new Error('案件 ' + id + ' のC5復元結果が旧Snapshotと一致しません。');
          }
          const pending = before.queue.filter(entry => entry.projectId === id);
          if (!equalUnsent(restored.unsent, pending)) {
            throw new Error('案件 ' + id + ' のC5未送信キューが旧キューと一致しません。');
          }
          checked++;
        }
      } catch (error) {
        failure = error?.message || 'IndexedDBを確認できません。';
      }
      // 比較中の編集・別タブ更新は、DBの不一致より優先して無効化する。
      try {
        if (!sourceIsCurrent(storage, before)) {
          return { status: 'blocked', projects: before.snapshots.length, checked,
            reason: '照合中に旧Snapshotまたは未送信キューが変更されました。' };
        }
      } catch {
        return { status: 'blocked', projects: before.snapshots.length, checked,
          reason: '照合後に旧データを再確認できません。' };
      }
      if (failure) return { status: 'blocked', projects: before.snapshots.length, checked, reason: failure };
      return { status: 'verified', projects: before.snapshots.length, checked,
        reason: 'C5の読取結果は一致しました。保存先の切替は行っていません。' };
    });
    running = task;
    return task;
  }
  return { assess };
}

export function createDefaultC8ReadinessAssessment() {
  return createC8ReadinessAssessment({ persistence: createAtomicRecordStore() });
}
