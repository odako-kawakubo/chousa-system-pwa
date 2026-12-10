/**
 * 端末容量警告からの安全な過去案件整理。
 * 通常の案件削除操作は変更しない。Firestore/OneDriveには書き込まない。
 */
import { getCurrentProject, getProject, getProjectList, removeProjectWithStatus } from './project-store.js';
import { listUnsent } from '../sync/unsent-queue.js';
import { inspectProjectPhotoBlobs, deleteLocalPhotoData } from '../photos/photo-local-store.js';
import { clearProjectBoardSettings } from '../settings/board-settings-store.js';

function asTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 同期による受信日時ではなく、記録そのものの最終変更時刻を使う。 */
export function projectLastChangedAt(entry) {
  const records = [
    ...(entry?.finishRecords || []),
    ...(entry?.materialRecords || []),
    ...(entry?.photoRecords || [])
  ];
  let latest = asTime(entry?.project?.updatedAt);
  for (const record of records) {
    latest = Math.max(latest, asTime(record?.lastEditedAt), asTime(record?.updatedAt),
      asTime(record?.capturedAt));
    for (const editedAt of Object.values(record?.fieldEditedAt || {})) {
      latest = Math.max(latest, asTime(editedAt));
    }
  }
  return latest || 0;
}

export function sortCleanupCandidates(items) {
  return items.slice().sort((a, b) =>
    (a.lastChangedAt || Number.MAX_SAFE_INTEGER) - (b.lastChangedAt || Number.MAX_SAFE_INTEGER)
    || Number(b.bytes || 0) - Number(a.bytes || 0)
    || String(a.projectId).localeCompare(String(b.projectId)));
}

export async function inspectCleanupCandidate(projectId, sizes = {}) {
  const entry = getProject(projectId);
  if (!entry?.project) return null;
  const project = entry.project;
  const currentId = String(getCurrentProject()?.projectId || '');
  const blocked = [];
  if (String(project.projectId) === currentId) blocked.push('現在開いている案件');
  if (project.isSample || project.environment === 'test') blocked.push('通常の削除操作が必要な案件');
  const synced = entry.syncMeta?.hasSyncedOnce || Number(entry.syncMeta?.lastSyncedAt || 0) > 0;
  if (!synced) blocked.push('同期完了を確認できません');
  // 未送信キューの読込失敗は例外として扱い、削除させない。
  const unsent = listUnsent({ projectId: project.projectId });
  if (unsent.length) blocked.push('未送信レコードあり');
  const recordPhotoIds = (entry.photoRecords || []).map(p => String(p?.photoId || '')).filter(Boolean);
  const photoState = await inspectProjectPhotoBlobs(project.projectId, recordPhotoIds);
  if (photoState.pendingCount) blocked.push('未送信写真あり');
  const knownPhotoIds = new Set((entry.photoRecords || []).map(p => String(p?.photoId || '')).filter(Boolean));
  for (const photoId of photoState.photoIds) knownPhotoIds.add(photoId);
  // A missing cloud reference is not proof of an unsent photo. Warn rather than
  // blocking cleanup; confirmed pending Blob/Record states remain hard blockers.
  const unverifiedPhotoCount = (entry.photoRecords || []).filter(record =>
    record?.photoId && !record.deleted
    && !record.originalItemId && !record.completedItemId
  ).length;
  const photoSize = Number(sizes.photoBytes || 0);
  const recordSize = Number(sizes.recordBytes || 0);
  return {
    projectId: String(project.projectId),
    label: [project.projectNo, project.projectName].filter(Boolean).join('　') || String(project.projectId),
    lastChangedAt: projectLastChangedAt(entry),
    bytes: photoSize + recordSize,
    photoBytes: photoSize, recordBytes: recordSize,
    blocked, canDelete: blocked.length === 0, unverifiedPhotoCount,
    photoIds: [...knownPhotoIds]
  };
}

/** 削除直前に必ず再検査。削除対象はこの端末のSnapshotと写真キャッシュのみ。 */
export async function cleanLocalProject(projectId, { allowUnverifiedPhotos = false } = {}) {
  const candidate = await inspectCleanupCandidate(projectId);
  if (!candidate || !candidate.canDelete) {
    throw new Error(candidate?.blocked.join('／') || '案件の削除条件を確認できません。');
  }
  if (candidate.unverifiedPhotoCount && !allowUnverifiedPhotos) {
    throw new Error('OneDriveへの保存先を確認できない写真があります。削除前に注意事項の確認が必要です。');
  }
  const result = removeProjectWithStatus(projectId);
  if (!result.persisted) throw new Error('案件一覧の端末保存に失敗しました。写真は削除していません。');
  try {
    await deleteLocalPhotoData(candidate.photoIds);
    clearProjectBoardSettings(projectId);
  } catch (error) {
    // Snapshotは削除済み。Cloudには影響せず、写真キャッシュが残る可能性を明示する。
    throw new Error('案件の端末一覧は整理しましたが、一部の端末データを削除できませんでした。' +
      (error?.message || ''));
  }
  return true;
}

export async function listCleanupCandidates(report) {
  const photoSizes = new Map((report?.photos?.projects || []).map(p => [String(p.projectId), Number(p.bytes || 0)]));
  const recordSizes = new Map((report?.local?.projects || []).map(p => [String(p.projectId), Number(p.bytes || 0)]));
  const results = [];
  for (const project of getProjectList()) {
    if (project.isSample) continue;
    const id = String(project.projectId || '');
    try {
      const candidate = await inspectCleanupCandidate(id, {
        photoBytes: photoSizes.get(id) || 0, recordBytes: recordSizes.get(id) || 0
      });
      if (candidate) results.push(candidate);
    } catch {
      results.push({
        projectId: id,
        label: [project.projectNo, project.projectName].filter(Boolean).join('　') || id,
        lastChangedAt: 0, bytes: (photoSizes.get(id) || 0) + (recordSizes.get(id) || 0),
        blocked: ['端末内の保存状態を確認できません'], canDelete: false
      });
    }
  }
  return sortCleanupCandidates(results);
}
