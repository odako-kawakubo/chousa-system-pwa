/**
 * local-database.js を外部ライブラリなしで検証するための最小限のIndexedDB。
 * transactionの一括確定・中断時の巻き戻し・配列キーの範囲だけを再現する。
 */
const rank = value => (Array.isArray(value) ? 2 : 1);
function compare(a, b) {
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (!Array.isArray(a)) return a < b ? -1 : a > b ? 1 : 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const order = compare(a[i], b[i]);
    if (order) return order;
  }
  return a.length - b.length;
}
export const MiniKeyRange = { bound: (lower, upper) => ({ range:true, has: key => compare(key, lower) >= 0 && compare(key, upper) <= 0 }) };

/** control.failPut(store, value) が Error を返すと、その書込で中断する。 */
export function createMiniIndexedDB() {
  const databases = new Map();
  const control = { failPut:null, transactions:0 };
  const later = fn => queueMicrotask(fn);

  function transaction(db, mode) {
    control.transactions += 1;
    const draft = new Map([...db.stores].map(([name, store]) => [name, { ...store, rows:new Map(store.rows) }]));
    const tx = { error:null, oncomplete:null, onabort:null };
    let pending = 0, ended = false;
    const settle = () => later(() => {
      if (ended || pending) return;
      ended = true;
      if (mode === 'readwrite') db.stores = draft;
      tx.oncomplete?.();
    });
    tx.abort = () => { if (ended) return; ended = true; later(() => tx.onabort?.()); };
    const request = (work) => {
      const req = { result:undefined, onsuccess:null };
      pending += 1;
      later(() => {
        if (!ended) {
          try { req.result = work(); req.onsuccess?.(); }
          catch (error) { tx.error = error; tx.abort(); }
        }
        pending -= 1;
        settle();
      });
      return req;
    };
    tx.objectStore = name => {
      const store = draft.get(name);
      return {
        get: key => request(() => structuredClone(store.rows.get(JSON.stringify(key))?.value)),
        getAll: () => request(() => [...store.rows.values()].sort((a, b) => compare(a.key, b.key)).map(row => structuredClone(row.value))),
        put: value => {
          const copy = structuredClone(value);
          return request(() => {
            const failure = control.failPut?.(name, copy);
            if (failure) throw failure;
            store.rows.set(JSON.stringify(copy[store.keyPath]), { key:copy[store.keyPath], value:copy });
          });
        },
        delete: key => request(() => {
          if (!key?.range) { store.rows.delete(JSON.stringify(key)); return; }
          for (const [id, row] of store.rows) if (key.has(row.key)) store.rows.delete(id);
        }),
        clear: () => request(() => store.rows.clear())
      };
    };
    settle();
    return tx;
  }

  const factory = {
    open(name) {
      const req = {};
      later(() => {
        let db = databases.get(name);
        const created = !db;
        if (created) { db = { stores:new Map() }; databases.set(name, db); }
        const connection = {
          createObjectStore: (store, { keyPath }) => db.stores.set(store, { keyPath, rows:new Map() }),
          transaction: (_names, mode) => transaction(db, mode),
          close() {}
        };
        req.result = connection;
        if (created) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    }
  };
  return { factory, control };
}
