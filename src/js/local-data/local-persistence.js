/**
 * メモリ上の案件データを、変更のたびにIndexedDBへ保存する共通の出口。
 *
 * - 画面と同期はこれまで通りメモリ上のデータを同期的に更新する。
 * - 更新側は markLocalDataDirty() で「どの案件の何が変わったか」だけを伝える。
 * - 書込は1本ずつ行い、案件単位で、その時点の全変更を1つのtransactionにまとめる。
 *   途中で終了しても、端末には必ず「少し前の、つじつまの合った状態」が残る。
 * - 保存完了が必要な処理（案件を閉じる・ページ移動・送信済みの確定）は flushLocalData() を待つ。
 */
import { createLocalDatabase, LocalDataConflictError } from './local-database.js';
import { readLegacyLocalData } from './legacy-import.js';

const SNAPSHOT_TYPES = { finish: 'finishId', material: 'materialId', photo: 'photoId' };
const RETRY_DELAY_MS = 5000;

const sources = new Map();
const statusListeners = new Set();
const dirty = new Map();
const written = new Map();
const failures = new Map();
let database = null;
let ready = false;
let startupError = null;
let chain = Promise.resolve();
let scheduled = false;
let retryTimer = null;

/** snapshot / unsent / sparse の持ち主が、読込先と読出し方を登録する。 */
export function registerLocalDataSource(name, source) {
  sources.set(name, source);
}

export function isLocalDataReady() {
  return ready;
}

/** 直近の保存・読込エラー。解消すると null に戻る。 */
export function getLocalDataError() {
  const failure = startupError || [...failures.values()][0] || null;
  return failure ? { ...failure } : null;
}

export function subscribeLocalDataStatus(callback) {
  statusListeners.add(callback);
  return () => statusListeners.delete(callback);
}

function notifyStatus() {
  statusListeners.forEach((callback) => {
    try { callback(getLocalDataError()); } catch (error) { console.error('保存状態の通知に失敗しました', error); }
  });
}

function describe(error, source) {
  return {
    source,
    message: error?.message || String(error),
    conflict: error instanceof LocalDataConflictError,
    at: new Date().toISOString()
  };
}

const newState = (revision = 0) => ({ revision, records: { finish: null, material: null, photo: null, sparse: null }, unsent: null });

/** 前回書いた内容との差を求める。前回が不明(null)なら全件を書き直す。 */
function diff(previous, items) {
  const next = new Map(items.map(({ key, value }) => [JSON.stringify(key), { key, json: JSON.stringify(value) }]));
  const puts = [];
  const deletes = [];
  next.forEach((item, id) => {
    if (previous?.get(id)?.json !== item.json) puts.push({ key: item.key, value: JSON.parse(item.json) });
  });
  previous?.forEach((item, id) => { if (!next.has(id)) deletes.push(item.key); });
  return { next, puts, deletes, clear: !previous };
}

/** 現在のメモリ状態から、1案件分の書込内容を同期的に確定する。 */
function planWrite(projectId, parts) {
  const before = written.get(projectId) || newState();
  const after = { revision: before.revision + 1, records: { ...before.records }, unsent: before.unsent };
  const plan = { projectId, expectedRevision: before.revision, row: {}, clearRecords: [], puts: [], deletes: [], unsentPuts: [], unsentDeletes: [] };
  const snapshot = sources.get('snapshot')?.read(projectId) || null;
  const collect = (type, items) => {
    const change = diff(before.records[type], items);
    if (change.clear) plan.clearRecords.push(type);
    plan.puts.push(...change.puts);
    plan.deletes.push(...change.deletes);
    after.records[type] = change.next;
  };

  if (parts.has('snapshot')) {
    const orders = {};
    Object.entries(SNAPSHOT_TYPES).forEach(([type, field]) => {
      const records = snapshot?.[`${type}Records`] || [];
      orders[type] = records.map((record) => String(record[field]));
      collect(type, records.map((record) => ({ key: [projectId, type, String(record[field])], value: record })));
    });
    plan.row = JSON.parse(JSON.stringify({ project: snapshot?.project || null, syncMeta: snapshot?.syncMeta || {}, orders }));
    if (!snapshot) sources.get('sparse')?.drop?.(projectId);
  }
  const sparse = sources.get('sparse')?.read(projectId) || null;
  if (parts.has('sparse') || (parts.has('snapshot') && !snapshot)) {
    plan.row.hasSparse = Boolean(sparse);
    collect('sparse', (sparse || []).map((record) => ({ key: [projectId, 'sparse', String(record.finishId)], value: record })));
  }
  if (parts.has('unsent')) {
    const items = (sources.get('unsent')?.read(projectId) || [])
      .map((entry) => ({ key: [projectId, String(entry.recordType), String(entry.recordId)], value: entry }));
    const change = diff(before.unsent, items);
    plan.clearUnsent = change.clear;
    plan.unsentPuts = change.puts;
    plan.unsentDeletes = change.deletes;
    after.unsent = change.next;
  }
  const empty = !snapshot && !sparse && !(sources.get('unsent')?.read(projectId) || []).length;
  if (empty) plan.row = null;
  return { plan, after: empty ? newState() : after };
}

async function drain() {
  scheduled = false;
  for (const [projectId, parts] of [...dirty]) {
    if (failures.get(projectId)?.conflict) continue;
    dirty.delete(projectId);
    try {
      const { plan, after } = planWrite(projectId, parts);
      await database.write(plan);
      written.set(projectId, after);
      if (failures.delete(projectId)) notifyStatus();
    } catch (error) {
      const merged = dirty.get(projectId) || new Set();
      parts.forEach((part) => merged.add(part));
      dirty.set(projectId, merged);
      const first = !failures.has(projectId);
      failures.set(projectId, describe(error, projectId));
      console.error('端末への保存に失敗しました', projectId, error);
      if (first || error instanceof LocalDataConflictError) notifyStatus();
      if (!(error instanceof LocalDataConflictError)) scheduleRetry();
    }
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  chain = chain.then(drain);
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; if (dirty.size) schedule(); }, RETRY_DELAY_MS);
  retryTimer?.unref?.();
}

/**
 * 変更を登録する。保存できない状態（読込失敗・別画面での更新）では例外にして、
 * 呼び出し側が変更を取り消せるようにする。
 */
export function markLocalDataDirty(projectId, part) {
  const id = String(projectId || '');
  if (!id) throw new Error('案件IDがありません。');
  if (!ready) throw new Error(startupError?.message || '端末の保存データを読み込んでいません。');
  if (failures.get(id)?.conflict) throw new LocalDataConflictError(id);
  if (!dirty.has(id)) dirty.set(id, new Set());
  dirty.get(id).add(part);
  schedule();
}

/** 登録済みの変更が端末へ保存されるまで待つ。保存できなければ例外にする。 */
export async function flushLocalData(projectId = '') {
  const id = String(projectId || '');
  const pending = () => (id ? dirty.has(id) : dirty.size > 0);
  if (!ready) {
    if (pending()) throw new Error('端末の保存データを読み込んでいません。');
    return;
  }
  do {
    if (pending()) schedule();
    await chain;
    const failure = id ? failures.get(id) : [...failures.values()][0];
    if (failure && pending()) throw new Error(failure.message);
  } while (pending());
}

function toImportRows({ projects, unsent, sparse }) {
  const rows = new Map();
  const records = [];
  const rowOf = (id) => {
    if (!rows.has(id)) rows.set(id, { projectId: id, revision: 1, project: null, syncMeta: {}, orders: { finish: [], material: [], photo: [] }, hasSparse: false });
    return rows.get(id);
  };
  projects.forEach((entry) => {
    const id = entry.project.projectId;
    const row = rowOf(id);
    row.project = entry.project;
    row.syncMeta = entry.syncMeta || {};
    Object.entries(SNAPSHOT_TYPES).forEach(([type, field]) => {
      entry[`${type}Records`].forEach((record) => {
        row.orders[type].push(record[field]);
        records.push({ key: [id, type, record[field]], value: record });
      });
    });
  });
  Object.entries(sparse).forEach(([id, items]) => {
    const seen = new Map(items.map((record) => [String(record?.finishId || record?.id || ''), record]));
    seen.delete('');
    rowOf(id).hasSparse = true;
    seen.forEach((record, finishId) => records.push({ key: [id, 'sparse', finishId], value: { ...record, finishId } }));
  });
  unsent.forEach((entry) => rowOf(String(entry.projectId)));
  return {
    projects: [...rows.values()],
    records,
    unsent: unsent.map((entry) => ({ key: [String(entry.projectId), String(entry.recordType), String(entry.recordId)], value: entry }))
  };
}

const canonical = (items, keyOf) => JSON.stringify(items.map((item) => [JSON.stringify(keyOf(item)), item]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

async function importLegacyOnce(storage) {
  if (await database.readImportMark()) return;
  const rows = toImportRows(readLegacyLocalData(storage));
  await database.replaceAllForImport(rows);
  const saved = await database.loadAll();
  const same = canonical(rows.projects, (row) => row.projectId) === canonical(saved.projects, (row) => row.projectId)
    && canonical(rows.records, (row) => row.key) === canonical(saved.records, (row) => row.key)
    && canonical(rows.unsent, (row) => row.key) === canonical(saved.unsent, (row) => row.key);
  if (!same) {
    // 別の画面が先に取り込みを終えていれば、その内容を使う。
    if (await database.readImportMark()) return;
    throw new Error('以前の保存データを取り込みましたが、内容の一致を確認できませんでした。以前のデータはそのまま残しています。');
  }
  await database.writeImportMark({
    importedAt: new Date().toISOString(), projects: rows.projects.length, records: rows.records.length, unsent: rows.unsent.length
  });
}

function toMemory({ projects, records, unsent }) {
  const byKey = new Map(records.map((row) => [JSON.stringify(row.key), row.value]));
  const sparse = {};
  const snapshots = [];
  projects.forEach((row) => {
    if (row.hasSparse) sparse[row.projectId] = [];
    if (!row.project) return;
    const entry = { project: row.project, syncMeta: row.syncMeta || {} };
    Object.keys(SNAPSHOT_TYPES).forEach((type) => {
      entry[`${type}Records`] = (row.orders?.[type] || []).map((id) => {
        const record = byKey.get(JSON.stringify([row.projectId, type, id]));
        if (!record) throw new Error('端末の案件データに欠けがあります。');
        return record;
      });
    });
    snapshots.push(entry);
  });
  records.forEach((row) => { if (row.key[1] === 'sparse') sparse[row.key[0]]?.push(row.value); });
  return { snapshot: snapshots, sparse, unsent: unsent.map((row) => row.value) };
}

/**
 * 起動時に1回だけ呼ぶ。旧保存の取り込みと読込が終わるまで、画面の処理を始めない。
 * 失敗した場合は何も書かず、保存を受け付けない状態のままにする。
 */
export async function startLocalData({ database: injected = null, storage = globalThis.localStorage } = {}) {
  if (ready) return;
  try {
    database = injected || createLocalDatabase();
    await importLegacyOnce(storage);
    const saved = await database.loadAll();
    const memory = toMemory(saved);
    saved.projects.forEach((row) => written.set(row.projectId, newState(row.revision)));
    sources.forEach((source, name) => source.hydrate(memory[name]));
    startupError = null;
    ready = true;
  } catch (error) {
    startupError = describe(error, 'start');
    throw error;
  } finally {
    notifyStatus();
  }
}
