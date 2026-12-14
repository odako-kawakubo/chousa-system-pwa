/**
 * 将来の端末保存用 IndexedDB Record 基盤（A段階）。
 *
 * 現行の project-store / Record Store / 未送信キュー / 同期からは未接続。
 * v0.2.2.5/6 の比較専用DBとは別名で、明示API呼出時にだけ開く。
 * 1案件の3種Record・順序・案件/同期メタを同一transactionで確定する。
 * Firestoreの未送信キューはまだ統合しないため、通常保存の正本には使用しないこと。
 */
export const RECORD_PERSISTENCE_DB = 'chousa-record-persistence-v1';
const IDS = Object.freeze({
  finishRecords: 'finishId',
  materialRecords: 'materialId',
  photoRecords: 'photoId'
});
const TYPES = Object.keys(IDS);
const copy = value => JSON.parse(JSON.stringify(value));

function validProjectId(projectId) {
  if (typeof projectId !== 'string' || !projectId.trim()) throw new Error('案件IDが不正です。');
  return projectId;
}
function recordKey(projectId, type, id) {
  if (!Object.hasOwn(IDS, type) || typeof id !== 'string' || !id) throw new Error('Record種別またはIDが不正です。');
  return [projectId, type, id];
}
function normalizeSnapshot(snapshot) {
  const id = validProjectId(snapshot?.project?.projectId);
  const orders = {};
  const records = [];
  for (const type of TYPES) {
    if (!Array.isArray(snapshot[type])) throw new Error(type + 'の配列がありません。');
    const seen = new Set();
    orders[type] = [];
    for (const record of snapshot[type]) {
      const recordId = record?.[IDS[type]];
      if (typeof recordId !== 'string' || !recordId || seen.has(recordId)) {
        throw new Error(type + 'のRecord IDが不足または重複しています。');
      }
      seen.add(recordId);
      orders[type].push(recordId);
      records.push({ key: recordKey(id, type, recordId), value: copy(record) });
    }
  }
  return {
    meta: {
      projectId: id,
      project: copy(snapshot.project),
      syncMeta: copy(snapshot.syncMeta || {}),
      orders,
      revision: 1
    },
    records
  };
}
function openDb(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open(RECORD_PERSISTENCE_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDBを開けません。'));
    request.onblocked = () => reject(new Error('IndexedDBが使用中です。'));
  });
}
function inTransaction(db, mode, work) {
  return new Promise((resolve, reject) => {
    let value;
    let finished = false;
    const tx = db.transaction(['projects', 'records'], mode);
    const fail = error => {
      if (finished) return;
      finished = true;
      reject(error || tx.error || new Error('IndexedDB transactionが失敗しました。'));
    };
    tx.oncomplete = () => {
      if (finished) return;
      finished = true;
      resolve(value);
    };
    tx.onabort = () => fail(tx.error || new Error('IndexedDB transactionが中断されました。'));
    tx.onerror = () => fail(tx.error || new Error('IndexedDB transactionが失敗しました。'));
    const abort = error => {
      try { tx.abort(); } catch { /* 既に中断済み */ }
      fail(error);
    };
    try {
      work(tx.objectStore('projects'), tx.objectStore('records'), result => { value = result; }, abort);
    } catch (error) { abort(error); }
  });
}
function callGet(store, key, next, abort) {
  const request = store.get(key);
  request.onsuccess = () => {
    try { next(request.result); } catch (error) { abort(error); }
  };
  request.onerror = () => abort(request.error || new Error('IndexedDB読込失敗'));
}
function callAll(store, next, abort) {
  const request = store.getAll();
  request.onsuccess = () => {
    try { next(request.result); } catch (error) { abort(error); }
  };
  request.onerror = () => abort(request.error || new Error('IndexedDB読込失敗'));
}
function assemble(meta, rows) {
  const projectId = meta.projectId;
  const lookup = new Map();
  for (const row of rows) {
    if (row.key[0] !== projectId) continue;
    const id = JSON.stringify(row.key);
    if (lookup.has(id)) throw new Error('IndexedDB Record IDが重複しています。');
    lookup.set(id, row.value);
  }
  const result = { project: copy(meta.project), syncMeta: copy(meta.syncMeta) };
  let used = 0;
  for (const type of TYPES) {
    const order = meta.orders?.[type];
    if (!Array.isArray(order) || new Set(order).size !== order.length) throw new Error('Record順序が破損しています。');
    result[type] = order.map(id => {
      const key = JSON.stringify(recordKey(projectId, type, id));
      if (!lookup.has(key)) throw new Error('Recordが欠損しています。');
      used++;
      return copy(lookup.get(key));
    });
  }
  if (used !== lookup.size) throw new Error('順序に存在しないRecordが残っています。');
  return result;
}

/** A段階: 旧localStorageからの自動移行や読み取りは行わない。 */
export function createRecordPersistence({ idbFactory = globalThis.indexedDB } = {}) {
  if (!idbFactory) throw new Error('IndexedDBが利用できません。');
  return {
    async initializeProject(snapshot) {
      const normalized = normalizeSnapshot(snapshot);
      const db = await openDb(idbFactory);
      try {
        return await inTransaction(db, 'readwrite', (projects, records, done, abort) => {
          callGet(projects, normalized.meta.projectId, previous => {
            if (previous) throw new Error('登録済み案件を初期化で上書きできません。');
            projects.put(normalized.meta);
            normalized.records.forEach(row => records.put(row));
            done({ projectId: normalized.meta.projectId, revision: 1, recordWrites: normalized.records.length });
          }, abort);
        });
      } finally { db.close(); }
    },
    /**
     * 変更Recordだけを一括確定。expectedRevisionが合わない更新は拒否。
     * puts: [{type, record}], deletes: [{type, id}]
     * orderByTypeは明示順序が必要な構造操作で指定。未指定時は追加分を末尾に置く。
     */
    async applyChanges(projectId, { expectedRevision, puts = [], deletes = [], orderByType = null,
      project = undefined, syncMeta = undefined } = {}) {
      validProjectId(projectId);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw new Error('期待revisionが必要です。');
      const edits = new Map();
      for (const item of deletes) {
        const key = recordKey(projectId, item.type, item.id);
        const token = JSON.stringify(key);
        if (edits.has(token)) throw new Error('同じRecordへの変更が重複しています。');
        edits.set(token, { key, kind: 'delete' });
      }
      for (const item of puts) {
        const id = item.record?.[IDS[item.type]];
        const key = recordKey(projectId, item.type, id);
        const token = JSON.stringify(key);
        if (edits.has(token)) throw new Error('同じRecordへの変更が重複しています。');
        edits.set(token, { key, kind: 'put', value: copy(item.record) });
      }
      const db = await openDb(idbFactory);
      try {
        return await inTransaction(db, 'readwrite', (projects, records, done, abort) => {
          callGet(projects, projectId, current => {
            if (!current) throw new Error('案件が初期化されていません。');
            if (current.revision !== expectedRevision) throw new Error('保存revisionが一致しません。');
            const next = copy(current);
            for (const edit of edits.values()) {
              const [, type, id] = edit.key;
              const order = next.orders[type];
              if (edit.kind === 'delete') {
                next.orders[type] = order.filter(item => item !== id);
                records.delete(edit.key);
              } else {
                if (!order.includes(id)) order.push(id);
                records.put({ key: edit.key, value: edit.value });
              }
            }
            if (project !== undefined) {
              if (project?.projectId !== projectId) throw new Error('案件IDの変更はできません。');
              next.project = copy(project);
            }
            if (syncMeta !== undefined) next.syncMeta = copy(syncMeta);
            if (orderByType !== null) {
              for (const [type, order] of Object.entries(orderByType)) {
                if (!Object.hasOwn(IDS, type) || !Array.isArray(order)) throw new Error('Record順序指定が不正です。');
                if (order.length !== next.orders[type].length ||
                    new Set(order).size !== order.length ||
                    order.some(id => !next.orders[type].includes(id))) throw new Error('Record順序が現在のIDと一致しません。');
                next.orders[type] = [...order];
              }
            }
            next.revision++;
            projects.put(next);
            done({ projectId, revision: next.revision, recordWrites: edits.size });
          }, abort);
        });
      } finally { db.close(); }
    },
    /**
     * C2準備: 案件メタと所属Recordを一つのIndexedDB transactionで削除。
     * 現在の案件削除操作には未接続。呼び出し元は実データと未送信を照合してから使う。
     * revision不一致時は削除せず拒否し、他案件のRecordは保持する。
     */
    async removeProject(projectId, { expectedRevision } = {}) {
      validProjectId(projectId);
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
        throw new Error('削除には確認済みのrevisionが必要です。');
      }
      const db = await openDb(idbFactory);
      try {
        return await inTransaction(db, 'readwrite', (projects, records, done, abort) => {
          callGet(projects, projectId, current => {
            if (!current) { done({ removed: false, recordDeletes: 0 }); return; }
            if (current.revision !== expectedRevision) throw new Error('削除対象の保存revisionが一致しません。');
            callAll(records, rows => {
              const owned = rows.filter(row => Array.isArray(row.key) && row.key[0] === projectId);
              owned.forEach(row => records.delete(row.key));
              projects.delete(projectId);
              done({ removed: true, recordDeletes: owned.length });
            }, abort);
          }, abort);
        });
      } finally { db.close(); }
    },
    async restoreProject(projectId) {
      validProjectId(projectId);
      const db = await openDb(idbFactory);
      try {
        return await inTransaction(db, 'readonly', (projects, records, done, abort) => {
          callGet(projects, projectId, meta => {
            if (!meta) { done(null); return; }
            callAll(records, rows => {
              done({ snapshot: assemble(meta, rows), revision: meta.revision });
            }, abort);
          }, abort);
        });
      } finally { db.close(); }
    }
  };
}
