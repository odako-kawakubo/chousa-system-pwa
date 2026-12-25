/**
 * Material Listの単一Record保存と共通編集補助を担当する。
 * DOM操作や画面再描画は行わない。
 */
import * as materialRecordStore from '../store/material-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { getMaterialDisplayNo } from '../records/material-record.js';

const MATERIAL_META_FIELDS = new Set([
  'updatedAt', 'updatedDevice', 'fieldEditedAt', 'color', 'photoCount',
  'materialNo', 'inputId', 'baseName', 'suffixLetter', 'systemMemo'
]);
const pendingMaterialEdits = new Set();

export function hasPendingMaterialEdits(projectId) {
  const prefix = `${String(projectId || '')}|`;
  return Boolean(projectId) && [...pendingMaterialEdits].some(key => key.startsWith(prefix));
}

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

export async function setAndPersistMaterialRecord(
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
  const pendingKey = `${project?.projectId || ''}|${next.materialId}`;
  if (hasPendingMaterialEdits(project?.projectId)) {
    throw new Error('建材の保存処理が完了するまでお待ちください。');
  }
  pendingMaterialEdits.add(pendingKey);
  let pendingSync = null;
  try {
    if (!project?.isSample) {
      try {
        const result = await queueRelatedRecordsForProject(project, [{
          recordType: 'material',
          recordId: next.materialId,
          operation: 'set',
          record: next
        }], source, { deferSync: true });
        await result.completion;
        if (result?.queuedCount !== 1) throw new Error('未送信キューへの登録が確認できませんでした。');
        // 画面Storeへの反映後にだけネットワーク処理を始める。
        // 保存途中で案件が変わった場合はキューを残して復帰時に送る。
        pendingSync = result.startSync || null;
      } catch (error) {
        throw new Error('建材の変更を端末へ保存できませんでした。変更前の内容を保持しています。', { cause: error });
      }
    }
    if (getCurrentProject()?.projectId !== project?.projectId ||
      materialRecordStore.get(next.materialId) !== previous) {
      throw new Error('保存中に案件または建材の状態が変わりました。再読込してください。');
    }
    // 保存に失敗した場合はStoreに触れない。サンプル案件は従来どおり外部同期しない。
    materialRecordStore.set(next);
    // キューとStoreが揃ったので、同期処理のACK確認から案件Snapshotを保存できる。
    pendingMaterialEdits.delete(pendingKey);
    pendingSync?.();
    return next;
  } finally {
    pendingMaterialEdits.delete(pendingKey);
  }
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
 * 複数のmaterial Recordを一つの端末永続化操作として確定する。
 * 同期の完了は待たず、未送信キュー確定後にだけStoreへ公開する。
 * 呼び出し元でbefore/nextを組み立て、ここではRecord IDを変更しない。
 */
export async function commitMaterialRecordBatch(records, source = 'material-batch') {
  if (!records.length) return [];
  const project = getCurrentProject();
  if (!project?.isSample) {
    if (!project?.projectId) throw new Error('案件を開いてから建材を変更してください。');
    try {
      const result = await queueRelatedRecordsForProject(project, records.map(record => ({
        recordType: 'material',
        recordId: record.materialId,
        operation: 'set',
        record
      })), source);
      if (result?.queuedCount !== records.length) throw new Error('未送信キューの件数が一致しません。');
    } catch (error) {
      throw new Error('建材の一括変更を端末へ保存できませんでした。変更前の内容を保持しています。', { cause: error });
    }
  }
  materialRecordStore.batch(() => records.forEach(record => materialRecordStore.set(record)));
  return records;
}

/** 分析結果など非同期の一括編集では、キューの確定後だけStoreを更新する。 */
export async function commitMaterialRecordBatchDurably(records, source = 'material-batch') {
  if (!records.length) return [];
  const project = getCurrentProject();
  if (!project?.projectId) throw new Error('案件を開いてから建材を変更してください。');
  const key = `${project.projectId}|batch`;
  if (hasPendingMaterialEdits(project.projectId)) {
    throw new Error('建材の保存処理が完了するまでお待ちください。');
  }
  pendingMaterialEdits.add(key);
  let startSync = null;
  try {
    const before = records.map(record => materialRecordStore.get(record.materialId));
    if (before.some(record => !record)) throw new Error('建材の状態を確認できません。');
    if (!project.isSample) {
      try {
        const result = await queueRelatedRecordsForProject(project, records.map(record => ({
          recordType: 'material', recordId: record.materialId, operation: 'set', record
        })), source, { deferSync: true });
        await result.completion;
        if (result?.queuedCount !== records.length) throw new Error('未送信キューの件数が一致しません。');
        startSync = result.startSync || null;
      } catch (error) {
        throw new Error('建材の一括変更を端末へ保存できませんでした。変更前の内容を保持しています。', { cause: error });
      }
    }
    if (getCurrentProject()?.projectId !== project.projectId ||
      records.some((record, index) => materialRecordStore.get(record.materialId) !== before[index])) {
      throw new Error('保存中に案件または建材の状態が変わりました。再読込してください。');
    }
    materialRecordStore.batch(() => records.forEach(record => materialRecordStore.set(record)));
    pendingMaterialEdits.delete(key);
    startSync?.();
    return records;
  } finally {
    pendingMaterialEdits.delete(key);
  }
}

/** Store更新前に採取自動補完の編集時刻を確定する。 */
export async function commitPreparedMaterialRecordBatch(updates, source = 'material-autofill') {
  return await commitMaterialRecordBatch(updates.map(({ previous, next }) => {
    const fields = changedMaterialBusinessFields(previous, next);
    return {
      ...next,
      fieldEditedAt: touchFieldEditedAt(previous.fieldEditedAt, fields)
    };
  }), source);
}

/**
 * active建材のmaterialNoを現在の表示順に1..Nへ正規化する。
 * inputId/materialIdは変更しない。変更Recordだけ既存の単一Record保存経路へ送る。
 */
export async function normalizeActiveMaterialNumbers() {
  const ordered = materialRecordStore.getAll()
    .filter((record) => record.status === 'active')
    .slice()
    .sort((a, b) => {
      const aNo = Number(getMaterialDisplayNo(a)) || Number.MAX_SAFE_INTEGER;
      const bNo = Number(getMaterialDisplayNo(b)) || Number.MAX_SAFE_INTEGER;
      if (aNo !== bNo) return aNo - bNo;
      return String(a.materialId || '').localeCompare(String(b.materialId || ''), 'ja', { numeric: true });
    });

  const changed = ordered.flatMap((record, index) => {
    const nextNo = index + 1;
    if (Number(record.materialNo) === nextNo) return [];
    return [{
      ...record,
      materialNo: nextNo,
      fieldEditedAt: touchFieldEditedAt(record.fieldEditedAt, 'materialNo')
    }];
  });
  return await commitMaterialRecordBatch(changed, 'material-number-normalize');
}
