/**
 * Firestore通知を案件内で順番に適用する。同期の旧経路は即時に結果を返し、
 * IndexedDB経路のPromiseは保存完了を待ってから次の通知・cursor処理へ進む。
 */
export function createOrderedRealtimeChanges({ apply, onError } = {}) {
  if (typeof apply !== 'function') throw new Error('受信差分の適用処理がありません。');
  let pending = null;
  let stopped = false;
  let failed = false;

  function report(error) {
    if (!stopped) {
      failed = true;
      onError?.(error);
    }
  }

  function track(value) {
    const task = Promise.resolve(value).catch(report);
    pending = task;
    void task.then(() => { if (pending === task) pending = null; });
    return task;
  }

  function dispatch(changes, meta = {}, afterApply = () => {}) {
    const run = () => {
      if (stopped || failed) return;
      const applied = apply(changes, meta);
      if (applied && typeof applied.then === 'function') {
        return Promise.resolve(applied).then(result => stopped ? undefined : afterApply(result));
      }
      if (!stopped) return afterApply(applied);
    };
    if (pending) return track(pending.then(run));
    try {
      const result = run();
      return result && typeof result.then === 'function' ? track(result) : result;
    } catch (error) {
      report(error);
    }
  }

  return {dispatch, stop() { stopped = true; }};
}
