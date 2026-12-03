/**
 * Material Listの単一Record保存と共通編集補助を担当する。
 * DOM操作や画面再描画は行わない。
 */
import * as materialRecordStore from '../store/material-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { persistMaterialForProject, queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { getMaterialDisplayNo } from '../records/material-record.js';

const MATERIAL_META_FIELDS = new Set([
  'updatedAt', 'updatedDevice', 'fieldEditedAt', 'color', 'photoCount',
  'materialNo', 'inputId', 'baseName', 'suffixLetter', 'systemMemo'
]);

export function changedMaterialBusinessFields(previous, next) {
  const keys = new Set([
    ...Object.keys(previous || {}),
    ...Object.keys(next || {})
  ]);

  return [...keys].filter((field) => {
    if (MATERIAL_META_FIELDS.has(field)) return false;
    const a = previous?.[field];
    const b = next?.[field];
    if (Array.isArray(a) || Array.isArray(b)) {
      return JSON.stringify(a || []) !== JSON.stringify(b || []);
    }
    return String(a ?? '') !== String(b ?? '');
  });
}

export function setAndPersistMaterialRecord(
  previous,
  candidate,
  source = 'material-list-edit'
) {
  const fields = changedMaterialBusinessFields(previous, candidate);
  if (!fields.length) return previous;

  const next = {
    ...candidate,
    fieldEditedAt: touchFieldEditedAt(previous?.fieldEditedAt, fields)
  };

  // 編集を「保存済み」として画面へ反映する前に、未送信キューを端末へ確定する。
  // 通信が圏外でもキューへの永続保存が成功すれば編集を続行できる。
  const project = getCurrentProject();
  if (!project?.isSample) {
    try {
      const result = queueRelatedRecordsForProject(project, [{
        recordType: 'material',
        recordId: next.materialId,
        operation: 'set',
        record: next
      }], source);
      if (result?.queuedCount !== 1) throw new Error('未送信キューへの登録が確認できませんでした。');
    } catch (error) {
      throw new Error('建材の変更を端末へ保存できませんでした。変更前の内容を保持しています。', { cause: error });
    }
  }
  // 保存に失敗した場合はStoreに触れない。サンプル案件は従来どおり外部同期しない。
  materialRecordStore.set(next);
  return next;
}

export function appendMaterialSystemMemo(currentMemo, line) {
  const current = String(currentMemo || '').trim();
  const stamp = new Date().toLocaleString('ja-JP');
  const nextLine = `${stamp} ${line}`;
  return current ? `${current}\n${nextLine}` : nextLine;
}

export function todayMaterialIsoDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}


/**
 * active建材のmaterialNoを現在の表示順に1..Nへ正規化する。
 * inputId/materialIdは変更しない。変更Recordだけ既存の単一Record保存経路へ送る。
 */
export function normalizeActiveMaterialNumbers() {
  const ordered = materialRecordStore.getAll()
    .filter((record) => record.status === 'active')
    .slice()
    .sort((a, b) => {
      const aNo = Number(getMaterialDisplayNo(a)) || Number.MAX_SAFE_INTEGER;
      const bNo = Number(getMaterialDisplayNo(b)) || Number.MAX_SAFE_INTEGER;
      if (aNo !== bNo) return aNo - bNo;
      return String(a.materialId || '').localeCompare(String(b.materialId || ''), 'ja', { numeric: true });
    });

  const changed = [];
  materialRecordStore.batch(() => {
    ordered.forEach((record, index) => {
      const nextNo = index + 1;
      if (Number(record.materialNo) === nextNo) return;
      const next = {
        ...record,
        materialNo: nextNo,
        fieldEditedAt: touchFieldEditedAt(record.fieldEditedAt, 'materialNo')
      };
      materialRecordStore.set(next);
      changed.push(next);
    });
  });

  if (!changed.length) return [];
  const project = getCurrentProject();
  changed.forEach((record) => {
    void persistMaterialForProject(project, record, 'material-number-normalize');
  });
  return changed;
}
