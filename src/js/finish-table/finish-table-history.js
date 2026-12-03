/**
 * 仕上表のUndo/Redo履歴。
 * UI全体のSnapshotを差し替えず、操作前後の差分だけを記録する。
 * 変更の実適用と耐久化はfinish-table-history-persistence.jsが行う。
 */
const past = [];
const future = [];
// 履歴操作が自分で付けた項目時刻だけ識別する。別端末の同値更新は自操作とみなさない。
const localHistoryFieldStamps = new Map();
function diffFields(a,b) {
  const keys=new Set([...Object.keys(a||{}),...Object.keys(b||{})]);
  return [...keys].filter(field=>!['finishId','materialId','updatedAt','updatedDevice','fieldEditedAt','color','photoCount'].includes(field)
    && JSON.stringify(a?.[field] ?? null)!==JSON.stringify(b?.[field] ?? null));
}
function recordLocalStamps(entry,snapshot){
  for(const kind of ['finish','material']){
    const idField=kind==='finish'?'finishId':'materialId';
    const old=new Map((entry.before?.[kind]||[]).map(r=>[String(r[idField]),r]));
    const after=new Map((entry.after?.[kind]||[]).map(r=>[String(r[idField]),r]));
    const current=new Map((snapshot?.[kind]||[]).map(r=>[String(r[idField]),r]));
    for(const id of new Set([...old.keys(),...after.keys()])){
      const fields=diffFields(old.get(id),after.get(id));
      const record=current.get(id);
      for(const field of fields){
        const stamp=Number(record?.fieldEditedAt?.[field]||0);
        if(stamp>0) localHistoryFieldStamps.set(`${kind}|${id}|${field}`,stamp);
      }
    }
  }
}
export function isLocalHistoryStamp(kind,id,field,stamp){
  const n=Number(stamp||0);
  return n>0 && localHistoryFieldStamps.get(`${kind}|${id}|${field}`)===n;
}

/** Storeへ外部受信が反映された回数。長いフォーカス編集が遠隔変更を履歴に含めないため。 */
let remoteEditEpoch = 0;
export function markRemoteHistoryMutation() { remoteEditEpoch += 1; }
export function getRemoteHistoryEpoch() { return remoteEditEpoch; }

function snapshotClone(snapshot = {}) {
  return {
    finish: (snapshot.finish || []).map(record => ({ ...record, fieldEditedAt: { ...(record.fieldEditedAt || {}) } })),
    material: (snapshot.material || []).map(record => ({ ...record, fieldEditedAt: { ...(record.fieldEditedAt || {}) } }))
  };
}
function snapshotSame(a, b) {
  const normalize = records => (records || [])
    .map(record => Object.fromEntries(Object.entries(record).filter(([key]) =>
      !['updatedAt','updatedDevice','fieldEditedAt'].includes(key))))
    .sort((left,right) => String(left.finishId || left.materialId).localeCompare(String(right.finishId || right.materialId)));
  return JSON.stringify(normalize(a?.finish)) === JSON.stringify(normalize(b?.finish))
    && JSON.stringify(normalize(a?.material)) === JSON.stringify(normalize(b?.material));
}

export function recordHistory(before, after, projectId = '') {
  if (!before || !after || snapshotSame(before, after)) return false;
  const first = snapshotClone(before);
  const last = snapshotClone(after);
  const entry={ before:first, after:last, projectId:String(projectId || ''), undoExpected:last, redoExpected:first };
  past.push(entry);
  future.length = 0;
  recordLocalStamps(entry,last);
  return true;
}

export function canUndo() { return past.length > 0; }
export function canRedo() { return future.length > 0; }
export function peekUndo() { return past.at(-1) || null; }
export function peekRedo() { return future.at(-1) || null; }

/** 実際の同期キュー確定・Store反映が成功してからのみcursorを移動する。 */
export function commitUndo(entry, actualSnapshot) {
  if (past.at(-1) !== entry) throw new Error('戻る操作の履歴が変更されました。');
  past.pop();
  entry.redoExpected = snapshotClone(actualSnapshot);
  recordLocalStamps(entry,actualSnapshot);
  future.push(entry);
}
export function commitRedo(entry, actualSnapshot) {
  if (future.at(-1) !== entry) throw new Error('進む操作の履歴が変更されました。');
  future.pop();
  entry.undoExpected = snapshotClone(actualSnapshot);
  recordLocalStamps(entry,actualSnapshot);
  past.push(entry);
}
export function resetHistory() {
  past.length = 0;
  future.length = 0;
  localHistoryFieldStamps.clear();
}
