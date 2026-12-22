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
import { createC6ShadowBridge } from './project-c6-shadow-bridge.js';
import { subscribeUnsentDurableChanges } from '../sync/unsent-queue.js';


const LOCAL_PROJECTS_KEY = 'chousa-local-projects-v0161b';
const UNSENT_QUEUE_KEY = 'chousa-firestore-unsent-v0161c';

let currentProject = null;
let projects = new Map();
const listeners = [];
let localSnapshotWriteError = null;
let localSnapshotReadError = null;
// 同期的な旧保存と、それに続くB段階の1回のIndexedDB保存Promiseを関連付ける。
let latestParallelMirrorTask = null;
// C6の追加保存は明示的な旧保存成功後のみ実行する。IndexedDB未対応でも起動を止めない。
let c6ShadowBridge = null;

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

function scheduleC6ShadowAfterLegacySave(snapshot, source) {
  try {
    const rawQueue = localStorage.getItem(UNSENT_QUEUE_KEY);
    const entries = rawQueue === null ? [] : JSON.parse(rawQueue);
    if (!Array.isArray(entries)) throw new Error('未送信キュー形式が不正です。');
    const queue = entries.filter(entry => entry?.projectId === snapshot.project.projectId);
    if (!c6ShadowBridge) {
      c6ShadowBridge = createC6ShadowBridge({
        isCurrent: (expected, expectedQueue) => {
          try {
            const snapshots = JSON.parse(localStorage.getItem(LOCAL_PROJECTS_KEY) || '[]');
            if (!Array.isArray(snapshots)) return false;
            const active = snapshots.find(item => item?.project?.projectId === expected.project.projectId);
            if (JSON.stringify(active) !== JSON.stringify(expected)) return false;
            const latest = localStorage.getItem(UNSENT_QUEUE_KEY);
            const parsed = latest === null ? [] : JSON.parse(latest);
            if (!Array.isArray(parsed)) return false;
            const selected = parsed.filter(item => item?.projectId === expected.project.projectId);
            return JSON.stringify(selected) === JSON.stringify(expectedQueue);
          } catch { return false; }
        },
        onStatus: outcome => {
          if (outcome.status === '不一致・反映失敗') {
            syncDiagnosticLog('C6_SHADOW_BLOCKED', { projectId: outcome.projectId,
              message: outcome.error || '検証できませんでした。' });
          }
        }
      });
    }
    // 本体は同期のまま。C6を待って成功扱いを変更せず、非同期失敗はログのみ残す。
    void c6ShadowBridge.schedule(snapshot, queue, source).catch(error => {
      syncDiagnosticLog('C6_SHADOW_BLOCKED', {
        projectId: snapshot.project.projectId, message: error?.message || String(error)
      });
    });
  } catch (error) {
    syncDiagnosticLog('C6_SHADOW_BLOCKED', {
      projectId: snapshot.project.projectId, message: error?.message || String(error)
    });
  }
}

function persistLocalProjects(source = 'unspecified', { mirrorProjectId = null, c6ProjectId = null } = {}) {
  try {
    if (localSnapshotReadError) throw new Error('端末Snapshotを読み取れませんでした: ' + localSnapshotReadError);
    const payload = Array.from(projects.values())
      .filter((entry) => !entry.project?.isSample)
      .map(cloneEntry);
    const rawSnapshot = JSON.stringify(payload);
    localStorage.setItem(LOCAL_PROJECTS_KEY, rawSnapshot);
    localSnapshotWriteError = null;
    if (c6ProjectId) {
      const target = payload.find(entry => entry.project?.projectId === c6ProjectId);
      if (target) scheduleC6ShadowAfterLegacySave(target, source);
    }
    // C7: 通常編集は対象案件だけB段階へ並行反映。削除等は従来の全件経路を維持。
    latestParallelMirrorTask = null;
    try {
      const task = scheduleParallelRecordMirror(payload, { projectId: mirrorProjectId });
      if (task && typeof task.then === 'function') latestParallelMirrorTask = task;
    } catch {
      // C2以前の同期的な保存成功契約は維持する。C4経路ではPromise欠損を失敗扱いにする。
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

// Queue mutations also affect C5 consistency. After a durable queue commit/ACK,
// refresh only its affected projects. The legacy Snapshot and queue remain authoritative.
subscribeUnsentDurableChanges((projectIds) => {
  for (const projectId of projectIds) {
    const entry = projects.get(projectId);
    if (entry?.project && !entry.project.isSample) {
      scheduleC6ShadowAfterLegacySave(cloneEntry(entry), 'unsent-queue-durable');
    }
  }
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
  const persisted = project.isSample ? true : persistLocalProjects(source, {
    // C7: 通常編集もC4確認経路もB段階は対象案件だけを反映する。
    // localStorageは従来どおり全案件の同期保存を続ける。
    mirrorProjectId: project.projectId,
    c6ProjectId: project.projectId
  });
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
 * C4最適化: Firestore初回/full-type復元の対象案件だけを並行保存する。
 * 既に起動したB段階の保存Promiseを1回だけawaitし、その中で復元一致確認済みとする。
 * 別の全案件queue・audit・再読込は行わない。
 * 旧Snapshotと未送信キューは保持し、確認中の変更は同期成功とみなさない。
 */
export async function saveProjectSnapshotWithVerifiedMirror(options, {
  storage = localStorage
} = {}) {
  const result = saveProjectSnapshotWithStatus(options);
  if (!result.persisted || options?.project?.isSample) return result;
  const verification = latestParallelMirrorTask;
  try {
    if (!verification) throw new Error('IndexedDBの保存処理を開始できませんでした。');
    const snapshotBefore = storage.getItem(LOCAL_PROJECTS_KEY);
    const queueBefore = storage.getItem(UNSENT_QUEUE_KEY);
    if (typeof snapshotBefore !== 'string') throw new Error('従来Snapshotがありません。');
    const outcome = await verification;
    if (outcome?.status !== '一致' || outcome.projects !== 1) {
      throw new Error(outcome?.error || '対象案件のIndexedDB保存が完了していません。');
    }
    if (storage.getItem(LOCAL_PROJECTS_KEY) !== snapshotBefore ||
      storage.getItem(UNSENT_QUEUE_KEY) !== queueBefore) {
      throw new Error('確認中に端末Snapshotまたは未送信キューが更新されました。');
    }
    syncDiagnosticLog('C4_VERIFIED_SAVE_OK', {
      source: options?.source || '', projects: outcome.projects,
      records: outcome.records, writes: outcome.writes, elapsedMs: outcome.elapsedMs
    });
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
    : persistLocalProjects('project-fields-update', { mirrorProjectId: id, c6ProjectId: id });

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
    : persistLocalProjects('sync-meta-update', { mirrorProjectId: id, c6ProjectId: id });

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
