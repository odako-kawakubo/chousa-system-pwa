/**
 * C8: IndexedDB-primary project persistence boundary.
 *
 * This module intentionally does not select the active app storage engine.
 * Callers must await each write before reporting success, starting Firestore
 * transmission, advancing a receive cursor or leaving the project session.
 * No localStorage fallback is allowed after this boundary is selected: it
 * could silently discard newer IndexedDB changes after an app restart.
 */
import { createAtomicRecordStore } from './record-persistence-atomic.js';
import {
  copy, same, keyForQueue, changes, reconcileQueue, expectedAtomicCommit,
  validateDurableSnapshot, equalSnapshot, equalQueue
} from './project-atomic-reconciliation.js';

function requireId(value) {
  const id=String(value||'');
  if(!id)throw new Error('案件IDがありません。');
  return id;
}

function assertRevision(value) {
  if(!Number.isSafeInteger(value)||value<1)throw new Error('保存対象のrevisionがありません。');
}

function cleanState(state,id) {
  if(!state)return null;
  if(!Number.isSafeInteger(state.revision)||state.revision<1
    ||state.snapshot?.project?.projectId!==id) {
    throw new Error('IndexedDB案件の復元状態が不正です。');
  }
  validateDurableSnapshot(state.snapshot,state.unsent);
  return copy(state);
}

export const C8_PRIMARY_DB = 'chousa-record-primary-c8-v1';

export function createC8DurableProjectStore({persistence=createAtomicRecordStore({dbName:C8_PRIMARY_DB})}={}) {
  if(!persistence || ['restore','initialize','commit','listProjects','removeIfSynced']
    .some(name=>typeof persistence[name]!=='function')) {
    throw new Error('C8の原子的保存手段がありません。');
  }

  async function restore(projectId) {
    const id=requireId(projectId);
    return cleanState(await persistence.restore(id),id);
  }

  /**
   * An existing project is never overwritten with a Firestore baseline.
   * Returning an existing record makes a second window/retry idempotent.
   * This is safe only for a genuinely absent local record. Callers must
   * explicitly resolve any legacy unsent data before invoking this method.
   */
  async function initializeFromFirestore(snapshot) {
    validateDurableSnapshot(snapshot,[]);
    const id=snapshot.project.projectId;
    const before=await restore(id);
    if(before)return {created:false,...before};
    try {
      await persistence.initialize(copy(snapshot),{unsentEntries:[]});
    } catch(error) {
      // Another tab may have initialized the project meanwhile.
      // Do not pretend a storage failure is success, or overwrite it.
      const current=await restore(id);
      if(current)return {created:false,...current};
      throw error;
    }
    const after=await restore(id);
    if(!after||!equalSnapshot(after.snapshot,snapshot)||after.unsent.length) {
      throw new Error('Firestoreから取得した案件を端末へ検証保存できませんでした。');
    }
    return {created:true,...after};
  }

  /**
   * 旧端末保存を正本とする移行準備専用。未送信キューをSnapshotと同じ
   * IndexedDB transactionで初期登録し、既存のC8案件は内容一致時だけ再利用する。
   * このAPI自体は端末の使用中保存先を変更しない。
   */
  async function initializeFromLegacy(snapshot, unsentEntries = []) {
    validateDurableSnapshot(snapshot, unsentEntries);
    const id = snapshot.project.projectId;
    const matches = state => state && equalSnapshot(state.snapshot, snapshot)
      && equalQueue(state.unsent, unsentEntries);
    const before = await restore(id);
    if (before) {
      if (!matches(before)) throw new Error('既存のIndexedDB案件が旧保存内容と一致しません。');
      return {created:false,...before};
    }
    try {
      await persistence.initialize(copy(snapshot), {unsentEntries:copy(unsentEntries)});
    } catch (error) {
      // 同時に他タブが初期化した場合だけ、厳密に同じ内容なら採用する。
      const concurrent = await restore(id);
      if (matches(concurrent)) return {created:false,...concurrent};
      throw error;
    }
    const after = await restore(id);
    if (!matches(after)) throw new Error('旧案件と未送信キューのIndexedDB保存を再確認できません。');
    return {created:true,...after};
  }

  /**
   * Reconcile an already initialized C8 project with the current legacy
   * authority. Queue removals are explicit ACK candidates and are committed
   * only when the complete source snapshot and queue are stable at the caller.
   * The caller must compare its source before and after this operation.
   */
  async function synchronizeFromLegacy(snapshot, unsentEntries = []) {
    validateDurableSnapshot(snapshot, unsentEntries);
    const id = snapshot.project.projectId;
    const before = await restore(id);
    if (!before) return initializeFromLegacy(snapshot, unsentEntries);
    if (equalSnapshot(before.snapshot, snapshot) && equalQueue(before.unsent, unsentEntries)) {
      return {created:false, changed:false, ...before};
    }
    const queue = reconcileQueue(before.unsent, unsentEntries);
    const diff = changes(before.snapshot, snapshot);
    await persistence.commit(id, {
      expectedRevision: before.revision,
      ...diff,
      queueAcks: copy(queue.queueAcks),
      queuePuts: copy(queue.queuePuts)
    });
    const after = await restore(id);
    if (!after || after.revision !== before.revision + 1 ||
      !equalSnapshot(after.snapshot, snapshot) || !equalQueue(after.unsent, unsentEntries)) {
      throw new Error('旧保存からの案件・未送信キュー同期を再確認できません。');
    }
    return {created:false, changed:true, ...after};
  }

  /**
   * Ordinary editing may only add or replace unsent entries. A missing entry
   * must never imply an ACK: removing an entry requires the explicit committed
   * payload in commit() after a confirmed remote write.
   *
   * Snapshot + changed Records + new queue entries are one IndexedDB transaction.
   */
  async function replace({snapshot,queuePuts=[],expectedRevision,unsent}={}) {
    if(unsent!==undefined) {
      throw new Error('未送信キューの全件置換は禁止です。追加とACKを明示してください。');
    }
    validateDurableSnapshot(snapshot,queuePuts);
    assertRevision(expectedRevision);
    const id=snapshot.project.projectId;
    const before=await restore(id);
    if(!before)throw new Error('案件が端末に初期化されていません。');
    if(before.revision!==expectedRevision)throw new Error('案件revisionが一致しません。');
    const nextQueue=new Map(before.unsent.map(item=>[keyForQueue(item),item]));
    if(new Set(queuePuts.map(keyForQueue)).size!==queuePuts.length) {
      throw new Error('未送信キューの追加キーが重複しています。');
    }
    for(const item of queuePuts)nextQueue.set(keyForQueue(item),copy(item));
    const expectedQueue=[...nextQueue.values()];
    validateDurableSnapshot(snapshot,expectedQueue);
    const diff=changes(before.snapshot,snapshot);
    const changed=Boolean(diff.puts.length||diff.deletes.length||diff.orderByType||
      diff.project||diff.syncMeta||queuePuts.some(item=>
        !same(before.unsent.find(entry=>keyForQueue(entry)===keyForQueue(item)),item)));
    if(changed)await persistence.commit(id,{expectedRevision,...diff,queuePuts});
    const after=await restore(id);
    if(!after || after.revision!==expectedRevision+(changed?1:0) ||
      !equalSnapshot(after.snapshot,snapshot)||!equalQueue(after.unsent,expectedQueue)) {
      throw new Error('IndexedDBへの保存結果が要求した案件状態と一致しません。');
    }
    return {changed,...after};
  }

  /**
   * Explicit atomic incremental commit for edit and receive paths.
   * A caller must derive its next cursor from the same record changes.
   */
  async function commit(projectId,options={}) {
    const id=requireId(projectId);
    assertRevision(options.expectedRevision);
    const before=await restore(id);
    if(!before||before.revision!==options.expectedRevision) {
      throw new Error('案件revisionが一致しません。');
    }
    const expected=expectedAtomicCommit(before,options);
    await persistence.commit(id,{...options});
    const after=await restore(id);
    if(!after||after.revision!==options.expectedRevision+1||
      !equalSnapshot(after.snapshot,expected.snapshot)||
      !equalQueue(after.unsent,expected.unsent)) {
      throw new Error('IndexedDBのRecord・未送信・同期位置を再確認できません。');
    }
    return after;
  }

  async function listLocalProjects() {
    const rows=await persistence.listProjects();
    if(!Array.isArray(rows))throw new Error('端末案件一覧の形式が不正です。');
    const seen=new Set();
    for(const row of rows) {
      const id=row?.project?.projectId;
      if(!id||seen.has(id)||!Number.isSafeInteger(row.revision)||row.revision<1) {
        throw new Error('端末案件一覧に欠損または重複があります。');
      }
      seen.add(id);
    }
    return copy(rows);
  }

  async function removeIfSynced(projectId,{expectedRevision}={}) {
    const id=requireId(projectId);
    assertRevision(expectedRevision);
    const result=await persistence.removeIfSynced(id,{expectedRevision});
    if(!result?.removed||await restore(id))throw new Error('端末案件の削除を確認できません。');
    return result;
  }

  return {restore,initializeFromFirestore,initializeFromLegacy,synchronizeFromLegacy,replace,commit,listLocalProjects,removeIfSynced};
}
