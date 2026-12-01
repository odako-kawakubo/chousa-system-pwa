/**
 * 仕上表の疎保存と構造変更保存。
 */
import { computeCellPosition, partIndexFromPosition } from '../records/finish-record.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import { INITIAL_ROW_COUNT } from './finish-table-constants.js';
import { getCurrentProject } from '../projects/project-store.js';
import { deleteFinishForProject, persistFinishForProject, hasKnownFinishRecord, queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { shouldKeepSparseFinishRecord } from '../sync/finish-sparse-structure.js';

const PART_COUNT = 6;

export function roomCarrierRecord(roomRecords = []) {
  const standardCarrierPosition = computeCellPosition(PART_COUNT, INITIAL_ROW_COUNT);
  return roomRecords.find((record) => Number(record.position) === standardCarrierPosition) || null;
}

/**
 * 疎finish Recordの最終状態から、永続化すべき操作だけを返す。
 * 通常の1件保存と複数Record一括保存で同じ判定を使う。
 */
export function sparseFinishEntry(
  project,
  record,
  allRecords = finishRecordStore.getAll(),
  previousRecord = null,
  previousAllRecords = null
) {
  if (!project?.projectId || project.isSample || !record?.finishId) return null;

  if (shouldKeepSparseFinishRecord(record, allRecords)) {
    return { recordType: 'finish', recordId: record.finishId, operation: 'set', record };
  }

  const previousWasPersistable = Boolean(
    previousRecord?.finishId === record.finishId
    && shouldKeepSparseFinishRecord(previousRecord, previousAllRecords || allRecords)
  );

  // M-01: 「非初期 → 初期」はknown集合の状態に依存せずdeleteする。
  // オフラインsetがまだknownへ入っていない場合でも、同一recordの未送信setをdeleteへ置き換えられる。
  if (previousWasPersistable || hasKnownFinishRecord(project.projectId, record.finishId)) {
    return { recordType: 'finish', recordId: record.finishId, operation: 'delete', record };
  }

  return null;
}

export function persistSparseFinishRecord(
  project,
  record,
  allRecords = finishRecordStore.getAll(),
  previousRecord = null,
  previousAllRecords = null
) {
  const entry = sparseFinishEntry(project, record, allRecords, previousRecord, previousAllRecords);
  if (!entry) return Promise.resolve({ ok: true, skipped: true });
  return entry.operation === 'delete'
    ? deleteFinishForProject(project, record, 'finish-sparse-reset')
    : persistFinishForProject(project, record, 'finish-sparse-cell');
}

export function persistAddedStructureMarker(records = []) {
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample || !records.length) return;
  const marker = roomCarrierRecord(records);
  if (marker) persistFinishForProject(project, marker, 'finish-structure-marker');
}

const STRUCTURE_COMPARE_FIELDS = Object.freeze([
  'finishId','areaCode','roomPosition','floor','roomNo','roomName','roomNote',
  'position','part','materialId','materialName'
]);

function sameStructureRecord(a, b) {
  if (!a || !b) return false;
  return STRUCTURE_COMPARE_FIELDS.every((field) => String(a[field] ?? '') === String(b[field] ?? ''));
}

export function finishStructureEntries(project, beforeRecords, afterRecords) {
  if (!project?.projectId || project.isSample) return [];
  const beforeMap = new Map(beforeRecords.map((record) => [record.finishId, record]));
  const afterMap = new Map(afterRecords.map((record) => [record.finishId, record]));
  const removed = beforeRecords.filter((record) => !afterMap.has(record.finishId));
  const changed = afterRecords.filter((record) => {
    const previous = beforeMap.get(record.finishId);
    return !previous || !sameStructureRecord(previous, record);
  });

  const entries = changed
    .map((record) => sparseFinishEntry(
      project,
      record,
      afterRecords,
      beforeMap.get(record.finishId) || null,
      beforeRecords
    ))
    .filter(Boolean);

  // beforeに存在しafterから消えたこと自体を削除根拠にする。
  // Firestore未到達のrecordへのdeleteは無害で、未送信setがあれば同一キーのdeleteへ置き換わる。
  removed.forEach((record) => {
    entries.push({
      recordType: 'finish',
      recordId: record.finishId,
      operation: 'delete',
      record
    });
  });
  return entries;
}

export function persistFinishStructureChange(beforeRecords, afterRecords) {
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample) return { queuedCount: 0, skippedCount: 0 };
  const entries = finishStructureEntries(project, beforeRecords, afterRecords);
  try {
    return queueRelatedRecordsForProject(project, entries, 'finish-structure-change');
  } catch (error) {
    finishRecordStore.replaceAll(beforeRecords);
    throw error;
  }
}
