/**
 * 写真Recordの登録・削除・代表変更・編集開始を担当する。
 * DOMイベントや画面全体の描画状態は持たない。
 */
import * as photoRecordStore from '../store/photo-record-store.js';
import { createPhotoRecord, PHOTO_TYPES } from '../records/photo-record.js';
import { saveCapturedPhoto, saveCameraPhotoRecords } from './photo-local-store.js';
import { setLocalPhotoPreview, removePhotoPreview } from './photo-preview-manager.js';
import { openPhotoBoardEditorSequence } from './photo-board-editor.js';
import { getDeviceCode } from '../device-code.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { persistPhotoForProject, queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';

const PHOTO_COMMON_CREATE_EDIT_FIELDS = Object.freeze([
  'photoType', 'fileName', 'isRepresentative', 'capturedDevice', 'capturedAt',
  'isEdited', 'lastEditedDevice', 'lastEditedAt', 'deleted', 'systemMemo',
  'boardPosition', 'boardSize', 'originalPath', 'completedPath'
]);

function photoCreateEditFields(record) {
  return record?.photoType === PHOTO_TYPES.VISUAL
    ? [...PHOTO_COMMON_CREATE_EDIT_FIELDS, 'buildingId', 'areaCode', 'roomPosition', 'partSlot', 'roomNo', 'part']
    : [...PHOTO_COMMON_CREATE_EDIT_FIELDS, 'materialId', 'samplingPlace', 'samplingBranch', 'sampleNo', 'part', 'shootingType'];
}

function photoWithEditedFields(record, fields = null, confirmedAt = Date.now()) {
  return createPhotoRecord({
    ...record,
    fieldEditedAt: touchFieldEditedAt(record?.fieldEditedAt, fields || photoCreateEditFields(record), confirmedAt)
  });
}

let lastImportPhotoTimestamp = 0;

/**
 * 外部取込のphotoIdは従来のI-接頭辞を維持する。
 * 連続選択でも同一ミリ秒・時計の巻き戻りでIDが重複しないようにする。
 */
function nextPhotoId() {
  lastImportPhotoTimestamp = Math.max(Date.now(), lastImportPhotoTimestamp + 1);
  return `I-${getDeviceCode()}-${lastImportPhotoTimestamp}`;
}

/**
 * ローカル保存確定後のFirestoreメタデータ同期。
 * 撮影・ファイル取込のどちらも通信を待たず、失敗時は既存の未送信キューに委ねる。
 */
function queuePhotoMetadataPersistence(project, record, reason) {
  void persistPhotoForProject(project, record, reason)
    .then((result) => {
      syncDiagnosticLog(result?.ok ? 'PHOTO_FIRESTORE_SAVE_OK' : result?.queued ? 'PHOTO_FIRESTORE_SAVE_QUEUED' : 'PHOTO_FIRESTORE_SAVE_ERROR', {
        photoId: record.photoId,
        queued: Boolean(result?.queued),
        reason: result?.reason || ''
      });
    })
    .catch((error) => {
      console.warn('Photo Firestore persistence failed after local save:', error);
      syncDiagnosticLog('PHOTO_FIRESTORE_SAVE_ERROR', {
        photoId: record.photoId,
        message: error?.message || String(error)
      });
    });
}

export async function importPickedPhotoFiles(context, fileList) {
  const files = [...(fileList || [])].filter((file) => file instanceof Blob);
  if (!context || !files.length) return [];

  const project = getCurrentProject();
  if (!project?.projectId || (context.projectId && context.projectId !== project.projectId)) {
    throw new Error('写真取込開始時の案件が切り替わりました。もう一度選択してください。');
  }
  const projectId = project.projectId;
  const storedRecords = [];
  for (const file of files) {
    const photoId = nextPhotoId();
    const capturedAt = new Date().toISOString();
    const common = {
      photoId,
      fileName: String(file.name || `${photoId}.jpg`),
      capturedDevice: getDeviceCode(),
      capturedAt,
      syncStatus: 'pending',
      localOriginalStatus: 'saved',
      localCompletedStatus: 'saved'
    };

    const record = photoWithEditedFields(createPhotoRecord(context.photoType === PHOTO_TYPES.VISUAL
      ? {
          ...common,
          photoType: PHOTO_TYPES.VISUAL,
          areaCode: context.areaCode,
          buildingId: context.buildingId,
          roomPosition: context.roomPosition,
          partSlot: Number(context.partSlot || 0),
          roomNo: context.roomNo,
          part: String(context.part || '')
        }
      : {
          ...common,
          photoType: PHOTO_TYPES.SAMPLING,
          materialId: context.materialId,
          samplingPlace: '',
          samplingBranch: 0,
          sampleNo: '',
          sampleBaseNo: '',
          part: '',
          shootingType: ''
        }));

    // IndexedDB内のBlob+Recordは単一トランザクションで保存される。
    // 複数ファイル処理中に案件が変わっても、最初の案件への所属を固定する。
    await saveCapturedPhoto({ record, originalBlob: file, completedBlob: file, projectId });

    const currentStillMatches = String(getCurrentProject()?.projectId || '') === projectId;
    const stored = currentStillMatches ? photoRecordStore.set(record) : record;
    if (currentStillMatches) setLocalPhotoPreview(photoId, file);
    storedRecords.push(stored);
    // 別案件のStoreには追加しない。旧案件のRecord同期は確定後に行う。
    queuePhotoMetadataPersistence(project, stored, 'photo-import-save');
  }

  return storedRecords;
}

export async function registerCapturedPhoto({ record, originalBlob, completedBlob, project: captureProject = null }, {
  refreshBlock = null,
  renderAfter = true
} = {}) {
  if (!record?.photoId) throw new Error('photoIdがありません。');
  const project = captureProject || getCurrentProject();
  if (!project?.projectId) throw new Error('撮影開始時の案件を特定できません。');
  const projectId = project.projectId;

  // 撮影成立の境界はローカル正本（IndexedDB）への保存完了まで。
  // Firestore / OneDrive の通信状態で次の撮影を止めない。
  await saveCapturedPhoto({ record, originalBlob, completedBlob, projectId });

  const currentStillMatches = String(getCurrentProject()?.projectId || '') === projectId;
  const stored = currentStillMatches ? photoRecordStore.set(record) : record;
  if (currentStillMatches) setLocalPhotoPreview(stored.photoId, completedBlob);
  let blockRefreshed = null;
  if (currentStillMatches && renderAfter && typeof refreshBlock === 'function') {
    blockRefreshed = refreshBlock(stored);
  }

  syncDiagnosticLog('PHOTO_LOCAL_BLOCK_REFRESH', {
    photoId: stored.photoId,
    photoType: stored.photoType,
    renderAfter,
    refreshed: blockRefreshed
  });

  // Firestoreメタデータ保存は未送信キュー付きの後追い処理。
  // 失敗・遅延してもローカル保存済み写真の撮影完了を巻き戻さない。
  queuePhotoMetadataPersistence(project, stored, 'photo-camera-save');

  return stored;
}

export async function startPhotoEditSequence(photoIds) {
  const ids = [...(photoIds || [])].filter((photoId) => {
    const record = photoRecordStore.get(photoId);
    return record && !record.deleted;
  });
  if (!ids.length) return false;

  await openPhotoBoardEditorSequence(ids);
  return true;
}

export async function deletePhotos(photoIds) {
  const project = getCurrentProject();
  const ids = [...(photoIds || [])].filter((photoId) => {
    const record = photoRecordStore.get(photoId);
    return record && !record.deleted;
  });
  if (!ids.length) return [];

  const beforeRecords = photoRecordStore.exportSnapshot();
  const before = new Map(beforeRecords.map((record) => [record.photoId, { ...record }]));

  photoRecordStore.batch(() => {
    ids.forEach((photoId) => {
      photoRecordStore.markDeleted(photoId);
    });
  });

  const changed = [];
  photoRecordStore.getAll().forEach((record) => {
    const previous = before.get(record.photoId);
    const fields = [];
    if (Boolean(previous?.deleted) !== Boolean(record.deleted)) fields.push('deleted');
    if (Boolean(previous?.isRepresentative) !== Boolean(record.isRepresentative)) fields.push('isRepresentative');
    if (!fields.length) return;
    const next = photoRecordStore.set({
      ...record,
      fieldEditedAt: touchFieldEditedAt(record.fieldEditedAt, fields)
    });
    changed.push(next);
  });

  const changedIds = new Set(changed.map((record) => record.photoId));
  try {
    await saveCameraPhotoRecords(changed);
    await queueRelatedRecordsForProject(
      project,
      changed.map((record) => ({
        recordType: 'photo',
        recordId: record.photoId,
        operation: 'set',
        record
      })),
      'photo-delete-save'
    );
  } catch (error) {
    photoRecordStore.replaceAll(beforeRecords);
    try {
      await saveCameraPhotoRecords(beforeRecords.filter((record) => changedIds.has(record.photoId)));
    } catch (rollbackError) {
      console.error('写真削除のローカル状態を復元できませんでした。', rollbackError);
    }
    throw error;
  }

  ids.forEach((photoId) => removePhotoPreview(photoId));
  return changed;
}

export async function setRepresentativePhoto(photoId) {
  const project = getCurrentProject();
  const beforeRecords = photoRecordStore.exportSnapshot();
  const before = new Map(beforeRecords.map((record) => [record.photoId, { ...record }]));
  if (!photoRecordStore.setRepresentative(photoId)) return [];

  const changed = [];
  photoRecordStore.getAll().forEach((record) => {
    const previous = before.get(record.photoId);
    if (Boolean(previous?.isRepresentative) === Boolean(record.isRepresentative)) return;
    const next = photoRecordStore.set({
      ...record,
      fieldEditedAt: touchFieldEditedAt(record.fieldEditedAt, 'isRepresentative')
    });
    changed.push(next);
  });

  const changedIds = new Set(changed.map((record) => record.photoId));
  try {
    await saveCameraPhotoRecords(changed);
    await queueRelatedRecordsForProject(
      project,
      changed.map((record) => ({
        recordType: 'photo',
        recordId: record.photoId,
        operation: 'set',
        record
      })),
      'photo-representative-save'
    );
  } catch (error) {
    photoRecordStore.replaceAll(beforeRecords);
    try {
      await saveCameraPhotoRecords(beforeRecords.filter((record) => changedIds.has(record.photoId)));
    } catch (rollbackError) {
      console.error('代表写真変更のローカル状態を復元できませんでした。', rollbackError);
    }
    throw error;
  }
  return changed;
}
