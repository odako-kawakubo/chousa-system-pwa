/**
 * C8 Firestore-first entry. This is deliberately not wired to the legacy UI:
 * it may become the active opening path only together with edits, queue, ACK
 * and cursor writes switching to the same durable session.
 */
import { readLegacySnapshotForTransition } from './project-snapshot-transition.js';
import { createC8DurableProjectStore } from './project-c8-durable-store.js';
import { createC8ProjectSession } from './project-c8-session-runtime.js';

const QUEUE_KEY = 'chousa-firestore-unsent-v0161c';
const SNAPSHOT_KEY = 'chousa-local-projects-v0161b';

function inspectLegacy(storage, id) {
  if (!storage || typeof storage.getItem !== 'function') {
    throw new Error('従来の端末保存を確認できません。');
  }
  const snapshot = readLegacySnapshotForTransition({ storage });
  if (!['valid', 'missing'].includes(snapshot.status)) {
    throw new Error(snapshot.reason || '旧端末Snapshotを安全に読めません。');
  }
  const queueRaw = storage.getItem(QUEUE_KEY);
  const queue = queueRaw === null ? [] : JSON.parse(queueRaw);
  if (!Array.isArray(queue)) throw new Error('旧未送信キューの形式が不正です。');
  const seen = new Set();
  for (const entry of queue) {
    if (!entry || typeof entry.projectId !== 'string' || !entry.projectId
      || typeof entry.recordType !== 'string' || !entry.recordType
      || typeof entry.recordId !== 'string' || !entry.recordId
      || entry.key !== [entry.projectId, entry.recordType, entry.recordId].join('|')
      || !['set', 'delete'].includes(entry.operation) || seen.has(entry.key)) {
      throw new Error('旧未送信キューに不正または重複したRecordがあります。');
    }
    seen.add(entry.key);
  }
  if (queue.some(entry => entry.projectId === id)) {
    throw new Error('この案件に旧未送信データがあります。救済確認まで切替を保留します。');
  }
  return { snapshotRaw: snapshot.raw, queueRaw };
}

function assertLegacyUnchanged(storage, before, id) {
  const after = inspectLegacy(storage, id);
  if (before.snapshotRaw !== after.snapshotRaw || before.queueRaw !== after.queueRaw) {
    throw new Error('案件の準備中に旧端末データが変化しました。切替を保留します。');
  }
}

/**
 * loadFullSnapshot(id) must return {complete:true,snapshot} from a full
 * Firestore read, never a delta response. Existing IndexedDB state is reused
 * offline without replacing pending changes with the remote baseline.
 */
export async function openC8Project({
  projectId, storage = globalThis.localStorage,
  durable = createC8DurableProjectStore(), loadFullSnapshot
} = {}) {
  const id = String(projectId || '');
  if (!id) throw new Error('案件IDがありません。');
  const before = inspectLegacy(storage, id);
  let state = await durable.restore(id);
  let source = 'indexeddb';
  if (!state) {
    if (typeof loadFullSnapshot !== 'function') {
      throw new Error('端末に案件がなく、Firestoreからの全件再取得もできません。');
    }
    const remote = await loadFullSnapshot(id);
    if (remote?.complete !== true || remote.snapshot?.project?.projectId !== id) {
      throw new Error('Firestoreから案件の完全なデータを取得できませんでした。');
    }
    assertLegacyUnchanged(storage, before, id);
    const initialized = await durable.initializeFromFirestore(remote.snapshot);
    source = initialized.created ? 'firestore' : 'indexeddb';
    state = await durable.restore(id);
  }
  assertLegacyUnchanged(storage, before, id);
  if (!state) throw new Error('IndexedDBから案件を再確認できません。');
  const session = createC8ProjectSession(id, { durable });
  const opened = await session.open();
  assertLegacyUnchanged(storage, before, id);
  return { source, session, snapshot: opened.snapshot, revision: opened.revision, unsent: opened.unsent };
}
