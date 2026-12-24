/**
 * C8 receive planner for finish/material/photo records. No UI stores,
 * legacy sparse cache, localStorage or Firestore calls. Finish sparse structure
 * is rebuilt using the shared Firestore sparse rules before durable commit.
 */
import { mergeRecordByFieldEditedAt, sameMergedBusinessRecord } from '../sync/record-field-merge.js';
import { copy, keyForQueue } from './project-atomic-reconciliation.js';
import { sparseFinishRecordsFromFull, restoreFinishRecordsFromSparse } from '../sync/finish-sparse-structure.js';

const FIELDS = {finish:['finishRecords','finishId'],material:['materialRecords','materialId'],photo:['photoRecords','photoId']};

/** Keep the sparse finish baseline inside the same durable Snapshot transaction. */
function planFinishStructure(snapshot) {
  const sparse = sparseFinishRecordsFromFull(snapshot.finishRecords);
  return new Map(sparse.map(record => [record.finishId, record]));
}

export function planC8ReceivedRecords(snapshot, unsent, changes, advanceSyncMeta = undefined) {
  const projectId = snapshot?.project?.projectId;
  if (!projectId || !Array.isArray(unsent) || !Array.isArray(changes)) {
    throw new Error('C8受信計画の案件または入力形式が不正です。');
  }
  const next = copy(snapshot);
  const pending = new Map(unsent.map(item => [keyForQueue(item), item]));
  const puts = new Map();
  let sparseFinish = null;
  let finishTouched = false;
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
    if (type==='finish') {
      if (!sparseFinish) sparseFinish=planFinishStructure(next);
      const previous=sparseFinish.get(recordId) || null;
      if (change.changeType==='removed') {
        if (previous) {
          sparseFinish.delete(recordId);
          applied++;
          finishTouched=true;
        } else skipped++;
        continue;
      }
      if (!change.record || String(change.record.finishId)!==recordId) {
        throw new Error('C8受信Recordの内容とIDが一致しません。');
      }
      const fullOld=next.finishRecords.find(row=>row?.finishId===recordId) || previous;
      const merged=fullOld
        ? mergeRecordByFieldEditedAt('finish',fullOld,change.record,{
          prefer:localPending?'local':'incoming'
        })
        : {record:copy(change.record),localWins:[]};
      const record=copy(merged.record);
      if (localPending?.record &&
          !sameMergedBusinessRecord('finish',localPending.record,record) ||
          (!localPending && merged.localWins.length)) {
        puts.set(qkey,{projectId,environment:next.project.environment||'production',
          recordType:'finish',recordId,operation:'set',record});
      }
      sparseFinish.set(recordId,record);
      finishTouched=true;
      applied++;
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
  if (finishTouched) {
    // The persisted Snapshot contains the full table. Recreate added floors,
    // rooms and extra rows from sparse 602/row-marker records, never from UI.
    next.finishRecords=restoreFinishRecordsFromSparse(
      [...sparseFinish.values()],Object.keys(next.project.buildings||{})
    );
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

/**
 * Plan a remote project metadata update without touching UI Stores. An unsent
 * local project patch takes priority, including nested board settings and
 * building descriptors. New declared buildings are materialized into the
 * finish table before the one IndexedDB snapshot transaction.
 */
export function planC8ReceivedMetadata(snapshot, unsent, remote) {
  const current=snapshot?.project;
  const id=current?.projectId;
  if(!id || !remote || typeof remote!=='object' || Array.isArray(remote) ||
      (remote.projectId!==undefined && remote.projectId!==id) ||
      (remote.environment!==undefined &&
        (remote.environment==='test'?'test':'production')!==
        (current.environment==='test'?'test':'production'))) {
    throw new Error('C8受信した案件情報のID・環境区分が一致しません。');
  }
  if(!Array.isArray(unsent)) throw new Error('C8未送信データの形式が不正です。');
  const localEntry=unsent.find(item=>item.projectId===id&&item.recordType==='project');
  if(unsent.filter(item=>item.projectId===id&&item.recordType==='project').length>1 ||
    (localEntry&&localEntry.operation!=='set'))throw new Error('C8案件情報の未送信状態が不正です。');
  const patch=localEntry?.record||{};
  if(!patch || typeof patch!=='object'||Array.isArray(patch))throw new Error('C8案件情報の未送信差分が不正です。');
  const safeObject=value=>value && typeof value==='object'&&!Array.isArray(value)?value:{};
  const incoming=copy(remote);
  const next=copy(snapshot);
  next.project={
    ...current,...incoming,...copy(patch),
    boardSettings:{
      ...safeObject(current.boardSettings),
      ...safeObject(incoming.boardSettings),
      ...safeObject(patch.boardSettings)
    },
    buildings:{
      ...safeObject(current.buildings),
      ...safeObject(incoming.buildings),
      ...safeObject(patch.buildings)
    },
    projectId:id,
    environment:current.environment||'production'
  };
  const oldBuildingIds=Object.keys(safeObject(current.buildings));
  const buildingIds=Object.keys(next.project.buildings);
  const addedBuildings=buildingIds.filter(key=>!oldBuildingIds.includes(key));
  if(addedBuildings.length) {
    if(!Array.isArray(next.finishRecords))throw new Error('C8仕上表の保存データが不正です。');
    next.finishRecords=restoreFinishRecordsFromSparse(
      sparseFinishRecordsFromFull(next.finishRecords),buildingIds
    );
  }
  return {snapshot:next,addedBuildings};
}
