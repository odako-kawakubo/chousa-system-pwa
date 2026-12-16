/**
 * C6 段階: 同期的な旧保存が成功した案件だけをC5へ並行反映する。
 *
 * C5は復元/ACK/カーソルの判断には一切使わない。元のlocalStorageと未送信キューを
 * 正本として照合し、取得中の編集や別タブ更新がある場合は影保存を無効化する。
 * 同時保存は直列化し、直近のSnapshotへ追いつく。失敗時に旧保存は変更しない。
 */
import { createAtomicRecordStore } from './record-persistence-atomic.js';

const IDS = Object.freeze({ finishRecords: 'finishId', materialRecords: 'materialId', photoRecords: 'photoId' });
const TYPES = Object.keys(IDS);
const copy = value => JSON.parse(JSON.stringify(value));
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const keyForQueue = entry => JSON.stringify([entry.projectId,entry.recordType,entry.recordId]);
const queued = entries => new Map(entries.map(item => [keyForQueue(item),item]));

function changes(before, after) {
  const puts=[],deletes=[],orderByType={};
  for (const [type,field] of Object.entries(IDS)) {
    const old = new Map(before[type].map(item=>[item[field],item]));
    const wanted = after[type].map(item=>item[field]);
    const wantedIds = new Set(wanted);
    for (const item of after[type]) {
      if (!old.has(item[field]) || !same(old.get(item[field]),item)) puts.push({type,record:item});
    }
    for (const id of old.keys()) if(!wantedIds.has(id)) deletes.push({type,id});
    if (!same(before[type].map(item=>item[field]),wanted)) orderByType[type]=wanted;
  }
  return {puts,deletes,orderByType:Object.keys(orderByType).length?orderByType:null,
    project:same(before.project,after.project)?undefined:after.project,
    syncMeta:same(before.syncMeta||{},after.syncMeta||{})?undefined:(after.syncMeta||{})};
}

function reconcileQueue(existing, wanted) {
  const prior=queued(existing), next=queued(wanted);
  if (prior.size!==existing.length || next.size!==wanted.length) throw new Error('未送信キューに重複キーがあります。');
  const queuePuts=[],queueAcks=[];
  for (const [key,item] of next) if (!prior.has(key)||!same(prior.get(key),item)) {
    if (prior.has(key)) queueAcks.push(prior.get(key));
    queuePuts.push(item);
  }
  for (const [key,item] of prior) if (!next.has(key)) queueAcks.push(item);
  return {queuePuts,queueAcks};
}

/**
 * C5は同じキーをACKと登録で同時に受け付けないため、
 * 置換対象は1 transactionで削除+再登録する必要がある。
 * そのため現在のC5 APIを変更せず、安全な2段階書込に分割することはしない。
 * 同一キーの置換を検出したら影保存を不一致にし、旧保存の復旧性を優先する。
 */
function ensureReplaceSafe(ops) {
  const puts=new Set(ops.queuePuts.map(keyForQueue));
  if (ops.queueAcks.some(item=>puts.has(keyForQueue(item)))) {
    throw new Error('同じ未送信キーの更新は原子的置換が必要です。C6影保存を停止しました。');
  }
}

function validateSnapshot(snapshot, queue) {
  const id=snapshot?.project?.projectId;
  if(typeof id!=='string'||!id||snapshot.project.isSample)throw new Error('影保存対象の案件IDがありません。');
  for(const [type,field] of Object.entries(IDS)) {
    if(!Array.isArray(snapshot[type]))throw new Error(type+'がありません。');
    const ids=snapshot[type].map(r=>r?.[field]);
    if(ids.some(x=>typeof x!=='string'||!x)||new Set(ids).size!==ids.length)throw new Error('Record IDが不正です。');
  }
  if(!Array.isArray(queue) || queue.some(e=>e?.projectId!==id))throw new Error('未送信キューの案件IDが一致しません。');
}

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
          ensureReplaceSafe(queueOps);
          writes=change.puts.length+change.deletes.length;
          if (writes||change.orderByType||change.project||change.syncMeta||
            queueOps.queuePuts.length||queueOps.queueAcks.length) {
            await persistence.commit(id,{expectedRevision:saved.revision,...change,...queueOps});
          }
        }
        if (!isCurrent(frozen,frozenQueue))return {status:'更新中・対象外',projectId:id};
        const verified=await persistence.restore(id);
        if (!verified || !same(verified.snapshot,frozen) ||
          !same(queued(verified.unsent).size,frozenQueue.length) ||
          !frozenQueue.every(e=>same(queued(verified.unsent).get(keyForQueue(e)),e))) {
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
