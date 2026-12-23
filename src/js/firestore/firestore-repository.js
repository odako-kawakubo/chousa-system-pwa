/**
 * src/js/firestore/firestore-repository.js
 *
 * v0.1.6.2 Firestore Repository。
 * finishRecordは疎保存し、set/deleteを短期変更履歴にも同一batchで記録する。
 *
 * v0.1.6.3C:
 *   - 手動オフラインと物理通信不可を分離
 *   - 少量未送信だけ、通常書込成功後に過去最大3件を自動再送
 *   - 大量未送信用に50件単位の明示バッチ同期を提供
 *   - 大量同期は1バッチ失敗時に自動継続しない
 *   - 通常保存と大量同期はRepository内でも直列化し、古い未送信が新しい編集を上書きしない
 */

import {
  getFirestore,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  orderBy,
  startAfter,
  limit,
  documentId
} from 'https://www.gstatic.com/firebasejs/12.1.0/firebase-firestore.js';
import { firebaseApp } from '../../config/firebase-config.js';
import {
  serializeFinishRecord,
  serializeMaterialRecord,
  serializePhotoRecord
} from './record-serializer.js';
import { putUnsent, acknowledgeUnsentEntries, listUnsent, selectUnsentRetryEntries } from '../sync/unsent-queue.js';
import {
  isManualOffline,
  isNetworkOnline,
  canUseFirestore,
  beginFirestoreActivity,
  endFirestoreActivity,
  markError
} from '../sync/sync-status.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import { normalizeProjectBuildings } from '../projects/project-buildings.js';
import {
  buildChangeLogRetentionState,
  canDeleteChangeLogCursor
} from '../sync/change-log-retention.js';

const db = getFirestore(firebaseApp);
const RECORD_COLLECTIONS = Object.freeze({
  finish: 'finishRecords',
  material: 'materialRecords',
  photo: 'photoRecords'
});
const FINISH_BATCH_SIZE = 200;
const CHANGE_LOG_COLLECTION = 'finishChangeLogs';
const CHANGE_LOG_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const SYNC_DEVICE_COLLECTION = 'syncDevices';
const CHANGE_LOG_CLEANUP_LIMIT = 200;
const PASSIVE_RETRY_LIMIT = 3;
export const BULK_SYNC_BATCH_SIZE = 50;

let repositoryWriteChain = Promise.resolve();

let committedEntriesDurabilityGuard = null;

/** The sync adapter installs the existing Snapshot restoration/persistence path. */
export function setCommittedEntriesDurabilityGuard(guard) {
  if (typeof guard !== 'function') throw new TypeError('端末保存の確認処理が必要です。');
  committedEntriesDurabilityGuard = guard;
}

/**
 * Firestoreへの書き込みを直列化する。複数画面から同時に保存要求が来ても、前の書き込み完了後に次を実行して順序逆転を防ぐ。
 */
function enqueueRepositoryWrite(run) {
  const next = repositoryWriteChain.then(run, run);
  repositoryWriteChain = next.catch(() => undefined);
  return next;
}

/**
 * 案件IDからFirestore上の案件ルート参照に必要な正規化情報を作る。ここでは通信せず、下位の参照生成関数から共通利用する。
 */
function projectRoot(environment) {
  return environment === 'test' ? 'testProjects' : 'projects';
}

/**
 * 案件メタデータDocumentの参照を返す。案件本体の名称・住所などRecord以外の情報を読む/書く際の基点。
 */
function projectDocRef(projectId, environment = 'production') {
  return doc(db, projectRoot(environment), String(projectId));
}

/**
 * 案件配下のRecord種別ごとのCollection参照を返す。finish/material/photoを共通経路で扱うための低層helper。
 */
function collectionRef(projectId, environment, recordType) {
  const name = RECORD_COLLECTIONS[recordType];
  if (!name) throw new Error(`未対応のrecordTypeです: ${recordType}`);
  return collection(db, projectRoot(environment), String(projectId), name);
}

/**
 * 案件ID・Record種別・Record IDから単一Document参照を返す。保存/削除の共通入口で使う。
 */
function recordRef(projectId, environment, recordType, recordId) {
  return doc(collectionRef(projectId, environment, recordType), String(recordId));
}

/**
 * 仕上表変更履歴Collectionの参照を返す。Realtime差分同期用のappend-only change log専用。
 */
function finishChangeLogCollectionRef(projectId, environment = 'production') {
  return collection(db, projectRoot(environment), String(projectId), CHANGE_LOG_COLLECTION);
}

/**
 * 案件ごとの同期端末Document参照を返す。端末最終接触時刻とfinish change cursorの共有に使う。
 */
function projectSyncDeviceRef(projectId, environment = 'production', deviceCode = '') {
  return doc(db, projectRoot(environment), String(projectId), SYNC_DEVICE_COLLECTION, String(deviceCode));
}

/**
 * 仕上表RecordをFirestore保存用のplain objectへ整形する。Store専用値や保存不要値を外し、serializerに渡せる形にする。
 */
function plainFinishPayload(record) {
  return {
    finishId: String(record.finishId || ''),
    ...serializeFinishRecord(record, { updatedAt: null })
  };
}

function projectMetadataPayload(project = {}, { initializeChangeLog = false } = {}) {
  return {
    projectId: String(project.projectId || ''),
    projectNo: String(project.projectNo || project.projectId || ''),
    projectName: String(project.projectName || ''),
    address: String(project.address || ''),
    surveyDate: String(project.surveyDate || project.boardSettings?.surveyDate || ''),
    surveyor: String(project.surveyor || project.boardSettings?.surveyor || ''),
    boardSettings: normalizeBoardSettings(project.boardSettings || {}, project),
    ...(project.buildings && typeof project.buildings === 'object' ? { buildings: project.buildings } : {}),
    projectType: String(project.projectType || ''),
    isTemporary: Boolean(project.isTemporary),
    createdAt: String(project.createdAt || ''),
    ...(initializeChangeLog ? { finishChangeLogStartedAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp()
  };
}

/**
 * finish Recordの変更内容をwriteBatchへ追加し、同じbatchにchange logも追加する。Record本体と変更履歴を同一commitにするための重要処理。
 */
function appendFinishChangeToBatch(batch, { projectId, environment, recordId, operation, record = null }) {
  const logRef = doc(finishChangeLogCollectionRef(projectId, environment));
  batch.set(logRef, {
    recordType: 'finish',
    recordId: String(recordId || ''),
    operation,
    record: operation === 'set' && record ? plainFinishPayload(record) : null,
    committedAt: serverTimestamp()
  });
}

/**
 * Record種別と操作内容を判定してFirestore batchへ追加する。finishだけはchange logを伴い、material/photoは通常Document更新として扱う。
 */
function appendRecordOperationToBatch(batch, entry) {
  const projectId = String(entry.projectId || '');
  const environment = entry.environment === 'test' ? 'test' : 'production';
  const recordType = String(entry.recordType || '');
  const recordId = String(entry.recordId || '');
  const operation = entry.operation === 'delete' ? 'delete' : 'set';
  const record = entry.record || null;

  if (!projectId || !recordType || !recordId) {
    throw new Error('未送信レコードのキー情報が不足しています。');
  }

  if (recordType === 'project') {
    if (operation === 'delete') throw new Error('案件Documentのdeleteは未送信キュー対象外です。');
    if (!record) throw new Error(`案件情報本体がありません: ${recordId}`);
    batch.set(
      projectDocRef(projectId, environment),
      entry.meta?.partialProjectMetadata
        ? { ...record, updatedAt: serverTimestamp() }
        : projectMetadataPayload(record, {
          initializeChangeLog: Boolean(entry.meta?.initializeChangeLog)
        }),
      { merge: true }
    );
    return;
  }

  if (recordType === 'finish') {
    if (operation === 'delete') {
      batch.delete(recordRef(projectId, environment, 'finish', recordId));
      appendFinishChangeToBatch(batch, { projectId, environment, recordId, operation: 'delete' });
      return;
    }
    if (!record) throw new Error(`finishRecord本体がありません: ${recordId}`);
    batch.set(
      recordRef(projectId, environment, 'finish', recordId),
      serializeFinishRecord(record, { updatedAt: serverTimestamp() })
    );
    appendFinishChangeToBatch(batch, { projectId, environment, recordId, operation: 'set', record });
    return;
  }

  if (operation === 'delete') {
    batch.delete(recordRef(projectId, environment, recordType, recordId));
    return;
  }

  if (!record) throw new Error(`${recordType}Record本体がありません: ${recordId}`);
  if (recordType === 'material') {
    batch.set(
      recordRef(projectId, environment, 'material', recordId),
      serializeMaterialRecord(record, { updatedAt: serverTimestamp() })
    );
    return;
  }
  if (recordType === 'photo') {
    batch.set(
      recordRef(projectId, environment, 'photo', recordId),
      serializePhotoRecord(record, { updatedAt: serverTimestamp() })
    );
    return;
  }
  throw new Error(`未対応のrecordTypeです: ${recordType}`);
}

/**
 * 複数Record更新をBULK_SYNC_BATCH_SIZE単位でcommitする。大量同期時にFirestore batch上限へ近づかないよう分割する。
 */
function relatedOperationId(entry) {
  return String(entry?.meta?.relatedOperationId || '');
}

function entriesForPendingRecord(allEntries, pending) {
  const groupId = relatedOperationId(pending);
  if (!groupId) return [pending];
  return allEntries.filter((entry) => relatedOperationId(entry) === groupId);
}

async function commitRemoteRecordEntries(entries = []) {
  if (!entries.length) return;
  const batch = writeBatch(db);
  entries.forEach(entry => appendRecordOperationToBatch(batch, entry));
  await batch.commit();
}

/**
 * C8 transport: only writes to Firestore. Does not read or acknowledge the
 * legacy unsent queue. The C8 session owns the post-commit IndexedDB ACK.
 */
export function sendC8QueueBatch(entries = []) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('C8送信対象がありません。');
  const projectId=String(entries[0]?.projectId||'');
  const environment=entries[0]?.environment==='test'?'test':'production';
  const seen=new Set();
  let writes=0;
  for (const e of entries) {
    const key=[e?.projectId,e?.recordType,e?.recordId].join('|');
    if (!projectId || e?.projectId!==projectId ||
      (e?.environment==='test'?'test':'production')!==environment ||
      e?.key!==key || seen.has(key) ||
      !['set','delete'].includes(e?.operation) ||
      !['project','finish','material','photo'].includes(e?.recordType)) {
      throw new Error('C8送信対象の案件・環境・キーが不正です。');
    }
    // Full legacy metadata can overwrite another device's project fields.
    // Until a Firestore createdAt/revision preflight is implemented, permit
    // only explicit partial metadata patches through the C8 transport.
    if(e.recordType==='project' &&
      (e.operation!=='set' || e.meta?.partialProjectMetadata!==true)) {
      throw new Error('C8案件metadataの全件再送にはFirestore照合が必要です。');
    }
    writes+=e.recordType==='finish'?2:1;
    seen.add(key);
  }
  if (writes>450) throw new Error('C8送信バッチがFirestoreの上限に近づいています。');
  return enqueueRepositoryWrite(async()=>{
    if (!canUseFirestore()) throw new Error('Firestoreに接続できません。');
    await commitRemoteRecordEntries(entries);
    return {remoteCommitted:true,sent:entries.length};
  });
}

async function commitRecordEntries(entries = []) {
  if (!entries.length) return { ok: true, sent: 0, committedEntries: [] };
  await commitRemoteRecordEntries(entries);
  // A remote commit is already durable; a local acknowledgement error must
  // not be mistaken for a failed remote write or trigger immediate replay.
  let queueCleanupError = null;
  try {
    // The durable local Snapshot must include the queued state before we delete
    // the only remaining offline recovery copy.
    if (!committedEntriesDurabilityGuard) {
      throw new Error('送信済みデータの端末保存処理が準備されていません。');
    }
    await committedEntriesDurabilityGuard(entries);
    acknowledgeUnsentEntries(entries);
  } catch (error) {
    queueCleanupError = error;
    markError(error);
  }
  return {
    ok: true,
    queueCleanupError,
    sent: entries.length,
    committedEntries: entries.map((entry) => ({
      projectId: entry.projectId,
      environment: entry.environment,
      recordType: entry.recordType,
      recordId: entry.recordId,
      operation: entry.operation,
      record: entry.record ? { ...entry.record } : null,
      meta: { ...(entry.meta || {}) }
    }))
  };
}

/**
 * 未送信キューの過去失敗分を受動的に再送する。自動無限再試行はせず、上限回数内だけ処理する。
 */
async function retryPastUnsent(projectId, limitCount = PASSIVE_RETRY_LIMIT) {
  if (!canUseFirestore()) return { ok: false, sent: 0, skipped: true, reason: 'offline' };

  const allEntries = listUnsent({ projectId }).filter((entry) => entry.recordType !== 'project');
  if (!allEntries.length) return { ok: true, sent: 0 };

  // 自動再送は「数件の一時失敗」だけ。大量未送信は明示のまとめて同期へ任せる。
  if (allEntries.length > PASSIVE_RETRY_LIMIT) {
    syncDiagnosticLog('UNSENT_PASSIVE_RETRY_SKIPPED_BULK', {
      projectId,
      remaining: allEntries.length,
      passiveLimit: PASSIVE_RETRY_LIMIT
    });
    return { ok: true, sent: 0, skipped: true, reason: 'bulk-required' };
  }

  const entries = allEntries.slice(0, limitCount);
  try {
    const result = await commitRecordEntries(entries);
    syncDiagnosticLog('UNSENT_PASSIVE_RETRY_OK', {
      projectId,
      requested: entries.length,
      sent: result.sent
    });
    return result;
  } catch (error) {
    syncDiagnosticLog('UNSENT_PASSIVE_RETRY_ERROR', {
      projectId,
      requested: entries.length,
      message: error?.message || String(error)
    });
    markError(error);
    return { ok: false, sent: 0, error };
  }
}

/**
 * 指定した未送信項目群を即時再送する。手動同期など明示操作から使う。
 */
async function retryUnsentBatchNow({
  projectId,
  batchSize = BULK_SYNC_BATCH_SIZE,
  recordTypes = null,
  excludeRecordTypes = null
}) {
  const id = String(projectId || '');
  if (!id) return { ok: false, sent: 0, remaining: 0, reason: 'project-missing' };
  let allBefore;
  try { allBefore = listUnsent({ projectId: id }); }
  catch (error) {
    markError(error);
    return { ok: false, sent: 0, completed: false, reason: 'queue-read-failed', error };
  }
  const include = Array.isArray(recordTypes) && recordTypes.length ? new Set(recordTypes.map(String)) : null;
  const exclude = Array.isArray(excludeRecordTypes) && excludeRecordTypes.length ? new Set(excludeRecordTypes.map(String)) : null;
  const selectEntries = (items) => items.filter((item) =>
    (!include || include.has(String(item.recordType)))
    && (!exclude || !exclude.has(String(item.recordType)))
  );
  const selectedBefore = selectEntries(allBefore);
  const remainingBefore = selectedBefore.length;
  if (!remainingBefore) {
    return {
      ok: true,
      sent: 0,
      remaining: 0,
      completed: true,
      totalRemaining: allBefore.length
    };
  }
  if (isManualOffline()) {
    return { ok: false, sent: 0, remaining: remainingBefore, reason: 'manual-offline' };
  }
  if (!isNetworkOnline()) {
    return { ok: false, sent: 0, remaining: remainingBefore, reason: 'network-offline' };
  }

  const size = Math.max(1, Math.min(100, Number(batchSize) || BULK_SYNC_BATCH_SIZE));
  const entries = selectUnsentRetryEntries(allBefore, selectedBefore, size);
  beginFirestoreActivity();
  try {
    const result = await commitRecordEntries(entries);
    if (result.queueCleanupError) return {
      ...result, ok: false, completed: false, reason: 'queue-cleanup-failed',
      remoteCommitted: true, remaining: remainingBefore
    };
    let allAfter;
    try {
      allAfter = listUnsent({ projectId: id });
    } catch (error) {
      markError(error);
      return { ...result, ok: false, remoteCommitted: true, completed: false,
        remaining: null, totalRemaining: null, reason: 'queue-read-failed', error };
    }
    const remaining = selectEntries(allAfter).length;
    syncDiagnosticLog('UNSENT_BULK_BATCH_OK', {
      projectId: id,
      sent: result.sent,
      remaining,
      totalRemaining: allAfter.length
    });
    return {
      ok: true,
      sent: result.sent,
      remaining,
      completed: remaining === 0,
      totalRemaining: allAfter.length,
      committedEntries: result.committedEntries || []
    };
  } catch (error) {
    syncDiagnosticLog('UNSENT_BULK_BATCH_ERROR', {
      projectId: id,
      requested: entries.length,
      remaining: remainingBefore,
      message: error?.message || String(error)
    });
    markError(error);
    return {
      ok: false,
      sent: 0,
      remaining: remainingBefore,
      error,
      reason: 'write-failed'
    };
  } finally {
    endFirestoreActivity();
  }
}

/**
 * 大量未送信をユーザーの明示操作で50件ずつ送る。
 * 1バッチはFirestore writeBatchで原子的に確定し、失敗時は1件もキューから削除しない。
 * Repository書込キューへ入れるため、通常編集中の新しい保存と競合しない。
 */
export function retryUnsentBatch(options) {
  return enqueueRepositoryWrite(() => retryUnsentBatchNow(options));
}

/**
 * Firestore Timestamp + changeIdを端末保存可能なcursor objectへ変換する。再起動後の差分読取開始位置に使う。
 */
function serializeChangeCursor(snapshotDoc) {
  if (!snapshotDoc) return null;
  const committedAt = snapshotDoc.data()?.committedAt;
  if (!committedAt || typeof committedAt.seconds !== 'number') return null;
  return {
    seconds: Number(committedAt.seconds),
    nanoseconds: Number(committedAt.nanoseconds || 0),
    changeId: snapshotDoc.id
  };
}

/**
 * 保存済みcursorからFirestore queryに使えるTimestampを復元する。cursorが無効ならnullを返す。
 */
function cursorTimestamp(cursor) {
  if (!cursor || typeof cursor.seconds !== 'number') return null;
  return new Timestamp(Number(cursor.seconds), Number(cursor.nanoseconds || 0));
}

/**
 * finish change log Documentをアプリ側の差分Record形式へ戻す。removed/modified等の適用処理が読める形に正規化する。
 */
function deserializeFinishChangeDoc(item) {
  const data = item.data() || {};
  const committedAt = data.committedAt || null;
  const operation = data.operation === 'delete' ? 'delete' : data.operation === 'checkpoint' ? 'checkpoint' : 'set';
  const recordId = String(data.recordId || '');
  const record = operation === 'set' && data.record
    ? { ...data.record, finishId: recordId || data.record.finishId || '', updatedAt: committedAt }
    : null;
  return {
    recordType: 'finish',
    changeType: operation === 'delete' ? 'removed' : operation === 'checkpoint' ? 'checkpoint' : 'modified',
    operation,
    id: recordId,
    record,
    committedAt,
    changeId: item.id
  };
}

/**
 * Firestore DocumentSnapshotをRecord serializer経由でアプリRecordへ復元する。種別ごとの差をここで吸収する。
 */
function deserializeSnapshot(snapshot) {
  return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
}

/**
 * Date/数値/Firestore Timestamp相当値を比較可能なTimestampへ正規化する。query cursor生成時の境界処理用。
 */
function toTimestamp(value) {
  if (!value) return null;
  if (value instanceof Timestamp) return value;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : Timestamp.fromDate(date);
}

/**
 * 単一Firestore書き込みを実行し、失敗時は未送信キューへ残す。成功時は該当キュー項目を除去し、同期状態を更新する。
 */
function writeWithQueue({
  projectId,
  environment,
  recordType,
  recordId,
  operation,
  localRecord,
  source = 'unspecified',
  meta = {}
}) {
  const entry = {
    projectId,
    environment,
    recordType,
    recordId,
    operation,
    record: localRecord,
    meta
  };
  syncDiagnosticLog('WRITE_REQUEST', {
    projectId,
    environment,
    recordType,
    recordId,
    operation,
    source,
    manualOffline: isManualOffline(),
    networkOnline: isNetworkOnline()
  });

  try {
    putUnsent(entry);
  } catch (error) {
    markError(error);
    syncDiagnosticLog('WRITE_QUEUE_ERROR', { projectId, recordType, recordId, operation, source, message: error?.message || String(error) });
    return Promise.resolve({ ok: false, queued: false, operation, reason: 'queue-save-failed', error });
  }
  return enqueueRepositoryWrite(() => sendQueuedRecord(entry, source));
}

/** Network phase: use the latest durable entry, not the original request payload. */
async function sendQueuedRecord(entry, source) {
  const { projectId, environment, recordType, recordId, operation } = entry;
  let pending;
  let allPending;
  try {
    allPending = listUnsent({ projectId });
    pending = allPending.find(item =>
      item.recordType === recordType && item.recordId === String(recordId)
      && (item.environment || 'production') === environment);
  } catch (error) {
    markError(error);
    return { ok: false, queued: false, operation, reason: 'queue-read-failed', error };
  }
  if (!pending) return { ok: true, skipped: true, operation, committedEntries: [], reason: 'already-drained' };
  if (isManualOffline() || !isNetworkOnline()) {
    return { ok: false, queued: true, operation, offline: true,
      reason: isManualOffline() ? 'manual-offline' : 'network-offline' };
  }
  beginFirestoreActivity();
  try {
    const sendEntries = entriesForPendingRecord(allPending, pending);
    const committed = await commitRecordEntries(sendEntries);
    syncDiagnosticLog('WRITE_OK', {
      projectId, recordType, recordId, operation, source,
      relatedCount: sendEntries.length
    });
    let retryResult = { ok: true, sent: 0 };
    if (!committed.queueCleanupError && recordType !== 'project') {
      try { retryResult = await retryPastUnsent(projectId, PASSIVE_RETRY_LIMIT); }
      catch (error) { markError(error); retryResult = { ok: false, error }; }
    }
    return {
      ok: !committed.queueCleanupError,
      queued: Boolean(committed.queueCleanupError),
      remoteCommitted: true,
      operation,
      ...(committed.queueCleanupError ? { reason: 'local-confirmation-failed' } : {}),
      queueCleanupError: committed.queueCleanupError,
      committedEntries: committed.committedEntries,
      retried: Number(retryResult.sent || 0),
      retriedEntries: retryResult.committedEntries || [],
      retryError: retryResult.queueCleanupError || (retryResult.ok === false && !retryResult.skipped ? retryResult.error || null : null)
    };
  } catch (error) {
    // The original entry was persisted before sending. Never reinsert an old
    // payload here: a newer edit may already have replaced it.
    syncDiagnosticLog('WRITE_ERROR', { projectId, recordType, recordId, operation, source, message: error?.message || String(error) });
    markError(error);
    return { ok: false, queued: true, operation, error };
  } finally {
    endFirestoreActivity();
  }
}

/**
 * finish RecordをFirestoreへ保存する公開API。Record本体とfinish change logを同時に書く。
 */
export function saveFinishRecord({ projectId, environment = 'production', record, source = 'finish-unspecified' }) {
  return writeWithQueue({
    projectId,
    environment,
    recordType: 'finish',
    recordId: record.finishId,
    operation: 'set',
    localRecord: record,
    source
  });
}

/**
 * finish RecordをFirestoreから削除し、削除change logを残す公開API。
 */
export function deleteFinishRecord({ projectId, environment = 'production', record, source = 'finish-delete-unspecified' }) {
  if (!record?.finishId) return Promise.resolve({ ok: true, skipped: true });
  return writeWithQueue({
    projectId,
    environment,
    recordType: 'finish',
    recordId: record.finishId,
    operation: 'delete',
    localRecord: record,
    source
  });
}

/**
 * material RecordをFirestoreへ保存する公開API。失敗時は未送信キューへ残す。
 */
export function saveMaterialRecord({ projectId, environment = 'production', record, source = 'material-unspecified' }) {
  return writeWithQueue({
    projectId,
    environment,
    recordType: 'material',
    recordId: record.materialId,
    operation: 'set',
    localRecord: record,
    source
  });
}

/**
 * material RecordをFirestoreから物理削除する公開API。
 * Undo/Redoで「新規登録そのものを無かったことにする」場合だけ使用する。
 */
export function deleteMaterialRecord({ projectId, environment = 'production', record, source = 'material-delete-unspecified' }) {
  if (!record?.materialId) return Promise.resolve({ ok: true, skipped: true });
  return writeWithQueue({
    projectId,
    environment,
    recordType: 'material',
    recordId: record.materialId,
    operation: 'delete',
    localRecord: record,
    source
  });
}

/**
 * photo RecordをFirestoreへ保存する公開API。写真binaryではなくRecordメタデータを扱う。
 */
export function savePhotoRecord({ projectId, environment = 'production', record, source = 'photo-unspecified' }) {
  return writeWithQueue({
    projectId,
    environment,
    recordType: 'photo',
    recordId: record.photoId,
    operation: 'set',
    localRecord: record,
    source
  });
}

function normalizeBoardSettings(board = {}, project = {}) {
  return {
    surveyDate: String(board.surveyDate ?? project.surveyDate ?? ''),
    surveyor: String(board.surveyor ?? project.surveyor ?? ''),
    subjectText: String(board.subjectText ?? project.projectName ?? ''),
    addressText: String(board.addressText ?? project.address ?? ''),
    subjectFontSize: Number(board.subjectFontSize) || 18,
    addressFontSize: Number(board.addressFontSize) || 17
  };
}

function normalizeProjectMetadataData(data = {}, projectId = '', environment = 'production') {
  const id = String(data.projectId || projectId || '');
  if (!id) return null;
  const hasBoardSettings = Boolean(data.boardSettings && typeof data.boardSettings === 'object');
  const boardSettings = hasBoardSettings ? normalizeBoardSettings(data.boardSettings, data) : null;
  return {
    projectId: id,
    projectNo: String(data.projectNo || id),
    projectName: String(data.projectName || ''),
    address: String(data.address || ''),
    surveyDate: String(data.surveyDate || boardSettings?.surveyDate || ''),
    surveyor: String(data.surveyor || boardSettings?.surveyor || ''),
    boardSettings,
    buildings: normalizeProjectBuildings(data.buildings),
    projectType: String(data.projectType || ''),
    isTemporary: Boolean(data.isTemporary),
    isSample: false,
    environment: environment === 'test' ? 'test' : 'production',
    createdAt: String(data.createdAt || '')
  };
}

/**
 * 案件メタデータをFirestore案件Documentへ保存する。3Record Storeとは別の案件情報用。
 */
export async function saveProjectMetadata(project, { initializeChangeLog = false, patch = null } = {}) {
  syncDiagnosticLog('PROJECT_METADATA_WRITE_REQUEST', { projectId: project?.projectId || '', initializeChangeLog });
  if (!project?.projectId || project.isSample) return { ok: true, skipped: true };
  const environment = project.environment === 'test' ? 'test' : 'production';
  const result = await writeWithQueue({
    projectId: project.projectId,
    environment,
    recordType: 'project',
    recordId: project.projectId,
    operation: 'set',
    localRecord: patch && typeof patch === 'object' ? patch : project,
    source: initializeChangeLog ? 'project-create' : 'project-metadata',
    meta: { initializeChangeLog: Boolean(initializeChangeLog), partialProjectMetadata: Boolean(patch && typeof patch === 'object') }
  });
  syncDiagnosticLog(
    result?.ok ? 'PROJECT_METADATA_WRITE_OK' : 'PROJECT_METADATA_WRITE_QUEUED',
    { projectId: project.projectId, initializeChangeLog, reason: result?.reason || '' }
  );
  return result;
}

/** Firestore案件Documentの現在形を1回取得する。 */
export async function readProjectMetadata({ projectId, environment = 'production' }) {
  const id = String(projectId || '');
  if (!id || !canUseFirestore()) return null;
  const snapshot = await getDoc(projectDocRef(id, environment));
  if (!snapshot.exists()) return null;
  return normalizeProjectMetadataData(snapshot.data(), id, environment);
}

/** Firestore案件DocumentをRealtime購読する。案件情報・看板設定の端末間同期用。 */
export function subscribeProjectMetadata({ projectId, environment = 'production', onProject, onState, onError }) {
  const id = String(projectId || '');
  if (!id || !canUseFirestore()) return () => {};
  return onSnapshot(
    projectDocRef(id, environment),
    { includeMetadataChanges: true },
    (snapshot) => {
      onState?.({
        fromCache: Boolean(snapshot.metadata?.fromCache),
        hasPendingWrites: Boolean(snapshot.metadata?.hasPendingWrites)
      });
      if (!snapshot.exists() || snapshot.metadata?.hasPendingWrites) return;
      const project = normalizeProjectMetadataData(snapshot.data(), id, environment);
      if (project) onProject?.(project);
    },
    (error) => onError?.(error)
  );
}

/**
 * テスト案件をFirestoreから完全削除する管理用処理。配下Record/履歴/端末情報まで対象にするため通常削除では使わない。
 */
export async function deleteTestProjectCompletely(projectId) {
  const id = String(projectId || '');
  if (!id) throw new Error('削除対象の案件IDがありません。');
  const environment = 'test';

  for (const recordType of Object.keys(RECORD_COLLECTIONS)) {
    const snapshot = await getDocs(collectionRef(id, environment, recordType));
    const docs = snapshot.docs;
    for (let start = 0; start < docs.length; start += FINISH_BATCH_SIZE) {
      const batch = writeBatch(db);
      docs.slice(start, start + FINISH_BATCH_SIZE).forEach((item) => batch.delete(item.ref));
      await batch.commit();
    }
  }

  const changeSnapshot = await getDocs(finishChangeLogCollectionRef(id, environment));
  for (let start = 0; start < changeSnapshot.docs.length; start += FINISH_BATCH_SIZE) {
    const batch = writeBatch(db);
    changeSnapshot.docs.slice(start, start + FINISH_BATCH_SIZE).forEach((item) => batch.delete(item.ref));
    await batch.commit();
  }

  const deviceSnapshot = await getDocs(collection(db, projectRoot(environment), id, SYNC_DEVICE_COLLECTION));
  for (let start = 0; start < deviceSnapshot.docs.length; start += FINISH_BATCH_SIZE) {
    const batch = writeBatch(db);
    deviceSnapshot.docs.slice(start, start + FINISH_BATCH_SIZE).forEach((item) => batch.delete(item.ref));
    await batch.commit();
  }

  await deleteDoc(projectDocRef(id, environment));
  return { ok: true };
}

/**
 * Firestore上の仮案件番号を取得する。新規仮案件の連番重複回避に使う。
 */
export async function readTemporaryProjectNos(dateCode, environment = 'production') {
  const entries = await readTemporaryProjectEntries(dateCode, environment);
  return entries.map((item) => item.projectNo);
}

/** 仮案件番号の所有projectIdも含めて取得する。オフライン復帰時の番号衝突判定用。 */
export async function readTemporaryProjectEntries(dateCode, environment = 'production') {
  const prefix = `${String(dateCode)}-`;
  const ref = collection(db, projectRoot(environment));
  const snapshot = await getDocs(query(
    ref,
    where('projectNo', '>=', prefix),
    where('projectNo', '<', `${prefix}\uf8ff`)
  ));
  return snapshot.docs
    .map((item) => ({
      projectId: String(item.data()?.projectId || item.id || ''),
      projectNo: String(item.data()?.projectNo || item.id || '')
    }))
    .filter((item) => item.projectNo.startsWith(prefix));
}

/**
 * 保存済みfinish cursorが現在のchange logで継続利用可能か確認する。古すぎる場合はfull読込へ切り替える判断材料。
 */
export async function isFinishChangeCursorAvailable({ projectId, environment = 'production', cursor = null }) {
  syncDiagnosticLog('CURSOR_CHECK_START', { projectId, cursor });
  if (!cursor?.changeId || typeof cursor.seconds !== 'number') return false;
  if (!canUseFirestore()) return true;
  const snapshot = await getDoc(doc(finishChangeLogCollectionRef(projectId, environment), String(cursor.changeId)));
  syncDiagnosticLog('CURSOR_CHECK_READ', { projectId, changeId: String(cursor.changeId), exists: snapshot.exists() });
  if (!snapshot.exists()) return false;
  const stored = serializeChangeCursor(snapshot);
  return Boolean(stored
    && stored.seconds === Number(cursor.seconds)
    && stored.nanoseconds === Number(cursor.nanoseconds || 0)
    && stored.changeId === String(cursor.changeId));
}

/**
 * 同期端末Documentへ最終接触時刻・端末情報・cursorを書き込む。change log cleanupの安全判定に使う。
 */
export async function touchProjectSyncDevice({
  projectId, environment = 'production', deviceCode, deviceName, finishChangeCursor = null
}) {
  syncDiagnosticLog('DEVICE_TOUCH_REQUEST', { projectId, deviceCode, deviceName, finishChangeCursor });
  const code = String(deviceCode || '').trim();
  if (!projectId || !code || !canUseFirestore()) return { ok: true, skipped: true };
  try {
    await setDoc(projectSyncDeviceRef(projectId, environment, code), {
      deviceCode: code,
      deviceName: String(deviceName || ''),
      lastSeenAt: serverTimestamp(),
      finishChangeCursor: finishChangeCursor || null
    }, { merge: true });
    syncDiagnosticLog('DEVICE_TOUCH_OK', { projectId, deviceCode: code });
    return { ok: true };
  } catch (error) {
    syncDiagnosticLog('DEVICE_TOUCH_ERROR', { projectId, deviceCode: code, message: error?.message || String(error) });
    markError(error);
    return { ok: false, error };
  }
}

/**
 * 全端末cursorを考慮し、既に不要になった古いfinish change logを削除する。現在の端末がまだ必要な履歴は消さない。
 */
export async function cleanupExpiredFinishChangeLogs({ projectId, environment = 'production' }) {
  syncDiagnosticLog('CHANGELOG_CLEANUP_START', { projectId });
  if (!projectId || !canUseFirestore()) return { ok: true, skipped: true, deleted: 0 };

  const deviceSnapshot = await getDocs(
    collection(db, projectRoot(environment), String(projectId), SYNC_DEVICE_COLLECTION)
  );
  const devices = deviceSnapshot.docs.map((item) => {
    const data = item.data() || {};
    return {
      deviceCode: String(data.deviceCode || item.id || ''),
      lastSeenAt: data.lastSeenAt || null,
      finishChangeCursor: data.finishChangeCursor || null
    };
  });

  const {
    serverNowMs,
    retentionCutoffMs,
    activeDevices,
    oldestActiveCursor
  } = buildChangeLogRetentionState(devices, CHANGE_LOG_RETENTION_MS);
  if (!serverNowMs) {
    syncDiagnosticLog('CHANGELOG_CLEANUP_SKIP_NO_SERVER_TIME', { projectId });
    return { ok: true, skipped: true, deleted: 0, reason: 'server-time-unavailable' };
  }

  const ref = finishChangeLogCollectionRef(projectId, environment);
  const snapshot = await getDocs(query(
    ref,
    where('committedAt', '<=', Timestamp.fromMillis(retentionCutoffMs)),
    orderBy('committedAt'),
    orderBy(documentId()),
    limit(CHANGE_LOG_CLEANUP_LIMIT)
  ));

  const deletable = snapshot.docs.filter((item) => {
    if (!oldestActiveCursor) return true;
    return canDeleteChangeLogCursor(serializeChangeCursor(item), oldestActiveCursor);
  });

  syncDiagnosticLog('CHANGELOG_CLEANUP_READ', {
    projectId,
    candidateCount: snapshot.docs.length,
    deletableCount: deletable.length,
    activeDeviceCount: activeDevices.length,
    oldestActiveCursor
  });

  if (!deletable.length) {
    return {
      ok: true,
      deleted: 0,
      activeDeviceCount: activeDevices.length,
      oldestActiveCursor
    };
  }

  const batch = writeBatch(db);
  deletable.forEach((item) => batch.delete(item.ref));
  await batch.commit();
  syncDiagnosticLog('CHANGELOG_CLEANUP_DELETE_OK', {
    projectId,
    deleted: deletable.length,
    oldestActiveCursor
  });
  return {
    ok: true,
    deleted: deletable.length,
    activeDeviceCount: activeDevices.length,
    oldestActiveCursor
  };
}

/**
 * 現在状態を基準点としてfinish change log checkpointを作る。履歴整理後も差分同期を再開できるようにする。
 */
export async function createFinishChangeLogCheckpoint({ projectId, environment = 'production' }) {
  syncDiagnosticLog('CHECKPOINT_CREATE_START', { projectId });
  if (!canUseFirestore()) return null;
  const logRef = doc(finishChangeLogCollectionRef(projectId, environment));
  const batch = writeBatch(db);
  batch.set(logRef, {
    recordType: 'finish',
    recordId: '',
    operation: 'checkpoint',
    record: null,
    committedAt: serverTimestamp()
  });
  batch.set(projectDocRef(projectId, environment), {
    finishChangeLogEpochStartedAt: serverTimestamp(),
    finishChangeLogEpochCheckpointId: logRef.id
  }, { merge: true });
  await batch.commit();
  syncDiagnosticLog('CHECKPOINT_CREATE_WRITE_OK', { projectId, changeId: logRef.id });
  const snapshot = await getDocs(query(
    finishChangeLogCollectionRef(projectId, environment),
    orderBy('committedAt', 'desc'), orderBy(documentId(), 'desc'), limit(1)
  ));
  syncDiagnosticLog('CHECKPOINT_CURSOR_READ', { projectId, docs: snapshot.docs.length });
  return serializeChangeCursor(snapshot.docs[0] || null);
}

/**
 * 指定cursor以降のfinish change logを昇順で読む。Realtime開始前の取りこぼし補完にも使う。
 */
export async function readFinishChangeLog({ projectId, environment = 'production', cursor = null }) {
  syncDiagnosticLog('CHANGELOG_READ_START', { projectId, cursor });
  if (!canUseFirestore()) return { changes: [], cursor };
  const ref = finishChangeLogCollectionRef(projectId, environment);
  const ts = cursorTimestamp(cursor);
  const source = ts
    ? query(ref, orderBy('committedAt'), orderBy(documentId()), startAfter(ts, String(cursor.changeId || '')))
    : query(ref, orderBy('committedAt'), orderBy(documentId()));
  const snapshot = await getDocs(source);
  const docs = snapshot.docs;
  syncDiagnosticLog('CHANGELOG_READ_RESULT', { projectId, count: docs.length, fromCursor: cursor?.changeId || null });
  return {
    changes: docs.map(deserializeFinishChangeDoc),
    cursor: docs.length ? serializeChangeCursor(docs[docs.length - 1]) : cursor
  };
}

/**
 * 最新finish change logのcursorだけを読む。初回同期やcheckpoint判定で使用する。
 */
export async function readLatestFinishChangeCursor({ projectId, environment = 'production' }) {
  syncDiagnosticLog('CHANGELOG_LATEST_CURSOR_READ_START', { projectId });
  if (!canUseFirestore()) return null;
  const ref = finishChangeLogCollectionRef(projectId, environment);
  const snapshot = await getDocs(query(
    ref,
    orderBy('committedAt', 'desc'),
    orderBy(documentId(), 'desc'),
    limit(1)
  ));
  syncDiagnosticLog('CHANGELOG_LATEST_CURSOR_READ_RESULT', { projectId, count: snapshot.docs.length });
  return serializeChangeCursor(snapshot.docs[0] || null);
}

/**
 * finish change logをRealtime購読し、追加差分をcallbackへ渡す。購読解除関数を返す。
 */
export function subscribeFinishChangeLog({ projectId, environment = 'production', afterCursor = null, onChanges, onState, onError }) {
  syncDiagnosticLog('CHANGELOG_LISTENER_START', { projectId, afterCursor });
  if (!canUseFirestore()) return () => {};
  const ref = finishChangeLogCollectionRef(projectId, environment);
  const ts = cursorTimestamp(afterCursor);
  const source = ts
    ? query(ref, orderBy('committedAt'), orderBy(documentId()), startAfter(ts, String(afterCursor.changeId || '')))
    : query(ref, orderBy('committedAt'), orderBy(documentId()));

  const unsubscribe = onSnapshot(source, { includeMetadataChanges: true }, (snapshot) => {
    syncDiagnosticLog('CHANGELOG_LISTENER_SNAPSHOT', { projectId, size: snapshot.size, changes: snapshot.docChanges().length, fromCache: Boolean(snapshot.metadata?.fromCache), pending: Boolean(snapshot.metadata?.hasPendingWrites) });
    onState?.({ recordType: 'finish', fromCache: Boolean(snapshot.metadata?.fromCache), hasPendingWrites: Boolean(snapshot.metadata?.hasPendingWrites) });
    const docs = snapshot.docChanges()
      .filter((change) => change.type !== 'removed' && !change.doc.metadata?.hasPendingWrites)
      .map((change) => deserializeFinishChangeDoc(change.doc));
    if (docs.length) onChanges?.(docs, serializeChangeCursor(snapshot.docs[snapshot.docs.length - 1] || null));
  }, (error) => {
    syncDiagnosticLog('CHANGELOG_LISTENER_ERROR', { projectId, message: error?.message || String(error) });
    onError?.(error);
  });
  return () => {
    syncDiagnosticLog('CHANGELOG_LISTENER_STOP', { projectId });
    unsubscribe();
  };
}

/**
 * finish/material/photoを一括で一度だけ読む。初回ロードやfull fallback用。
 */
export async function readProjectRecordsOnce({
  projectId,
  environment = 'production',
  sinceByType = null,
  recordTypes = Object.keys(RECORD_COLLECTIONS)
}) {
  syncDiagnosticLog('RECORD_READ_START', { projectId, recordTypes, sinceByType });
  if (!canUseFirestore()) {
    syncDiagnosticLog('RECORD_READ_SKIPPED_OFFLINE', { projectId, recordTypes });
    return { finishRecords: [], materialRecords: [], photoRecords: [] };
  }

  const entries = await Promise.all(recordTypes.map(async (recordType) => {
    const ref = collectionRef(projectId, environment, recordType);
    const since = Number(sinceByType?.[recordType] || 0);
    const source = since > 0
      ? query(ref, where('updatedAt', '>', Timestamp.fromMillis(since)))
      : ref;
    const snapshot = await getDocs(source);
    syncDiagnosticLog('RECORD_READ_RESULT', { projectId, recordType, count: snapshot.docs.length, since });
    return [recordType, deserializeSnapshot(snapshot)];
  }));
  const byType = Object.fromEntries(entries);
  return {
    finishRecords: byType.finish || [],
    materialRecords: byType.material || [],
    photoRecords: byType.photo || []
  };
}

/**
 * material/photo等のupdatedAt cursor以降をRealtime購読する。finishは専用change log経路を使うため役割を分けている。
 */
export function subscribeProjectRecordChanges({
  projectId,
  environment = 'production',
  afterByType = {},
  recordTypes = Object.keys(RECORD_COLLECTIONS),
  onChanges,
  onState,
  onError
}) {
  syncDiagnosticLog('RECORD_LISTENER_GROUP_START', { projectId, recordTypes, afterByType });
  if (!canUseFirestore()) return () => {};

  let closed = false;
  const unsubscribers = recordTypes.map((recordType) => {
    const ref = collectionRef(projectId, environment, recordType);
    const after = Number(afterByType?.[recordType] || 0);
    const source = after > 0
      ? query(ref, where('updatedAt', '>', Timestamp.fromMillis(after)))
      : ref;

    return onSnapshot(
      source,
      { includeMetadataChanges: true },
      (snapshot) => {
        if (closed) return;
        syncDiagnosticLog('RECORD_LISTENER_SNAPSHOT', { projectId, recordType, size: snapshot.size, changes: snapshot.docChanges().length, fromCache: Boolean(snapshot.metadata?.fromCache), pending: Boolean(snapshot.metadata?.hasPendingWrites) });
        onState?.({
          recordType,
          fromCache: Boolean(snapshot.metadata?.fromCache),
          hasPendingWrites: Boolean(snapshot.metadata?.hasPendingWrites)
        });

        const changes = snapshot.docChanges().map((change) => ({
          recordType,
          changeType: change.type,
          id: change.doc.id,
          record: change.type === 'removed' ? null : { id: change.doc.id, ...change.doc.data() },
          hasPendingWrites: Boolean(change.doc.metadata?.hasPendingWrites)
        }));

        const remoteChanges = changes.filter((change) => !change.hasPendingWrites);
        if (remoteChanges.length) onChanges?.(remoteChanges);
      },
      (error) => onError?.(error)
    );
  });

  return () => {
    syncDiagnosticLog('RECORD_LISTENER_GROUP_STOP', { projectId, recordTypes });
    closed = true;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
  };
}
