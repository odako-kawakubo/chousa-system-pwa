/**
 * C8の案件単位の永続化セッション。画面・送信側はこの確定結果を待ってから
 * メモリ表示や通信を進める。失敗後に古いメモリ状態から再送しないため閉塞する。
 */
import { createC8DurableProjectStore } from './project-c8-durable-store.js';
import { copy, keyForQueue, same } from './project-atomic-reconciliation.js';
import { prepareUnsentBatch, selectUnsentRetryEntries } from '../sync/unsent-queue.js';
import { planC8ReceivedRecords, planC8ReceivedMetadata } from './project-c8-receive-plan.js';

export function createC8ProjectSession(projectId, { durable = createC8DurableProjectStore() } = {}) {
  const id = String(projectId || '');
  if (!id) throw new Error('案件IDがありません。');
  let current = null;
  let blocked = false;
  let pending = Promise.resolve();

  // 1つの画面内では編集/受信/ACKを順番に確定する。別タブはrevisionで競合拒否。
  function sequence(work) {
    const task = pending.then(async () => {
      if (blocked) throw new Error('案件の保存状態を再確認するまで操作できません。');
      if (!current) throw new Error('案件を端末から復元していません。');
      try {
        const result = await work(current);
        current = copy(result.state);
        return result;
      } catch (error) {
        blocked = true;
        throw error;
      }
    });
    pending = task.catch(() => {});
    return task;
  }

  async function open() {
    await pending;
    const state = await durable.restore(id);
    if (!state) throw new Error('IndexedDBに案件がありません。旧データの移行を確認してください。');
    current = copy(state);
    blocked = false;
    return copy(current);
  }

  /**
   * 確定済みSnapshotの複製から編集計画を作り、3 Recordと未送信差分を
   * 1 transactionで確定する。画面Storeの更新と送信は返却後だけ行う。
   */
  function edit(expectedRevision, prepare) {
    return sequence(async before => {
      if (expectedRevision !== before.revision) throw new Error('編集元の案件revisionが一致しません。');
      if (typeof prepare !== 'function') throw new Error('編集計画がありません。');
      const plan = prepare(copy(before.snapshot), copy(before.unsent));
      if (!plan || typeof plan.then === 'function') throw new Error('編集計画は同期的に計算してください。');
      const { snapshot, queuePuts = [] } = plan;
      if (snapshot?.project?.projectId !== id) throw new Error('案件IDが一致しません。');
      if (!Array.isArray(queuePuts) || queuePuts.some(item => item?.projectId !== id)) {
        throw new Error('未送信キューの案件IDが一致しません。');
      }
      const prepared = prepareUnsentBatch(before.unsent, queuePuts);
      // A batch can contain successive changes to the same Record. Legacy
      // returns one result per input; one IndexedDB transaction writes only
      // the final value for each key.
      const uniquePuts = [...new Map(prepared.puts.map(item => [item.key, item])).values()];
      const state = await durable.replace({
        snapshot: copy(snapshot), queuePuts: copy(uniquePuts), expectedRevision: before.revision
      });
      return { state, snapshot: copy(state.snapshot), unsent: copy(state.unsent) };
    });
  }

  /**
   * Material/photo remote merge: compute the next records, pending queue and
   * cursor from durable state, then commit once before exposing the result.
   * Finish is rejected by the planner pending sparse-cache integration.
   */
  function receive(expectedRevision, changes, advanceSyncMeta = undefined) {
    return sequence(async before => {
      if (expectedRevision !== before.revision) throw new Error('受信元の案件revisionが一致しません。');
      const plan = planC8ReceivedRecords(before.snapshot, before.unsent, changes, advanceSyncMeta);
      const prepared = prepareUnsentBatch(before.unsent, plan.queuePuts);
      const state = await durable.replace({
        snapshot: copy(plan.snapshot), queuePuts: copy(prepared.puts),
        expectedRevision: before.revision
      });
      return {state, applied:plan.applied, skipped:plan.skipped};
    });
  }

  /** Atomically apply remote project metadata before exposing it to the UI. */
  function receiveMetadata(expectedRevision, remoteProject) {
    return sequence(async before => {
      if(expectedRevision!==before.revision)throw new Error('受信元の案件revisionが一致しません。');
      const plan=planC8ReceivedMetadata(before.snapshot,before.unsent,remoteProject);
      const state=await durable.replace({
        snapshot:copy(plan.snapshot),queuePuts:[],expectedRevision:before.revision
      });
      return {state,addedBuildings:copy(plan.addedBuildings)};
    });
  }

  /**
   * 送信成功した旧payloadと現在の未送信が一致した場合だけACKする。
   * 新しい編集が先に確定した場合はstaleとして残し、カーソルは進めない。
   */
  function acknowledge(sentEntries = [], advanceSyncMeta = undefined) {
    return sequence(async before => {
      const queued = new Map(before.unsent.map(item => [keyForQueue(item), item]));
      if (sentEntries.some(item => item?.projectId !== id ||
        !same(queued.get(keyForQueue(item)), item))) {
        return { state: before, acknowledged: false, stale: true };
      }
      if (!sentEntries.length && advanceSyncMeta === undefined) {
        return { state: before, acknowledged: true, stale: false };
      }
      if (advanceSyncMeta !== undefined && typeof advanceSyncMeta !== 'function') {
        throw new Error('同期位置の更新関数が不正です。');
      }
      const syncMeta = advanceSyncMeta?.(copy(before.snapshot.syncMeta));
      if (syncMeta && typeof syncMeta.then === 'function') {
        throw new Error('同期位置は同期的に計算してください。');
      }
      const state = await durable.commit(id, {
        expectedRevision: before.revision, queueAcks: copy(sentEntries),
        ...(syncMeta === undefined ? {} : { syncMeta: copy(syncMeta) })
      });
      return { state, acknowledged: true, stale: false };
    });
  }

  /**
   * Send one selected batch, then remove only the exact remotely committed
   * payload from the IndexedDB queue. Network failure leaves the session
   * usable; local ACK failure blocks it until durable state is reread.
   */
  function sendPending(sendBatch, {batchSize=50}={}) {
    return sequence(async before => {
      if (typeof sendBatch !== 'function') throw new Error('Firestore送信手段がありません。');
      const projects=before.unsent.filter(item=>item.recordType==='project');
      const selected=projects.length ? projects : before.unsent;
      const limit=Math.max(1,Math.min(50,Number(batchSize)||50));
      const entries=selectUnsentRetryEntries(before.unsent,selected,limit);
      if (!entries.length) {
        return {state:before,remoteCommitted:false,sent:0,remaining:0,completed:true};
      }
      // Full legacy project snapshots are not safe to replay onto an existing
      // Firestore document: they can silently overwrite another device's
      // metadata. The legacy recovery path first compares createdAt and
      // narrows such entries to their subsequent patch. Until that preflight
      // is moved to C8, stop rather than sending an unsafe full update.
      if (entries.some(item=>item.recordType==='project' &&
          item.operation==='set' && item.meta?.partialProjectMetadata!==true)) {
        return {state:before,remoteCommitted:false,sent:0,
          remaining:before.unsent.length,completed:false,
          error:new Error('案件全件の未送信を安全に再送できません。Firestore側の照合が必要です。')};
      }
      const writes=entries.reduce((n,item)=>n+(item.recordType==='finish'?2:1),0);
      if(writes>450)throw new Error('関連Recordの送信数がFirestore上限を超えます。');
      let remote;
      try {
        remote=await sendBatch(copy(entries));
      } catch(error) {
        return {state:before,remoteCommitted:false,sent:0,
          remaining:before.unsent.length,completed:false,error};
      }
      if(remote?.remoteCommitted!==true || remote?.sent!==entries.length) {
        return {state:before,remoteCommitted:false,sent:0,
          remaining:before.unsent.length,completed:false,
          error:new Error('Firestore送信の全件確定を確認できませんでした。')};
      }
      const state=await durable.commit(id,{
        expectedRevision:before.revision,queueAcks:copy(entries)
      });
      return {state,remoteCommitted:true,sent:entries.length,
        remaining:state.unsent.length,completed:state.unsent.length===0};
    });
  }

  function state() { return current ? copy(current) : null; }
  function isBlocked() { return blocked; }
  async function close() {
    await pending;
    if (blocked) throw new Error('案件の保存失敗を確認しました。再読込するまで閉じられません。');
    current = null;
    blocked = true;
  }

  return { open, edit, receive, receiveMetadata, acknowledge, sendPending, state, isBlocked, close };
}
