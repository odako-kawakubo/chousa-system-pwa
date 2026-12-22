/**
 * Shared C5 snapshot reconciliation for C6 verification and C8 durable writes.
 * Pure calculations only: never read or modify browser storage.
 */
const IDS = Object.freeze({ finishRecords:'finishId', materialRecords:'materialId', photoRecords:'photoId' });
const TYPES = Object.keys(IDS);
export const copy = value => JSON.parse(JSON.stringify(value));
export const same = (left,right) => JSON.stringify(left) === JSON.stringify(right);
export const keyForQueue = entry => JSON.stringify([entry.projectId,entry.recordType,entry.recordId]);
export const queued = entries => new Map(entries.map(item => [keyForQueue(item),item]));
// C5 and legacy JSON may differ in object key order; compare semantic fields instead.
export const equalSnapshot = (left,right) => Boolean(left && right &&
  same(left.project,right.project) && same(left.syncMeta||{},right.syncMeta||{}) &&
  TYPES.every(type=>same(left[type],right[type])));

export function changes(before, after) {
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

export function reconcileQueue(existing, wanted) {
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

/** C5 commit の要求状態を復元値から計算する。ACK と cursor も再読込照合する。 */
export function expectedAtomicCommit(before, options = {}) {
  const snapshot = copy(before.snapshot);
  const queue = queued(before.unsent);
  for (const item of options.deletes || []) {
    const field = IDS[item.type];
    if (!field) throw new Error('Record種別が不正です。');
    snapshot[item.type] = snapshot[item.type].filter(row => row[field] !== item.id);
  }
  for (const item of options.puts || []) {
    const field = IDS[item.type];
    if (!field || !item.record?.[field]) throw new Error('Record変更が不正です。');
    const rows = snapshot[item.type];
    const index = rows.findIndex(row => row[field] === item.record[field]);
    if (index < 0) rows.push(copy(item.record));
    else rows[index] = copy(item.record);
  }
  for (const [type, ids] of Object.entries(options.orderByType || {})) {
    const field = IDS[type];
    if (!field || !Array.isArray(ids)) throw new Error('Record順序が不正です。');
    const rows = new Map(snapshot[type].map(row => [row[field], row]));
    if (ids.length !== rows.size || new Set(ids).size !== ids.length || ids.some(id => !rows.has(id))) {
      throw new Error('Record順序が一致しません。');
    }
    snapshot[type] = ids.map(id => rows.get(id));
  }
  if (options.project !== undefined) snapshot.project = copy(options.project);
  if (options.syncMeta !== undefined) snapshot.syncMeta = copy(options.syncMeta);
  for (const item of options.queueAcks || []) {
    const key = keyForQueue(item);
    if (!same(queue.get(key), item)) throw new Error('未送信ACK対象が更新・消失しています。');
    queue.delete(key);
  }
  for (const item of options.queuePuts || []) queue.set(keyForQueue(item), copy(item));
  const unsent = [...queue.values()];
  validateDurableSnapshot(snapshot, unsent);
  return {snapshot, unsent};
}

export function validateSnapshot(snapshot, queue) {
  const id=snapshot?.project?.projectId;
  if(typeof id!=='string'||!id||snapshot.project.isSample)throw new Error('保存対象の案件IDがありません。');
  for(const [type,field] of Object.entries(IDS)) {
    if(!Array.isArray(snapshot[type]))throw new Error(type+'がありません。');
    const ids=snapshot[type].map(r=>r?.[field]);
    if(ids.some(x=>typeof x!=='string'||!x)||new Set(ids).size!==ids.length)throw new Error('Record IDが不正です。');
  }
  if(!Array.isArray(queue) || queue.some(e=>e?.projectId!==id))throw new Error('未送信キューの案件IDが一致しません。');
}

export function validateDurableSnapshot(snapshot, queue) {
  validateSnapshot(snapshot,queue);
  const environment=snapshot.project.environment==='test'?'test':'production';
  if (!snapshot.syncMeta || typeof snapshot.syncMeta!=='object' || Array.isArray(snapshot.syncMeta)) {
    throw new Error('案件同期メタが不正です。');
  }
  const identities=new Set();
  for(const item of queue) {
    const identity=[item?.projectId,item?.recordType,item?.recordId].map(x=>String(x||'')).join('|');
    if(!item || !item.recordType || !item.recordId || item.key!==identity ||
      !['set','delete'].includes(item.operation) ||
      (item.environment||'production')!==environment || identities.has(identity)) {
      throw new Error('未送信キューの環境・操作・キーが不正です。');
    }
    identities.add(identity);
  }
}

export function equalQueue(left,right) {
  if(!Array.isArray(left)||!Array.isArray(right)||left.length!==right.length)return false;
  const expected=queued(right);
  return expected.size===right.length && left.every(item=>same(expected.get(keyForQueue(item)),item));
}
