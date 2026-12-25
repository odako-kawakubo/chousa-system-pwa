/**
 * Record Store共通の購読・通知・batch処理。
 *
 * 3 StoreともMapやRecordの意味付けは固有のまま保持する。
 * listener配列は追加順、unsubscribeは最初の一致だけ削除。
 * batchはネスト可、途中の例外発生時も従来通りfinallyで通知を確定する。
 */
export function createRecordStoreNotifier() {
  const listeners = [];
  let batchDepth = 0;
  let pendingNotify = false;

  function notify() {
    if (batchDepth > 0) {
      pendingNotify = true;
      return;
    }
    listeners.forEach((callback) => callback());
  }

  function subscribe(callback) {
    listeners.push(callback);
    return () => {
      const index = listeners.indexOf(callback);
      if (index >= 0) listeners.splice(index, 1);
    };
  }

  function batch(callback) {
    batchDepth += 1;
    const finish = () => {
      batchDepth -= 1;
      if (batchDepth === 0 && pendingNotify) {
        pendingNotify = false;
        notify();
      }
    };
    let result;
    try { result = callback(); }
    catch (error) {
      finish();
      throw error;
    }
    if (result && typeof result.then === 'function') {
      return Promise.resolve(result).finally(finish);
    }
    finish();
    return result;
  }

  return { notify, subscribe, batch };
}
