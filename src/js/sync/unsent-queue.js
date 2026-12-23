/**
 * src/js/sync/unsent-queue.js
 *
 * Firestore未送信の最新状態だけを端末へ保持する基盤。
 * キーは projectId + recordType + recordId。同じレコードは最新1件へ圧縮する。
 * 操作履歴はここへ積まず、systemMemoが担う。
 */

const STORAGE_KEY = 'chousa-firestore-unsent-v0161c';
let queueRevision = 0;
const durableChangeListeners = new Set();

/** Post-commit notification only. Listener errors never undo an already durable queue write. */
export function subscribeUnsentDurableChanges(listener) {
  if (typeof listener !== 'function') throw new TypeError('未送信保存の通知先が必要です。');
  durableChangeListeners.add(listener);
  return () => durableChangeListeners.delete(listener);
}

export class UnsentStorageError extends Error {
  constructor(action, cause) {
    super(`未送信データの端末${action === 'read' ? '読み込み' : '保存'}に失敗しました。`, { cause });
    this.name = 'UnsentStorageError';
    this.action = action;
  }
}

function loadMap() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const raw = stored === null ? [] : JSON.parse(stored);
    if (!Array.isArray(raw)) throw new Error('Invalid queue format');
    const map = new Map();
    for (const item of raw) {
      if (!item?.projectId || !item.recordType || !item.recordId
        || item.key !== makeKey(item.projectId, item.recordType, item.recordId)
        || !['set', 'delete'].includes(item.operation)
        || map.has(item.key)) throw new Error('Invalid queue entry');
      map.set(item.key, item);
    }
    return map;
  } catch (cause) {
    throw new UnsentStorageError('read', cause);
  }
}

function persist(map, affectedProjectIds) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(map.values())));
  } catch (cause) {
    throw new UnsentStorageError('write', cause);
  }
  queueRevision += 1;
  const changed = [...new Set(affectedProjectIds.map(String).filter(Boolean))];
  for (const listener of durableChangeListeners) {
    try { listener(changed); } catch { /* Queued data is already durable. */ }
  }
}

function makeKey(projectId, recordType, recordId) {
  return [projectId, recordType, recordId].map((value) => String(value || '')).join('|');
}

/** 同一案件の未送信項目パッチを失わないよう、ネストした項目も統合する。 */
function mergeProjectPatch(previous = {}, next = {}) {
  const result = { ...(previous || {}) };
  for (const [key, value] of Object.entries(next || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      result[key] = mergeProjectPatch(result[key], value);
    } else result[key] = value;
  }
  return result;
}

function stageUnsent(map, {
  projectId,
  environment = 'production',
  recordType,
  recordId,
  operation = 'set',
  record = null,
  meta = {}
}) {
  if (!projectId || !recordType || !recordId) throw new Error('未送信キー情報が不足しています。');
  const key = makeKey(projectId, recordType, recordId);
  const previous = map.get(key);
  if (previous && (previous.environment || 'production') !== environment) {
    throw new Error('未送信データの環境区分が一致しません。');
  }
  const mergedMeta = { ...(previous?.meta || {}), ...(meta || {}) };
  if (previous?.meta?.initializeChangeLog || meta?.initializeChangeLog) {
    mergedMeta.initializeChangeLog = true;
  }
  const isProjectUpdate = String(recordType) === 'project' && operation === 'set';
  const mergedRecord = isProjectUpdate && previous?.operation === 'set'
    ? mergeProjectPatch(previous.record, record)
    : record;
  if (isProjectUpdate && previous && (!previous.meta?.partialProjectMetadata || !meta?.partialProjectMetadata)) {
    mergedMeta.partialProjectMetadata = false;
  }
  // 新規案件の全項目が未送信の間に編集した項目は別途保持する。
  // 復帰時すでに案件Documentが存在する場合、初期全項目を再送せず、この差分だけ送る。
  if (isProjectUpdate && previous?.meta?.initializeChangeLog && meta?.partialProjectMetadata) {
    mergedMeta.subsequentPatch = mergeProjectPatch(previous.meta?.subsequentPatch, record);
  }
  map.set(key, {
    key,
    projectId: String(projectId),
    environment,
    recordType: String(recordType),
    recordId: String(recordId),
    operation,
    record: mergedRecord,
    meta: mergedMeta,
    queuedAt: Date.now()
  });
  return map.get(key);
}

/** Select a bounded pending batch, keeping a related operation intact. */
export function selectUnsentRetryEntries(allEntries, selectedEntries, size) {
  if (!selectedEntries.length) return [];
  const first = selectedEntries[0];
  const groupId = String(first?.meta?.relatedOperationId || '');
  if (groupId) return allEntries.filter(entry => String(entry?.meta?.relatedOperationId || '') === groupId);
  const out = [];
  for (const entry of selectedEntries) {
    if (out.length >= size) break;
    if (entry?.meta?.relatedOperationId) break;
    out.push(entry);
  }
  return out.length ? out : [first];
}

/**
 * Build the next queue without touching storage. C8 uses the resulting puts
 * in the same IndexedDB transaction as its Snapshot; legacy persists the full
 * resulting queue synchronously. Both paths retain identical merge semantics.
 */
export function prepareUnsentBatch(existing = [], additions = []) {
  const map = new Map(existing.map(item => [item.key, item]));
  if (map.size !== existing.length) throw new Error('未送信キューに重複キーがあります。');
  const keys = additions.map(entry => stageUnsent(map, entry).key);
  return { queue: [...map.values()], puts: keys.map(key => map.get(key)) };
}

/** Register every related change in one durable storage write, or none. */
export function putUnsentBatch(entries = []) {
  if (!entries.length) return [];
  const prepared = prepareUnsentBatch([...loadMap().values()], entries);
  persist(new Map(prepared.queue.map(item => [item.key, item])), entries.map(item => item.projectId));
  return prepared.puts;
}

export function putUnsent(entry) {
  return putUnsentBatch([entry])[0];
}

/**
 * Replace one project's pending writes with one durable localStorage operation.
 * No entries for this project are removed unless the complete replacement succeeds.
 */
export function replaceUnsentForProject(projectId, entries = []) {
  const id = String(projectId || '');
  if (!id) throw new Error('案件IDがありません。');
  const map = loadMap();
  for (const [key, item] of map) {
    if (item.projectId === id) map.delete(key);
  }
  const keys = [];
  for (const entry of entries) {
    if (entry?.projectId && String(entry.projectId) !== id) {
      throw new Error('未送信データの案件IDが一致しません。');
    }
    keys.push(stageUnsent(map, { ...entry, projectId: id }).key);
  }
  persist(map, [id]);
  return keys.map((key) => map.get(key));
}

/** Compare the actual queued payload, including its environment. */
function matches(current, expected) {
  return Boolean(current && expected
    && (current.environment || 'production') === (expected.environment || 'production')
    && current.operation === expected.operation
    && JSON.stringify(current.record) === JSON.stringify(expected.record)
    && JSON.stringify(current.meta || {}) === JSON.stringify(expected.meta || {}));
}

/** Commit acknowledgement: remove only the exact entries sent, in one storage write. */
export function acknowledgeUnsentEntries(entries = []) {
  const map = loadMap();
  let removed = 0;
  for (const entry of entries) {
    const key = makeKey(entry.projectId, entry.recordType, entry.recordId);
    if (!matches(map.get(key), entry)) continue;
    map.delete(key);
    removed += 1;
  }
  if (removed) {
    persist(map, entries.map(item => item.projectId));
  }
  return removed;
}

export function removeUnsentIfMatching(sentEntry) {
  if (!sentEntry?.projectId || !sentEntry?.recordType || !sentEntry?.recordId) return false;
  return acknowledgeUnsentEntries([sentEntry]) === 1;
}

/** Replace an already-committed project creation entry with only its later patch. */
export function replaceUnsentIfMatching(expected, replacement = null) {
  const map = loadMap();
  const key = makeKey(expected.projectId, expected.recordType, expected.recordId);
  if (!matches(map.get(key), expected)) return false;
  if (replacement) {
    map.set(key, {
      ...expected, ...replacement, key,
      projectId: expected.projectId, recordType: expected.recordType,
      recordId: expected.recordId, environment: expected.environment,
      queuedAt: Date.now()
    });
  } else map.delete(key);
  persist(map, [expected.projectId]);
  return true;
}

export function removeUnsent(projectId, recordType, recordId) {
  const map = loadMap();
  const deleted = map.delete(makeKey(projectId, recordType, recordId));
  if (deleted) {
    persist(map, [projectId]);
  }
  return deleted;
}

export function listUnsent({ projectId = '', limit = 0 } = {}) {
  const values = Array.from(loadMap().values())
    .filter((item) => !projectId || item.projectId === String(projectId))
    .sort((a, b) => a.queuedAt - b.queuedAt);
  return limit > 0 ? values.slice(0, limit) : values;
}

export function clearUnsentForProject(projectId) {
  const map = loadMap();
  let changed = false;
  Array.from(map.entries()).forEach(([key, item]) => {
    if (item.projectId !== String(projectId)) return;
    map.delete(key);
    changed = true;
  });
  if (changed) {
    persist(map, [projectId]);
  }
}

export function getUnsentQueueRevision() {
  return queueRevision;
}
