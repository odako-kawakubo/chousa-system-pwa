/**
 * src/js/sync/project-record-persistence.js
 *
 * v0.1.6.2 3レコードの保存・復元共通入口。
 * finishRecordは初期構造を端末で生成し、入力差分と追加構造の最小レコードだけをFirestoreへ保持する。
 */

import {
  saveFinishRecord,
  deleteFinishRecord,
  saveMaterialRecord,
  deleteMaterialRecord,
  savePhotoRecord,
  saveProjectMetadata,
  readProjectMetadata,
  subscribeProjectMetadata,
  readTemporaryProjectNos,
  readTemporaryProjectEntries,
  readProjectRecordsOnce,
  subscribeProjectRecordChanges,
  readFinishChangeLog,
  readLatestFinishChangeCursor,
  createFinishChangeLogCheckpoint,
  isFinishChangeCursorAvailable,
  touchProjectSyncDevice,
  cleanupExpiredFinishChangeLogs,
  subscribeFinishChangeLog,
  deleteTestProjectCompletely,
  retryUnsentBatch,
  sendC8QueueBatch,
  BULK_SYNC_BATCH_SIZE,
  setCommittedEntriesDurabilityGuard
} from '../firestore/firestore-repository.js';
import { createMaterialRecord, colorForInputId } from '../records/material-record.js';
import { createFinishRecord } from '../records/finish-record.js';
import { createPhotoRecord } from '../records/photo-record.js';
import { createOrderedRealtimeChanges } from './ordered-realtime-changes.js';
import { listUnsent, putUnsent, putUnsentBatch, replaceUnsentIfMatching, getUnsentQueueRevision } from './unsent-queue.js';
import { mergeRecordByFieldEditedAt, sameMergedBusinessRecord } from './record-field-merge.js';
import { restoreFinishRecordsFromSparse, sparseFinishRecordsFromFull } from './finish-sparse-structure.js';
import { getProject, saveProjectSnapshotWithStatus } from '../projects/project-store.js';
import { canUseFirestoreForProject, isProjectManualOffline } from './sync-status.js';
import { commitC8AppRecordEdits, reconcileC8AppProjectSession } from '../projects/project-c8-app-session.js';

let writeChain = Promise.resolve();
let relatedOperationSequence = 0;
const RELATED_OPERATION_MAX_WRITES = 450;

function relatedOperationWriteCost(entries = []) {
  return entries.reduce((total, entry) => total + (entry?.recordType === 'finish' ? 2 : 1), 0);
}

function nextRelatedOperationId(projectId) {
  relatedOperationSequence += 1;
  return `${String(projectId || '')}:${Date.now()}:${relatedOperationSequence}`;
}
const knownFinishRecordsByProject = new Map();
const knownFinishBaselineProjects = new Set();
const FINISH_SPARSE_CACHE_KEY = 'chousa-finish-sparse-cache-v0162h';

/**
 * 案件情報からFirestore同期に必要なenvironment情報を作る。sample案件や同期対象外案件の判定もここで共通化する。
 */
function projectEnvironment(project) {
  return project?.environment === 'test' ? 'test' : 'production';
}

/**
 * 指定案件がFirestore同期対象か判定する。sample/無効案件を下位Repositoryへ流さないための入口。
 */
function shouldSyncProject(project) {
  return Boolean(project?.projectId) && !project.isSample;
}

/**
 * Repository呼び出しを未送信管理付きで実行する共通helper。同期対象外なら何も送らない。
 */
function enqueue(run) {
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => undefined);
  return next;
}

/**
 * finishの疎構造cacheをローカル保存から読み込む。全セルを常時保持せず必要Recordだけ復元するために使う。
 */
function loadSparseCache() {
  try {
    const stored = localStorage.getItem(FINISH_SPARSE_CACHE_KEY);
    if (stored === null) return;
    const raw = JSON.parse(stored);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid finish sparse cache');
    Object.entries(raw).forEach(([projectId, records]) => {
      if (!Array.isArray(records)) throw new Error('Invalid finish sparse cache records');
      const map = new Map();
      records.forEach((record) => {
        const finishId = String(record?.finishId || record?.id || '');
        if (finishId) map.set(finishId, { ...record, finishId });
      });
      knownFinishRecordsByProject.set(projectId, map);
      knownFinishBaselineProjects.add(String(projectId));
    });
  } catch {
    // 壊れた補助cacheはbaselineとして使わず、次回finish full取得へフォールバックする。
    knownFinishRecordsByProject.clear();
    knownFinishBaselineProjects.clear();
  }
}

/**
 * 現在のfinish疎構造cacheをローカルへ保存する。オフライン復元用。
 */
function persistSparseCache() {
  try {
    const payload = {};
    knownFinishBaselineProjects.forEach((projectId) => {
      const map = knownFinishRecordsByProject.get(projectId);
      payload[projectId] = map ? [...map.values()] : [];
    });
    localStorage.setItem(FINISH_SPARSE_CACHE_KEY, JSON.stringify(payload));
    return true;
  } catch (error) {
    console.warn('finish疎保存cacheを端末へ保存できませんでした。', error);
    return false;
  }
}

loadSparseCache();

/**
 * 案件ごとの既知finish Record mapを返す。Realtime差分を受けた時の追加/更新/削除判定に使う。
 */
function knownFinishMap(projectId) {
  const id = String(projectId || '');
  if (!knownFinishRecordsByProject.has(id)) knownFinishRecordsByProject.set(id, new Map());
  return knownFinishRecordsByProject.get(id);
}

/**
 * 案件の既知finish Record集合を丸ごと置き換える。full load後の基準状態設定用。
 */
export function setKnownFinishRecords(projectId, records = []) {
  const map = new Map();
  records.forEach((record) => {
    const finishId = String(record?.finishId || record?.id || '');
    if (finishId) map.set(finishId, { ...record, finishId });
  });
  const id = String(projectId || '');
  knownFinishRecordsByProject.set(id, map);
  knownFinishBaselineProjects.add(id);
  return persistSparseCache();
}

export function hasKnownFinishBaseline(projectId) {
  return knownFinishBaselineProjects.has(String(projectId || ''));
}

/**
 * 案件の既知finish Recordを配列で返す。Store再構築時のsource。
 */
export function getKnownFinishRecords(projectId) {
  return [...knownFinishMap(projectId).values()].map((record) => ({ ...record }));
}

/**
 * 指定finishIdが既知Recordとして存在するか判定する。
 */
export function hasKnownFinishRecord(projectId, finishId) {
  return knownFinishMap(projectId).has(String(finishId || ''));
}

/**
 * finish change log 1件を既知Record mapへ適用する。Realtime受信直後にStoreへ反映する前の正本更新。
 */
export function applyKnownFinishChange(projectId, change) {
  const map = knownFinishMap(projectId);
  const id = String(change?.id || change?.record?.finishId || '');
  if (!id) return true;
  if (change.changeType === 'removed' || change.operation === 'delete') map.delete(id);
  else if (change.record) map.set(id, { ...change.record, finishId: id });
  return persistSparseCache();
}

function applyCommittedFinishEntries(projectId, entries = []) {
  const map = knownFinishMap(projectId);
  let changed = false;

  entries.forEach((entry) => {
    if (entry?.recordType !== 'finish') return;
    const id = String(entry.recordId || entry.record?.finishId || '');
    if (!id) return;

    if (entry.operation === 'delete') {
      changed = map.delete(id) || changed;
      return;
    }
    if (entry.record) {
      map.set(id, { ...entry.record, finishId: id });
      changed = true;
    }
  });

  if (changed) persistSparseCache();
}

function applyRetryResultToKnownFinish(projectId, result) {
  applyCommittedFinishEntries(projectId, result?.retriedEntries || []);
}

/**
 * finish Recordをローカル既知状態へ反映し、同期対象案件ならFirestoreへ保存する。
 */
export function persistFinishForProject(project, record, source = 'finish-unspecified') {
  if (!shouldSyncProject(project) || !record?.finishId) return Promise.resolve({ ok: true, skipped: true });
  const request = saveFinishRecord({
      projectId: project.projectId,
      environment: projectEnvironment(project),
      record,
      source
    });
  return enqueue(async () => {
    const result = await request;
    applyCommittedFinishEntries(project.projectId, result?.committedEntries || []);
    applyRetryResultToKnownFinish(project.projectId, result);
    return result;
  });
}

/**
 * finish Recordを既知状態から削除し、同期対象ならFirestore削除+change log記録を行う。
 */
export function deleteFinishForProject(project, record, source = 'finish-delete-unspecified') {
  if (!shouldSyncProject(project) || !record?.finishId) return Promise.resolve({ ok: true, skipped: true });
  const request = deleteFinishRecord({
      projectId: project.projectId,
      environment: projectEnvironment(project),
      record,
      source
    });
  return enqueue(async () => {
    const result = await request;
    applyCommittedFinishEntries(project.projectId, result?.committedEntries || []);
    applyRetryResultToKnownFinish(project.projectId, result);
    return result;
  });
}


/**
 * material RecordをFirestoreへ保存する同期adapter。ControllerはRepositoryを直接呼ばずこの層を使う。
 */
export function persistMaterialForProject(project, record, source = 'material-unspecified') {
  if (!shouldSyncProject(project) || !record?.materialId) return Promise.resolve({ ok: true, skipped: true });
  const request = saveMaterialRecord({
      projectId: project.projectId,
      environment: projectEnvironment(project),
      record,
      source
    });
  return enqueue(async () => {
    const result = await request;
    applyCommittedFinishEntries(project.projectId, result?.committedEntries || []);
    applyRetryResultToKnownFinish(project.projectId, result);
    return result;
  });
}

/**
 * Undo/Redo専用のmaterial物理削除adapter。
 * 通常の建材削除はmaterial.status='deleted'を使い、このAPIは使用しない。
 */
export function deleteMaterialForProject(project, record, source = 'material-history-delete') {
  if (!shouldSyncProject(project) || !record?.materialId) return Promise.resolve({ ok: true, skipped: true });
  const request = deleteMaterialRecord({
      projectId: project.projectId,
      environment: projectEnvironment(project),
      record,
      source
    });
  return enqueue(async () => {
    const result = await request;
    applyCommittedFinishEntries(project.projectId, result?.committedEntries || []);
    applyRetryResultToKnownFinish(project.projectId, result);
    return result;
  });
}

/**
 * photo RecordメタデータをFirestoreへ保存する同期adapter。
 */
export function persistPhotoForProject(project, record, source = 'photo-unspecified') {
  if (!shouldSyncProject(project) || !record?.photoId) return Promise.resolve({ ok: true, skipped: true });
  const request = savePhotoRecord({
      projectId: project.projectId,
      environment: projectEnvironment(project),
      record,
      source
    });
  return enqueue(async () => {
    const result = await request;
    applyCommittedFinishEntries(project.projectId, result?.committedEntries || []);
    applyRetryResultToKnownFinish(project.projectId, result);
    return result;
  });
}

/** Local commit of a related record group; network recovery follows independently. */
export function queueRelatedRecordsForProject(project, entries, source = 'related-records', { deferSync = false } = {}) {
  if (!shouldSyncProject(project)) return {queuedCount:0,skippedCount:entries.length};
  if (!entries.length) return {queuedCount:0,skippedCount:0};

  const writeCost = relatedOperationWriteCost(entries);
  if (writeCost > RELATED_OPERATION_MAX_WRITES) {
    throw new Error(`関連データの一括保存件数が上限を超えています。(${writeCost}/${RELATED_OPERATION_MAX_WRITES})`);
  }

  const relatedOperationId = nextRelatedOperationId(project.projectId);
  const saved = putUnsentBatch(entries.map(entry => ({
    ...entry,
    projectId:project.projectId,
    environment:projectEnvironment(project),
    operation:entry.operation || 'set',
    meta: {
      ...(entry.meta || {}),
      relatedOperationId,
      relatedOperationSource: source
    }
  })));
  const startSync = () => {
    void syncQueuedRecordsOnRecovery(project).then(result => {
      if (!result?.ok && !['manual-offline','network-offline'].includes(result?.reason)) {
        console.warn('Related record synchronization incomplete', source, result);
      }
    }).catch(error => console.warn('Related record synchronization failed', source, error));
  };
  // Old synchronous call sites can still inspect queuedCount; async callers
  // await this thenable and receive the same result only after C8 confirms the
  // atomic Snapshot + queue commit. Firestore transmission starts after C8.
  const result = {queuedCount:saved.length,skippedCount:0,relatedOperationId};
  const completion = commitC8AppRecordEdits(project, saved).then(() => {
    if (!deferSync) startSync();
    return result;
  });
  Object.assign(completion, result);
  completion.catch(error => console.error('C8関連Recordの保存に失敗しました。旧キューは保持しています。', error));
  if (!deferSync) return completion;
  return {...result, startSync:() => { void completion.then(startSync, () => {}); }, completion};
}

export const PROJECT_BULK_SYNC_BATCH_SIZE = BULK_SYNC_BATCH_SIZE;

export function retryUnsentForProject(project, options = {}) {
  if (!shouldSyncProject(project)) {
    return Promise.resolve({ ok: true, skipped: true, sent: 0, remaining: 0, completed: true });
  }
  return enqueue(async () => {
    const result = await retryUnsentBatch({
      projectId: project.projectId,
      batchSize: options.batchSize || BULK_SYNC_BATCH_SIZE,
      recordTypes: options.recordTypes || null,
      excludeRecordTypes: options.excludeRecordTypes || null
    });
    applyCommittedFinishEntries(project.projectId, result?.committedEntries || []);
    if (result?.committedEntries?.length) {
      try { await reconcileC8AppProjectSession(project.projectId); }
      catch (error) {
        return {...result,ok:false,completed:false,c8Persisted:false,error};
      }
    }
    return result;
  });
}

/**
 * 通信復帰時の未送信自動収束。
 * 案件Documentを最初に確定し、その後Record未送信を50件ずつ送り切る。
 * 1batchでも失敗したら停止し、残りはUNSENTへ保持する。
 */
async function syncQueuedProjectMetadata(project) {
  if (!shouldSyncProject(project)) {
    return { ok: true, skipped: true, sent: 0, remaining: 0, completed: true };
  }
  const projectId = String(project.projectId);
  if (!canUseFirestoreForProject(projectId)) {
    return { ok: false, sent: 0, completed: false,
      reason: isProjectManualOffline(projectId) ? 'manual-offline' : 'network-offline' };
  }
  const queued = listUnsent({ projectId }).find((item) => item.recordType === 'project');
  if (!queued) {
    return { ok: true, skipped: true, sent: 0, remaining: listUnsent({ projectId }).length, completed: true };
  }

  if (!queued.meta?.partialProjectMetadata) {
    // 旧バージョンの全項目未送信や、作成時の全項目再送は、他端末の変更を消す危険がある。
    // 先にFirestoreの存在と作成情報を照合する。
    let remote;
    try {
      remote = await readProjectMetadataForProject(project);
    } catch (error) {
      return { ok: false, reason: 'project-metadata-read-failed', error, remaining: listUnsent({ projectId }).length, completed: false };
    }
    if (remote) {
      const sameCreatedAt = Boolean(queued.record?.createdAt && remote.createdAt === queued.record.createdAt);
      if (!queued.meta?.initializeChangeLog || !sameCreatedAt) {
        return { ok: false, reason: 'project-metadata-full-write-conflict', remaining: listUnsent({ projectId }).length, completed: false };
      }
      // 自端末の新規作成がサーバーへ届いていた場合は、作成後の編集項目だけ再送。
      const subsequentPatch = queued.meta?.subsequentPatch || {};
      const hasPatch = Object.keys(subsequentPatch).length > 0;
      try {
        if (!replaceUnsentIfMatching(queued, hasPatch ? {
          operation: 'set', record: subsequentPatch,
          meta: { partialProjectMetadata: true }
        } : null)) {
          return { ok: false, reason: 'project-queue-changed', completed: false };
        }
      } catch (error) {
        return { ok: false, reason: 'project-queue-save-failed', error, completed: false };
      }
      if (!hasPatch) {
        return { ok: true, sent: 0, remaining: listUnsent({ projectId }).length, completed: true, skipped: true };
      }
    }
  }

  const result = await retryUnsentForProject(project, { recordTypes: ['project'], batchSize: 1 });
  return {
    ...result,
    sent: Number(result?.sent || 0),
    remaining: result?.totalRemaining ?? null,
    completed: Boolean(result?.ok && result?.completed)
  };
}

/**
 * M-04のremote merge完了後に、Record未送信だけを50件ずつ自動送信する。
 * 1batch失敗時は停止し、残りをUNSENTへ保持する。
 */
async function syncQueuedRecords(project) {
  if (!shouldSyncProject(project)) {
    return { ok: true, skipped: true, sent: 0, remaining: 0, completed: true };
  }

  const projectId = String(project.projectId);
  let sent = 0;
  while (true) {
    let queued;
    try { queued = listUnsent({ projectId }); }
    catch (error) { return { ok: false, sent, remaining: null, completed: false, reason: 'queue-read-failed', error }; }
    const remainingRecords = queued.filter((item) => item.recordType !== 'project');
    if (!remainingRecords.length) {
      return {
        ok: true,
        sent,
        remaining: queued.length,
        completed: true
      };
    }

    const result = await retryUnsentForProject(project, {
      batchSize: BULK_SYNC_BATCH_SIZE,
      excludeRecordTypes: ['project']
    });
    sent += Number(result?.sent || 0);
    if (!result?.ok) {
      return {
        ...result,
        sent,
        remaining: result?.totalRemaining ?? null,
        completed: false
      };
    }
    if (result.completed) {
      return {
        ok: true,
        sent,
        remaining: result.totalRemaining ?? null,
        completed: true
      };
    }
    if (!result.sent && result.remaining > 0) {
      return {
        ok: false,
        sent,
        remaining: result.totalRemaining ?? null,
        completed: false,
        reason: 'retry-stalled'
      };
    }
  }
}

/** Queue read failure is not an empty queue or a completed recovery. */
export async function syncQueuedProjectMetadataOnRecovery(project) {
  try { return await syncQueuedProjectMetadata(project); }
  catch (error) {
    if (error?.name !== 'UnsentStorageError') throw error;
    return { ok: false, sent: 0, remaining: null, completed: false,
      reason: 'queue-read-failed', error };
  }
}

export async function syncQueuedRecordsOnRecovery(project) {
  return syncQueuedRecords(project);
}

/**
 * C8-only sync adapter. The IndexedDB session supplies pending records and
 * ACKs them after a confirmed Firestore commit. Do not use the legacy
 * listUnsent/retryUnsentForProject path for an active C8 session.
 *
 * This entry is not activated by the existing project controller until the
 * remaining UI/metadata/receive cutover is complete.
 */
export async function syncC8QueuedRecordsOnRecovery(project, session, {
  sendBatch = sendC8QueueBatch, batchSize = BULK_SYNC_BATCH_SIZE
} = {}) {
  const projectId=String(project?.projectId||'');
  const state=session?.state?.();
  const storedProject=state?.snapshot?.project;
  if (!projectId || !storedProject ||
    storedProject.projectId!==projectId ||
    (storedProject.environment==='test'?'test':'production')!==
      (project.environment==='test'?'test':'production') ||
    typeof session.sendPending!=='function') {
    throw new Error('C8同期対象の案件・環境・保存セッションが一致しません。');
  }
  if (!canUseFirestoreForProject(projectId)) {
    return {ok:false,completed:false,remoteCommitted:false,
      remaining:state.unsent.length,reason:'offline'};
  }
  const result=await session.sendPending(sendBatch,{batchSize});
  return {...result,ok:Boolean(result.completed || result.remoteCommitted),
    reason:result.error ? 'send-failed' : ''};
}



/**
 * 案件メタデータをFirestoreへ保存する同期adapter。
 */
export async function persistProjectMetadataForProject(project, options = {}) {
  if (!shouldSyncProject(project)) return { ok: true, skipped: true };
  const request = saveProjectMetadata(project, options);
  const result = await enqueue(() => request);
  try {
    await reconcileC8AppProjectSession(project.projectId);
  } catch (error) {
    return {...result,ok:false,c8Persisted:false,error};
  }
  return result;
}

/** 案件Documentの現在形を取得する同期adapter。 */
export function readProjectMetadataForProject(project) {
  if (!shouldSyncProject(project)) return Promise.resolve(null);
  return readProjectMetadata({
    projectId: project.projectId,
    environment: projectEnvironment(project)
  });
}

/** 案件DocumentのRealtime購読adapter。 */
export function subscribeProjectMetadataForProject(project, handlers = {}) {
  if (!shouldSyncProject(project)) return () => {};
  const ordered = createOrderedRealtimeChanges({
    apply: remoteProject => handlers.onProject?.(remoteProject),
    onError: error => handlers.onError?.(error)
  });
  const unsubscribe = subscribeProjectMetadata({
    projectId: project.projectId,
    environment: projectEnvironment(project),
    onProject: remoteProject => ordered.dispatch(remoteProject),
    onState: handlers.onState,
    onError: handlers.onError
  });
  return () => {
    ordered.stop();
    unsubscribe();
  };
}

/**
 * 現在端末の同期接触情報をFirestoreへ送るadapter。project-sync-metaから呼ばれる。
 */
export function touchProjectSyncDeviceForProject(project, device) {
  if (!shouldSyncProject(project)) return Promise.resolve({ ok: true, skipped: true });
  return touchProjectSyncDevice({
    projectId: project.projectId,
    environment: projectEnvironment(project),
    deviceCode: device?.deviceCode,
    deviceName: device?.deviceName,
    finishChangeCursor: device?.finishChangeCursor || null
  });
}

/**
 * 案件の古いfinish change log整理をRepositoryへ依頼するadapter。
 */
export function cleanupFinishChangeLogsForProject(project) {
  if (!shouldSyncProject(project)) return Promise.resolve({ ok: true, skipped: true, deleted: 0 });
  return cleanupExpiredFinishChangeLogs({
    projectId: project.projectId,
    environment: projectEnvironment(project)
  });
}



/** テスト案件だけFirestoreから完全削除する。 */
export function deleteTestProjectFromFirestore(project) {
  if (!project?.projectId || project.isSample || projectEnvironment(project) !== 'test') {
    return Promise.resolve({ ok: true, skipped: true });
  }
  return enqueue(() => deleteTestProjectCompletely(project.projectId));
}

/**
 * Firestore上の仮案件番号一覧を取得する。案件新規作成時の重複回避用。
 */
export async function getRemoteTemporaryProjectNos(dateCode, environment = 'production') {
  return readTemporaryProjectNos(dateCode, environment);
}

/** 仮案件番号と所有projectIdを取得する。復帰時の番号衝突判定用。 */
export async function getRemoteTemporaryProjectEntries(dateCode, environment = 'production') {
  return readTemporaryProjectEntries(dateCode, environment);
}

/** 現在までにこの端末で積まれた書込要求が終わるまで待つ。 */
export async function flushPendingWrites() {
  await writeChain;
}

/**
 * materialIdから表示/互換用inputIdを補完する。古いRecordを現行形式へhydrateする際のfallback。
 */
function inputIdFromMaterialId(materialId, fallbackIndex) {
  const match = /^R(\d+)$/.exec(String(materialId || ''));
  if (match) return Number(match[1]);
  return fallbackIndex + 1;
}

/**
 * Firestore/ローカルSnapshotのmaterial配列を現行Record形式へ正規化する。欠損項目のdefault補完も行う。
 */
function hydrateMaterialRecords(rawRecords = []) {
  return rawRecords
    .slice()
    .sort((a, b) => String(a.materialId || a.id || '').localeCompare(String(b.materialId || b.id || '')))
    .map((raw, index) => {
      const materialId = String(raw.materialId || raw.id || '');
      const inputId = inputIdFromMaterialId(materialId, index);
      const persistedSortOrder = Number(raw.sortOrder);
      const localMaterialNo = Number(raw.materialNo);
      const materialNo = Number.isFinite(persistedSortOrder) && persistedSortOrder > 0
        ? persistedSortOrder
        : (Number.isFinite(localMaterialNo) && localMaterialNo > 0 ? localMaterialNo : index + 1);
      return createMaterialRecord({
        ...raw,
        materialId,
        inputId,
        materialNo,
        color: colorForInputId(inputId),
        updatedAt: raw.updatedAt || '',
        fieldEditedAt: raw.fieldEditedAt || {}
      });
    });
}

/**
 * finish配列を現行Record形式へ正規化し、案件内構造として扱える状態にする。
 */
function hydrateFinishRecords(rawRecords = [], materialById = new Map()) {
  return rawRecords
    .filter((raw) => raw && (raw.finishId || raw.id))
    .slice()
    .sort((a, b) => String(a.finishId || a.id || '').localeCompare(String(b.finishId || b.id || ''), 'ja', { numeric: true }))
    .map((raw) => {
      const finishId = String(raw.finishId || raw.id || '');
      const material = materialById.get(String(raw.materialId || ''));
      return createFinishRecord({
        ...raw,
        finishId,
        inputId: material ? String(material.inputId) : '',
        status: 'active',
        updatedAt: raw.updatedAt || '',
        fieldEditedAt: raw.fieldEditedAt || {}
      });
    });
}

/**
 * photo配列を現行Record形式へ正規化する。削除flagや同期参照を含む現行schemaへ合わせる。
 */
function hydratePhotoRecords(rawRecords = []) {
  return rawRecords
    .slice()
    .sort((a, b) => String(a.photoId || a.id || '').localeCompare(String(b.photoId || b.id || ''), 'ja', { numeric: true }))
    .map((raw) => createPhotoRecord({
      ...raw,
      photoId: String(raw.photoId || raw.id || ''),
      syncStatus: raw.syncStatus || 'synced',
      updatedAt: raw.updatedAt || '',
      fieldEditedAt: raw.fieldEditedAt || {}
    }));
}

/**
 * 再起動・圏外起動時の正式なローカル復元。
 * 永続Snapshotを基準に、より新しい未送信キューを全Record種別へ重ねる。
 */
export function restoreLocalProjectSnapshotWithUnsent(target) {
  const projectId = String(target?.project?.projectId || '');
  if (!projectId) return target;

  const queued = listUnsent({ projectId });
  const projectEntry = queued.find((item) =>
    item.recordType === 'project' && item.operation === 'set' && item.record
  );
  const projectPatch = projectEntry?.record || {};
  const project = {
    ...(target.project || {}),
    ...projectPatch,
    ...(projectPatch.boardSettings ? {
      boardSettings: {
        ...(target.project?.boardSettings || {}),
        ...(projectPatch.boardSettings || {})
      }
    } : {}),
    buildings: {
      ...(target.project?.buildings || {}),
      ...(projectPatch.buildings || {})
    },
    projectId,
    environment: target.project?.environment || projectPatch.environment || 'production'
  };

  const materialMap = new Map(
    hydrateMaterialRecords(target.materialRecords || [])
      .map((record) => [String(record.materialId || ''), record])
  );
  queued.filter((item) => item.recordType === 'material').forEach((item) => {
    const id = String(item.recordId || '');
    if (!id) return;
    if (item.operation === 'delete') {
      materialMap.delete(id);
      return;
    }
    if (!item.record) return;
    const current = materialMap.get(id);
    const merged = current
      ? mergeRecordByFieldEditedAt('material', current, item.record, { prefer: 'incoming' }).record
      : item.record;
    materialMap.set(id, merged);
  });
  const materialRecords = hydrateMaterialRecords([...materialMap.values()]);
  const materialById = new Map(materialRecords.map((record) => [String(record.materialId || ''), record]));

  const photoMap = new Map(
    hydratePhotoRecords(target.photoRecords || [])
      .map((record) => [String(record.photoId || ''), record])
  );
  queued.filter((item) => item.recordType === 'photo').forEach((item) => {
    const id = String(item.recordId || '');
    if (!id) return;
    if (item.operation === 'delete') {
      photoMap.delete(id);
      return;
    }
    if (!item.record) return;
    const current = photoMap.get(id);
    const merged = current
      ? mergeRecordByFieldEditedAt('photo', current, item.record, { prefer: 'incoming' }).record
      : item.record;
    photoMap.set(id, merged);
  });
  const photoRecords = hydratePhotoRecords([...photoMap.values()]);

  const sparseFinishMap = new Map(
    sparseFinishRecordsFromFull(target.finishRecords || [])
      .map((record) => [String(record.finishId || ''), record])
  );
  queued.filter((item) => item.recordType === 'finish').forEach((item) => {
    const id = String(item.recordId || '');
    if (!id) return;
    if (item.operation === 'delete') {
      sparseFinishMap.delete(id);
      return;
    }
    if (!item.record) return;
    const current = sparseFinishMap.get(id);
    const merged = current
      ? mergeRecordByFieldEditedAt('finish', current, item.record, { prefer: 'incoming' }).record
      : item.record;
    sparseFinishMap.set(id, merged);
  });
  const finishRecords = hydrateFinishRecords(
    restoreFinishRecordsFromSparse(
      [...sparseFinishMap.values()],
      Object.keys(project.buildings || {})
    ),
    materialById
  );

  return {
    ...target,
    project,
    finishRecords,
    materialRecords,
    photoRecords
  };
}

/**
 * Ensure the complete, newest queued state has a durable offline Snapshot.
 * Firestore acknowledgement must never erase the last recovery copy first.
 */
function persistQueuedSnapshotBeforeAck(entries = []) {
  const projectIds = new Set(entries.map((item) => String(item.projectId || '')));
  for (const projectId of projectIds) {
    const original = getProject(projectId);
    if (!original?.project?.projectId) {
      throw new Error('送信済みデータの端末案件が見つかりません。');
    }
    const environment = original.project.environment === 'test' ? 'test' : 'production';
    if (listUnsent({ projectId }).some((item) => (item.environment || 'production') !== environment)) {
      throw new Error('端末案件と未送信データの環境区分が一致しません。');
    }
    const restored = restoreLocalProjectSnapshotWithUnsent(original);
    const saved = saveProjectSnapshotWithStatus({
      ...restored,
      source: 'pre-unsent-ack'
    });
    if (!saved.persisted) {
      throw new Error('同期済みデータを端末へ保存できませんでした。未送信データを保持します。');
    }
  }
}

setCommittedEntriesDurabilityGuard(persistQueuedSnapshotBeforeAck);

/** Firestore Timestamp / Date / ISO文字列を比較用ミリ秒へ揃える。 */
export function firestoreTimeToMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return Number(value.toMillis()) || 0;
  if (typeof value.seconds === 'number') {
    return (Number(value.seconds) * 1000) + Math.floor(Number(value.nanoseconds || 0) / 1e6);
  }
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Record配列中の最大updatedAtを返す。差分cursorの初期値計算に使う。
 */
export function newestRecordUpdatedAt(records = []) {
  return records.reduce((max, record) => Math.max(max, firestoreTimeToMillis(record?.updatedAt)), 0);
}

/**
 * 3Record snapshot全体の最大updatedAtを返す。full load完了時の基準時刻。
 */
function newestSnapshotUpdatedAt(raw = {}) {
  return Math.max(
    newestRecordUpdatedAt(raw.finishRecords || []),
    newestRecordUpdatedAt(raw.materialRecords || []),
    newestRecordUpdatedAt(raw.photoRecords || [])
  );
}

/**
 * full snapshotを差分適用形式のchanges配列へ変換する。full/deltaで同じ適用経路を使うためのadapter。
 */
function rawSnapshotToChanges(raw = {}) {
  return [
    ...(raw.materialRecords || []).map((record) => ({ recordType: 'material', changeType: 'modified', id: String(record.materialId || record.id || ''), record })),
    ...(raw.finishRecords || []).map((record) => ({ recordType: 'finish', changeType: 'modified', id: String(record.finishId || record.id || ''), record })),
    ...(raw.photoRecords || []).map((record) => ({ recordType: 'photo', changeType: 'modified', id: String(record.photoId || record.id || ''), record }))
  ];
}

/**
 * changesからfinish/material/photo各種別の最新updatedAtを集計する。
 */
function newestByType(raw = {}, fallback = {}) {
  return {
    finish: Math.max(Number(fallback.finish || 0), newestRecordUpdatedAt(raw.finishRecords || [])),
    material: Math.max(Number(fallback.material || 0), newestRecordUpdatedAt(raw.materialRecords || [])),
    photo: Math.max(Number(fallback.photo || 0), newestRecordUpdatedAt(raw.photoRecords || []))
  };
}

/**
 * 複数cursor候補から大きい値を返す小helper。
 */
function maxCursor(cursors = {}) {
  return Math.max(Number(cursors.finish || 0), Number(cursors.material || 0), Number(cursors.photo || 0));
}

/**
 * 案件を開く/復帰する時の取りこぼし回収。
 * - cursorsなし: 3Recordの現在形を1回だけ全件取得する。
 * - cursorsあり: Record種別ごとに前回cursorより新しいRecordだけ1回取得する。
 * listenerはここでは張らない。
 */
export function isFinishChangeCursorFresh(cursor) {
  return Boolean(
    cursor
    && typeof cursor.seconds === 'number'
    && cursor.changeId
  );
}

/**
 * 案件を開く/復帰する時の取りこぼし回収。
 * finishRecordは変更履歴カーソルを使う。履歴が古い/未移行なら疎finishRecordを全件取得して再構築する。
 * material/photoは従来どおりupdatedAt差分取得。
 */
export async function readProjectRecordsForProject(project, {
  cursors = null,
  finishChangeCursor = null,
  baseRecords = null
} = {}) {
  if (!shouldSyncProject(project)) {
    return {
      mode: 'local',
      typeModes: { finish: 'local', material: 'local', photo: 'local' },
      finishRecords: [], materialRecords: [], photoRecords: [], changes: [],
      cursors: { finish: 0, material: 0, photo: 0 }, finishChangeCursor: null, lastSyncedAt: 0
    };
  }

  const projectId = String(project.projectId);
  const environment = projectEnvironment(project);
  const hasLocalBaseline = Boolean(baseRecords);
  const numericCursors = cursors || {};
  const unsent = listUnsent({ projectId });

  // 3Recordを一括でfull/delta判定しない。
  // finishは変更履歴カーソル、material/photoは各updatedAtカーソルだけを見て独立判定する。
  let canFinishDelta = false;
  if (
    hasLocalBaseline
    && hasKnownFinishBaseline(projectId)
    && finishChangeCursor
    && isFinishChangeCursorFresh(finishChangeCursor)
  ) {
    canFinishDelta = await isFinishChangeCursorAvailable({ projectId, environment, cursor: finishChangeCursor });
  }

  const typeModes = {
    finish: canFinishDelta ? 'delta' : 'full',
    material: hasLocalBaseline && Number(numericCursors.material || 0) > 0 ? 'delta' : 'full',
    photo: hasLocalBaseline && Number(numericCursors.photo || 0) > 0 ? 'delta' : 'full'
  };

  // material/photoは1回のreadProjectRecordsOnceで取得するが、since値はタイプ別。
  // 片方がfullでも、もう片方の健全なcursorは維持する。
  const otherSince = {
    material: typeModes.material === 'delta' ? Number(numericCursors.material || 0) : 0,
    photo: typeModes.photo === 'delta' ? Number(numericCursors.photo || 0) : 0
  };

  const finishPromise = typeModes.finish === 'delta'
    ? readFinishChangeLog({ projectId, environment, cursor: finishChangeCursor })
    : (async () => {
        // full取得の開始前にchange cursorを固定し、全件取得中に発生した変更を
        // 直後のchange log回収で必ず補完する。
        let baselineCursor = await readLatestFinishChangeCursor({ projectId, environment });
        if (!isFinishChangeCursorFresh(baselineCursor)) {
          baselineCursor = await createFinishChangeLogCheckpoint({ projectId, environment });
        }
        const finishRaw = await readProjectRecordsOnce({
          projectId,
          environment,
          sinceByType: null,
          recordTypes: ['finish']
        });
        const catchup = await readFinishChangeLog({
          projectId,
          environment,
          cursor: baselineCursor
        });
        return { finishRaw, baselineCursor, catchup };
      })();

  const [finishResult, otherRaw] = await Promise.all([
    finishPromise,
    readProjectRecordsOnce({
      projectId,
      environment,
      sinceByType: otherSince,
      recordTypes: ['material', 'photo']
    })
  ]);

  // Firestoreで確認できたRecordだけから次cursorを作る。未送信ローカル値はcursorへ混ぜない。
  const nextCursors = {
    finish: Number(numericCursors.finish || 0),
    material: typeModes.material === 'delta'
      ? Math.max(Number(numericCursors.material || 0), newestRecordUpdatedAt(otherRaw.materialRecords || []))
      : newestRecordUpdatedAt(otherRaw.materialRecords || []),
    photo: typeModes.photo === 'delta'
      ? Math.max(Number(numericCursors.photo || 0), newestRecordUpdatedAt(otherRaw.photoRecords || []))
      : newestRecordUpdatedAt(otherRaw.photoRecords || [])
  };

  // finish全件復元時にmaterialId→inputIdを正しく引けるよう、現在形のmaterialをここで組み立てる。
  // materialがdeltaならローカル現在形へ受信差分を重ね、fullならFirestore現在形から作り直す。
  const materialRawMap = new Map();
  if (typeModes.material === 'delta') {
    (baseRecords?.materialRecords || []).forEach((record) => {
      const id = String(record?.materialId || record?.id || '');
      if (id) materialRawMap.set(id, { ...record, materialId: id });
    });
  }
  (otherRaw.materialRecords || []).forEach((record) => {
    const id = String(record?.materialId || record?.id || '');
    if (id) materialRawMap.set(id, record);
  });

  const materialMergedMap = new Map(
    hydrateMaterialRecords(Array.from(materialRawMap.values()))
      .map((record) => [String(record.materialId || ''), record])
  );
  unsent.filter((item) => item.recordType === 'material').forEach((item) => {
    const id = String(item.recordId || '');
    if (!id) return;
    if (item.operation === 'delete') {
      materialMergedMap.delete(id);
      return;
    }
    if (!item.record) return;
    const current = materialMergedMap.get(id);
    const merged = current
      ? mergeRecordByFieldEditedAt('material', current, item.record, { prefer: 'incoming' }).record
      : item.record;
    materialMergedMap.set(id, merged);
    if (!sameMergedBusinessRecord('material', item.record, merged)) {
      putUnsent({
        projectId: item.projectId,
        environment: item.environment,
        recordType: 'material',
        recordId: id,
        operation: 'set',
        record: merged
      });
    }
  });
  const effectiveMaterials = hydrateMaterialRecords(Array.from(materialMergedMap.values()));
  const materialById = new Map(effectiveMaterials.map((record) => [record.materialId, record]));

  let finishRecords = [];
  let nextFinishChangeCursor = finishChangeCursor;
  let finishChanges = [];
  let finishHistoryMode = 'delta';
  var finishCachePersisted = true;

  if (typeModes.finish === 'delta') {
    finishChanges = finishResult.changes || [];
    nextFinishChangeCursor = finishResult.cursor || finishChangeCursor;
  } else {
    const finishRaw = finishResult.finishRaw || { finishRecords: [] };
    const finishCatchup = finishResult.catchup || { changes: [], cursor: finishResult.baselineCursor || null };
    nextFinishChangeCursor = finishCatchup.cursor || finishResult.baselineCursor || null;
    finishHistoryMode = finishCatchup.changes?.length ? 'rebuilt+catchup' : 'rebuilt';
    nextCursors.finish = Math.max(
      newestRecordUpdatedAt(finishRaw.finishRecords || []),
      newestRecordUpdatedAt((finishCatchup.changes || []).map((change) => change.record).filter(Boolean))
    );

    const sparseFinishMap = new Map(
      (finishRaw.finishRecords || [])
        .map((record) => [String(record.finishId || record.id || ''), record])
    );

    // full取得開始後に発生したset/deleteを現在形へ重ねてから既知cacheを確定する。
    (finishCatchup.changes || []).forEach((change) => {
      if (change?.operation === 'checkpoint' || change?.changeType === 'checkpoint') return;
      const finishId = String(change?.id || change?.record?.finishId || '');
      if (!finishId) return;
      if (change?.operation === 'delete' || change?.changeType === 'removed') {
        sparseFinishMap.delete(finishId);
        return;
      }
      if (change?.record) sparseFinishMap.set(finishId, change.record);
    });
    finishCachePersisted = setKnownFinishRecords(projectId, sparseFinishMap.values());

    // Firestore現在形の確定後に端末未送信を重ねる。未送信はローカル優先.
    unsent.filter((item) => item.recordType === 'finish').forEach((item) => {
      const finishId = String(item.recordId || '');
      if (!finishId) return;
      if (item.operation === 'delete') {
        sparseFinishMap.delete(finishId);
        return;
      }
      if (!item.record) return;
      const current = sparseFinishMap.get(finishId);
      const merged = current
        ? mergeRecordByFieldEditedAt('finish', { ...current, finishId }, item.record, { prefer: 'incoming' }).record
        : item.record;
      sparseFinishMap.set(finishId, merged);
      if (!sameMergedBusinessRecord('finish', item.record, merged)) {
        putUnsent({
          projectId: item.projectId,
          environment: item.environment,
          recordType: 'finish',
          recordId: finishId,
          operation: 'set',
          record: merged
        });
      }
    });
    finishRecords = hydrateFinishRecords(
      restoreFinishRecordsFromSparse(Array.from(sparseFinishMap.values()), Object.keys(project?.buildings || {})),
      materialById
    );
  }

  let materialRecords = [];
  if (typeModes.material === 'full') materialRecords = effectiveMaterials;

  let photoRecords = [];
  if (typeModes.photo === 'full') {
    const photoMergedMap = new Map(
      hydratePhotoRecords(otherRaw.photoRecords || [])
        .map((record) => [String(record.photoId || ''), record])
    );
    unsent.filter((item) => item.recordType === 'photo').forEach((item) => {
      const id = String(item.recordId || '');
      if (!id) return;
      if (item.operation === 'delete') {
        photoMergedMap.delete(id);
        return;
      }
      if (!item.record) return;
      const current = photoMergedMap.get(id);
      const merged = current
        ? mergeRecordByFieldEditedAt('photo', current, item.record, { prefer: 'incoming' }).record
        : item.record;
      photoMergedMap.set(id, merged);
      if (!sameMergedBusinessRecord('photo', item.record, merged)) {
        putUnsent({
          projectId: item.projectId,
          environment: item.environment,
          recordType: 'photo',
          recordId: id,
          operation: 'set',
          record: merged
        });
      }
    });
    photoRecords = hydratePhotoRecords(Array.from(photoMergedMap.values()));
  }

  const changes = [
    ...finishChanges,
    ...(typeModes.material === 'delta'
      ? (otherRaw.materialRecords || []).map((record) => ({ recordType: 'material', changeType: 'modified', id: String(record.materialId || record.id || ''), record }))
      : []),
    ...(typeModes.photo === 'delta'
      ? (otherRaw.photoRecords || []).map((record) => ({ recordType: 'photo', changeType: 'modified', id: String(record.photoId || record.id || ''), record }))
      : [])
  ];

  const modeValues = Object.values(typeModes);
  const mode = modeValues.every((value) => value === 'delta')
    ? 'delta'
    : modeValues.every((value) => value === 'full')
      ? 'full'
      : 'mixed';

  return {
    mode,
    typeModes,
    finishRecords,
    materialRecords,
    photoRecords,
    changes,
    cursors: nextCursors,
    finishChangeCursor: nextFinishChangeCursor,
    finishHistoryMode,
    finishCachePersisted,
    unsentRevision: getUnsentQueueRevision(),
    lastSyncedAt: maxCursor(nextCursors)
  };
}

/**
 * 取りこぼし回収後の「今ここから先」だけを監視する。
 * afterByTypeは案件を開いた時点の3Record別cursorを固定して使う。
 */
export function subscribeRealtimeProjectRecordsForProject(project, { afterByType = {}, finishChangeCursor = null, onChanges, onState, onFinishCursor, onError } = {}) {
  if (!shouldSyncProject(project)) return () => {};
  const projectId = String(project.projectId);
  const environment = projectEnvironment(project);
  const received = createOrderedRealtimeChanges({
    apply: (changes, meta) => onChanges?.(changes, meta),
    onError
  });

  const stopFinish = subscribeFinishChangeLog({
    projectId, environment, afterCursor: finishChangeCursor,
    onChanges: (changes, cursor) => received.dispatch(changes, {
        recordType: 'finish',
        finishCursor: cursor || null
      }, (applyResult) => {
      // Snapshotとfinish疎cacheの両方が安全な場合だけcursorを進める。
      if (cursor && applyResult?.durable === true && applyResult?.finishCachePersisted !== false) {
        const persisted = onFinishCursor?.(cursor);
        if (persisted && typeof persisted.then === 'function') {
          return persisted.then(result => {
            if (result?.persisted === false) throw new Error('finish同期位置を端末へ保存できませんでした。');
          });
        }
        if (persisted?.persisted === false) throw new Error('finish同期位置を端末へ保存できませんでした。');
      }
    }),
    onState,
    onError
  });

  // material/photoだけは従来のupdatedAt listenerを継続する。finish本体listenerは張らない。
  const stopOther = subscribeProjectRecordChanges({
    projectId, environment, afterByType,
    recordTypes: ['material', 'photo'],
    onChanges: (changes) => received.dispatch(changes, { recordType: 'other', finishCursor: null }),
    onState,
    onError
  });

  return () => { received.stop(); stopFinish(); stopOther(); };
}

/**
 * 受信changesからRecord種別別の最新cursorを算出する。適用成功後だけ保存する前提。
 */
export function newestCursorsFromChanges(changes = [], fallback = {}) {
  const next = {
    finish: Number(fallback.finish || 0),
    material: Number(fallback.material || 0),
    photo: Number(fallback.photo || 0)
  };
  changes.forEach((change) => {
    const type = change?.recordType;
    if (!(type in next)) return;
    next[type] = Math.max(next[type], firestoreTimeToMillis(change?.record?.updatedAt));
  });
  return next;
}

/**
 * Record種別別cursorの最大値を返す。ヘッダーの最終同期時刻などに使う。
 */
export function latestCursorValue(cursors = {}) {
  return maxCursor(cursors);
}

/** 保存済み疎finishRecordキャッシュから画面用の完全な仕上表を復元する。 */
export function restoreKnownFinishRecords(projectId, currentMaterialRecords = []) {
  const materialById = new Map(currentMaterialRecords.map((record) => [String(record.materialId || ''), record]));
  const sparseMap = new Map(getKnownFinishRecords(projectId).map((record) => [String(record.finishId || ''), record]));

  // 送信失敗・手動オフライン中でも、端末で確定済みの変更を受信差分で巻き戻さない。
  // knownFinishRecordsは「Firestoreで確認済み」のみを表し、画面復元時だけ未送信を上書きする。
  listUnsent({ projectId }).filter((item) => item.recordType === 'finish').forEach((item) => {
    const id = String(item.recordId || '');
    if (!id) return;
    if (item.operation === 'delete') {
      sparseMap.delete(id);
      return;
    }
    if (!item.record) return;
    const current = sparseMap.get(id);
    const merged = current
      ? mergeRecordByFieldEditedAt('finish', { ...current, finishId: id }, item.record, { prefer: 'incoming' }).record
      : item.record;
    sparseMap.set(id, merged);
    if (!sameMergedBusinessRecord('finish', item.record, merged)) {
      putUnsent({
        projectId: item.projectId,
        environment: item.environment,
        recordType: 'finish',
        recordId: id,
        operation: 'set',
        record: merged
      });
    }
  });

  return hydrateFinishRecords(restoreFinishRecordsFromSparse([...sparseMap.values()], Object.keys(getProject(projectId)?.project?.buildings || {})), materialById);
}

/** 受信したmaterialRecord 1件を現在Storeへ入れられる形へ正規化する。 */
export function hydrateIncomingMaterialRecord(rawRecord, currentRecords = []) {
  const id = String(rawRecord?.materialId || rawRecord?.id || '');
  const raw = currentRecords
    .filter((record) => String(record.materialId) !== id)
    .map((record) => ({ ...record }));
  if (rawRecord) raw.push(rawRecord);
  return hydrateMaterialRecords(raw);
}

/** 受信したfinishRecordを構造IDに基づいて正規化する。 */
export function hydrateIncomingFinishRecord(rawRecord, currentFinishRecords = [], currentMaterialRecords = []) {
  if (!rawRecord) return null;
  const finishId = String(rawRecord.finishId || rawRecord.id || '');
  const material = currentMaterialRecords.find((record) => String(record.materialId) === String(rawRecord.materialId || ''));
  return createFinishRecord({
    ...rawRecord,
    finishId,
    inputId: material ? String(material.inputId) : '',
    status: 'active',
    updatedAt: rawRecord.updatedAt || '',
    fieldEditedAt: rawRecord.fieldEditedAt || {}
  });
}

/** 受信したphotoRecord 1件をStore用に正規化する。 */
export function hydrateIncomingPhotoRecord(rawRecord) {
  if (!rawRecord) return null;
  return createPhotoRecord({
    ...rawRecord,
    photoId: String(rawRecord.photoId || rawRecord.id || ''),
    syncStatus: rawRecord.syncStatus || 'synced',
    updatedAt: rawRecord.updatedAt || '',
    fieldEditedAt: rawRecord.fieldEditedAt || {}
  });
}
