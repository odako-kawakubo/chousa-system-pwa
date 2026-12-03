/**
 * src/js/photos/photo-original-source.js
 *
 * 看板編集で必要な「元画像本体」の解決を一元化する。
 *
 * 解決順:
 * 1. この端末のIndexedDBにoriginalがあれば返す。
 * 2. 無ければphotoRecordのOneDrive参照からoriginalを取得する。
 * 3. 取得したoriginalはIndexedDBへuploaded状態で保存し、以後はローカルを優先する。
 */

import { getPhotoBlobEntry, savePhotoBlob, markPhotoBlobUploaded } from './photo-local-store.js';
import { fetchRemoteOriginalPhotoWithReference } from './photo-remote-reader.js';
import { getCurrentProject } from '../projects/project-store.js';

const inflight = new Map();

function requestKey(projectId, photoId) {
  return `${projectId}::${photoId}`;
}

/**
 * @param {object} photo
 * @returns {Promise<Blob|null>}
 */
export async function resolveEditorOriginalPhoto(photo) {
  const photoId = String(photo?.photoId || '');
  if (!photoId || photo?.deleted) return null;

  const projectId = String(getCurrentProject()?.projectId || '');
  const key = requestKey(projectId, photoId);
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    // 端末cacheを読めなくてもOneDrive原画像を読み込めるようにする。
    const local = await getPhotoBlobEntry(photoId, 'original').catch((error) => {
      console.warn('端末の元画像cacheを読み込めませんでした。', error);
      return null;
    });
    if (local?.blob instanceof Blob && (!local.projectId || String(local.projectId) === projectId)) return local.blob;

    const { blob, ref } = await fetchRemoteOriginalPhotoWithReference(photo);
    if (String(getCurrentProject()?.projectId || '') !== projectId) return null;

    try {
      await savePhotoBlob(photoId, 'original', blob, {
        projectId, createdAt: photo.capturedAt, fileName: photo.fileName,
        uploadStatus: 'uploaded'
      });
      await markPhotoBlobUploaded(photoId, 'original', {
        driveId: ref.driveId, itemId: ref.itemId, fileName: photo.fileName
      });
    } catch (error) {
      console.warn('取得済み元画像を端末へキャッシュできませんでした。', error);
    }
    return blob;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, task);
  return task;
}
