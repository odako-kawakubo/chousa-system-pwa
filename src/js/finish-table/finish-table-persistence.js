/**
 * 仕上表の疎保存と構造変更保存。
 */
import { computeCellPosition } from '../records/finish-record.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import { INITIAL_ROW_COUNT } from './finish-table-constants.js';
import { getCurrentProject } from '../projects/project-store.js';
import { deleteFinishForProject, persistFinishForProject, hasKnownFinishRecord, queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { shouldKeepSparseFinishRecord, createFinishSparseContext, getRequiredStructureRecordIds, defaultRoomFieldsForRecord } from '../sync/finish-sparse-structure.js';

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
  previousAllRecords = null,
  contexts = null
) {
  if (!project?.projectId || project.isSample || !record?.finishId) return null;

  if (shouldKeepSparseFinishRecord(record, allRecords, contexts?.after)) {
    return { recordType: 'finish', recordId: record.finishId, operation: 'set', record };
  }

  const previousWasPersistable = Boolean(
    previousRecord?.finishId === record.finishId
    && shouldKeepSparseFinishRecord(previousRecord, previousAllRecords || allRecords, contexts?.before)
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

/**
 * 階・部屋・行を追加するときは、構造の疎Recordをローカル未送信キューへ
 * 原子的に確定してからStoreに反映する。失敗時に画面とUndo履歴を変更しない。
 */
export async function commitAddedFinishStructure(records = [], source = 'finish-structure-add') {
  if (!records.length) return { queuedCount: 0, skippedCount: 0 };
  const project = getCurrentProject();
  if (!project?.projectId) throw new Error('案件を開いてから仕上表を追加してください。');

  const before = finishRecordStore.exportSnapshot();
  const existing = new Set(before.map((record) => record.finishId));
  const added = new Set();
  for (const record of records) {
    if (!record?.finishId || existing.has(record.finishId) || added.has(record.finishId)) {
      throw new Error('仕上表の追加先IDが既存データと重複しています。追加を中止しました。');
    }
    added.add(record.finishId);
  }

  let result = { queuedCount: 0, skippedCount: 0 };
  if (!project.isSample) {
    const after = [...before, ...records];
    const required = getRequiredStructureRecordIds(after);
    const carrierPosition = computeCellPosition(PART_COUNT, INITIAL_ROW_COUNT);
    const entries = records.filter((record) => {
      if (required.has(record.finishId)) return true;
      if (Number(record.position) !== carrierPosition) return false;
      const defaults = defaultRoomFieldsForRecord(record);
      return ['roomNo','roomName','roomNote'].some(
        (field) => String(record[field] ?? '') !== String(defaults[field] ?? '')
      );
    }).map((record) => ({
      recordType: 'finish', recordId: record.finishId, operation: 'set', record
    }));
    if (!entries.length) throw new Error('追加した仕上表の構造保存情報を確定できません。');
    result = await queueRelatedRecordsForProject(project, entries, source);
  }
  finishRecordStore.batch(() => records.forEach((record) => finishRecordStore.set(record)));
  return result;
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

  // 構造変更では差分1件ずつ全Snapshotを索引化せず、変更前後を各1回だけ索引化する。
  const contexts = changed.length ? {
    before: createFinishSparseContext(beforeRecords),
    after: createFinishSparseContext(afterRecords)
  } : null;
  const entries = changed
    .map((record) => sparseFinishEntry(
      project,
      record,
      afterRecords,
      beforeMap.get(record.finishId) || null,
      beforeRecords,
      contexts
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

export async function persistFinishStructureChange(beforeRecords, afterRecords) {
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample) return { queuedCount: 0, skippedCount: 0 };
  const entries = finishStructureEntries(project, beforeRecords, afterRecords);
  try {
    return await queueRelatedRecordsForProject(project, entries, 'finish-structure-change');
  } catch (error) {
    finishRecordStore.replaceAll(beforeRecords);
    throw error;
  }
}
