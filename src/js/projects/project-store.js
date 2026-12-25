/**
 * src/js/projects/project-store.js
 *
 * 端末内の案件一覧と、案件ごとの3レコードSnapshot・同期メタ情報を保持する。
 * Firestoreを正本としつつ、案件切替・圏外継続・再起動後の復元に必要な端末内Snapshotを持つ。
 * ここはメモリ上のデータを管理し、IndexedDBへの書込は local-data/local-persistence.js が行う。
 * persisted: true は「保存対象として受け付けた」こと。保存完了は flushLocalData() で待つ。
 */

import { sampleProject, formatSampleProjectName } from '../demo/sample-project.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import {
  registerLocalDataSource, markLocalDataDirty, flushLocalData, getLocalDataError, subscribeLocalDataStatus
} from '../local-data/local-persistence.js';

let currentProject = null;
let projects = new Map();
const listeners = [];

function cloneRecords(records = []) {
  return records.map((record) => ({
    ...record,
    fieldEditedAt: { ...(record.fieldEditedAt || {}) },
    samplePart: Array.isArray(record.samplePart) ? [...record.samplePart] : record.samplePart
  }));
}

function cloneEntry(entry) {
  if (!entry) return null;
  return {
    project: { ...entry.project },
    finishRecords: cloneRecords(entry.finishRecords),
    materialRecords: cloneRecords(entry.materialRecords),
    photoRecords: cloneRecords(entry.photoRecords),
    syncMeta: { ...(entry.syncMeta || {}) }
  };
}

function persistProject(projectId, source = 'unspecified') {
  try {
    markLocalDataDirty(projectId, 'snapshot');
    return true;
  } catch (error) {
    syncDiagnosticLog('LOCAL_SNAPSHOT_PERSIST_ERROR', { source, projectId, message: error?.message || String(error) });
    return false;
  }
}

/** 端末への保存・読込の直近エラー。容量警告などの表示に使う。 */
export function getLocalSnapshotWriteError() {
  return getLocalDataError();
}

function notify() {
  listeners.slice().forEach((callback) => callback(getCurrentProject(), getProjectList()));
}

projects.set(sampleProject.projectId, {
  project: { ...sampleProject },
  finishRecords: [],
  materialRecords: [],
  photoRecords: [],
  syncMeta: {}
});

registerLocalDataSource('snapshot', {
  hydrate(entries) {
    entries.forEach((entry) => projects.set(entry.project.projectId, cloneEntry(entry)));
    notify();
  },
  read(projectId) {
    const entry = projects.get(projectId);
    return entry && !entry.project.isSample ? entry : null;
  }
});
// 保存エラーの発生・解消を、案件表示と同じ経路で画面へ伝える。
subscribeLocalDataStatus(() => notify());

export function getCurrentProject() {
  return currentProject ? { ...currentProject } : null;
}

export function setCurrentProject(project) {
  currentProject = project ? { ...project } : null;
  notify();
  return getCurrentProject();
}

export function getProject(projectId) {
  return cloneEntry(projects.get(String(projectId || '')));
}

export function getProjectList() {
  const entries = Array.from(projects.values()).map((entry) => ({ ...entry.project }));
  return entries.sort((a, b) => {
    if (a.isSample && !b.isSample) return -1;
    if (!a.isSample && b.isSample) return 1;
    return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
  });
}

function saveProjectSnapshotInternal({
  project,
  finishRecords = [],
  materialRecords = [],
  photoRecords = [],
  syncMeta = null,
  source = 'unspecified'
}) {
  if (!project?.projectId) return { snapshot: null, persisted: false };
  const previous = projects.get(project.projectId);
  syncDiagnosticLog('LOCAL_SNAPSHOT_BEFORE_SAVE', {
    source,
    projectId: project.projectId,
    previousFinishCount: previous?.finishRecords?.length || 0,
    previousMaterialCount: previous?.materialRecords?.length || 0,
    previousPhotoCount: previous?.photoRecords?.length || 0,
    nextFinishCount: finishRecords.length,
    nextMaterialCount: materialRecords.length,
    nextPhotoCount: photoRecords.length,
    nextMaterialIds: materialRecords.map((record) => String(record?.materialId || '')).filter(Boolean)
  });

  projects.set(project.projectId, {
    project: { ...project },
    finishRecords: cloneRecords(finishRecords),
    materialRecords: cloneRecords(materialRecords),
    photoRecords: cloneRecords(photoRecords),
    syncMeta: { ...(previous?.syncMeta || {}), ...(syncMeta || {}) }
  });
  const persisted = project.isSample ? true : persistProject(project.projectId, source);
  if (!persisted) {
    if (previous) projects.set(project.projectId, previous);
    else projects.delete(project.projectId);
  }
  syncDiagnosticLog('LOCAL_SNAPSHOT_AFTER_SAVE', {
    source,
    projectId: project.projectId,
    persisted,
    finishCount: finishRecords.length,
    materialCount: materialRecords.length,
    photoCount: photoRecords.length,
    materialIds: materialRecords.map((record) => String(record?.materialId || '')).filter(Boolean)
  });
  notify();
  return {
    snapshot: getProject(project.projectId),
    persisted
  };
}

/**
 * 既存互換のSnapshot保存入口。
 * 呼び出し側の既存契約を変えず、従来どおりSnapshot本体だけを返す。
 */
export function saveProjectSnapshot(options) {
  return saveProjectSnapshotInternal(options).snapshot;
}

/**
 * 保存を受け付けられたかどうかも必要な操作向けの入口。
 */
export function saveProjectSnapshotWithStatus(options) {
  return saveProjectSnapshotInternal(options);
}

/** 端末への保存が完了したことまで確認する。 */
export async function saveProjectSnapshotDurably(options) {
  const result = saveProjectSnapshotInternal(options);
  if (!result.persisted || options?.project?.isSample) return result;
  try {
    await flushLocalData(options.project.projectId);
    return result;
  } catch (error) {
    return { ...result, persisted: false, error };
  }
}

/** 端末への保存が完了しなければ、先へ進めない操作で使う。 */
export async function requireProjectSnapshot(options) {
  const id = String(options?.project?.projectId || '');
  const previous = projects.get(id);
  const result = await saveProjectSnapshotDurably(options);
  if (!result.persisted) {
    if (previous) projects.set(id, previous);
    else projects.delete(id);
    persistProject(id, 'require-snapshot-rollback');
    notify();
    const error = new Error('案件データの端末保存に失敗しました。端末の保存状態を確認してください。', { cause: result.error });
    error.name = 'ProjectSnapshotStorageError';
    throw error;
  }
  return result.snapshot;
}

export function updateProjectFieldsWithStatus(projectId, patch = {}) {
  const id = String(projectId || '');
  const entry = projects.get(id);
  if (!entry?.project) return { project:null, persisted:false };

  const previousProject = { ...entry.project };
  const previousCurrent = currentProject?.projectId === id ? { ...currentProject } : null;
  const nextProject = { ...entry.project, ...(patch || {}) };
  entry.project = nextProject;
  projects.set(id, entry);

  if (currentProject?.projectId === id) currentProject = { ...nextProject };
  const persisted = nextProject.isSample
    ? true
    : persistProject(id, 'project-fields-update');

  if (!persisted) {
    entry.project = previousProject;
    projects.set(id, entry);
    if (previousCurrent) currentProject = previousCurrent;
    syncDiagnosticLog('PROJECT_FIELDS_PERSIST_ROLLBACK', {
      projectId: id,
      attemptedKeys: Object.keys(patch || {})
    });
  }

  notify();
  return {
    project: { ...(persisted ? nextProject : previousProject) },
    persisted
  };
}

export function updateProjectFields(projectId, patch = {}) {
  return updateProjectFieldsWithStatus(projectId, patch).project;
}

export function getProjectSyncMeta(projectId) {
  return { ...(projects.get(String(projectId || ''))?.syncMeta || {}) };
}

export function updateProjectSyncMetaWithStatus(projectId, patch = {}) {
  const id = String(projectId || '');
  const entry = projects.get(id);
  if (!entry) return { syncMeta: null, persisted: false };

  const previousSyncMeta = { ...(entry.syncMeta || {}) };
  const nextSyncMeta = { ...previousSyncMeta, ...(patch || {}) };
  entry.syncMeta = nextSyncMeta;
  projects.set(id, entry);

  const persisted = entry.project?.isSample
    ? true
    : persistProject(id, 'sync-meta-update');

  if (!persisted) {
    entry.syncMeta = previousSyncMeta;
    projects.set(id, entry);
    syncDiagnosticLog('SYNC_META_PERSIST_ROLLBACK', {
      projectId: id,
      attemptedKeys: Object.keys(patch || {})
    });
  }

  notify();
  return {
    syncMeta: { ...(persisted ? nextSyncMeta : previousSyncMeta) },
    persisted
  };
}

export function updateProjectSyncMeta(projectId, patch = {}) {
  return updateProjectSyncMetaWithStatus(projectId, patch).syncMeta;
}

/** 案件を端末から消す。保存に失敗したら元に戻す。 */
export async function removeProjectWithStatus(projectId) {
  const id = String(projectId || '');
  if (!id || id === sampleProject.projectId) return { removed: false, persisted: false };
  const original = projects.get(id);
  if (!original) return { removed: false, persisted: false };
  projects.delete(id);
  let persisted = original.project?.isSample || persistProject(id, 'project-remove');
  if (persisted) {
    try { await flushLocalData(id); } catch { persisted = false; }
  }
  if (!persisted) {
    projects.set(id, original);
    persistProject(id, 'project-remove-rollback');
  }
  notify();
  return { removed: persisted, persisted };
}

export function ensureProject(project) {
  if (!project?.projectId) return null;
  if (!projects.has(project.projectId)) {
    saveProjectSnapshot({ project, source: 'ensure-project' });
  }
  return getProject(project.projectId);
}

export function subscribe(callback) {
  listeners.push(callback);
  return () => {
    const index = listeners.indexOf(callback);
    if (index >= 0) listeners.splice(index, 1);
  };
}

export function formatProjectLabel(project) {
  if (!project) return '案件未選択';
  if (project.isTutorial) return `［チュートリアル］${project.projectName || ''}`;
  if (project.isSample) return formatSampleProjectName(project);
  return [project.projectNo, project.projectName].filter(Boolean).join('　');
}
