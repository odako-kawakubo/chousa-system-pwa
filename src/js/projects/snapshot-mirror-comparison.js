/**
 * IndexedDB移行 第1段階: 端末Snapshotの比較用複製。
 * 元localStorage、既存写真DB、未送信キュー、Firestoreには書き込まない。
 * 手動実行限定。比較用DBはアプリの復元・同期の正本として使わない。
 */
const SOURCE_KEY = 'chousa-local-projects-v0161b';
const MIRROR_DB = 'chousa-snapshot-comparison-v1';
const RECORD_FIELDS = ['finishRecords', 'materialRecords', 'photoRecords'];

function parseSource(raw) {
  const source = JSON.parse(raw || '[]');
  if (!Array.isArray(source)) throw new Error('既存Snapshotの形式が正しくありません。');
  const ids = new Set();
  for (const entry of source) {
    const id = entry?.project?.projectId;
    if (!id || typeof id !== 'string' || ids.has(id)) {
      throw new Error('案件IDが不足または重複しています。複製しません。');
    }
    ids.add(id);
    for (const field of RECORD_FIELDS) {
      if (entry[field] !== undefined && !Array.isArray(entry[field])) {
        throw new Error('Record配列が不正です。複製しません。');
      }
    }
  }
  return source;
}

export function buildSnapshotMirror(source) {
  const projects = [];
  const records = [];
  for (const [order, entry] of source.entries()) {
    const projectId = entry.project.projectId;
    const fields = Object.keys(entry);
    const base = {};
    for (const field of fields) if (!RECORD_FIELDS.includes(field)) base[field] = entry[field];
    projects.push({ projectId, order, fields, base });
    for (const type of RECORD_FIELDS) {
      if (!Array.isArray(entry[type])) continue;
      entry[type].forEach((record, index) => records.push({
        key: [projectId, type, index], projectId, type, index, record
      }));
    }
  }
  return { projects, records };
}

export function restoreSnapshotMirror(projects, records) {
  const groups = new Map();
  for (const item of records) {
    const key = JSON.stringify([item.projectId, item.type]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return projects.slice().sort((a, b) => a.order - b.order).map((entry) => {
    const restored = {};
    for (const field of entry.fields) {
      if (!RECORD_FIELDS.includes(field)) {
        restored[field] = entry.base[field];
        continue;
      }
      const items = (groups.get(JSON.stringify([entry.projectId, field])) || [])
        .slice().sort((a, b) => a.index - b.index);
      if (items.some((item, index) => item.index !== index)) {
        throw new Error('複製したRecordの連番が一致しません。');
      }
      restored[field] = items.map((item) => item.record);
    }
    return restored;
  });
}

function waitRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB読込に失敗しました。'));
  });
}

function openMirrorDb(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open(MIRROR_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'projectId' });
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('比較用IndexedDBを開けませんでした。'));
    request.onblocked = () => reject(new Error('比較用IndexedDBが別の画面で使用中です。'));
  });
}

function writeMirror(db, mirror) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['projects', 'records'], 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('比較用IndexedDB保存に失敗しました。'));
    tx.onabort = () => reject(tx.error || new Error('比較用IndexedDB保存を中断しました。'));
    try {
      const projects = tx.objectStore('projects');
      const records = tx.objectStore('records');
      projects.clear();
      records.clear();
      for (const item of mirror.projects) projects.put(item);
      for (const item of mirror.records) records.put(item);
    } catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

async function readMirror(db) {
  const tx = db.transaction(['projects', 'records'], 'readonly');
  const projects = waitRequest(tx.objectStore('projects').getAll());
  const records = waitRequest(tx.objectStore('records').getAll());
  return { projects: await projects, records: await records };
}

/** 開いた端末のSnapshotを手動で複製・読戻し・比較。元データは変更しない。 */
export async function compareSnapshotMirror({
  storage = localStorage,
  idbFactory = indexedDB,
  clock = () => performance.now()
} = {}) {
  const raw = storage.getItem(SOURCE_KEY);
  const source = parseSource(raw);
  const mirror = buildSnapshotMirror(source);
  const startedAt = clock();
  const db = await openMirrorDb(idbFactory);
  try {
    await writeMirror(db, mirror);
    const readBack = await readMirror(db);
    const reconstructed = restoreSnapshotMirror(readBack.projects, readBack.records);
    // 比較中に編集された場合は、一致と報告しない。
    if (storage.getItem(SOURCE_KEY) !== raw) throw new Error('比較中に元Snapshotが更新されました。再実行してください。');
    const sourceJson = JSON.stringify(source);
    const restoredJson = JSON.stringify(reconstructed);
    return {
      equal: sourceJson === restoredJson,
      projectCount: source.length,
      recordCount: mirror.records.length,
      originalBytes: sourceJson.length * 2,
      elapsedMs: Math.round((clock() - startedAt) * 10) / 10
    };
  } finally {
    db.close();
  }
}
