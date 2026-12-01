/**
 * Project同期のメタ情報・cursor・端末接触・change log整理を担当する。
 * Record Store更新やRealtime購読の開始停止は行わない。
 */
import {
  getCurrentProject,
  getProjectSyncMeta,
  updateProjectSyncMeta,
  updateProjectSyncMetaWithStatus
} from './project-store.js';
import {
  latestCursorValue,
  firestoreTimeToMillis,
  touchProjectSyncDeviceForProject,
  cleanupFinishChangeLogsForProject
} from '../sync/project-record-persistence.js';
import { getDeviceCode, getDeviceDisplayName } from '../device-code.js';
import { setLastSyncedAt } from '../sync/sync-status.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';

export function sameProjectFieldEditedAt(a, b) {
  return JSON.stringify(a || {}) === JSON.stringify(b || {});
}

export function newestProjectChangeUpdatedAt(changes = []) {
  return changes.reduce(
    (max, change) => Math.max(max, firestoreTimeToMillis(change?.record?.updatedAt)),
    0
  );
}

export function normalizeProjectRecordCursors(value = {}) {
  return {
    finish: Number(value.finish || 0),
    material: Number(value.material || 0),
    photo: Number(value.photo || 0)
  };
}

export function normalizeProjectFinishChangeCursor(value = null) {
  if (!value || typeof value.seconds !== 'number' || !value.changeId) return null;
  return {
    seconds: Number(value.seconds),
    nanoseconds: Number(value.nanoseconds || 0),
    changeId: String(value.changeId)
  };
}

export function updateProjectFinishChangeCursor(projectId, cursor) {
  const normalized = normalizeProjectFinishChangeCursor(cursor);
  if (!projectId || !normalized) return { persisted:false, cursor:null };
  const result = updateProjectSyncMetaWithStatus(projectId, {
    finishChangeCursor: normalized,
    hasSyncedOnce: true
  });
  return { persisted:result.persisted, cursor:result.persisted ? normalized : null };
}

export async function recordProjectSyncDeviceContact(project, finishChangeCursor) {
  if (!project?.projectId || project.isSample) return;

  syncDiagnosticLog('DEVICE_CONTACT_START', {
    projectId: project.projectId,
    finishChangeCursor
  });

  const result = await touchProjectSyncDeviceForProject(project, {
    deviceCode: getDeviceCode(),
    deviceName: getDeviceDisplayName(),
    finishChangeCursor: normalizeProjectFinishChangeCursor(finishChangeCursor)
  });

  syncDiagnosticLog('DEVICE_CONTACT_END', {
    projectId: project.projectId,
    ok: result?.ok !== false
  });
  return result;
}

export async function cleanupProjectFinishChangeLogIfDue(project) {
  if (!project?.projectId || project.isSample) return;

  syncDiagnosticLog('CHANGELOG_CLEANUP_DUE_CHECK', {
    projectId: project.projectId
  });

  const meta = getProjectSyncMeta(project.projectId) || {};
  const last = Number(meta.finishChangeLogCleanedAt || 0);

  if (last && (Date.now() - last) < (24 * 60 * 60 * 1000)) {
    syncDiagnosticLog('CHANGELOG_CLEANUP_SKIP_RECENT', {
      projectId: project.projectId,
      last
    });
    return;
  }

  try {
    const cleanupResult = await cleanupFinishChangeLogsForProject(project);
    syncDiagnosticLog('CHANGELOG_CLEANUP_DONE', {
      projectId: project.projectId,
      cleanupResult
    });
    updateProjectSyncMeta(project.projectId, {
      finishChangeLogCleanedAt: Date.now()
    });
  } catch (error) {
    console.warn('finish変更履歴の整理に失敗', error);
  }
}

export function getProjectRecordCursors(projectId) {
  return normalizeProjectRecordCursors(
    getProjectSyncMeta(projectId)?.recordCursors || {}
  );
}

/**
 * 受信内容が端末へ保存できた後にだけ、Record cursorとfinish change cursorを
 * 同じlocalStorage書き込みで確定する。
 */
export function persistProjectSyncProgress(
  projectId,
  {
    recordCursors = null,
    finishChangeCursor = undefined,
    completed = false,
    source = 'unspecified'
  } = {}
) {
  if (!projectId) return { persisted:false, recordCursors:{ finish:0, material:0, photo:0 }, finishChangeCursor:null };

  const currentMeta = getProjectSyncMeta(projectId) || {};
  const currentCursors = normalizeProjectRecordCursors(currentMeta.recordCursors || {});
  const incoming = recordCursors ? normalizeProjectRecordCursors(recordCursors) : currentCursors;
  const nextCursors = {
    finish: Math.max(currentCursors.finish, incoming.finish),
    material: Math.max(currentCursors.material, incoming.material),
    photo: Math.max(currentCursors.photo, incoming.photo)
  };
  const normalizedFinishCursor = finishChangeCursor === undefined
    ? normalizeProjectFinishChangeCursor(currentMeta.finishChangeCursor)
    : normalizeProjectFinishChangeCursor(finishChangeCursor);
  const lastSyncedAt = latestCursorValue(nextCursors);

  syncDiagnosticLog('SYNC_PROGRESS_BEFORE', {
    projectId,
    source,
    currentCursors,
    incoming,
    currentFinishChangeCursor: normalizeProjectFinishChangeCursor(currentMeta.finishChangeCursor),
    incomingFinishChangeCursor: finishChangeCursor === undefined ? undefined : normalizedFinishCursor
  });

  const result = updateProjectSyncMetaWithStatus(projectId, {
    recordCursors: nextCursors,
    ...(finishChangeCursor !== undefined ? { finishChangeCursor: normalizedFinishCursor } : {}),
    lastSyncedAt,
    hasSyncedOnce: true,
    ...(completed ? { lastSyncCompletedAt: Date.now() } : {})
  });

  syncDiagnosticLog(result.persisted ? 'SYNC_PROGRESS_AFTER' : 'SYNC_PROGRESS_PERSIST_FAILED', {
    projectId,
    source,
    nextCursors,
    finishChangeCursor: normalizedFinishCursor,
    lastSyncedAt
  });

  if (result.persisted && getCurrentProject()?.projectId === projectId) {
    setLastSyncedAt(lastSyncedAt);
  }

  return {
    persisted: result.persisted,
    recordCursors: result.persisted ? nextCursors : currentCursors,
    finishChangeCursor: result.persisted
      ? normalizedFinishCursor
      : normalizeProjectFinishChangeCursor(currentMeta.finishChangeCursor),
    lastSyncedAt: result.persisted ? lastSyncedAt : latestCursorValue(currentCursors)
  };
}

export function updateProjectRecordCursors(
  projectId,
  cursors = {},
  { completed = false, source = 'unspecified' } = {}
) {
  if (!projectId) return { persisted:false, cursors:getProjectRecordCursors(projectId), lastSyncedAt:0 };

  const current = getProjectRecordCursors(projectId);
  const next = {
    finish: Math.max(current.finish, Number(cursors.finish || 0)),
    material: Math.max(current.material, Number(cursors.material || 0)),
    photo: Math.max(current.photo, Number(cursors.photo || 0))
  };

  syncDiagnosticLog('SYNC_CURSOR_BEFORE', {
    projectId,
    source,
    current,
    incoming: normalizeProjectRecordCursors(cursors)
  });

  const lastSyncedAt = latestCursorValue(next);

  const result = updateProjectSyncMetaWithStatus(projectId, {
    recordCursors: next,
    lastSyncedAt,
    hasSyncedOnce: true,
    ...(completed ? { lastSyncCompletedAt: Date.now() } : {})
  });

  syncDiagnosticLog(result.persisted ? 'SYNC_CURSOR_AFTER' : 'SYNC_CURSOR_PERSIST_FAILED', {
    projectId,
    source,
    next,
    lastSyncedAt
  });

  if (result.persisted && getCurrentProject()?.projectId === projectId) {
    setLastSyncedAt(lastSyncedAt);
  }

  return {
    persisted: result.persisted,
    cursors: result.persisted ? next : current,
    lastSyncedAt: result.persisted ? lastSyncedAt : latestCursorValue(current)
  };
}
