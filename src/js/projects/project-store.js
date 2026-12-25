/**
 * src/js/projects/project-store.js
 *
 * 端末内の案件一覧と、案件ごとの3レコードSnapshot・同期メタ情報を保持する。
 * Firestoreを正本としつつ、案件切替・圏外継続・再起動後の復元に必要な
 * 端末内SnapshotをlocalStorageへ保存する。
 */

import { sampleProject, formatSampleProjectName } from '../demo/sample-project.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';

const LOCAL_PROJECTS_KEY = 'chousa-local-projects-v0161b';

let currentProject = null;
let projects = new Map();
const listeners = [];
let localSnapshotWriteError = null;
let localSnapshotReadError = null;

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

function loadLocalProjects() {
  try {
    const raw = localStorage.getItem(LOCAL_PROJECTS_KEY);
    const saved = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(saved)) throw new Error('案件一覧の形式が不正です。');
    const restored = new Map();
    for (const entry of saved) {
      const id = entry?.project?.projectId;
      if (typeof id !== 'string' || !id) throw new Error('案件IDが不正です。');
      if (entry.project.isSample) continue;
      if (restored.has(id)) throw new Error('案件IDが重複しています。');
      for (const [type, field] of [
        ['finishRecords', 'finishId'], ['materialRecords', 'materialId'], ['photoRecords', 'photoId']
      ]) {
        if (!Array.isArray(entry[type])) throw new Error(type + 'の形式が不正です。');
        const ids = entry[type].map(record => record?.[field]);
        if (ids.some(value => typeof value !== 'string' || !value)
          || new Set(ids).size !== ids.length) throw new Error(type + 'のIDが不正です。');
      }
      restored.set(id, cloneEntry(entry));
    }
    projects = restored;
  } catch (error) {
    // 読込失敗を「空の案件一覧」として保存すると旧データを上書きする。
    // この起動中は旧Snapshotを保持し、通常保存・同期位置の前進を止める。
    localSnapshotReadError = error?.message || String(error);
    localSnapshotWriteError = { source: 'load-local-projects', message: localSnapshotReadError, at: new Date().toISOString() };
    syncDiagnosticLog('LOCAL_SNAPSHOT_LOAD_ERROR', { message: localSnapshotReadError });
  }
}

function persistLocalProjects(source = 'unspecified') {
  try {
    if (localSnapshotReadError) throw new Error('端末Snapshotを読み取れませんでした: ' + localSnapshotReadError);
    const payload = Array.from(projects.values())
      .filter((entry) => !entry.project?.isSample)
      .map(cloneEntry);
    localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(payload));
    localSnapshotWriteError = null;
    syncDiagnosticLog('LOCAL_SNAPSHOT_PERSIST_OK', {
      source,
      projects: payload.map((entry) => ({
        projectId: entry.project?.projectId || '',
        finishCount: entry.finishRecords?.length || 0,
        materialCount: entry.materialRecords?.length || 0,
        photoCount: entry.photoRecords?.length || 0
      }))
    });
    return true;
  } catch (error) {
    localSnapshotWriteError = { source, message: error?.message || String(error), at: new Date().toISOString() };
    syncDiagnosticLog('LOCAL_SNAPSHOT_PERSIST_ERROR', { source, message: error?.message || String(error) });
    return false;
  }
}

/** The last local snapshot error, used by the storage warning UI. */
export function getLocalSnapshotWriteError() {
  return localSnapshotWriteError ? { ...localSnapshotWriteError } : null;
}

function notify() {
  listeners.slice().forEach((callback) => callback(getCurrentProject(), getProjectList()));
}

loadLocalProjects();
projects.set(sampleProject.projectId, {
  project: { ...sampleProject },
  finishRecords: [],
  materialRecords: [],
  photoRecords: [],
  syncMeta: {}
});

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
  const persisted = project.isSample ? true : persistLocalProjects(source);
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
 * 削除・統合など、端末永続化の成功確認が必要な重要操作向け入口。
 * Snapshot本体とlocalStorage永続化結果を同時に返す。
 */
export function saveProjectSnapshotWithStatus(options) {
  return saveProjectSnapshotInternal(options);
}

/** Operations requiring a durable snapshot must not continue on storage failure. */
export function requireProjectSnapshot(options) {
  const result = saveProjectSnapshotWithStatus(options);
  if (!result.persisted) {
    const error = new Error('案件データの端末保存に失敗しました。端末の保存状態を確認してください。');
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
    : persistLocalProjects('project-fields-update');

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
    : persistLocalProjects('sync-meta-update');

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

/** 容量整理用。案件Snapshotの削除保存に失敗したら元に戻す。 */
export function removeProjectWithStatus(projectId) {
  const id = String(projectId || '');
  if (!id || id === sampleProject.projectId) return { removed: false, persisted: false };
  const original = projects.get(id);
  if (!original) return { removed: false, persisted: false };
  projects.delete(id);
  const persisted = persistLocalProjects('storage-cleanup-project-remove');
  if (!persisted) projects.set(id, original);
  notify();
  return { removed: persisted, persisted };
}

export function removeProject(projectId) {
  const id = String(projectId || '');
  if (!id || id === sampleProject.projectId) return false;
  const deleted = projects.delete(id);
  if (deleted) {
    persistLocalProjects('project-remove');
    notify();
  }
  return deleted;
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
