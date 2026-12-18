/**
 * C6 段階: 同期的な旧保存が成功した案件だけをC5へ並行反映する。
 *
 * C5は復元/ACK/カーソルの判断には一切使わない。元のlocalStorageと未送信キューを
 * 正本として照合し、取得中の編集や別タブ更新がある場合は影保存を無効化する。
 * 同時保存は直列化し、直近のSnapshotへ追いつく。失敗時に旧保存は変更しない。
 */
import { createAtomicRecordStore } from './record-persistence-atomic.js';
import { copy, same, keyForQueue, queued, equalSnapshot, changes, reconcileQueue, validateSnapshot } from './project-atomic-reconciliation.js';

export function createC6ShadowBridge({
  persistence=createAtomicRecordStore(),
  isCurrent=()=>true,
  onStatus=()=>{}
}={}) {
  let pending=Promise.resolve();
  const status=new Map();

  function schedule(snapshot, queue=[],source='unspecified') {
    if(snapshot?.project?.isSample)return Promise.resolve({status:'対象外'});
    let frozen, frozenQueue, id;
    try {
      frozen=copy(snapshot);
      frozenQueue=copy(queue);
      validateSnapshot(frozen,frozenQueue);
      id=frozen.project.projectId;
    } catch(error) {
      return Promise.resolve({status:'不一致・反映失敗',error:error?.message||String(error)});
    }
    const task=pending.catch(()=>{}).then(async()=>{
      if (!isCurrent(frozen,frozenQueue)) return {status:'更新中・対象外',projectId:id};
      try {
        const saved=await persistence.restore(id);
        if (!isCurrent(frozen,frozenQueue))return {status:'更新中・対象外',projectId:id};
        let writes=0;
        if (!saved) {
          const result=await persistence.initialize(frozen,{unsentEntries:frozenQueue});
          writes=result.recordWrites;
        } else {
          const change=changes(saved.snapshot,frozen);
          const queueOps=reconcileQueue(saved.unsent,frozenQueue);
          writes=change.puts.length+change.deletes.length;
          if (writes||change.orderByType||change.project||change.syncMeta||
            queueOps.queuePuts.length||queueOps.queueAcks.length) {
            await persistence.commit(id,{expectedRevision:saved.revision,...change,...queueOps});
          }
        }
        if (!isCurrent(frozen,frozenQueue))return {status:'更新中・対象外',projectId:id};
        const verified=await persistence.restore(id);
        const verifiedQueue=verified ? queued(verified.unsent) : null;
        if (!verified || !equalSnapshot(verified.snapshot,frozen) ||
          verifiedQueue.size!==frozenQueue.length ||
          !frozenQueue.every(e=>same(verifiedQueue.get(keyForQueue(e)),e))) {
          throw new Error('IndexedDBへ反映したデータが従来保存と一致しません。');
        }
        if (!isCurrent(frozen,frozenQueue))return {status:'更新中・対象外',projectId:id};
        return {status:'一致',projectId:id,recordWrites:writes,source};
      } catch(error) {
        return {status:'不一致・反映失敗',projectId:id,error:error?.message||String(error)};
      }
    }).then(outcome=>{
      status.set(id,outcome);
      try{onStatus(outcome);}catch{}
      return outcome;
    });
    pending=task;
    return task;
  }
  return {schedule,getStatus:projectId=>status.get(projectId)||{status:'未実施'}};
}
