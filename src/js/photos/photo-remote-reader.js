
/**
 * 他端末写真のOneDrive読取専用入口。
 * photoRecordの物理参照を優先し、欠落時に限り案件専用フォルダから一意のファイルを探す。
 * 曖昧な名前で別写真を返すことはしない。OneDrive/Firestoreは変更しない。
 */
import { downloadDriveFile, downloadDriveThumbnail, listDriveChildren } from '../onedrive/onedrive-client.js';
import { getCurrentProject, getProjectSyncMeta } from '../projects/project-store.js';
import { getPhotoUploadFileName, getCollisionPhotoFileName } from './photo-filename.js';
import { PHOTO_TYPES } from '../records/photo-record.js';

function usableItemId(value) {
  const id = String(value ?? '').trim();
  return id && id !== 'undefined' && id !== 'null' ? id : '';
}

function directRef(record, variant) {
  const driveId = String(record?.oneDriveDriveId || '').trim();
  const itemId = usableItemId(variant === 'original' ? record?.originalItemId : record?.completedItemId);
  return driveId && itemId ? { driveId, itemId } : null;
}

function photoError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** 同じ案件の写真種別・画像種別に対応したフォルダ以外は探索しない。 */
async function findUniqueFileRef(record, variant) {
  const project = getCurrentProject();
  if (!project?.projectId || project.isSample) {
    throw photoError('PHOTO_REFERENCE_MISSING', 'この写真のOneDrive参照情報がありません。');
  }
  const binding = getProjectSyncMeta(project.projectId)?.oneDriveBinding || {};
  const driveId = String(binding.driveId || binding.rootDriveId || '');
  const isSampling = record?.photoType === PHOTO_TYPES.SAMPLING;
  const folderId = String((isSampling
    ? (variant === 'original' ? binding.samplingOriginalFolderId : binding.samplingFolderId)
    : (variant === 'original' ? binding.visualOriginalFolderId : binding.visualFolderId)) || '');
  if (!driveId || !folderId) {
    throw photoError('PHOTO_BINDING_MISSING', 'この案件のOneDrive写真フォルダが接続されていません。');
  }

  const expected = getPhotoUploadFileName(record);
  if (!expected || !record?.photoId) {
    throw photoError('PHOTO_REFERENCE_MISSING', '写真ファイル名または写真IDを確認できません。');
  }
  const names = new Set([expected]);
  for (let retry = 1; retry <= 5; retry += 1) {
    names.add(getCollisionPhotoFileName(expected, record.photoId, retry));
  }

  const children = await listDriveChildren({ driveId, itemId: folderId });
  const matches = children.filter((item) => (
    item.file && names.has(String(item.name || ''))
    && String(item.driveId || driveId) === driveId && item.itemId
  ));
  if (matches.length !== 1) {
    throw photoError(matches.length ? 'PHOTO_REFERENCE_AMBIGUOUS' : 'PHOTO_REFERENCE_NOT_FOUND',
      matches.length
        ? '同名候補が複数あるため、安全に写真を特定できません。'
        : 'OneDrive写真フォルダで該当ファイルを確認できません。');
  }
  return { driveId, itemId: String(matches[0].itemId) };
}

export function hasRemoteCompletedPhoto(record) {
  const project = getCurrentProject();
  return Boolean(record?.photoId && !record.deleted && project?.projectId && !project.isSample);
}

export function hasRemoteOriginalPhoto(record) {
  return hasRemoteCompletedPhoto(record);
}

export async function resolvePhotoRemoteReference(record, variant = 'completed') {
  if (!record?.photoId || record.deleted) {
    throw photoError('PHOTO_REFERENCE_MISSING', '写真Recordがありません。');
  }
  return directRef(record, variant) || findUniqueFileRef(record, variant);
}

async function readRemoteWithReference(record, variant) {
  const ref = await resolvePhotoRemoteReference(record, variant);
  let blob;
  try {
    blob = await downloadDriveFile(ref, { responseType: 'blob' });
  } catch (error) {
    // OneDrive上の旧参照が削除/再配置された場合だけ、案件内の一意ファイルを試す。
    if (Number(error?.status) !== 404 || !directRef(record, variant)) throw error;
    const recovered = await findUniqueFileRef(record, variant);
    if (recovered.driveId === ref.driveId && recovered.itemId === ref.itemId) throw error;
    blob = await downloadDriveFile(recovered, { responseType: 'blob' });
    if (!(blob instanceof Blob)) throw photoError('PHOTO_DOWNLOAD_INVALID', 'OneDriveから画像データを取得できませんでした。');
    return { blob, ref: recovered };
  }
  if (!(blob instanceof Blob)) throw photoError('PHOTO_DOWNLOAD_INVALID', 'OneDriveから画像データを取得できませんでした。');
  return { blob, ref };
}

export async function fetchRemoteCompletedPhotoWithReference(record) {
  return readRemoteWithReference(record, 'completed');
}

export async function fetchRemoteOriginalPhotoWithReference(record) {
  return readRemoteWithReference(record, 'original');
}

// 従来の呼出契約も保持する。
export async function fetchRemoteCompletedPhoto(record) {
  return (await fetchRemoteCompletedPhotoWithReference(record)).blob;
}

export async function fetchRemoteOriginalPhoto(record) {
  return (await fetchRemoteOriginalPhotoWithReference(record)).blob;
}

export async function fetchRemotePhotoThumbnail(record) {
  const ref = await resolvePhotoRemoteReference(record, 'completed');
  try {
    const thumbnail = await downloadDriveThumbnail(ref, { size: 'medium' });
    if (thumbnail instanceof Blob) return thumbnail;
    throw photoError('PHOTO_DOWNLOAD_INVALID', 'OneDriveのサムネイルデータが不正です。');
  } catch (error) {
    if (error?.status === 401 || error?.status === 403
      || error?.code === 'GRAPH_LOGIN_REQUIRED' || error?.code === 'GRAPH_TOKEN_ACQUIRE_FAILED') throw error;
    // Microsoft Graphのサムネイル未生成/非対応時は完成画像を利用する。
    return (await readRemoteWithReference(record, 'completed')).blob;
  }
}

export function photoRemoteErrorMessage(error) {
  if (error?.code === 'GRAPH_LOGIN_REQUIRED' || error?.code === 'GRAPH_TOKEN_ACQUIRE_FAILED'
    || Number(error?.status) === 401) return 'Microsoftアカウントに再接続してください。';
  if (Number(error?.status) === 403) return 'OneDriveの写真を読む権限がありません。';
  if (error?.code === 'PHOTO_BINDING_MISSING') return '案件のOneDrive写真フォルダが未接続です。';
  if (error?.code === 'PHOTO_REFERENCE_AMBIGUOUS') return '候補が複数あります。写真を特定できません。';
  if (error?.code === 'PHOTO_REFERENCE_NOT_FOUND' || Number(error?.status) === 404)
    return 'OneDriveで該当する画像を見つけられません。';
  if (error?.code === 'PHOTO_REFERENCE_MISSING') return '写真の保存先情報が不足しています。';
  return 'OneDriveから画像を取得できませんでした。再試行してください。';
}
