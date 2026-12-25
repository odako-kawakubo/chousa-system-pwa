/**
 * src/js/projects/project-controller.js
 *
 * 案件画面の保存・Firestore復元・リアルタイム購読の正式入口。
 * 案件一覧、新規作成、OneDrive案件選択などトップページ側の責務は持たない。
 */
import {
  openProjectSession,
  saveCurrentProjectSession,
  saveCurrentProjectSessionWithStatus,
  refreshProjectViewsForChanges
} from './project-session.js';
import {
  getCurrentProject,
  getProject,
  getProjectList,
  saveProjectSnapshot,
  saveProjectSnapshotWithVerifiedMirror,
  getProjectSyncMeta,
  updateProjectFieldsWithStatus
} from './project-store.js';
import {
  readProjectRecordsForProject,
  subscribeRealtimeProjectRecordsForProject,
  newestCursorsFromChanges,
  latestCursorValue,
  readProjectMetadataForProject,
  subscribeProjectMetadataForProject,
  persistProjectMetadataForProject,
  getRemoteTemporaryProjectEntries,
  syncQueuedProjectMetadataOnRecovery,
  syncQueuedRecordsOnRecovery,
  persistPhotoForProject,
  restoreLocalProjectSnapshotWithUnsent
} from '../sync/project-record-persistence.js';
import { refreshMaterialUsageDerivedFields } from '../finish-table/material-usage-derived.js';
import { nextTemporaryProjectNo } from './project-factory.js';
import { refreshMaterialList } from '../materials/material-list-controller.js';
import {
  isManualOffline,
  canUseFirestore,
  setManualOffline,
  markConnecting,
  markReconnecting,
  markReady,
  markError,
  markLocalOnly,
  beginFirestoreActivity,
  endFirestoreActivity,
  setSyncBaseline
} from '../sync/sync-status.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import * as materialRecordStore from '../store/material-record-store.js';
import * as photoRecordStore from '../store/photo-record-store.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import { applyProjectRecordChanges } from './project-record-apply.js';
import { reconcileC8AppProjectSession } from './project-c8-app-session.js';
import * as boardSettingsStore from '../settings/board-settings-store.js';
import { refreshSettingsTab } from '../settings/settings-controller.js';
import { listUnsent, putUnsent, getUnsentQueueRevision } from '../sync/unsent-queue.js';
import { getSavedCameraPhotosForProject } from '../photos/photo-local-store.js';
import { mergeRecordByFieldEditedAt, sameMergedBusinessRecord } from '../sync/record-field-merge.js';
import { resolveVisualPhotoMetadata } from '../sync/photo-visual-metadata.js';
import { ensureDeclaredBuildingFinishRecords } from './project-building-service.js';
import {
  createFullTypeProjectViewImpact
} from './project-view-impact.js';
import {
  newestProjectChangeUpdatedAt,
  normalizeProjectRecordCursors,
  normalizeProjectFinishChangeCursor,
  updateProjectFinishChangeCursor,
  recordProjectSyncDeviceContact,
  cleanupProjectFinishChangeLogIfDue,
  getProjectRecordCursors,
  updateProjectRecordCursors,
  persistProjectSyncProgress
} from './project-sync-meta.js';

let stopActiveProjectRecords = null;
let activeProjectStreamToken = 0;

/**
 * 現在のFirestore Realtime購読を停止し、購読解除関数を破棄する。案件切替・手動オフライン化・再接続前に必ず呼ぶ。
 */
function stopProjectRecordStream() {
  syncDiagnosticLog('SYNC_STREAM_STOP_REQUEST', {
    hadActiveStream: Boolean(stopActiveProjectRecords),
    nextToken: activeProjectStreamToken + 1
  });
  activeProjectStreamToken += 1;
  if (stopActiveProjectRecords) {
    stopActiveProjectRecords();
    stopActiveProjectRecords = null;
  }
}

/**
 * 初回読込結果からRecord種別ごとにfull/deltaになった理由を診断用に整理する。同期挙動のログ確認用。
 */
function typeModeReasons(typeModes, storedCursors, target, remote) {
  return {
    finish: typeModes.finish === 'delta'
      ? `delta:${remote.finishHistoryMode || 'history'}`
      : `full:${remote.finishHistoryMode || 'baseline-unavailable'}`,
    material: typeModes.material === 'delta'
      ? `delta:local-baseline+cursor-${Number(storedCursors.material || 0)}`
      : `full:cursor-${Number(storedCursors.material || 0)}-snapshot-${target.materialRecords?.length || 0}`,
    photo: typeModes.photo === 'delta'
      ? `delta:local-baseline+cursor-${Number(storedCursors.photo || 0)}`
      : `full:cursor-${Number(storedCursors.photo || 0)}-snapshot-${target.photoRecords?.length || 0}`
  };
}

async function migrateLegacyVisualPhotoMetadata(project) {
  if (!project?.projectId || project.isSample) return { migrated: 0 };

  const finishRecords = finishRecordStore.exportSnapshot();
  let migrated = 0;

  for (const photo of photoRecordStore.exportSnapshot()) {
    if (photo.deleted || photo.photoType !== 'visual') continue;
    const result = resolveVisualPhotoMetadata(photo, finishRecords);
    if (!result.changedFields.length) continue;

    const stored = photoRecordStore.set(result.record);
    await persistPhotoForProject(project, stored, 'visual-photo-metadata-backfill');
    migrated += 1;
  }

  if (migrated) {
    saveProjectSnapshot({
      project,
      finishRecords: finishRecordStore.exportSnapshot(),
      materialRecords: materialRecordStore.exportSnapshot(),
      photoRecords: photoRecordStore.exportSnapshot(),
      source: 'visual-photo-metadata-backfill'
    });
  }

  syncDiagnosticLog('VISUAL_PHOTO_METADATA_MIGRATION', {
    projectId: project.projectId,
    migrated
  });
  return { migrated };
}

async function resolveTemporaryProjectNoCollision(project) {
  if (!project?.isTemporary || !canUseFirestore()) return project;
  const match = /^(\d{6})-\d+$/.exec(String(project.projectNo || ''));
  if (!match) return project;

  const dateCode = match[1];
  try {
    const remoteEntries = await getRemoteTemporaryProjectEntries(
      dateCode,
      project.environment === 'test' ? 'test' : 'production'
    );
    const conflict = remoteEntries.some((item) =>
      String(item.projectNo || '') === String(project.projectNo || '')
      && String(item.projectId || '') !== String(project.projectId || '')
    );
    if (!conflict) return project;

    const localProjects = getProjectList()
      .filter((item) => String(item.projectId || '') !== String(project.projectId || ''));
    const nextProjectNo = nextTemporaryProjectNo(
      dateCode,
      localProjects,
      remoteEntries.map((item) => item.projectNo)
    );
    const projectUpdate = updateProjectFieldsWithStatus(project.projectId, { projectNo: nextProjectNo });
    if (!projectUpdate.persisted) {
      throw new Error('仮案件番号の再採番を端末へ保存できませんでした。');
    }
    const nextProject = projectUpdate.project || {
      ...project,
      projectNo: nextProjectNo
    };
    boardSettingsStore.applyProjectMetadata(nextProject);
    syncDiagnosticLog('TEMP_PROJECT_NO_REASSIGNED', {
      projectId: project.projectId,
      before: project.projectNo,
      after: nextProjectNo
    });
    return nextProject;
  } catch (error) {
    syncDiagnosticLog('TEMP_PROJECT_NO_COLLISION_CHECK_ERROR', {
      projectId: project.projectId,
      projectNo: project.projectNo,
      message: error?.message || String(error)
    });
    return project;
  }
}

/**
 * オフライン編集直後の端末終了でも、IndexedDBの保存済み写真を案件へ復元する。
 * 古い端末キャッシュは優先せず、既存のfieldEditedAt競合解決を使う。
 */
async function recoverCommittedLocalPhotos(target) {
  const projectId = String(target?.project?.projectId || '');
  if (!projectId) return;
  let cached;
  try {
    cached = await getSavedCameraPhotosForProject(projectId);
  } catch (error) {
    console.warn('写真の端末内復元候補を読み込めませんでした', error);
    return;
  }
  const byId = new Map((target.photoRecords || [])
    .filter((record) => record?.photoId)
    .map((record) => [String(record.photoId), record]));
  let recovered = 0;
  cached.forEach(({ localBlobUploadStatus, ...local }) => {
    const id = String(local.photoId || '');
    if (!id) return;
    const previous = byId.get(id);
    // 新規写真は画像未送信の場合だけ復元する。送信済みの古い端末写真を復活させない。
    if (!previous && localBlobUploadStatus !== 'pending') return;
    const lastEdited = (record) => Math.max(
      Date.parse(record?.lastEditedAt || record?.capturedAt || '') || 0,
      ...Object.values(record?.fieldEditedAt || {}).map((value) => Number(value) || 0)
    );
    const localEditedAt = lastEdited(local);
    const previousEditedAt = lastEdited(previous);
    if (previous && localEditedAt <= previousEditedAt) return;
    const merged = previous
      ? mergeRecordByFieldEditedAt('photo', previous, local, { prefer: 'incoming' }).record
      : local;
    if (previous && sameMergedBusinessRecord('photo', previous, merged)) return;
    byId.set(id, merged);
    putUnsent({
      projectId,
      environment: target.project?.environment === 'test' ? 'test' : 'production',
      recordType: 'photo', recordId: id, operation: 'set', record: merged
    });
    recovered += 1;
  });
  if (recovered) {
    target.photoRecords = [...byId.values()];
    syncDiagnosticLog('PHOTO_LOCAL_RESTART_RECOVERY', { projectId, recovered });
  }
}

async function openFirestoreProjectSession(target) {
  const token = ++activeProjectStreamToken;
  await recoverCommittedLocalPhotos(target);
  if (token !== activeProjectStreamToken) return target;

  // Snapshotより新しい未送信Recordを全種別へ重ねた状態を、オンライン/オフライン共通の復元基準にする。
  target = restoreLocalProjectSnapshotWithUnsent(target);
  let project = target.project;
  // M-07: 案件metadata未確定時はRecord未送信の自動再送を止める。
  // 後段でも参照するため、Firestore可否ブロックの外でsession全体の状態として保持する。
  let projectQueueReady = true;
  syncDiagnosticLog('SYNC_OPEN_START', {
    projectId: project?.projectId || '',
    projectName: project?.projectName || ''
  });

  if (canUseFirestore()) {
    project = await resolveTemporaryProjectNoCollision(project);
    if (token !== activeProjectStreamToken) return target;
    target.project = project;

    const projectQueueResult = await syncQueuedProjectMetadataOnRecovery(project);
    if (token !== activeProjectStreamToken) return target;
    projectQueueReady = projectQueueResult?.ok !== false;
    syncDiagnosticLog('PROJECT_UNSENT_RECOVERY_RESULT', {
      projectId: project.projectId,
      ...projectQueueResult
    });

    try {
      const remoteProject = await readProjectMetadataForProject(project);
      if (token !== activeProjectStreamToken) return target;
      if (!remoteProject) {
        const createResult = await persistProjectMetadataForProject(project, { initializeChangeLog: true });
        projectQueueReady = createResult?.ok !== false;
        syncDiagnosticLog('PROJECT_METADATA_MISSING_RECREATED', {
          projectId: project.projectId,
          ok: Boolean(createResult?.ok),
          queued: Boolean(createResult?.queued),
          reason: createResult?.reason || ''
        });
        if (token !== activeProjectStreamToken) return target;
      }
      if (remoteProject) {
        const localProjectPatch = listUnsent({ projectId: project.projectId })
          .find((item) => item.recordType === 'project')?.record || {};
        project = {
          ...project,
          ...remoteProject,
          ...localProjectPatch,
          ...(localProjectPatch.boardSettings ? { boardSettings: { ...(remoteProject.boardSettings || {}), ...localProjectPatch.boardSettings } } : {}),
          buildings: { ...(project.buildings || {}), ...(remoteProject.buildings || {}), ...(localProjectPatch.buildings || {}) },
          projectId: project.projectId,
          environment: project.environment || remoteProject.environment || 'production'
        };
        target.project = project;
        const metadataSave = updateProjectFieldsWithStatus(project.projectId, project);
        if (!metadataSave.persisted) {
          const error = new Error('受信した案件情報を端末へ保存できませんでした。');
          error.name = 'ProjectMetadataStorageError';
          throw error;
        }
        project = metadataSave.project || project;
        target.project = project;
        const metadataC8 = await reconcileC8AppProjectSession(project.projectId);
        project = metadataC8.snapshot.project;
        target.project = project;
        syncDiagnosticLog('PROJECT_METADATA_INITIAL_APPLY', {
          projectId: project.projectId,
          projectNo: project.projectNo,
          projectName: project.projectName
        });
      }
    } catch (error) {
      syncDiagnosticLog('PROJECT_METADATA_INITIAL_READ_ERROR', {
        projectId: project?.projectId || '',
        message: error?.message || String(error)
      });
      if (error?.name === 'ProjectMetadataStorageError') throw error;
    }
  }

  const syncMeta = target.syncMeta || getProjectSyncMeta(project.projectId) || {};
  const storedCursors = normalizeProjectRecordCursors(syncMeta.recordCursors || {});
  const finishChangeCursor = normalizeProjectFinishChangeCursor(syncMeta.finishChangeCursor);
  const legacyLastSyncedAt = Number(syncMeta.lastSyncedAt || 0);
  const cursors = storedCursors;
  const hasSyncHistory = Boolean(syncMeta.hasSyncedOnce || legacyLastSyncedAt > 0);
  const hasFinishBaseline = Array.isArray(target.finishRecords) && target.finishRecords.length > 0;
  const useLocalSnapshot = hasSyncHistory && hasFinishBaseline;

  syncDiagnosticLog('SYNC_BASELINE_CHECK', {
    projectId: project.projectId,
    hasSyncHistory,
    hasFinishBaseline,
    useLocalSnapshot,
    finishSnapshotCount: target.finishRecords?.length || 0,
    materialSnapshotCount: target.materialRecords?.length || 0,
    photoSnapshotCount: target.photoRecords?.length || 0,
    storedCursors,
    finishChangeCursor,
    reason: useLocalSnapshot
      ? 'sync-history-and-finish-baseline'
      : (!hasSyncHistory ? 'no-sync-history' : 'no-finish-baseline')
  });

  setSyncBaseline(latestCursorValue(cursors));
  if (useLocalSnapshot) await openProjectSession(target);

  if (!canUseFirestore()) {
    if (!useLocalSnapshot) await openProjectSession(target);
    markLocalOnly();
    return target;
  }

  markConnecting();
  beginFirestoreActivity();

  try {
    syncDiagnosticLog('SYNC_CATCHUP_START', { projectId: project.projectId, useLocalSnapshot });
    let remote = null;
    let typeModes = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      remote = await readProjectRecordsForProject(project, {
        cursors: useLocalSnapshot ? cursors : null,
        finishChangeCursor: useLocalSnapshot ? finishChangeCursor : null,
        baseRecords: useLocalSnapshot ? {
          finishRecords: finishRecordStore.exportSnapshot(),
          materialRecords: materialRecordStore.exportSnapshot(),
          photoRecords: photoRecordStore.exportSnapshot()
        } : null
      });
      typeModes = remote.typeModes || {
        finish: remote.mode,
        material: remote.mode,
        photo: remote.mode
      };

      const hasFullReplacement = Object.values(typeModes).some((mode) => mode === 'full');
      const currentUnsentRevision = getUnsentQueueRevision();
      const stableForApply = !useLocalSnapshot
        || !hasFullReplacement
        || currentUnsentRevision === Number(remote.unsentRevision || 0);

      if (stableForApply) break;

      syncDiagnosticLog('SYNC_CATCHUP_RETRY_LOCAL_EDIT', {
        projectId: project.projectId,
        attempt,
        readUnsentRevision: Number(remote.unsentRevision || 0),
        currentUnsentRevision,
        typeModes
      });

      if (attempt === 3) {
        const error = new Error('同期復元中に端末編集が続いたため、ローカル変更を保護して同期適用を中止しました。');
        error.name = 'ProjectCatchupLocalEditRaceError';
        throw error;
      }
    }
    syncDiagnosticLog('SYNC_TYPE_READ_PLAN', {
      projectId: project.projectId,
      typeModes,
      reasons: typeModeReasons(typeModes, storedCursors, target, remote),
      snapshotCounts: {
        finish: target.finishRecords?.length || 0,
        material: target.materialRecords?.length || 0,
        photo: target.photoRecords?.length || 0
      },
      cursors: storedCursors
    });
    syncDiagnosticLog('SYNC_CATCHUP_RESULT', {
      projectId: project.projectId,
      mode: remote.mode,
      typeModes,
      changes: remote.changes?.length || 0,
      finishRecords: remote.finishRecords?.length || 0,
      materialRecords: remote.materialRecords?.length || 0,
      photoRecords: remote.photoRecords?.length || 0,
      finishHistoryMode: remote.finishHistoryMode || '',
      finishCachePersisted: remote.finishCachePersisted !== false
    });
    if (token !== activeProjectStreamToken) {
      syncDiagnosticLog('SYNC_CATCHUP_DISCARDED_TOKEN', {
        projectId: project.projectId,
        token,
        activeProjectStreamToken
      });
      return target;
    }

    if (!useLocalSnapshot) {
      const restored = {
        project,
        finishRecords: remote.finishRecords?.length ? remote.finishRecords : target.finishRecords,
        materialRecords: remote.materialRecords || target.materialRecords,
        photoRecords: remote.photoRecords || target.photoRecords || [],
        syncMeta: {
          ...(target.syncMeta || {}),
          recordCursors: normalizeProjectRecordCursors(remote.cursors),
          finishChangeCursor: remote.finishCachePersisted === false
            ? normalizeProjectFinishChangeCursor(target.syncMeta?.finishChangeCursor)
            : normalizeProjectFinishChangeCursor(remote.finishChangeCursor),
          lastSyncedAt: Number(remote.lastSyncedAt || 0),
          hasSyncedOnce: true,
          lastSyncCompletedAt: Date.now()
        },
        source: 'initial-firestore-restore'
      };
      const restoredSave = await saveProjectSnapshotWithVerifiedMirror(restored);
      if (!restoredSave.persisted) {
        const error = new Error('Firestoreから受信した案件データを端末へ保存できませんでした。同期位置は更新していません。');
        error.name = 'ProjectSnapshotStorageError';
        throw error;
      }
      await openProjectSession(restored);
      await refreshMaterialUsageDerivedFields('remote-rebuild');
      refreshMaterialList();
    } else {
      let replacedFullType = false;
      const fullImpact = createFullTypeProjectViewImpact(typeModes, remote.photoRecords || []);

      if (typeModes.material === 'full') {
        materialRecordStore.replaceAll(remote.materialRecords || [], { notify: false });
        replacedFullType = true;
      }
      if (typeModes.photo === 'full') {
        photoRecordStore.replaceAll(remote.photoRecords || [], { notify: false });
        replacedFullType = true;
      }
      if (typeModes.finish === 'full') {
        finishRecordStore.replaceAll(remote.finishRecords || [], { notify: false });
        replacedFullType = true;
        // finish全件復元に伴う建材の使用箇所等を、画面振り分けより先に最新化する。
        refreshMaterialUsageDerivedFields('remote-rebuild', { persist: false });
      }

      let receiveApplyResult = { durable:true };
      if (remote.changes?.length) {
        receiveApplyResult = await applyProjectRecordChanges(project, remote.changes);
        if (!receiveApplyResult.durable) {
          const error = new Error('Firestore差分を端末へ保存できませんでした。同期位置は更新していません。');
          error.name = 'ProjectSnapshotStorageError';
          throw error;
        }
      }

      if (replacedFullType) {
        const fullSave = await saveProjectSnapshotWithVerifiedMirror({
          project,
          finishRecords: finishRecordStore.exportSnapshot(),
          materialRecords: materialRecordStore.exportSnapshot(),
          photoRecords: photoRecordStore.exportSnapshot(),
          source: 'catchup-full-type-replace'
        });
        if (!fullSave.persisted) {
          const error = new Error('Firestore全件復元結果を端末へ保存できませんでした。同期位置は更新していません。');
          error.name = 'ProjectSnapshotStorageError';
          throw error;
        }
        const c8State = await reconcileC8AppProjectSession(project.projectId);
        finishRecordStore.replaceAll(c8State.snapshot.finishRecords,{notify:false});
        materialRecordStore.replaceAll(c8State.snapshot.materialRecords,{notify:false});
        photoRecordStore.replaceAll(c8State.snapshot.photoRecords,{notify:false});
        // full取得でも全画面refreshへ戻さない。置換されたRecord種別の影響だけを反映する。
        refreshProjectViewsForChanges(fullImpact);
      }
    }

    if (token !== activeProjectStreamToken) return target;
    await migrateLegacyVisualPhotoMetadata(project);

    // M-06: 旧案件でFirestoreにboardSettingsがまだ無い場合だけ、
    // 現端末の従来localStorage看板設定を正本へ1回昇格する。
    if (!project.boardSettings) {
      const cachedBoard = boardSettingsStore.get();
      const migratedBoard = {
        surveyDate: String(cachedBoard.surveyDate || ''),
        surveyor: String(cachedBoard.surveyor || ''),
        subjectText: String(cachedBoard.subjectText || project.projectName || ''),
        addressText: String(cachedBoard.addressText || project.address || ''),
        subjectFontSize: Number(cachedBoard.subjectFontSize) || 18,
        addressFontSize: Number(cachedBoard.addressFontSize) || 17
      };
      project = {
        ...project,
        surveyDate: migratedBoard.surveyDate,
        surveyor: migratedBoard.surveyor,
        boardSettings: migratedBoard
      };
      target.project = project;
      const boardMetadataSave = updateProjectFieldsWithStatus(project.projectId, project);
      if (!boardMetadataSave.persisted) {
        throw new Error('看板設定の移行内容を端末へ保存できませんでした。');
      }
      project = boardMetadataSave.project || project;
      target.project = project;
      const boardC8 = await reconcileC8AppProjectSession(project.projectId);
      project = boardC8.snapshot.project;
      target.project = project;
      try {
        const migrateResult = await persistProjectMetadataForProject(project, { patch: {
          surveyDate: migratedBoard.surveyDate,
          surveyor: migratedBoard.surveyor,
          boardSettings: migratedBoard
        } });
        if (migrateResult?.ok) {
          syncDiagnosticLog('PROJECT_METADATA_BOARD_MIGRATED', {
            projectId: project.projectId
          });
        } else {
          syncDiagnosticLog('PROJECT_METADATA_BOARD_MIGRATE_QUEUED', {
            projectId: project.projectId,
            reason: migrateResult?.reason || 'write-failed'
          });
        }
      } catch (error) {
        syncDiagnosticLog('PROJECT_METADATA_BOARD_MIGRATE_ERROR', {
          projectId: project.projectId,
          message: error?.message || String(error)
        });
      }
    }

    if (token !== activeProjectStreamToken) return target;
    const recordQueueResult = projectQueueReady
      ? await syncQueuedRecordsOnRecovery(project)
      : {
          ok: false,
          skipped: true,
          reason: 'project-metadata-not-confirmed'
        };
    syncDiagnosticLog('RECORD_UNSENT_RECOVERY_RESULT', {
      projectId: project.projectId,
      ...recordQueueResult
    });

    const caughtUpCursors = normalizeProjectRecordCursors(remote.cursors || cursors);
    const durableFinishChangeCursor = remote.finishCachePersisted === false
      ? (finishChangeCursor || null)
      : (remote.finishChangeCursor || finishChangeCursor || null);
    const progressResult = persistProjectSyncProgress(project.projectId, {
      recordCursors: caughtUpCursors,
      finishChangeCursor: durableFinishChangeCursor,
      completed: true,
      source: 'catchup'
    });
    if (!progressResult.persisted) {
      const error = new Error('同期位置を端末へ保存できませんでした。次回は前回位置から再取得します。');
      error.name = 'ProjectSyncCursorStorageError';
      throw error;
    }
    await reconcileC8AppProjectSession(project.projectId);

    const deviceContactResult = await recordProjectSyncDeviceContact(
      project,
      progressResult.finishChangeCursor
    );
    if (deviceContactResult?.ok !== false) {
      await cleanupProjectFinishChangeLogIfDue(project);
    } else {
      syncDiagnosticLog('CHANGELOG_CLEANUP_SKIP_DEVICE_TOUCH_FAILED', {
        projectId: project.projectId
      });
    }

    const serverReadyTypes = new Set();
    const sessionFinishChangeCursor = normalizeProjectFinishChangeCursor(
      remote.finishChangeCursor || finishChangeCursor
    );
    syncDiagnosticLog('SYNC_LISTENER_START', {
      projectId: project.projectId,
      caughtUpCursors,
      finishChangeCursor: sessionFinishChangeCursor,
      durableFinishChangeCursor: progressResult.finishChangeCursor
    });
    const stop = subscribeRealtimeProjectRecordsForProject(project, {
      afterByType: caughtUpCursors,
      finishChangeCursor: sessionFinishChangeCursor,
      onFinishCursor: async (cursor) => {
        syncDiagnosticLog('SYNC_FINISH_CURSOR_ADVANCE', { projectId: project.projectId, cursor });
        if (token !== activeProjectStreamToken) return;
        const result = updateProjectFinishChangeCursor(project.projectId, cursor);
        if (result?.persisted === false) {
          markError(new Error('finish同期位置を端末へ保存できませんでした。'));
          return result;
        }
        try { await reconcileC8AppProjectSession(project.projectId); }
        catch (error) { return {persisted:false,error}; }
        return result;
      },
      onState: ({ recordType, fromCache }) => {
        syncDiagnosticLog('SYNC_LISTENER_STATE', {
          projectId: project.projectId,
          recordType,
          fromCache
        });
        if (token !== activeProjectStreamToken || !canUseFirestore()) return;
        if (fromCache) {
          serverReadyTypes.delete(recordType);
          if (navigator.onLine !== false) markReconnecting();
          return;
        }
        serverReadyTypes.add(recordType);
        if (serverReadyTypes.size === 3) {
          markReady(latestCursorValue(getProjectRecordCursors(project.projectId)));
        }
      },
      onChanges: async (changes, streamMeta = {}) => {
        syncDiagnosticLog('SYNC_LISTENER_CHANGES', {
          projectId: project.projectId,
          count: changes?.length || 0,
          types: (changes || []).map((change) => `${change.recordType}:${change.changeType}`)
        });
        if (token !== activeProjectStreamToken) return { durable:false };
        beginFirestoreActivity();
        try {
          const applyResult = await applyProjectRecordChanges(project, changes);
          syncDiagnosticLog('SYNC_LISTENER_APPLY_RESULT', {
            projectId: project.projectId,
            ...applyResult
          });
          if (!applyResult.durable) {
            markError(new Error('受信差分を端末へ保存できませんでした。同期位置は更新していません。'));
            return applyResult;
          }
          if (streamMeta.recordType === 'finish' && applyResult.finishCachePersisted === false) {
            markError(new Error('finish疎保存cacheを端末へ保存できませんでした。finish同期位置は更新していません。'));
          }
          const nextCursors = newestCursorsFromChanges(
            changes,
            getProjectRecordCursors(project.projectId)
          );
          const cursorResult = updateProjectRecordCursors(project.projectId, nextCursors, {
            source: 'listener-received-changes'
          });
          if (!cursorResult.persisted) {
            markError(new Error('受信差分の同期位置を端末へ保存できませんでした。'));
            return { ...applyResult, durable:false, cursorPersisted:false };
          }
          try { await reconcileC8AppProjectSession(project.projectId); }
          catch (error) {
            markError(error);
            return {...applyResult,durable:false,cursorPersisted:false,error};
          }
          return { ...applyResult, cursorPersisted:true };
        } finally {
          endFirestoreActivity(newestProjectChangeUpdatedAt(changes));
        }
      },
      onError: (error) => {
        syncDiagnosticLog('SYNC_LISTENER_ERROR', {
          projectId: project.projectId,
          message: error?.message || String(error)
        });
        if (token !== activeProjectStreamToken) return;
        markError(error);
      }
    });

    const stopMetadata = subscribeProjectMetadataForProject(project, {
      onProject: async (remoteProject) => {
        try {
          if (token !== activeProjectStreamToken) return;
          const current = getCurrentProject();
          if (!current?.projectId || current.projectId !== project.projectId) return;
          const localProjectPatch = listUnsent({ projectId: project.projectId })
            .find((item) => item.recordType === 'project')?.record || {};
          const projectUpdate = updateProjectFieldsWithStatus(project.projectId, {
            ...remoteProject,
            ...localProjectPatch,
            ...(localProjectPatch.boardSettings ? { boardSettings: { ...(remoteProject.boardSettings || {}), ...localProjectPatch.boardSettings } } : {}),
            buildings: { ...(current.buildings || {}), ...(remoteProject.buildings || {}), ...(localProjectPatch.buildings || {}) },
            projectId: project.projectId,
            environment: project.environment
          });
          if (!projectUpdate.persisted) {
            markError(new Error('受信した案件情報を端末へ保存できませんでした。'));
            return;
          }
          let nextProject = projectUpdate.project;
          try {
            const c8State = await reconcileC8AppProjectSession(project.projectId);
            nextProject = c8State.snapshot.project;
          } catch (error) {
            markError(error);
            return;
          }
          if (!nextProject) return;
          // 他端末で追加された空欄の棟も、メタデータ受信時にローカル構造へ復元する。
          const remoteAddedBuilding = Object.keys(nextProject.buildings || {})
            .some((id) => !Object.prototype.hasOwnProperty.call(current.buildings || {}, id));
          if (remoteAddedBuilding) {
            ensureDeclaredBuildingFinishRecords(nextProject);
            if (!await saveCurrentProjectSession()) {
              markError(new Error('追加された棟を端末へ保存できませんでした。'));
              return;
            }
          }
          if (token !== activeProjectStreamToken || getCurrentProject()?.projectId !== project.projectId) return;
          boardSettingsStore.applyProjectMetadata(nextProject);
          refreshSettingsTab();
          syncDiagnosticLog('PROJECT_METADATA_REALTIME_APPLY', {
            projectId: project.projectId,
            projectNo: nextProject.projectNo,
            projectName: nextProject.projectName
          });
        } catch (error) {
          if (token === activeProjectStreamToken) markError(error);
        }
      },
      onState: ({ fromCache }) => {
        syncDiagnosticLog('PROJECT_METADATA_LISTENER_STATE', {
          projectId: project.projectId,
          fromCache
        });
      },
      onError: (error) => {
        syncDiagnosticLog('PROJECT_METADATA_LISTENER_ERROR', {
          projectId: project.projectId,
          message: error?.message || String(error)
        });
      }
    });

    stopActiveProjectRecords = () => {
      syncDiagnosticLog('SYNC_LISTENER_STOP', { projectId: project.projectId });
      stopMetadata();
      stop();
    };
    syncDiagnosticLog('SYNC_OPEN_READY', { projectId: project.projectId });
    return getProject(project.projectId) || target;
  } catch (error) {
    syncDiagnosticLog('SYNC_OPEN_ERROR', {
      projectId: project.projectId,
      message: error?.message || String(error)
    });
    if (token === activeProjectStreamToken) markError(error);
    throw error;
  } finally {
    if (token === activeProjectStreamToken) {
      endFirestoreActivity(latestCursorValue(getProjectRecordCursors(project.projectId)));
    }
  }
}

/**
 * 案件ID指定で案件を開く公開入口。ローカル案件情報を解決し、sample/Firestore案件など種別に応じたsession開始へ振り分ける。
 */
export async function openProjectById(projectId) {
  const targetId = String(projectId || '');
  const current = getCurrentProject();
  if (!targetId || targetId === current?.projectId) return;

  if (!(await saveCurrentProjectSessionWithStatus()).persisted) {
    window.alert('現在の案件データを端末へ保存できませんでした。案件を切り替えずに保持します。');
    return;
  }
  if (getCurrentProject()?.projectId !== current?.projectId) return;
  stopProjectRecordStream();
  const target = getProject(targetId);
  if (!target) return;

  try {
    if (target.project?.isSample) {
      await openProjectSession(target);
      markLocalOnly();
    } else {
      await openFirestoreProjectSession(target);
    }
  } catch (error) {
    stopProjectRecordStream();
    markError(error);
    console.error('[v0.1.6.5F] Firestore案件購読失敗', error);
    window.alert('Firestoreから案件を読み込めませんでした。通信状態を確認してください。端末内の状態は保持されています。');
  }
}

/**
 * オフラインからネットワーク復帰した時、現在案件の差分取得とRealtime購読を再開する。手動オフライン中は復帰しない。
 */
async function recoverCurrentProjectAfterNetworkReturn() {
  if (!canUseFirestore()) return;
  const current = getCurrentProject();
  if (!current?.projectId || current.isSample) return;

  if (!(await saveCurrentProjectSessionWithStatus()).persisted) {
    markError(new Error('通信復帰前の案件データの端末保存に失敗しました。'));
    return;
  }
  const target = getProject(current.projectId);
  if (!target) return;

  stopProjectRecordStream();
  try {
    await openFirestoreProjectSession(target);
  } catch (error) {
    console.error('[v0.1.6.5F] 通信復帰後の差分回収失敗', error);
    markError(error);
  }
}

/**
 * ユーザー指定の手動オフライン状態を切り替える。ON時はRealtime購読を止め、OFF時は現在案件の同期回復を試みる。
 */
export async function setProjectManualOfflineMode(enabled) {
  const next = Boolean(enabled);
  const current = getCurrentProject();

  if (next) {
    if (!(await saveCurrentProjectSessionWithStatus()).persisted) {
      throw new Error('建材の保存が完了してからオフラインモードを切り替えてください。');
    }
    stopProjectRecordStream();
    setManualOffline(true);
    return;
  }

  if (!(await saveCurrentProjectSessionWithStatus()).persisted) {
    throw new Error('案件データの端末保存に失敗しました。');
  }
  setManualOffline(false);
  if (!current?.projectId || current.isSample) {
    markLocalOnly();
    return;
  }

  const target = getProject(current.projectId);
  if (!target) return;
  stopProjectRecordStream();
  await openFirestoreProjectSession(target);
}

/**
 * アプリ起動時に現在案件の初期session状態を確定する。前回案件の復元や初期表示の基準を作る。
 */
export async function captureInitialProjectSession() {
  return saveCurrentProjectSessionWithStatus();
}

/**
 * 案件管理機能の初期化入口。ネットワークイベント・Store連携・初期案件sessionを一度だけ設定する。
 */
export function initializeProjectManagement() {
  if (getCurrentProject()?.isSample) markLocalOnly();

  if (document.documentElement.dataset.manualOfflineEventBound !== '1') {
    document.documentElement.dataset.manualOfflineEventBound = '1';
    window.addEventListener('chousa:manual-offline-change', (event) => {
      setProjectManualOfflineMode(Boolean(event.detail?.enabled)).catch((error) => {
        console.error('[v0.1.6.5F] オフラインモード切替失敗', error);
        window.alert('オフラインモードを切り替えられませんでした。');
      });
    });
  }

  if (document.documentElement.dataset.firestoreNetworkRecoveryBound !== '1') {
    document.documentElement.dataset.firestoreNetworkRecoveryBound = '1';
    window.addEventListener('offline', async () => {
      syncDiagnosticLog('BROWSER_OFFLINE_EVENT', {
        projectId: getCurrentProject()?.projectId || ''
      });
      if (isManualOffline()) return;
      try {
        const saved = await saveCurrentProjectSessionWithStatus();
        if (!saved.persisted) markError(new Error('圏外移行前の端末保存に失敗しました。'));
      } catch (error) {
        markError(error);
      } finally {
        stopProjectRecordStream();
      }
    });
    window.addEventListener('online', () => {
      syncDiagnosticLog('BROWSER_ONLINE_EVENT', {
        projectId: getCurrentProject()?.projectId || ''
      });
      void recoverCurrentProjectAfterNetworkReturn();
    });
  }
}
