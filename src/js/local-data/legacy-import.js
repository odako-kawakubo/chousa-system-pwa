/**
 * 旧保存（localStorage）を、更新後の初回起動で1回だけIndexedDBへ取り込む。
 * 旧保存は読むだけで、変更も削除もしない。
 */
export const LEGACY_PROJECTS_KEY = 'chousa-local-projects-v0161b';
export const LEGACY_UNSENT_KEY = 'chousa-firestore-unsent-v0161c';
export const LEGACY_SPARSE_KEY = 'chousa-finish-sparse-cache-v0162h';

const ID_FIELDS = { finish: 'finishId', material: 'materialId', photo: 'photoId' };

function parse(storage, key, fallback) {
  const raw = storage.getItem(key);
  return raw === null ? fallback : JSON.parse(raw);
}

function readProjects(storage) {
  const saved = parse(storage, LEGACY_PROJECTS_KEY, []);
  if (!Array.isArray(saved)) throw new Error('案件一覧の形式が不正です。');
  const seen = new Set();
  return saved.filter((entry) => {
    const id = entry?.project?.projectId;
    if (typeof id !== 'string' || !id) throw new Error('案件IDが不正です。');
    if (entry.project.isSample) return false;
    if (seen.has(id)) throw new Error('案件IDが重複しています。');
    seen.add(id);
    for (const [type, field] of Object.entries(ID_FIELDS)) {
      const records = entry[`${type}Records`];
      if (!Array.isArray(records)) throw new Error(`${type}Recordsの形式が不正です。`);
      const ids = records.map((record) => record?.[field]);
      if (ids.some((value) => typeof value !== 'string' || !value) || new Set(ids).size !== ids.length) {
        throw new Error(`${type}RecordsのIDが不正です。`);
      }
    }
    return true;
  });
}

function readUnsent(storage) {
  const saved = parse(storage, LEGACY_UNSENT_KEY, []);
  if (!Array.isArray(saved)) throw new Error('未送信データの形式が不正です。');
  const seen = new Set();
  saved.forEach((item) => {
    if (!item?.projectId || !item.recordType || !item.recordId
      || item.key !== [item.projectId, item.recordType, item.recordId].join('|')
      || !['set', 'delete'].includes(item.operation) || seen.has(item.key)) {
      throw new Error('未送信データに不正な項目があります。');
    }
    seen.add(item.key);
  });
  return saved;
}

/** 控えは壊れていても、次の同期で作り直せる。 */
function readSparse(storage) {
  try {
    const saved = parse(storage, LEGACY_SPARSE_KEY, {});
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, records]) => Array.isArray(records)));
  } catch {
    return {};
  }
}

export function readLegacyLocalData(storage = globalThis.localStorage) {
  try {
    return { projects: readProjects(storage), unsent: readUnsent(storage), sparse: readSparse(storage) };
  } catch (error) {
    throw new Error(`以前の保存データを読み取れませんでした。（${error?.message || error}）`, { cause: error });
  }
}
