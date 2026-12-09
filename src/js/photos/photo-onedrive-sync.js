/**
 * src/js/photos/photo-onedrive-sync.js
 *
 * 写真本体のOneDrive送信だけを担当する。
 * - 送信単位は photoId × variant(original/completed)。
 * - 現在案件のpendingだけを1件ずつ直列送信する。
 * - upload成功後、返却itemIdをgetDriveItem()で再確認する。
 * - OneDrive参照をphotoRecordへ保存済み、または未送信キューへ確定してからBlobをuploadedへ進める。
 * - 失敗はpendingのまま残し、このモジュール自身では連続自動再試行しない。
 * - 再送トリガーは写真Blob保存、photoRecord確定、案件切替、OneDrive実接続復帰。
 * - 新規Blobは保存時点でprojectIdを持ち、assignPhotoProjectは旧空欄Blob救済だけに使う。
 */

import * as photoRecordStore from '../store/photo-record-store.js';
import {
  assignPhotoProject,
  getPhotoBlobEntry,
  listPendingPhotoBlobEntries,
  markPhotoBlobUploaded,
  rememberVerifiedPhotoUpload,
  recordPhotoBlobUploadError,
  subscribePhotoLocalStore,
  updateCameraPhotoRecord
} from './photo-local-store.js';
import { getPhotoUploadFileName, getCollisionPhotoFileName } from './photo-filename.js';
import { PHOTO_TYPES } from '../records/photo-record.js';
import {
  getCurrentProject,
  getProjectSyncMeta,
  canPersistLocalProjectSnapshot,
  subscribe as subscribeProjects
} from '../projects/project-store.js';
import { getCurrentOneDriveState, subscribeOneDriveState } from '../onedrive/onedrive-project.js';
import { getDriveItem, uploadDriveFile } from '../onedrive/onedrive-client.js';
import { persistPhotoForProject } from '../sync/project-record-persistence.js';
import { isManualOffline, markError, subscribeSyncStatus } from '../sync/sync-status.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';

let initialized = false;
let running = false;
let rerunRequested = false;
let scheduleTimer = null;
let lastManualOffline = null;

function activeProject() {
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample) return null;
  return project;
}

/**
 * OneDrive画面状態そのものは接続可否の判定だけに使い、folderIdは必ず現在案件のsyncMetaから取る。
 * 案件切替直後に前案件のcurrentStateが一瞬残っても、別案件へ誤送信しないため。
 */
function activeBinding(project) {
  const state = getCurrentOneDriveState();
  if (state?.phase !== 'formal' && state?.phase !== 'temporary') return null;
  if (!project?.projectId) return null;

  const binding = { ...(getProjectSyncMeta(project.projectId)?.oneDriveBinding || {}) };
  const driveId = String(binding.driveId || binding.rootDriveId || '');
  const projectFolderId = String(binding.projectFolderId || '');
  if (!driveId || !projectFolderId) return null;
  return binding;
}

function folderRefFor(record, variant, binding) {
  const driveId = String(binding?.driveId || binding?.rootDriveId || '');
  let itemId = '';

  if (record.photoType === PHOTO_TYPES.SAMPLING) {
    itemId = variant === 'original'
      ? String(binding?.samplingOriginalFolderId || '')
      : String(binding?.samplingFolderId || '');
  } else {
    itemId = variant === 'original'
      ? String(binding?.visualOriginalFolderId || '')
      : String(binding?.visualFolderId || '');
  }

  return driveId && itemId ? { driveId, itemId } : null;
}

function pathFieldForVariant(variant) {
  return variant === 'original' ? 'originalPath' : 'completedPath';
}

function itemIdFieldForVariant(variant) {
  return variant === 'original' ? 'originalItemId' : 'completedItemId';
}

function stablePhotoOrder(entries = []) {
  const variantOrder = { original: 0, completed: 1 };
  return entries.slice().sort((a, b) => {
    const photoDiff = String(a.photoId || '').localeCompare(String(b.photoId || ''), 'ja', { numeric: true });
    if (photoDiff) return photoDiff;
    return (variantOrder[a.variant] ?? 9) - (variantOrder[b.variant] ?? 9);
  });
}

/** 旧projectId空欄Blobだけ現在案件へ救済する。 */
async function attachLegacyBlobs(project, records) {
  for (const record of records) {
    if (record.deleted) continue;
    await assignPhotoProject(record.photoId, project.projectId);
  }
}

function isReferencePersistenceSettled(result) {
  return Boolean(result?.ok || result?.queued || result?.skipped);
}

/**
 * OneDrive側のファイル実在確認が取れた後、その参照をまずphotoRecordへ確定する。
 * Firestoreへ即保存できない場合でも未送信キューへ登録済みなら、他端末へ後送できるため確定扱い。
 * 保存済み/未送信キューのどちらにも到達しなければBlobをuploadedへ進めない。
 */
async function persistUploadedReference(project, record, variant, verifiedItem) {
  const pathField = pathFieldForVariant(variant);
  const itemIdField = itemIdFieldForVariant(variant);
  const driveId = String(verifiedItem?.driveId || '');
  const itemId = String(verifiedItem?.itemId || verifiedItem?.id || '');
  const webUrl = String(verifiedItem?.webUrl || '');

  const changedFields = [];
  if (driveId && String(record.oneDriveDriveId || '') !== driveId) changedFields.push('oneDriveDriveId');
  if (itemId && String(record[itemIdField] || '') !== itemId) changedFields.push(itemIdField);
  if (webUrl && String(record[pathField] || '') !== webUrl) changedFields.push(pathField);
  // Even when the Store already contains this ID, its previous durable write
  // may have failed. Always retry metadata persistence before settling Blob.
  const stored = photoRecordStore.set({
    ...record,
    oneDriveDriveId: driveId || record.oneDriveDriveId || '',
    [itemIdField]: itemId || record[itemIdField] || '',
    [pathField]: webUrl || record[pathField] || '',
    fieldEditedAt: touchFieldEditedAt(record.fieldEditedAt, changedFields)
  });

  syncDiagnosticLog('PHOTO_SYNC_REFERENCE_UPDATE', {
    projectId: project.projectId,
    photoId: record.photoId,
    variant,
    changedFields,
    hasOriginalItemId: Boolean(stored.originalItemId),
    hasCompletedItemId: Boolean(stored.completedItemId)
  });

  await updateCameraPhotoRecord(stored);
  const persisted = await persistPhotoForProject(project, stored, `photo-onedrive-${variant}-reference`);
  if (!isReferencePersistenceSettled(persisted)) {
    throw new Error('OneDrive写真の参照情報を保存済み状態または未送信状態へ確定できませんでした。');
  }
  return stored;
}

/** 保存済みBlobの版と写真の名称が送信開始時から変わっていないか確認する。 */
async function isCurrentUpload(entry, record, name) {
  const latest = await getPhotoBlobEntry(entry.photoId, entry.variant);
  const current = photoRecordStore.get(entry.photoId);
  return Boolean(latest && current && !current.deleted
    && String(latest.projectId || '') === String(entry.projectId || '')
    && String(latest.revision || '') === String(entry.revision || '')
    && latest.uploadStatus === 'pending'
    && getPhotoUploadFileName(current) === name
    && String(latest.fileName || '') === String(entry.fileName || ''));
}

async function uploadWithoutOverwriting(folderRef, fileName, entry) {
  // Only overwrite a known photo's own remote item, never another photo's.
  const ownNames = new Set([fileName, ...Array.from({ length: 5 }, (_, i) =>
    getCollisionPhotoFileName(fileName, entry.photoId, i + 1))]);
  const sharedItemId = photoRecordStore.getAll().some((other) =>
    other.photoId !== entry.photoId
      && (other.originalItemId === entry.uploadedItemId || other.completedItemId === entry.uploadedItemId));
  const existingItemId = !sharedItemId && ownNames.has(String(entry.uploadedFileName || ''))
    && entry.uploadedDriveId === folderRef.driveId
    ? String(entry.uploadedItemId || '')
    : '';
  if (existingItemId) {
    return uploadDriveFile(folderRef, fileName, entry.blob,
      entry.mimeType || 'image/jpeg', { existingItemId });
  }

  try {
    return await uploadDriveFile(folderRef, fileName, entry.blob, entry.mimeType || 'image/jpeg', { conflictBehavior: 'fail' });
  } catch (error) {
    const conflict = error?.status === 409 || error?.graphCode === 'nameAlreadyExists';
    if (!conflict) throw error;
    // A collision with an unknown remote file may be this exact photo uploaded
    // before its receipt was saved. Never create numbered copies blindly.
    const distinctLocalPhoto = photoRecordStore.getAll().some((other) =>
      other.photoId !== entry.photoId && !other.deleted
      && getPhotoUploadFileName(other) === fileName
      && (other.originalItemId || other.completedItemId));
    if (!distinctLocalPhoto) {
      throw new Error('OneDriveに同名ファイルがあります。送信済みか確認できないため自動再送を停止しました。');
    }
    const collisionName = getCollisionPhotoFileName(fileName, entry.photoId, 1);
    // The deterministic alternative belongs to this photoId; if it too exists,
    // it may be a lost receipt. Do not try _2, _3, etc.
    try {
      return await uploadDriveFile(folderRef, collisionName, entry.blob,
        entry.mimeType || 'image/jpeg', { conflictBehavior: 'fail' });
    } catch (collisionError) {
      if (collisionError?.status === 409 || collisionError?.graphCode === 'nameAlreadyExists') {
        throw new Error('OneDriveの別名ファイルも存在します。重複を防ぐため自動再送を停止しました。');
      }
      throw collisionError;
    }
  }
}

async function uploadOneVariant(project, binding, entry) {
  let record = photoRecordStore.get(entry.photoId);
  if (!record || record.deleted) {
    syncDiagnosticLog('PHOTO_SYNC_SKIP', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      reason: 'deleted-or-missing'
    });
    return { ok: true, skipped: true, reason: 'deleted-or-missing' };
  }

  const folderRef = folderRefFor(record, entry.variant, binding);
  if (!folderRef) {
    syncDiagnosticLog('PHOTO_SYNC_SKIP', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      reason: 'folder-unavailable'
    });
    return { ok: false, skipped: true, reason: 'folder-unavailable' };
  }

  const fileName = getPhotoUploadFileName(record);
  if (!fileName) {
    syncDiagnosticLog('PHOTO_SYNC_SKIP', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      reason: 'filename-unavailable'
    });
    return { ok: false, skipped: true, reason: 'filename-unavailable' };
  }

  try {
    if (!(await isCurrentUpload(entry, record, fileName))) {
      return { ok: false, skipped: true, reason: 'changed-before-upload' };
    }
    syncDiagnosticLog('PHOTO_UPLOAD_START', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      fileName
    });

    const existingReceipt = String(entry.verifiedUploadRevision || '') === String(entry.revision || '')
      && entry.verifiedUploadItemId && entry.verifiedUploadDriveId;
    const uploaded = existingReceipt
      ? await getDriveItem({ driveId: entry.verifiedUploadDriveId, itemId: entry.verifiedUploadItemId })
      : await uploadWithoutOverwriting(folderRef, fileName, entry);
    if (existingReceipt && (!uploaded?.file || !uploaded?.itemId)) {
      throw new Error('前回送信したOneDriveファイルを照合できません。自動再送を停止しました。');
    }

    const uploadedRef = {
      driveId: String(uploaded?.driveId || folderRef.driveId || ''),
      itemId: String(uploaded?.itemId || uploaded?.id || '')
    };
    if (!uploadedRef.itemId) throw new Error('OneDrive保存後のitemIdを確認できませんでした。');

    syncDiagnosticLog('PHOTO_UPLOAD_OK', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      fileName,
      itemId: uploadedRef.itemId
    });

    const verified = await getDriveItem(uploadedRef);
    if (!verified?.file || !verified?.itemId) {
      throw new Error('OneDrive保存後のファイル実在確認に失敗しました。');
    }

    syncDiagnosticLog('PHOTO_VERIFY_OK', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      fileName: verified.name || fileName,
      itemId: verified.itemId
    });

    // 送信中に別の画像・看板編集が確定した場合、古い画像を送信済みにしない。
    if (!(await isCurrentUpload(entry, record, fileName))) {
      return { ok: false, skipped: true, reason: 'changed-during-upload' };
    }

    // Persist a receipt in IndexedDB before touching photoRecord/queue.
    // If queue/localStorage later fails, retry only the metadata settlement.
    if (!existingReceipt) {
      await rememberVerifiedPhotoUpload(entry.photoId, entry.variant, {
        expectedRevision: entry.revision || '',
        driveId: verified.driveId || uploadedRef.driveId,
        itemId: verified.itemId,
        fileName: verified.name || fileName
      });
    }

    // Blobをuploadedへ進める前に、photoRecord側へOneDrive参照を確定する。
    // ここが失敗した場合はBlobをpendingのまま残し、次回再送で回復できるようにする。
    record = await persistUploadedReference(project, record, entry.variant, verified);

    const settled = await markPhotoBlobUploaded(entry.photoId, entry.variant, {
      expectedRevision: entry.revision || '',
      driveId: verified.driveId || uploadedRef.driveId,
      itemId: verified.itemId,
      fileName: verified.name || fileName,
      uploadedAt: new Date().toISOString()
    });
    if (!settled) return { ok: false, skipped: true, reason: 'changed-before-settlement' };

    syncDiagnosticLog('PHOTO_SYNC_VARIANT_SETTLED', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      itemId: verified.itemId
    });

    return { ok: true, uploaded: true, photoId: entry.photoId, variant: entry.variant };
  } catch (error) {
    try { await recordPhotoBlobUploadError(entry.photoId, entry.variant, error); }
    catch (storageError) { console.warn('写真の送信失敗状態を端末に保存できませんでした。', storageError); }
    syncDiagnosticLog('PHOTO_UPLOAD_ERROR', {
      projectId: project.projectId,
      photoId: entry.photoId,
      variant: entry.variant,
      fileName,
      message: error?.message || String(error)
    });
    console.warn('[v0.1.6.7B] 写真OneDrive送信または参照確定失敗', {
      photoId: entry.photoId,
      variant: entry.variant,
      error
    });
    return { ok: false, error, photoId: entry.photoId, variant: entry.variant };
  }
}

async function runCurrentProjectPhotoSync() {
  const project = activeProject();
  if (!project) return { ok: false, reason: 'no-project' };

  if (isManualOffline()) {
    syncDiagnosticLog('PHOTO_SYNC_SKIP', {
      projectId: project.projectId,
      reason: 'manual-offline'
    });
    return { ok: false, reason: 'manual-offline' };
  }

  // A localStorage failure must not be followed by irreversible OneDrive writes.
  if (!canPersistLocalProjectSnapshot()) {
    markError(new Error('端末の保存容量不足のため写真の自動送信を停止しました。'));
    syncDiagnosticLog('PHOTO_SYNC_STORAGE_BLOCKED', { projectId: project.projectId, reason: 'local-snapshot-save-failed' });
    return { ok: false, reason: 'local-storage-unavailable' };
  }

  syncDiagnosticLog('PHOTO_SYNC_START', { projectId: project.projectId });

  const binding = activeBinding(project);
  if (!binding) {
    const oneDrive = getCurrentOneDriveState();
    syncDiagnosticLog('PHOTO_SYNC_BINDING_MISSING', {
      projectId: project.projectId,
      phase: oneDrive?.phase || '',
      label: oneDrive?.label || ''
    });
    return { ok: false, reason: 'onedrive-unavailable' };
  }

  const activeRecords = photoRecordStore.getAll().filter((record) => !record.deleted);
  const photoIds = activeRecords.map((record) => record.photoId);

  // I以前などprojectId空欄で残ったBlobだけ救済する。
  await attachLegacyBlobs(project, activeRecords);

  const pending = stablePhotoOrder(
    await listPendingPhotoBlobEntries(project.projectId, photoIds)
  );

  syncDiagnosticLog('PHOTO_SYNC_PENDING', {
    projectId: project.projectId,
    photoCount: photoIds.length,
    pendingCount: pending.length,
    pending: pending.map((entry) => ({ photoId: entry.photoId, variant: entry.variant, fileName: entry.fileName || '' }))
  });

  if (!pending.length) {
    syncDiagnosticLog('PHOTO_SYNC_END', { projectId: project.projectId, uploaded: 0 });
    return { ok: true, uploaded: 0 };
  }

  let uploaded = 0;
  for (const entry of pending) {
    if (String(getCurrentProject()?.projectId || '') !== String(project.projectId)) {
      syncDiagnosticLog('PHOTO_SYNC_SKIP', {
        projectId: project.projectId,
        photoId: entry.photoId,
        variant: entry.variant,
        reason: 'project-changed'
      });
      break;
    }

    if (isManualOffline()) {
      syncDiagnosticLog('PHOTO_SYNC_SKIP', {
        projectId: project.projectId,
        photoId: entry.photoId,
        variant: entry.variant,
        reason: 'manual-offline'
      });
      break;
    }

    const result = await uploadOneVariant(project, binding, entry);
    if (result?.uploaded) uploaded += 1;
    if (result?.ok === false && !result?.skipped) break;
  }

  syncDiagnosticLog('PHOTO_SYNC_END', { projectId: project.projectId, uploaded });
  return { ok: true, uploaded };
}

async function drain() {
  if (running) {
    rerunRequested = true;
    return;
  }

  running = true;
  try {
    do {
      rerunRequested = false;
      await runCurrentProjectPhotoSync();
    } while (rerunRequested);
  } finally {
    running = false;
  }
}

function requestSync() {
  if (scheduleTimer) return;
  scheduleTimer = window.setTimeout(() => {
    scheduleTimer = null;
    void drain();
  }, 0);
}

/**
 * 案件画面で1回だけ初期化する。
 * Blob保存とphotoRecord確定の両方を監視し、案件/OneDrive接続変化でも再判定する。
 * camera/photo-controller/editorへOneDrive処理を重複実装しない。
 */
export function initializePhotoOneDriveSync() {
  if (initialized) return;
  initialized = true;

  subscribePhotoLocalStore(requestSync);
  photoRecordStore.subscribe(requestSync);
  subscribeProjects(requestSync);
  subscribeOneDriveState((state) => {
    if (state?.phase === 'formal' || state?.phase === 'temporary') requestSync();
  });
  subscribeSyncStatus((status) => {
    const manualOffline = Boolean(status?.manualOffline);
    const resumed = lastManualOffline === true && manualOffline === false;
    lastManualOffline = manualOffline;
    if (resumed) requestSync();
  });

  requestSync();
}

/** 手動検証用。UIはまだ持たせない。 */
export async function syncCurrentProjectPhotosNow() {
  await drain();
}
