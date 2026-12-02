/**
 * Undo/RedoでStore全体を復元した後、復元前後の差分だけをFirestoreへ反映する。
 * 履歴snapshot内の古いfieldEditedAtはそのまま戻さず、
 * Undo/Redo自体を新しい編集として変更項目だけ現在時刻でtouchする。
 */
import * as finishRecordStore from '../store/finish-record-store.js';
import * as materialRecordStore from '../store/material-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { sparseFinishEntry } from './finish-table-persistence.js';

const FINISH_META_FIELDS = new Set([
  'updatedAt','updatedDevice','fieldEditedAt','inputId','finishId'
]);
const MATERIAL_META_FIELDS = new Set([
  'updatedAt','updatedDevice','fieldEditedAt','color','photoCount',
  'materialId','materialNo','inputId','baseName','suffixLetter'
]);

function recordMap(records, idField) {
  return new Map((records || []).map((record) => [String(record?.[idField] || ''), record]));
}

function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a || []) === JSON.stringify(b || []);
  if (a && typeof a === 'object' || b && typeof b === 'object') return JSON.stringify(a || {}) === JSON.stringify(b || {});
  return String(a ?? '') === String(b ?? '');
}

function changedBusinessFields(previous, next, metaFields) {
  const keys = new Set([...Object.keys(previous || {}), ...Object.keys(next || {})]);
  return [...keys].filter((field) => !metaFields.has(field) && !sameValue(previous?.[field], next?.[field]));
}

function stampRestoredRecord(previousCurrent, restored, metaFields) {
  const fields = changedBusinessFields(previousCurrent, restored, metaFields);
  if (!fields.length) return { record: restored, fields };
  return {
    record: {
      ...restored,
      fieldEditedAt: touchFieldEditedAt(previousCurrent?.fieldEditedAt, fields),
      updatedAt: new Date().toISOString()
    },
    fields
  };
}

export async function persistUndoRedoSnapshotDiff(before, restored, source = 'finish-history-restore') {
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample) {
    return { ok:true, skipped:true, finishCount:0, materialCount:0, queuedCount:0 };
  }

  const beforeFinish = recordMap(before?.finish, 'finishId');
  const restoredFinish = recordMap(restored?.finish, 'finishId');
  const beforeMaterial = recordMap(before?.material, 'materialId');
  const restoredMaterial = recordMap(restored?.material, 'materialId');

  // 復元された業務値を、Undo/Redoそのものを行った現在時刻でstampする。
  restoredFinish.forEach((restoredRecord, id) => {
    const previous = beforeFinish.get(id);
    const { record, fields } = stampRestoredRecord(previous || null, restoredRecord, FINISH_META_FIELDS);
    if (!previous || fields.length) finishRecordStore.set(record);
  });
  restoredMaterial.forEach((restoredRecord, id) => {
    const previous = beforeMaterial.get(id);
    const { record, fields } = stampRestoredRecord(previous || null, restoredRecord, MATERIAL_META_FIELDS);
    if (!previous || fields.length) materialRecordStore.set(record);
  });

  const finalFinish = finishRecordStore.exportSnapshot();
  const finalMaterial = materialRecordStore.exportSnapshot();
  const finalFinishMap = recordMap(finalFinish, 'finishId');
  const finalMaterialMap = recordMap(finalMaterial, 'materialId');

  const finishEntries = [];
  finalFinish.forEach((record) => {
    const previous = beforeFinish.get(String(record.finishId || '')) || null;
    if (previous && !changedBusinessFields(previous, record, FINISH_META_FIELDS).length) return;
    const entry = sparseFinishEntry(project, record, finalFinish, previous, before?.finish || []);
    if (entry) finishEntries.push(entry);
  });
  beforeFinish.forEach((previous, id) => {
    if (finalFinishMap.has(id)) return;
    finishEntries.push({
      recordType: 'finish',
      recordId: previous.finishId,
      operation: 'delete',
      record: previous
    });
  });

  const materialEntries = [];
  finalMaterial.forEach((record) => {
    const previous = beforeMaterial.get(String(record.materialId || '')) || null;
    if (previous && !changedBusinessFields(previous, record, MATERIAL_META_FIELDS).length) return;
    materialEntries.push({
      recordType: 'material',
      recordId: record.materialId,
      operation: 'set',
      record
    });
  });
  beforeMaterial.forEach((previous, id) => {
    if (finalMaterialMap.has(id)) return;
    // materialは差分同期で削除を伝えられるよう物理deleteせずtombstoneを保存する。
    const tombstone = {
      ...previous,
      status: 'deleted',
      updatedAt: new Date().toISOString(),
      fieldEditedAt: touchFieldEditedAt(previous.fieldEditedAt, 'status')
    };
    materialEntries.push({
      recordType: 'material',
      recordId: previous.materialId,
      operation: 'set',
      record: tombstone
    });
  });

  try {
    const result = queueRelatedRecordsForProject(project, [...finishEntries, ...materialEntries], source);
    return {
      ok: true,
      finishCount: finishEntries.length,
      materialCount: materialEntries.length,
      queuedCount: result.queuedCount,
      skippedCount: result.skippedCount
    };
  } catch (error) {
    finishRecordStore.replaceAll(before?.finish || []);
    materialRecordStore.replaceAll(before?.material || []);
    throw error;
  }
}
