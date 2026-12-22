/**
 * C8の案件単位の永続化セッション。画面・送信側はこの確定結果を待ってから
 * メモリ表示や通信を進める。失敗後に古いメモリ状態から再送しないため閉塞する。
 */
import { createC8DurableProjectStore } from './project-c8-durable-store.js';
import { copy, keyForQueue, same } from './project-atomic-reconciliation.js';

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
   * 完成した3 Record Snapshotと未送信差分を1 transactionで確定。
   * 呼出し側は返却まで編集成功を表示せず、通信も開始しない。
   */
  function save(snapshot, queuePuts = [], expectedRevision) {
    return sequence(async before => {
      // A serialized transaction alone cannot save a plan calculated from an
      // earlier screen state. Reject that plan instead of dropping intervening edits.
      if (expectedRevision !== before.revision) throw new Error('編集元の案件revisionが一致しません。');
      if (snapshot?.project?.projectId !== id) throw new Error('案件IDが一致しません。');
      const state = await durable.replace({
        snapshot: copy(snapshot), queuePuts: copy(queuePuts), expectedRevision: before.revision
      });
      return { state, snapshot: copy(state.snapshot), unsent: copy(state.unsent) };
    });
  }

  /**
   * 送信成功した旧payloadと現在の未送信が一致した場合だけACKする。
   * 新しい編集が先に確定した場合はstaleとして残し、カーソルは進めない。
   */
  function acknowledge(sentEntries = [], syncMeta = undefined) {
    return sequence(async before => {
      const queued = new Map(before.unsent.map(item => [keyForQueue(item), item]));
      if (sentEntries.some(item => item?.projectId !== id ||
        !same(queued.get(keyForQueue(item)), item))) {
        return { state: before, acknowledged: false, stale: true };
      }
      if (!sentEntries.length && syncMeta === undefined) {
        return { state: before, acknowledged: true, stale: false };
      }
      const state = await durable.commit(id, {
        expectedRevision: before.revision, queueAcks: copy(sentEntries),
        ...(syncMeta === undefined ? {} : { syncMeta: copy(syncMeta) })
      });
      return { state, acknowledged: true, stale: false };
    });
  }

  function state() { return current ? copy(current) : null; }
  function isBlocked() { return blocked; }
  async function close() { await pending; current = null; blocked = true; }

  return { open, save, acknowledge, state, isBlocked, close };
}
