/**
 * src/js/projects/project-session.js
 * 案件を開く／閉じる共通入口。Firestore／OneDriveの取得処理は持たない。
 */
import * as finishRecordStore from '../store/finish-record-store.js';
import * as materialRecordStore from '../store/material-record-store.js';
import * as photoRecordStore from '../store/photo-record-store.js';
import { getCurrentProject, saveProjectSnapshotWithStatus, setCurrentProject } from './project-store.js';
import { setProject } from '../finish-table/finish-table-state.js';
import { ensureDeclaredBuildingFinishRecords } from './project-building-service.js';
import { refreshFinishTableFromStores, resetFinishTableForProject } from '../finish-table/finish-table-controller.js';
import {
  requestFinishTableExternalRefresh,
  resetFinishTableExternalRefresh
} from '../finish-table/finish-table-refresh-guard.js';
import { resetFinishTableScrollState } from '../finish-table/finish-table-scroll-state.js';
import { prepareMaterialListProjectData, refreshMaterialList } from '../materials/material-list-controller.js';
import { hasPendingMaterialEdits } from '../materials/material-list-persistence.js';
import { refreshMaterialOperations } from '../materials/material-operations-controller.js';
import { refreshRecordView } from '../record-view/record-view-controller.js';
import { refreshPhotoTab, resetPhotoUiStateForProject } from '../photos/photo-controller.js';
import { refreshPhotoForImpact, initializePhotoRefreshOnTabActivation } from '../photos/photo-refresh-policy.js';
import { refreshSettingsTab } from '../settings/settings-controller.js';
import { renderOutputTab } from '../output/output-controller.js';
import * as boardSettingsStore from '../settings/board-settings-store.js';
import { activateProjectSyncStatus } from '../sync/sync-status.js';
import { openC8AppProjectSession, closeC8AppProjectSession, reconcileC8AppProjectSession } from './project-c8-app-session.js';

export async function saveCurrentProjectSessionWithStatus() {
  const project = getCurrentProject();
  if (!project?.projectId) return { snapshot: null, persisted: true, skipped: true };
  if (hasPendingMaterialEdits(project.projectId)) {
    return { snapshot: null, persisted: false, pendingMaterialEdit: true };
  }
  try {
    return await saveProjectSnapshotWithStatus({
      project,
      finishRecords: finishRecordStore.exportSnapshot(),
      materialRecords: materialRecordStore.exportSnapshot(),
      photoRecords: photoRecordStore.exportSnapshot(),
      source: 'current-project-session'
    });
  } catch (error) {
    console.error('案件セッションの端末保存に失敗しました', error);
    return { snapshot: null, persisted: false, error };
  }
}

// Keep the existing export contract for backup and diagnostic callers.
export async function saveCurrentProjectSession() {
  return (await saveCurrentProjectSessionWithStatus()).snapshot;
}

function refreshDerivedFinishInputIds() {
  const materials = new Map(
    materialRecordStore.exportSnapshot().map((record) => [String(record.materialId || ''), record])
  );
  const current = finishRecordStore.exportSnapshot();
  let changed = false;
  const next = current.map((record) => {
    const material = materials.get(String(record.materialId || ''));
    const inputId = material ? String(material.inputId ?? '') : '';
    if (String(record.inputId ?? '') === inputId) return record;
    changed = true;
    return { ...record, inputId };
  });
  if (changed) finishRecordStore.replaceAll(next, { notify: false });
}

/**
 * 案件開始時に必要なRecord整備は必ず完了し、表示中の画面だけを再描画する。
 * 非表示タブはそれぞれのtab-change handlerが最新Storeから再描画する。
 * 仕上表は案件開始直後の初期表示と構造の整合性を維持するため常に更新する。
 */
export async function refreshOpenProjectSessionViews() {
  await prepareMaterialListProjectData();
  refreshDerivedFinishInputIds();
  refreshFinishTableFromStores();

  const activeTab = document.querySelector('.tabs .tab[data-tab].active')?.dataset?.tab || 'finish';
  if (activeTab === 'materials') {
    refreshMaterialList();
    refreshMaterialOperations();
  }
  if (activeTab === 'records') refreshRecordView();
  if (activeTab === 'photos') refreshPhotoTab();
  if (activeTab === 'settings') refreshSettingsTab();
  if (activeTab === 'sync') renderOutputTab();
}

/**
 * Firestoreのリアルタイム変更を、影響する画面だけへ反映する。
 * Recordの受信・Store更新そのものはproject-controller.jsで完了済みとし、
 * ここではDOM更新の振り分けだけを担当する。
 */
export function refreshProjectViewsForChanges(impact = {}) {
  const finish = impact.finish || {};
  const material = impact.material || {};
  const photo = impact.photo || {};

  if (material.changed) refreshDerivedFinishInputIds();

  if (finish.changed || material.finishView) {
    requestFinishTableExternalRefresh(refreshFinishTableFromStores);
  }

  if (finish.materialView || material.changed) {
    refreshMaterialList();
    refreshMaterialOperations();
  }

  if (finish.changed || material.changed || photo.changed) {
    refreshRecordView();
  }

  const photoTypes = photo.photoTypes instanceof Set
    ? photo.photoTypes
    : new Set(photo.photoTypes || []);
  refreshPhotoForImpact({
    visual: Boolean(finish.photoVisual || material.photoVisual || photoTypes.has('visual')),
    sampling: Boolean(material.photoSampling || photoTypes.has('sampling')),
    force: Boolean(photo.forceRefresh)
  });
}

export async function openProjectSession({ project, finishRecords = [], materialRecords = [], photoRecords = [] }) {
  if (!project?.projectId) throw new Error('案件情報が正しくありません。');

  if (!project.isSample) {
    const durable = await openC8AppProjectSession(project.projectId);
    project = durable.snapshot.project;
    finishRecords = durable.snapshot.finishRecords;
    materialRecords = durable.snapshot.materialRecords;
    photoRecords = durable.snapshot.photoRecords;
  }

  resetFinishTableExternalRefresh();
  resetFinishTableScrollState();

  finishRecordStore.replaceAll(finishRecords, { notify: false });
  // 案件JSON・オフラインSnapshotに棟情報だけある場合も空欄構造を生成する。
  ensureDeclaredBuildingFinishRecords(project, { notify: false });
  materialRecordStore.replaceAll(materialRecords, { notify: false });
  photoRecordStore.replaceAll(photoRecords, { notify: false });

  resetPhotoUiStateForProject();

  setCurrentProject(project);
  activateProjectSyncStatus(project.projectId);
  boardSettingsStore.activateProject(project);
  setProject(project);

  resetFinishTableForProject();
  initializePhotoRefreshOnTabActivation();
  await refreshOpenProjectSessionViews();

  return project;
}

export async function closeProjectSession() {
  const closingProject = getCurrentProject();
  const closingProjectId = closingProject?.projectId || '';
  const saved = await saveCurrentProjectSessionWithStatus();
  if ((getCurrentProject()?.projectId || '') !== closingProjectId) return false;
  if (!saved.persisted) {
    window.alert(saved.pendingMaterialEdit
      ? '建材の保存が完了してから案件を閉じてください。'
      : '案件データの端末保存に失敗しました。案件を閉じずに保持します。');
    return false;
  }
  try {
    if (closingProjectId && !closingProject?.isSample) {
      await reconcileC8AppProjectSession(closingProjectId);
      await closeC8AppProjectSession(closingProjectId);
    }
  } catch (error) {
    console.error('C8案件セッションを閉じられませんでした', error);
    window.alert('IndexedDBの保存状態を確認できないため、案件を閉じずに保持します。');
    return false;
  }
  resetFinishTableExternalRefresh();
  resetFinishTableScrollState();
  resetPhotoUiStateForProject();
  setCurrentProject(null);
  activateProjectSyncStatus('');
  return true;
}
