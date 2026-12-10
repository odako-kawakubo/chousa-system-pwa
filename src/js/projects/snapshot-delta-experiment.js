/**
 * IndexedDB差分保存の独立検証エンジン。
 * 本DBは通常保存・復元・同期に利用しない。既存localStorageも変更しない。
 * Recordは固定IDで保持し、並び順は案件ごとのメタ情報で保持する。
 */
const DB_NAME = 'chousa-snapshot-delta-test-v1';
const TYPES = {
  finishRecords: 'finishId',
  materialRecords: 'materialId',
  photoRecords: 'photoId'
};
const TYPES_LIST = Object.keys(TYPES);
const serialize = value => JSON.stringify(value);
const clone = value => JSON.parse(serialize(value));

function describe(source) {
  if (!Array.isArray(source)) throw new Error('Snapshotは案件配列である必要があります。');
  const projects = new Map();
  const records = new Map();
  for (const [index, entry] of source.entries()) {
    const pid = entry?.project?.projectId;
    if (typeof pid !== 'string' || !pid || projects.has(pid)) {
      throw new Error('案件IDが不足または重複しています。');
    }
    const base = {};
    for (const key of Object.keys(entry)) {
      if (!(key in TYPES)) base[key] = entry[key];
    }
    const orders = {};
    const fields = Object.keys(entry);
    for (const type of TYPES_LIST) {
      if (!fields.includes(type)) continue;
      if (!Array.isArray(entry[type])) throw new Error(type + ' は配列である必要があります。');
      const ids = new Set();
      orders[type] = [];
      for (const record of entry[type]) {
        const id = record?.[TYPES[type]];
        if (typeof id !== 'string' || !id || ids.has(id)) {
          throw new Error(type + ' の固定IDが不足または重複しています。');
        }
        ids.add(id);
        orders[type].push(id);
        const key = serialize([pid, type, id]);
        records.set(key, { key: [pid, type, id], record: clone(record) });
      }
    }
    projects.set(pid, { projectId: pid, index, fields, base: clone(base), orders });
  }
  return { projects, records };
}

export function planSnapshotDelta(before, after) {
  const oldState = describe(before);
  const newState = describe(after);
  const projectPuts = [];
  const projectDeletes = [];
  const recordPuts = [];
  const recordDeletes = [];
  for (const [id, entry] of newState.projects) {
    if (serialize(oldState.projects.get(id)) !== serialize(entry)) projectPuts.push(entry);
  }
  for (const id of oldState.projects.keys()) if (!newState.projects.has(id)) projectDeletes.push(id);
  for (const [key, entry] of newState.records) {
    if (serialize(oldState.records.get(key)?.record) !== serialize(entry.record)) recordPuts.push(entry);
  }
  for (const [key, entry] of oldState.records) if (!newState.records.has(key)) recordDeletes.push(entry.key);
  return { projectPuts, projectDeletes, recordPuts, recordDeletes };
}

function requestDone(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDBの処理に失敗しました。'));
  });
}
async function openDb(factory) {
  return new Promise((resolve, reject) => {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('検証用IndexedDBを開けませんでした。'));
    req.onblocked = () => reject(new Error('検証用IndexedDBが別の画面で使用中です。'));
  });
}
function transact(db, plan) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'records'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('差分保存に失敗しました。'));
    tx.onabort = () => reject(tx.error || new Error('差分保存を中断しました。'));
    try {
      const projects = tx.objectStore('projects');
      const records = tx.objectStore('records');
      for (const item of plan.projectPuts) projects.put(item);
      for (const id of plan.projectDeletes) projects.delete(id);
      for (const item of plan.recordPuts) records.put(item);
      for (const key of plan.recordDeletes) records.delete(key);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}
async function read(db) {
  const tx = db.transaction(['projects', 'records'], 'readonly');
  const p = requestDone(tx.objectStore('projects').getAll());
  const r = requestDone(tx.objectStore('records').getAll());
  return { projects: await p, records: await r };
}

export function restoreDeltaSnapshot(rows) {
  const projectMap = new Map(rows.projects.map(entry => [entry.projectId, entry]));
  if (projectMap.size !== rows.projects.length) throw new Error('案件IDが重複しています。');
  const lookup = new Map();
  for (const item of rows.records) {
    const key = serialize(item.key);
    if (lookup.has(key)) throw new Error('Recordの固定IDが重複しています。');
    lookup.set(key, item.record);
  }
  const used = new Set();
  const result = rows.projects.slice().sort((a, b) => a.index - b.index).map(entry => {
    const restored = {};
    for (const field of entry.fields) {
      if (!(field in TYPES)) {
        restored[field] = entry.base[field];
        continue;
      }
      restored[field] = (entry.orders[field] || []).map(id => {
        const key = serialize([entry.projectId, field, id]);
        if (!lookup.has(key)) throw new Error('復元に必要なRecordがありません。');
        used.add(key);
        return clone(lookup.get(key));
      });
    }
    return restored;
  });
  if (used.size !== lookup.size) throw new Error('所属不明のRecordが残っています。');
  return result;
}

/** 初回比較用全件複製。通常保存とは切り離された検証DBだけを初期化する。 */
export async function initializeDeltaMirror(source, { idbFactory = indexedDB } = {}) {
  const state = describe(source);
  const db = await openDb(idbFactory);
  try {
    const previous = await read(db);
    const plan = {
      projectPuts: [...state.projects.values()],
      projectDeletes: previous.projects.map(p => p.projectId).filter(id => !state.projects.has(id)),
      recordPuts: [...state.records.values()],
      recordDeletes: previous.records.map(r => r.key).filter(key => !state.records.has(serialize(key)))
    };
    await transact(db, plan);
    const restored = restoreDeltaSnapshot(await read(db));
    if (serialize(restored) !== serialize(source)) throw new Error('初期複製の一致確認に失敗しました。');
    return { projectCount: state.projects.size, recordCount: state.records.size };
  } finally {
    db.close();
  }
}

/** 差分保存と全件復元の独立検証。比較前の状態が一致しない場合は書き換えない。 */
export async function compareDeltaSave(before, after, { idbFactory = indexedDB } = {}) {
  const plan = planSnapshotDelta(before, after);
  const db = await openDb(idbFactory);
  try {
    const actualBefore = restoreDeltaSnapshot(await read(db));
    if (serialize(actualBefore) !== serialize(before)) {
      throw new Error('差分適用前の検証DBと元Snapshotが一致しません。');
    }
    await transact(db, plan);
    const restored = restoreDeltaSnapshot(await read(db));
    const equal = serialize(restored) === serialize(after);
    if (!equal) throw new Error('差分保存後の復元内容が一致しません。');
    return {
      equal,
      projectWrites: plan.projectPuts.length + plan.projectDeletes.length,
      recordWrites: plan.recordPuts.length + plan.recordDeletes.length,
      recordsUpdated: plan.recordPuts.length,
      recordsDeleted: plan.recordDeletes.length
    };
  } finally {
    db.close();
  }
}

/** 検証専用DBのRecordを全削除。アプリの保存データには触れない。 */
export async function clearDeltaExperiment({ idbFactory = indexedDB } = {}) {
  const db = await openDb(idbFactory);
  try {
    const existing = await read(db);
    await transact(db, {
      projectPuts: [],
      projectDeletes: existing.projects.map(row => row.projectId),
      recordPuts: [],
      recordDeletes: existing.records.map(row => row.key)
    });
  } finally {
    db.close();
  }
}
