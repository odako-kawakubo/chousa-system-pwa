/**
 * 端末内の案件データを保存するIndexedDB。
 * 1案件分の変更（案件情報・3レコード・未送信・同期位置・仕上表の同期用控え）を
 * 1つのtransactionで確定する。画面・同期の処理は持たない。
 */
export const LOCAL_DATA_DB = 'shirabe-local-data';
const STORES = ['projects', 'records', 'unsent', 'meta'];
const IMPORT_MARK = 'legacy-import';

/** 同じ案件が別の画面で先に更新されている。古い内容で上書きしない。 */
export class LocalDataConflictError extends Error {
  constructor(projectId) {
    super('同じ案件が別の画面で更新されています。画面を読み込み直してください。');
    this.name = 'LocalDataConflictError';
    this.projectId = projectId;
  }
}

const rangeOf = (...prefix) => IDBKeyRange.bound(prefix, [...prefix, []]);

function openDatabase(factory, name) {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('projects', { keyPath: 'projectId' });
      db.createObjectStore('records', { keyPath: 'key' });
      db.createObjectStore('unsent', { keyPath: 'key' });
      db.createObjectStore('meta', { keyPath: 'name' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('端末の保存領域を開けませんでした。'));
    request.onblocked = () => reject(new Error('端末の保存領域を別の画面が使用しています。'));
  });
}

export function createLocalDatabase({ factory = globalThis.indexedDB, name = LOCAL_DATA_DB } = {}) {
  if (!factory) throw new Error('この端末では保存領域（IndexedDB）を使用できません。');
  let connection = null;

  async function connect() {
    if (connection) return connection;
    const db = await openDatabase(factory, name);
    const forget = () => { if (connection === db) connection = null; };
    db.onclose = forget;
    db.onversionchange = () => { db.close(); forget(); };
    connection = db;
    return db;
  }

  async function run(mode, work) {
    const begin = (db) => db.transaction(STORES, mode, { durability: 'strict' });
    let tx;
    try {
      tx = begin(await connect());
    } catch (error) {
      if (error?.name !== 'InvalidStateError') throw error;
      // iPadなどで接続だけ切れた場合は、開き直して1回だけやり直す。
      connection = null;
      tx = begin(await connect());
    }
    // transactionは要求がないと自動で終わるため、ここから先はawaitを挟まない。
    return new Promise((resolve, reject) => {
      let result;
      let failure = null;
      const abort = (error) => {
        failure = failure || error;
        try { tx.abort(); } catch { reject(failure); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => {
        const error = failure || tx.error || new Error('端末への保存が中断されました。');
        // 保存サーバーとの接続切れは、次回に開き直す。
        if (error.name === 'UnknownError') connection = null;
        reject(error);
      };
      const read = (request, next) => {
        request.onsuccess = () => {
          try { next(request.result); } catch (error) { abort(error); }
        };
      };
      const stores = Object.fromEntries(STORES.map((store) => [store, tx.objectStore(store)]));
      try { work(stores, read, (value) => { result = value; }); } catch (error) { abort(error); }
    });
  }

  /** 端末内の全データを読み込む。 */
  function loadAll() {
    return run('readonly', (stores, read, done) => {
      read(stores.projects.getAll(), (projects) => {
        read(stores.records.getAll(), (records) => {
          read(stores.unsent.getAll(), (unsent) => done({ projects, records, unsent }));
        });
      });
    });
  }

  /**
   * 1案件の変更を確定する。revisionが読込時から変わっていれば何も書かない。
   * clear: 先に消す範囲。row=null は案件そのものの削除。
   */
  function write({ projectId, expectedRevision, row, clearRecords = [], clearUnsent = false, puts = [], deletes = [], unsentPuts = [], unsentDeletes = [] }) {
    return run('readwrite', (stores, read) => {
      read(stores.projects.get(projectId), (current) => {
        if (Number(current?.revision || 0) !== expectedRevision) throw new LocalDataConflictError(projectId);
        clearRecords.forEach((type) => stores.records.delete(rangeOf(projectId, type)));
        if (clearUnsent) stores.unsent.delete(rangeOf(projectId));
        deletes.forEach((key) => stores.records.delete(key));
        puts.forEach((item) => stores.records.put(item));
        unsentDeletes.forEach((key) => stores.unsent.delete(key));
        unsentPuts.forEach((item) => stores.unsent.put(item));
        if (row === null) stores.projects.delete(projectId);
        else stores.projects.put({ ...(current || {}), ...row, projectId, revision: expectedRevision + 1 });
      });
    });
  }

  function readImportMark() {
    return run('readonly', (stores, read, done) => read(stores.meta.get(IMPORT_MARK), done));
  }

  /** 旧保存の内容を丸ごと入れる。取り込み済みなら触らない。 */
  function replaceAllForImport({ projects, records, unsent }) {
    return run('readwrite', (stores, read) => {
      read(stores.meta.get(IMPORT_MARK), (mark) => {
        if (mark) return;
        stores.projects.clear();
        stores.records.clear();
        stores.unsent.clear();
        projects.forEach((item) => stores.projects.put(item));
        records.forEach((item) => stores.records.put(item));
        unsent.forEach((item) => stores.unsent.put(item));
      });
    });
  }

  function writeImportMark(detail) {
    return run('readwrite', (stores) => stores.meta.put({ ...detail, name: IMPORT_MARK }));
  }

  return { loadAll, write, readImportMark, replaceAllForImport, writeImportMark };
}
