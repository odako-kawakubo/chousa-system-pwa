/**
 * 仕上表セルの確定・建材適用・新規建材登録を担当する。
 */
import {
  computeFinishId,
  computeCellPosition
} from '../records/finish-record.js';
import {
  createMaterialRecord,
  normalizeMaterialName,
  splitBaseNameAndSuffix,
  nextMaterialSuffix,
  nextMaterialId
} from '../records/material-record.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import { roomIdFor } from '../records/room-id.js';
import * as materialRecordStore from '../store/material-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { applySingleRecordSamplingAutofill } from '../materials/material-sampling-autofill.js';
import { sparseFinishEntry } from './finish-table-persistence.js';
import { refreshMaterialUsageDerivedFields, deriveMaterialUsageChanges, getMaterialUsageRoomOptions } from './material-usage-derived.js';

const PERSISTED_FINISH_EDIT_FIELDS = new Set(['roomNo', 'roomName', 'roomNote', 'part', 'materialId', 'materialName']);

function normalizeCandidateMaterialInput(rawValue) {
  const normalized = normalizeMaterialName(rawValue);
  return normalized.replace(/^【\d+】\s*/, '');
}

export function getMaterialPartOptions(materialRecord) {
  return [...new Set(
    String(materialRecord?.part || '')
      .split(/[、,，]/)
      .map((value) => value.trim())
      .filter(Boolean)
  )];
}

function partPatchForExistingMaterial(currentCell, partIndex, materialRecord) {
  if (partIndex < 5) return {};
  const parts = getMaterialPartOptions(materialRecord);
  if (parts.length === 1) return { part: parts[0] };
  if (parts.length > 1) {
    const currentPart = String(currentCell?.part || '').trim();
    return parts.includes(currentPart) ? {} : { part: '' };
  }
  return {};
}

function findRepresentativeByRoomKey(roomKey) {
  if (!roomKey) return null;
  return finishRecordStore.getAll().find((record) => roomIdFor(record.areaCode, record.roomPosition, record.buildingId) === roomKey && record.status === 'active') || null;
}

function cellFinishId(anchor, partIndex, row) {
  return computeFinishId(anchor.areaCode, anchor.roomPosition, computeCellPosition(partIndex, row), anchor.buildingId);
}

async function writeCellPatch(anchor, partIndex, row, patch, options = {}) {
  const finishId = cellFinishId(anchor, partIndex, row);
  const existing = finishRecordStore.get(finishId);
  if (!existing) throw new Error(`仕上表レコードが存在しません: ${finishId}`);

  const changedFields = Object.keys(patch).filter((field) => String(existing[field] ?? '') !== String(patch[field] ?? ''));
  if (!changedFields.length) return existing;
  const syncFields = changedFields.filter((field) => PERSISTED_FINISH_EDIT_FIELDS.has(field));

  const next = {
    ...existing,
    ...patch,
    fieldEditedAt: syncFields.length
      ? touchFieldEditedAt(existing.fieldEditedAt, syncFields)
      : { ...(existing.fieldEditedAt || {}) }
  };
  // 使用箇所は変更前後の両建材に影響する。部屋ラベル更新は安全のため全件を対象とする。
  const affectedMaterialIds = changedFields.some(field => field === 'roomNo' || field === 'roomName')
    ? null
    : new Set([existing.materialId, next.materialId].filter(Boolean));
  // 登録処理の一括確定では呼び出し元が全Recordを保存・ロールバックする。
  if (options.persistFinish === false && options.persistMaterialDerived === false) {
    finishRecordStore.set(next);
    await refreshMaterialUsageDerivedFields('finish-cell-patch', {
      persist: false, materialIds: affectedMaterialIds
    });
    return next;
  }

  const beforeFinish = finishRecordStore.getAll();
  const afterFinish = beforeFinish.map(record => record.finishId === finishId ? next : record);
  const project = getCurrentProject();
  const finishEntry = syncFields.length && options.persistFinish !== false
    ? sparseFinishEntry(project, next, afterFinish, existing, beforeFinish)
    : null;
  const derived = deriveMaterialUsageChanges(
    afterFinish, materialRecordStore.getAll(),
    { touch: options.persistMaterialDerived !== false, materialIds: affectedMaterialIds }
  );
  const entries = [
    ...(finishEntry ? [finishEntry] : []),
    ...(options.persistMaterialDerived === false ? [] : derived.map(record => ({
      recordType: 'material', recordId: record.materialId, operation: 'set', record
    })))
  ];
  if (entries.length && !project?.isSample) {
    if (!project?.projectId) throw new Error('案件がありません。');
    const result = await queueRelatedRecordsForProject(project, entries, 'finish-cell-related');
    if (result.queuedCount !== entries.length) throw new Error('仕上表の関連保存に失敗しました。');
  }
  finishRecordStore.set(next);
  if (derived.length) {
    materialRecordStore.batch(() => derived.forEach(record => materialRecordStore.set(record)));
  }
  return next;
}

export async function commitCellId(roomKey, partIndex, row, rawInputId) {
  const anchor = findRepresentativeByRoomKey(roomKey);
  if (!anchor) return null;
  const inputId = String(rawInputId ?? '').trim();
  const currentCell = finishRecordStore.get(cellFinishId(anchor, partIndex, row));

  if (!inputId) {
    await writeCellPatch(anchor, partIndex, row, {
      inputId: '',
      materialId: '',
      materialName: '',
      ...(partIndex >= 5 ? { part: '' } : {})
    });
    return null;
  }

  const material = materialRecordStore.findByInputId(inputId);
  if (!material) {
    await writeCellPatch(anchor, partIndex, row, { inputId, materialId: '', materialName: '' });
    return null;
  }

  await writeCellPatch(anchor, partIndex, row, {
    inputId: String(material.inputId),
    materialId: material.materialId,
    materialName: '',
    ...partPatchForExistingMaterial(currentCell, partIndex, material)
  });
  return material;
}

export async function commitCellName(roomKey, partIndex, row, rawName) {
  const anchor = findRepresentativeByRoomKey(roomKey);
  if (!anchor) return null;
  const name = normalizeCandidateMaterialInput(rawName);
  if (!name) {
    await writeCellPatch(anchor, partIndex, row, { inputId: '', materialId: '', materialName: '' });
    return null;
  }

  const material = materialRecordStore.findByName(name);
  if (material) {
    const currentCell = finishRecordStore.get(cellFinishId(anchor, partIndex, row));
    await writeCellPatch(anchor, partIndex, row, {
      inputId: String(material.inputId),
      materialId: material.materialId,
      materialName: '',
      ...partPatchForExistingMaterial(currentCell, partIndex, material)
    });
    return material;
  }

  await writeCellPatch(anchor, partIndex, row, { inputId: '', materialId: '', materialName: name });
  return null;
}

export async function commitCellActualPart(roomKey, partIndex, row, rawValue) {
  const anchor = findRepresentativeByRoomKey(roomKey);
  if (!anchor) return;
  await writeCellPatch(anchor, partIndex, row, { part: String(rawValue ?? '') });
}

export function isCellPendingRegistration(roomKey, partIndex, row) {
  const anchor = findRepresentativeByRoomKey(roomKey);
  if (!anchor) return false;
  const record = finishRecordStore.get(cellFinishId(anchor, partIndex, row));
  return Boolean(record?.materialName) && !record.materialId;
}

export async function applyMaterialToCell(roomKey, partIndex, row, materialRecord) {
  const anchor = findRepresentativeByRoomKey(roomKey);
  if (!anchor || !materialRecord) return;
  const currentCell = finishRecordStore.get(cellFinishId(anchor, partIndex, row));
  await writeCellPatch(anchor, partIndex, row, {
    inputId: String(materialRecord.inputId),
    materialId: materialRecord.materialId,
    materialName: '',
    ...partPatchForExistingMaterial(currentCell, partIndex, materialRecord)
  });
}

function nextInputIdForMaterials() {
  const ids = materialRecordStore.getAll().map((m) => Number(m.inputId) || 0);
  return ids.length ? Math.max(...ids) + 1 : 1;
}

function nextMaterialNoForMaterials() {
  const used = new Set(
    materialRecordStore.getAll()
      .filter((record) => record.status === 'active')
      .map((record) => Number(record.materialNo))
      .filter((value) => Number.isInteger(value) && value > 0)
  );
  let next = 1;
  while (used.has(next)) next += 1;
  return next;
}

export async function registerMaterialForCell(roomKey, partIndex, row, rawName, runRecordTransaction) {
  const anchor = findRepresentativeByRoomKey(roomKey);
  const normalized = normalizeCandidateMaterialInput(rawName);
  if (!anchor || !normalized) return null;

  const project = getCurrentProject();
  const beforeFinishRecords = finishRecordStore.exportSnapshot();
  const beforeMaterialRecords = materialRecordStore.exportSnapshot();
  const beforeFinishMap = new Map(beforeFinishRecords.map((record) => [String(record.finishId || ''), record]));
  const beforeMaterialMap = new Map(beforeMaterialRecords.map((record) => [String(record.materialId || ''), record]));

  let material = materialRecordStore.findByName(normalized);

  try {
    await runRecordTransaction(async () => {
      if (!material) {
        const parsed = splitBaseNameAndSuffix(normalized);
        const suffix = parsed.suffixLetter || nextMaterialSuffix(parsed.baseName, materialRecordStore.getAll());
        const finalName = parsed.suffixLetter ? normalized : `${parsed.baseName}${suffix}`;

        material = materialRecordStore.findByName(finalName);
        if (!material) {
          const inputId = nextInputIdForMaterials();
          const materialNo = nextMaterialNoForMaterials();
          material = createMaterialRecord({
            materialId: nextMaterialId(materialRecordStore.getAll().map((m) => m.materialId)),
            inputId,
            materialNo,
            name: finalName,
            baseName: parsed.baseName,
            suffixLetter: suffix
          });
          material = {
            ...material,
            fieldEditedAt: touchFieldEditedAt(material.fieldEditedAt, ['name', 'analysisRequired', 'sampleCount'])
          };
          materialRecordStore.set(material);
        }
      }

      const currentCell = finishRecordStore.get(cellFinishId(anchor, partIndex, row));
      const finishPatch = {
        inputId: String(material.inputId),
        materialId: material.materialId,
        materialName: ''
      };
      if (partIndex >= 5 && !String(currentCell?.part || '').trim()) finishPatch.part = 'その他';

      // 関連Recordが完成するまで個別保存を開始しない。
      await writeCellPatch(anchor, partIndex, row, finishPatch, {
        persistMaterialDerived: false,
        persistFinish: false
      });

      const derivedMaterial = materialRecordStore.get(material.materialId) || material;
      const finalMaterial = { ...derivedMaterial };
      const autofillFields = applySingleRecordSamplingAutofill(
        finalMaterial,
        getMaterialUsageRoomOptions(finalMaterial.inputId)
      );
      if (autofillFields.length) {
        finalMaterial.fieldEditedAt = touchFieldEditedAt(derivedMaterial.fieldEditedAt, autofillFields);
        materialRecordStore.set(finalMaterial);
      }
      material = materialRecordStore.get(material.materialId) || finalMaterial;
    });

    const afterFinishRecords = finishRecordStore.exportSnapshot();
    const finalCell = finishRecordStore.get(cellFinishId(anchor, partIndex, row));
    const previousCell = beforeFinishMap.get(String(finalCell?.finishId || '')) || null;
    const finishEntry = finalCell
      ? sparseFinishEntry(project, finalCell, afterFinishRecords, previousCell, beforeFinishRecords)
      : null;

    const materialEntries = materialRecordStore.exportSnapshot()
      .filter((record) => {
        const previous = beforeMaterialMap.get(String(record.materialId || ''));
        return !previous || JSON.stringify(previous) !== JSON.stringify(record);
      })
      .map((record) => ({
        recordType: 'material',
        recordId: record.materialId,
        operation: 'set',
        record
      }));

    await queueRelatedRecordsForProject(
      project,
      [...materialEntries, ...(finishEntry ? [finishEntry] : [])],
      'material-register-final'
    );
  } catch (error) {
    runRecordTransaction(() => {
      finishRecordStore.replaceAll(beforeFinishRecords);
      materialRecordStore.replaceAll(beforeMaterialRecords);
    });
    throw error;
  }

  return material;
}
