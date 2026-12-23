/**
 * C8 receive planner for material/photo records. It is pure: neither UI stores
 * nor localStorage nor Firestore are touched. Finish sparse-cache reconstruction
 * is deliberately rejected until its own atomic planner is available.
 */
import { mergeRecordByFieldEditedAt, sameMergedBusinessRecord } from '../sync/record-field-merge.js';
import { copy, keyForQueue } from './project-atomic-reconciliation.js';

const FIELDS = {material:['materialRecords','materialId'],photo:['photoRecords','photoId']};

export function planC8ReceivedRecords(snapshot, unsent, changes, advanceSyncMeta = undefined) {
  const projectId = snapshot?.project?.projectId;
  if (!projectId || !Array.isArray(unsent) || !Array.isArray(changes)) {
    throw new Error('C8受信計画の案件または入力形式が不正です。');
  }
  const next = copy(snapshot);
  const pending = new Map(unsent.map(item => [keyForQueue(item), item]));
  const puts = new Map();
  let applied = 0, skipped = 0;
  for (const change of changes) {
    const type=change?.recordType;
    const fields=FIELDS[type];
    if (!fields) throw new Error('C8で未対応の受信Record種別です: '+String(type));
    const [collection,idField]=fields;
    const recordId=String(change.id || change.record?.[idField] || '');
    if (!recordId || !['added','modified','removed'].includes(change.changeType)) {
      throw new Error('C8受信RecordのIDまたは変更種別が不正です。');
    }
    const qkey=JSON.stringify([projectId,type,recordId]);
    const localPending=pending.get(qkey);
    if (localPending?.operation==='delete' ||
      (localPending?.operation==='set' && change.changeType==='removed') ||
      (type==='photo' && change.changeType==='removed')) {
      skipped++;
      continue;
    }
    const records=next[collection];
    if (!Array.isArray(records)) throw new Error('C8受信先のRecord配列が不正です。');
    const idx=records.findIndex(row=>String(row?.[idField])===recordId);
    const old=idx>=0?records[idx]:null;
    if (change.changeType==='removed') {
      if (idx>=0) {records.splice(idx,1);applied++;} else skipped++;
      continue;
    }
    if (!change.record || String(change.record[idField])!==recordId) {
      throw new Error('C8受信Recordの内容とIDが一致しません。');
    }
    let merged=copy(change.record);
    let localWins=[];
    if (old) {
      const result=mergeRecordByFieldEditedAt(type,old,change.record,{
        prefer:localPending?'local':'incoming'
      });
      merged=result.record;
      localWins=result.localWins;
    }
    if (localPending?.record &&
      !sameMergedBusinessRecord(type,localPending.record,merged) ||
      (!localPending && localWins.length)) {
      const patch={projectId,environment:next.project.environment||'production',
        recordType:type,recordId,operation:'set',record:copy(merged)};
      puts.set(qkey,patch);
    }
    if (idx>=0) records[idx]=copy(merged);
    else records.push(copy(merged));
    applied++;
  }
  if (advanceSyncMeta !== undefined) {
    if(typeof advanceSyncMeta!=='function') throw new Error('C8同期位置の更新計画が不正です。');
    const meta=advanceSyncMeta(copy(next.syncMeta||{}));
    if (!meta || typeof meta.then==='function' || typeof meta!=='object' || Array.isArray(meta)) {
      throw new Error('C8同期位置は同期的に計算してください。');
    }
    next.syncMeta=copy(meta);
  }
  return {snapshot:next,queuePuts:[...puts.values()],applied,skipped};
}
