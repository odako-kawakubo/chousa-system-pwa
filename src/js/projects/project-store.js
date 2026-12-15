/**
 * src/js/projects/project-store.js
 *
 * 端末内の案件一覧と、案件ごとの3レコードSnapshot・同期メタ情報を保持する。
 * Firestoreを正本としつつ、案件切替・圏外継続・再起動後の復元に必要な
 * 端末内SnapshotをlocalStorageへ保存する。
 */

import { sampleProject, formatSampleProjectName } from '../demo/sample-project.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import { scheduleParallelRecordMirror, getSharedParallelRecordMirror } from './record-persistence-parallel.js';
import { scheduleSnapshotMirrorAudit } from './project-snapshot-mirror-audit.js';
import { createDefaultProjectStorageTransitionGate } from './project-storage-transition-gate.js';

const LOCAL_PROJECTS_KEY = 'chousa-local-projects-v0161b';

let currentProject = null;
let projects = new Map();
const listeners = [];
let localSnapshotWriteError = null;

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
    const saved = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
    if (!Array.isArray(saved)) return;
    saved.forEach((entry) => {
      if (!entry?.project?.projectId || entry.project.isSample) return;
      projects.set(entry.project.projectId, cloneEntry(entry));
    });
  } catch (error) {
    syncDiagnosticLog('LOCAL_SNAPSHOT_LOAD_ERROR', { message: error?.message || String(error) });
  }
}

function persistLocalProjects(source = 'unspecified') {
  try {
    const payload = Array.from(projects.values())
      .filter((entry) => !entry.project?.isSample)
      .map(cloneEntry);
    localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(payload));
    localSnapshotWriteError = null;
    // B段階の並行保存はlocalStorageの確定後にのみ非同期起動。ACK/同期の判定に利用しない。
    try {
      if (typeof scheduleParallelRecordMirror === 'function') {
        void scheduleParallelRecordMirror(payload);
      }
    } catch {
      // 影の保存失敗で従来のlocalStorage保存成功を取り消してはならない。
    }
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

/**
 * C2後半: 通常のlocalStorage保存後、同じB段階キューを待ってIndexedDB復元一致を監査する。
 * 同期的なpersisted契約は維持し、IndexedDB障害でACK/カーソル判定を変えない。
 * 照合中に次の編集が入れば古い結果を破棄する（古いSnapshotで上書きしない）。
 */
export function saveProjectSnapshotWithMirrorCheck(options) {
  const result = saveProjectSnapshotWithStatus(options);
  if (!result.persisted || options?.project?.isSample) return result;
  try {
    void scheduleSnapshotMirrorAudit({
      mirror: getSharedParallelRecordMirror(),
      source: options.source || '',
      log: syncDiagnosticLog
    });
  } catch (error) {
    // IndexedDB非対応・初期化エラーでも、確定済みの旧Snapshotを失敗扱いにしない。
    syncDiagnosticLog('C2_MIRROR_AUDIT_ERROR', {
      source: options.source || '', message: error?.message || String(error)
    });
  }
  return result;
}

/**
 * C4段階的接続: Firestore初回/full-type復元の後続処理を、
 * 旧Snapshotの永続化とIndexedDB再読込一致の両方が確定するまで待機させる。
 * 従来Snapshot・未送信キューは保持。既存の同期保存APIは変えない。
 * IDB不一致/容量不足/保存中の別編集では失敗扱いとし、同期位置を前進させない。
 * 旧Snapshotがすでに保存されているため、失敗時に古い内容へ巻き戻さない。
 */
export async function saveProjectSnapshotWithVerifiedMirror(options, {
  createGate = createDefaultProjectStorageTransitionGate,
  storage = globalThis.localStorage
} = {}) {
  const result = saveProjectSnapshotWithMirrorCheck(options);
  if (!result.persisted || options?.project?.isSample) return result;
  try {
    const raw = storage.getItem(LOCAL_PROJECTS_KEY);
    if (typeof raw !== 'string') throw new Error('旧Snapshotが見つかりません。');
    const snapshots = JSON.parse(raw);
    if (!Array.isArray(snapshots)) throw new Error('旧Snapshotの形式が不正です。');
    const verified = await createGate().persistVerified(snapshots);
    if (verified?.persisted !== true || verified?.verified !== true) {
      throw new Error('IndexedDBの保存完了が確認できませんでした。');
    }
    if (storage.getItem(LOCAL_PROJECTS_KEY) !== raw) {
      throw new Error('IndexedDBの確認中に旧Snapshotが更新されました。');
    }
    syncDiagnosticLog('C4_VERIFIED_SAVE_OK', { source: options?.source || '' });
    return { ...result, idbVerified: true };
  } catch (error) {
    syncDiagnosticLog('C4_VERIFIED_SAVE_BLOCKED', {
      source: options?.source || '', message: error?.message || String(error)
    });
    return { ...result, persisted: false, localPersisted: true,
      idbVerified: false, error: error?.message || String(error) };
  }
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
