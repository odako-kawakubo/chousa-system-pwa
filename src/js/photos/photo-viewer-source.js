/**
 * src/js/photos/photo-viewer-source.js
 *
 * PhotoViewerが表示する「完成画像本体」の解決だけを担当する。
 * Viewerや簡易リストへOneDrive/IndexedDBの詳細を漏らさない。
 *
 * 解決順:
 * 1. この端末のIndexedDBに完成画像があれば返す。
 * 2. 無ければOneDrive上の完成画像を取得する。
 * 3. 取得できた本体はIndexedDBへ保存して返す。
 *
 * サムネイルはここでは扱わない。Viewer側は本体解決中だけ既存サムネイルを表示できる。
 */

import { getPhotoBlobEntry, saveRemoteCompletedPhoto } from './photo-local-store.js';
import { fetchRemoteCompletedPhotoWithReference } from './photo-remote-reader.js';
import { getCurrentProject } from '../projects/project-store.js';

const inflight = new Map();

function requestKey(projectId, photoId) {
  return `${projectId}::${photoId}`;
}

/**
 * @param {object} photo
 * @returns {Promise<Blob|null>}
 */
export async function resolveViewerCompletedPhoto(photo) {
  const photoId = String(photo?.photoId || '');
  if (!photoId || photo?.deleted) return null;

  const projectId = String(getCurrentProject()?.projectId || '');
  const key = requestKey(projectId, photoId);
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    // IndexedDBが利用不可でも、OneDrive画像の取得・表示は試行する。
    const local = await getPhotoBlobEntry(photoId, 'completed').catch((error) => {
      console.warn('端末の完成画像cacheを読み込めませんでした。', error);
      return null;
    });
    if (local?.blob instanceof Blob && (!local.projectId || String(local.projectId) === projectId)) return local.blob;

    const { blob, ref } = await fetchRemoteCompletedPhotoWithReference(photo);
    // 取得中の案件切替時は別案件へキャッシュしない。
    if (String(getCurrentProject()?.projectId || '') !== projectId) return null;

    try {
      await saveRemoteCompletedPhoto({
        record: { ...photo, oneDriveDriveId: ref.driveId, completedItemId: ref.itemId },
        blob, projectId
      });
    } catch (error) {
      // 端末容量等でキャッシュできなくても取得済みの画像表示は妨げない。
      console.warn('取得済み写真を端末へキャッシュできませんでした。', error);
    }
    return blob;
  })().finally(() => {
    inflight.delete(key);
  });

  inflight.set(key, task);
  return task;
}
