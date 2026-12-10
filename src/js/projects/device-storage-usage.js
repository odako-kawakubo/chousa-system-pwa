/**
 * Read-only device storage diagnostics. No deletion, migration, or network access.
 * localStorage is estimated in UTF-16 bytes; IndexedDB records use Blob.size.
 * navigator.storage.estimate() is an origin-level estimate, not a breakdown.
 */
import { sparseFinishRecordsFromFull } from '../sync/finish-sparse-structure.js';

const PROJECTS_KEY = 'chousa-local-projects-v0161b';
const PHOTO_DB = 'chousa-system-pwa';

function utf16Bytes(value) { return 2 * String(value || '').length; }


const PHOTO_FIELD_GROUPS = Object.freeze({
  photoId: '識別・所属', photoType: '識別・所属', buildingId: '識別・所属',
  areaCode: '識別・所属', roomPosition: '識別・所属', partSlot: '識別・所属',
  roomNo: '識別・所属', part: '識別・所属', materialId: '識別・所属',
  samplingPlace: '識別・所属', samplingBranch: '識別・所属',
  sampleNo: '識別・所属', sampleBaseNo: '識別・所属', shootingType: '識別・所属',
  fileName: 'OneDrive参照', oneDrivePath: 'OneDrive参照',
  oneDriveDriveId: 'OneDrive参照', originalItemId: 'OneDrive参照',
  completedItemId: 'OneDrive参照', originalPath: 'OneDrive参照',
  completedPath: 'OneDrive参照',
  capturedAt: '撮影・編集履歴', capturedDevice: '撮影・編集履歴',
  lastEditedAt: '撮影・編集履歴', lastEditedDevice: '撮影・編集履歴',
  updatedAt: '撮影・編集履歴', fieldEditedAt: '撮影・編集履歴',
  boardDate: '看板情報', boardPosition: '看板情報', boardSize: '看板情報',
  isRepresentative: '状態・管理', deleted: '状態・管理',
  isEdited: '状態・管理', syncStatus: '状態・管理',
  localOriginalStatus: '状態・管理', localCompletedStatus: '状態・管理',
  systemMemo: '備考'
});

/**
 * Calculate UTF-16 bytes attributable to photoRecord JSON properties without
 * returning any field values. Includes object/array delimiters and commas so
 * the sum of group bytes equals JSON.stringify(records) exactly.
 * Empty-field bytes are observations, not a safe-to-delete recommendation.
 */
export function measurePhotoRecordFields(records = []) {
  const rows = Array.isArray(records) ? records : [];
  const byGroup = new Map();
  const byField = new Map();
  let emptyFieldBytes = 0;
  let emptyFieldCount = 0;
  let structuralBytes = utf16Bytes('[]');
  rows.forEach((record, recordIndex) => {
    if (recordIndex > 0) structuralBytes += utf16Bytes(',');
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      structuralBytes += utf16Bytes(JSON.stringify(record) ?? 'null');
      return;
    }
    structuralBytes += utf16Bytes('{}');
    let fieldIndex = 0;
    Object.entries(record).forEach(([key, value]) => {
      const encodedValue = JSON.stringify(value);
      if (encodedValue === undefined) return;
      const bytes = utf16Bytes(JSON.stringify(key) + ':' + encodedValue + (fieldIndex ? ',' : ''));
      fieldIndex += 1;
      const groupName = PHOTO_FIELD_GROUPS[key] || 'その他の項目';
      byGroup.set(groupName, (byGroup.get(groupName) || 0) + bytes);
      // Unknown legacy fields are grouped rather than exposing arbitrary keys.
      const fieldName = PHOTO_FIELD_GROUPS[key] ? key : 'その他の項目';
      byField.set(fieldName, (byField.get(fieldName) || 0) + bytes);
      if (value === '' || value === null || (typeof value === 'object' && value && !Object.keys(value).length)) {
        emptyFieldBytes += bytes;
        emptyFieldCount += 1;
      }
    });
  });
  const categories = [...byGroup].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes);
  const fields = [...byField].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes);
  return {
    recordCount: rows.length,
    bytes: utf16Bytes(JSON.stringify(rows)),
    categories,
    fields,
    structuralBytes,
    emptyFieldBytes,
    emptyFieldCount
  };
}

export function measureLocalStorage() {
  const entries = [];
  let totalBytes = 0;
  const projectRows = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key == null) continue;
    const raw = localStorage.getItem(key) || '';
    const bytes = utf16Bytes(key) + utf16Bytes(raw);
    totalBytes += bytes;
    entries.push({ key, bytes });
    if (key === PROJECTS_KEY) {
      try {
        const saved = JSON.parse(raw);
        if (Array.isArray(saved)) {
          saved.forEach((item) => {
            if (!item?.project?.projectId) return;
            const parts = {
              project: utf16Bytes(JSON.stringify(item.project ?? null)),
              finish: utf16Bytes(JSON.stringify(item.finishRecords ?? [])),
              material: utf16Bytes(JSON.stringify(item.materialRecords ?? [])),
              photo: utf16Bytes(JSON.stringify(item.photoRecords ?? [])),
              sync: utf16Bytes(JSON.stringify(item.syncMeta ?? {}))
            };
            const bytes = utf16Bytes(JSON.stringify(item));
            const finishRecords = Array.isArray(item.finishRecords) ? item.finishRecords : [];
            let sparse = null;
            try {
              const kept = sparseFinishRecordsFromFull(finishRecords);
              const sparseBytes = utf16Bytes(JSON.stringify(kept));
              sparse = {
                recordCount: kept.length,
                bytes: sparseBytes,
                potentialSavings: Math.max(0, parts.finish - sparseBytes)
              };
            } catch {
              // Unknown historical data: do not claim safe savings.
            }
            projectRows.push({
              projectId: String(item.project.projectId),
              bytes,
              finishCount: finishRecords.length,
              materialCount: item.materialRecords?.length || 0,
              photoCount: item.photoRecords?.length || 0,
              parts: { ...parts, other: Math.max(0, bytes - Object.values(parts).reduce((sum, n) => sum + n, 0)) },
              sparse,
              photoDetail: measurePhotoRecordFields(item.photoRecords)
            });
          });
        }
      } catch {
        // An unreadable snapshot must be reported by its raw byte count.
      }
    }
  }
  entries.sort((a, b) => b.bytes - a.bytes);
  projectRows.sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, entries, projects: projectRows };
}

export function measurePhotoBlobStorage() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve({ available: false, reason: 'IndexedDB unavailable', blobBytes: null, count: 0 });
      return;
    }
    // databases() avoids creating an empty DB when no photos have been stored.
    const discover = typeof indexedDB.databases === 'function'
      ? indexedDB.databases()
      : Promise.resolve([{ name: PHOTO_DB }]);
    discover.then((dbs) => {
      if (!dbs.some((db) => db.name === PHOTO_DB)) {
        resolve({ available: true, blobBytes: 0, count: 0, projects: [] });
        return;
      }
      const request = indexedDB.open(PHOTO_DB);
      request.onerror = () => resolve({ available: false, reason: 'IndexedDB open failed', blobBytes: null, count: 0 });
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('photoBlobs')) {
          db.close();
          resolve({ available: true, blobBytes: 0, count: 0, projects: [] });
          return;
        }
        const perProject = new Map();
        let blobBytes = 0, count = 0;
        const tx = db.transaction('photoBlobs', 'readonly');
        const cursor = tx.objectStore('photoBlobs').openCursor();
        cursor.onsuccess = () => {
          const current = cursor.result;
          if (!current) return;
          const entry = current.value || {};
          const bytes = Number(entry.blob?.size ?? entry.size ?? 0) || 0;
          const id = String(entry.projectId || '(unassigned)');
          blobBytes += bytes;
          count += 1;
          const project = perProject.get(id) || { projectId: id, bytes: 0, count: 0 };
          project.bytes += bytes;
          project.count += 1;
          perProject.set(id, project);
          current.continue();
        };
        tx.oncomplete = () => {
          db.close();
          resolve({
            available: true, blobBytes, count,
            projects: [...perProject.values()].sort((a, b) => b.bytes - a.bytes)
          });
        };
        tx.onabort = tx.onerror = () => {
          db.close();
          resolve({ available: false, reason: 'IndexedDB read failed', blobBytes: null, count: 0 });
        };
      };
    }).catch(() => resolve({ available: false, reason: 'IndexedDB discovery failed', blobBytes: null, count: 0 }));
  });
}

export async function measureDeviceStorage() {
  let local;
  try { local = measureLocalStorage(); }
  catch (error) { local = { totalBytes: null, entries: [], projects: [], error: String(error?.message || error) }; }
  const photos = await measurePhotoBlobStorage();
  let browser = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();
      browser = { usage: estimate.usage ?? null, quota: estimate.quota ?? null };
    }
  } catch {
    // The per-category measurements remain useful.
  }
  return { local, photos, browser };
}
