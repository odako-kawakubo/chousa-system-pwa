/**
 * Undo/Redoで当該操作の差分のみを適用・永続化する。
 * スナップショットのreplaceAllは禁止。別端末が変更した無関係レコード/項目は保持し、
 * 同じ項目の変更競合は保存前に検出して操作全体を中止する。
 */
import * as finishRecordStore from '../store/finish-record-store.js';
import * as materialRecordStore from '../store/material-record-store.js';
import * as photoRecordStore from '../store/photo-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { queueRelatedRecordsForProject, hasKnownFinishRecord } from '../sync/project-record-persistence.js';
import { getRequiredStructureRecordIds, defaultPartForRecord, defaultRoomFieldsForRecord } from '../sync/finish-sparse-structure.js';
import { sparseFinishEntry } from './finish-table-persistence.js';
import { runRecordTransaction } from './finish-table-record-transaction.js';
import { isLocalHistoryStamp } from './finish-table-history.js';

const META = Object.freeze({
  finish: new Set(['finishId','updatedAt','updatedDevice','fieldEditedAt']),
  material: new Set(['materialId','updatedAt','updatedDevice','fieldEditedAt','color','photoCount','materialNo','inputId','baseName','suffixLetter'])
});

function recordMap(records, idField) {
  return new Map((records || []).filter(record => record?.[idField])
    .map(record => [String(record[idField]),record]));
}
function sameValue(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a || []) === JSON.stringify(b || []);
  if ((a && typeof a === 'object') || (b && typeof b === 'object')) return JSON.stringify(a || {}) === JSON.stringify(b || {});
  return String(a ?? '') === String(b ?? '');
}
function businessFields(a, b, kind) {
  return [...new Set([...Object.keys(a || {}),...Object.keys(b || {})])]
    .filter(field => !META[kind].has(field));
}
function changedFields(a, b, kind) {
  return businessFields(a,b,kind).filter(field => !sameValue(a?.[field],b?.[field]));
}
function conflict(kind,id,field = '') {
  const message = field
    ? '他端末または別の操作で更新された項目があるため、戻る／進む操作を中止しました。'
    : '戻る／進む操作の対象Recordが変更されているため、操作を中止しました。';
  const error = new Error(message);
  error.code = 'HISTORY_CONFLICT';
  error.recordType = kind;
  error.recordId = id;
  error.field = field;
  return error;
}
function stamp(record, fields) {
  const timestamps = (fields || []).map(field => Number(record?.fieldEditedAt?.[field] || 0));
  const timestamp = Math.max(Date.now(),...timestamps.map(value => value + 1));
  return {
    ...record,
    fieldEditedAt: touchFieldEditedAt(record?.fieldEditedAt,fields,timestamp),
    updatedAt: new Date(timestamp).toISOString()
  };
}
function fullBusinessSame(a,b,kind) {
  return changedFields(a,b,kind).length === 0;
}
function isSafeMaterialTombstone(current,target) {
  return current?.status === 'deleted'
    && fullBusinessSame({ ...current, status:target?.status },target,'material');
}
function unchangedFieldStamp(kind,id,field,current,baseline) {
  const currentStamp=Number(current?.fieldEditedAt?.[field]||0);
  const expectedStamp=Number(baseline?.fieldEditedAt?.[field]||0);
  return currentStamp===expectedStamp || isLocalHistoryStamp(kind,id,field,currentStamp);
}

/** before/afterを履歴に保持し、current全体ではなく差分があるIDだけを計画する。 */
export function planHistoryStep(entry, direction, currentSnapshot) {
  if (!entry || !['undo','redo'].includes(direction)) throw new Error('履歴の操作方向が不正です。');
  const source = direction === 'undo' ? entry.after : entry.before;
  const target = direction === 'undo' ? entry.before : entry.after;
  const expected = direction === 'undo' ? entry.undoExpected : entry.redoExpected;
  const updates={finish:[],material:[]};
  const finalMaps={};
  for(const kind of ['finish','material']) {
    const idField=kind==='finish'?'finishId':'materialId';
    const oldMap=recordMap(source?.[kind],idField);
    const targetMap=recordMap(target?.[kind],idField);
    const expectedMap=recordMap(expected?.[kind],idField);
    const currentMap=recordMap(currentSnapshot?.[kind],idField);
    const nextMap=new Map(currentMap);
    const ids=new Set([...oldMap.keys(),...targetMap.keys()]);
    for(const id of ids) {
      const old=oldMap.get(id)||null;
      const desired=targetMap.get(id)||null;
      const delta=changedFields(old,desired,kind);
      if(!delta.length && Boolean(old)===Boolean(desired)) continue;
      const current=currentMap.get(id)||null;
      const baseline=expectedMap.get(id)||null;
      let next=null;
      let fields=[];
      if(old && desired) {
        if(!current || !baseline) throw conflict(kind,id);
        // 同じIDの無関係な項目が変わっていても、そこは現在値のまま保持する。
        fields=delta;
        for(const field of fields) {
          if(!sameValue(current[field],baseline[field])
            || !unchangedFieldStamp(kind,id,field,current,baseline)) throw conflict(kind,id,field);
        }
        next=stamp({...current,...Object.fromEntries(fields.map(field=>[field,desired[field]]))},fields);
      } else if(old && !desired) {
        // この操作で生成したRecordのみ削除対象。以後、誰かが編集していれば消さない。
        if(!current || !baseline || !fullBusinessSame(current,baseline,kind)) throw conflict(kind,id);
        for(const field of businessFields(old,null,kind)) {
          if(!unchangedFieldStamp(kind,id,field,current,baseline)) throw conflict(kind,id,field);
        }
        if(kind==='material') {
          fields=['status'];
          next=stamp({...current,status:'deleted'},fields);
        }
      } else if(!old && desired) {
        // Undoで消した建材はtombstoneを再活性化。その他の別Recordを誤上書きしない。
        if(current && !(kind==='material' && baseline && isSafeMaterialTombstone(current,desired))) {
          throw conflict(kind,id);
        }
        if(current && !unchangedFieldStamp(kind,id,'status',current,baseline)) {
          throw conflict(kind,id,'status');
        }
        fields=businessFields(null,desired,kind);
        next=stamp({...desired, fieldEditedAt:{...(current?.fieldEditedAt || desired.fieldEditedAt || {})}},fields);
      }
      if(next) nextMap.set(id,next);
      else nextMap.delete(id);
      updates[kind].push({id,previous:current,next,fields});
    }
    finalMaps[kind]=nextMap;
  }

  // 建材新規登録のUndoで、他のセルが新しくその建材を参照していれば削除を拒否する。
  const newlyTombstoned=new Set(updates.material
    .filter(change=>change.previous?.status!=='deleted' && change.next?.status==='deleted')
    .map(change=>change.id));
  if(newlyTombstoned.size) {
    for(const finish of finalMaps.finish.values()) {
      if(finish.status !== 'deleted' && newlyTombstoned.has(String(finish.materialId || ''))) {
        throw conflict('material',String(finish.materialId),'materialId');
      }
    }
  }
  // 仕上表外の写真Recordも参照整合性の一部。採取写真や目視写真の紐付けを
  // 置き去りにする可能性がある構造Undoは、誤削除せず中止する。
  const roomKeyFor = r => [String(r.buildingId||'').replace(/^A$/,''),
    String(r.areaCode||''),String(r.roomPosition||'')].join('|');
  const survivingRoomKeys=new Set([...finalMaps.finish.values()]
    .filter(record=>record.status!=='deleted').map(roomKeyFor));
  const removedRoomKeys=new Set(updates.finish
    .filter(change=>change.previous && !change.next)
    .map(change=>roomKeyFor(change.previous))
    .filter(key=>!survivingRoomKeys.has(key)));
  for(const photo of currentSnapshot.photo||[]) {
    if(photo.deleted) continue;
    if(newlyTombstoned.has(String(photo.materialId||''))) throw conflict('material',String(photo.materialId),'materialId');
    const roomKey=roomKeyFor(photo);
    if(removedRoomKeys.has(roomKey)) throw conflict('finish',String(photo.photoId||''),'roomPosition');
  }
  return {
    finishUpdates:updates.finish,
    materialUpdates:updates.material,
    beforeFinish:currentSnapshot.finish||[],
    afterFinish:[...finalMaps.finish.values()]
  };
}

/** Queueの原子的なローカル保存が成功してから、変更のあったIDだけStoreへ反映する。 */
export function persistUndoRedoSnapshotDiff(entry, direction, source = 'finish-history-restore') {
  const project=getCurrentProject();
  if(!project?.projectId || (entry?.projectId && entry.projectId!==project.projectId)) {
    throw new Error('案件が切り替わったため、戻る／進む操作を中止しました。');
  }
  const current={
    finish:finishRecordStore.exportSnapshot(),
    material:materialRecordStore.exportSnapshot(),
    photo:photoRecordStore.exportSnapshot()
  };
  const planned=planHistoryStep(entry,direction,current);
  const finishEntries=[];
  const materialEntries=[];
  if(!project.isSample) {
    // 追加した階/部屋/行の空欄セルは初めからFirestoreに存在しない。
    // Undo時に全件deleteすると450件上限を超えるため、保存対象だけを取消す。
    const requiredBefore = getRequiredStructureRecordIds(planned.beforeFinish);
    const requiredAfter = getRequiredStructureRecordIds(planned.afterFinish);
    const carrierPosition = 602;
    function neededForSparseStorage(record, required) {
      if (!record) return false;
      if (required.has(record.finishId)) return true;
      if (record.materialId || record.materialName || record.systemMemo) return true;
      if (String(record.part || '') !== String(defaultPartForRecord(record) || '')) return true;
      if (Number(record.position) !== carrierPosition) return false;
      const defaults = defaultRoomFieldsForRecord(record);
      return ['roomNo','roomName','roomNote'].some(
        field => String(record[field] ?? '') !== String(defaults[field] ?? '')
      );
    }
    for(const update of planned.finishUpdates) {
      if(!update.next) {
        if (neededForSparseStorage(update.previous, requiredBefore)
          || hasKnownFinishRecord(project.projectId, update.id)) {
          finishEntries.push({recordType:'finish',recordId:update.id,operation:'delete',record:update.previous});
        }
      } else {
        // 追加した初期空欄セルのRedoは、永続化マーカーだけを送る。
        // 既存セルの編集は従来の疎保存判定でset/deleteを決める。
        if (!update.previous && !neededForSparseStorage(update.next, requiredAfter)) continue;
        const entryToQueue=sparseFinishEntry(project,update.next,planned.afterFinish,
          update.previous,planned.beforeFinish);
        if(entryToQueue) finishEntries.push(entryToQueue);
      }
    }
    for(const update of planned.materialUpdates) {
      if(!update.next) continue;
      // materialの削除は物理deleteではなくstatus='deleted'のtombstone。
      materialEntries.push({
        recordType:'material', recordId:update.id, operation:'set',record:update.next
      });
    }
    // 失敗時はStoreと履歴cursorの両方を未変更にする。
    const queued = queueRelatedRecordsForProject(project,[...finishEntries,...materialEntries],source);
    if (queued && typeof queued.then === 'function') {
      return queued.then(() => commitHistoryPlan(planned, finishRecordStore, materialRecordStore, {
        finishEntries, materialEntries
      }));
    }
  }
  return commitHistoryPlan(planned, finishRecordStore, materialRecordStore, {finishEntries, materialEntries});
}

function commitHistoryPlan(planned, finishRecordStore, materialRecordStore, {finishEntries, materialEntries}) {
  runRecordTransaction(()=>{
    planned.finishUpdates.forEach(update=>{
      if(update.next) finishRecordStore.set(update.next);
      else finishRecordStore.remove(update.id);
    });
    planned.materialUpdates.forEach(update=>{
      if(update.next) materialRecordStore.set(update.next);
      else materialRecordStore.remove(update.id);
    });
  });
  return {
    ok:true,finishCount:finishEntries.length,materialCount:materialEntries.length,
    snapshot:{
      finish:finishRecordStore.exportSnapshot(),
      material:materialRecordStore.exportSnapshot()
    }
  };
}
