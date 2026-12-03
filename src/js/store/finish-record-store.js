/**
 * src/js/store/finish-record-store.js
 *
 * Map<finishId, finishRecord> を保持するローカル正本。
 * 1入力枠=1レコードのため、空欄レコードも通常レコードとして保持する。
 */

import { createRecordStoreNotifier } from './record-store-notifier.js';

let records = new Map();
const { notify, subscribe, batch } = createRecordStoreNotifier();
export { subscribe, batch };

export function getAll() { return Array.from(records.values()); }
export function get(finishId) { return records.get(finishId); }

export function set(record) {
  records.set(record.finishId, record);
  notify();
}

export function remove(finishId) {
  if (!records.has(finishId)) return;
  records.delete(finishId);
  notify();
}

export function exportSnapshot() {
  return Array.from(records.values()).map((record) => ({ ...record }));
}

export function replaceAll(snapshotRecords, options = {}) {
  records = new Map(snapshotRecords.map((record) => [record.finishId, { ...record }]));
  if (options.notify !== false) notify();
}




export function clearAll() { records = new Map(); }
