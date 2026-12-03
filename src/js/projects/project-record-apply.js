/**
 * Realtime/差分取得で受けたProject Record変更をローカル3Storeへ適用する。
 * Realtime購読の開始停止やcursor更新は行わない。
 */
import {
  getCurrentProject,
  saveProjectSnapshotWithStatus
} from './project-store.js';
import { refreshProjectViewsForChanges } from './project-session.js';
import {
  hydrateIncomingMaterialRecord,
  hydrateIncomingPhotoRecord,
  applyKnownFinishChange,
  restoreKnownFinishRecords,
  persistFinishForProject,
  persistMaterialForProject,
  persistPhotoForProject
} from '../sync/project-record-persistence.js';
import { listUnsent, putUnsent } from '../sync/unsent-queue.js';
import { mergeRecordByFieldEditedAt, sameMergedBusinessRecord } from '../sync/record-field-merge.js';
import { markRemoteHistoryMutation } from '../finish-table/finish-table-history.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { legacyMaterialInputId } from '../records/material-identity.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import { refreshMaterialUsageDerivedFields } from '../finish-table/material-usage-derived.js';
import * as materialRecordStore from '../store/material-record-store.js';
import * as photoRecordStore from '../store/photo-record-store.js';
import { syncDiagnosticLog } from '../debug/sync-diagnostic-log.js';
import { resolveVisualPhotoMetadata } from '../sync/photo-visual-metadata.js';
import {
  sameProjectFieldEditedAt,
  getProjectRecordCursors
} from './project-sync-meta.js';
import {
  createEmptyProjectViewImpact,
  registerFinishProjectViewImpact,
  registerMaterialProjectViewImpact,
  registerPhotoProjectViewImpact,
  serializeProjectViewImpact
} from './project-view-impact.js';

export function applyProjectRecordChanges(project, changes = []) {
  const currentProjectId = getCurrentProject()?.projectId || '';
  if (!project?.projectId || currentProjectId !== project.projectId) {
    syncDiagnosticLog('SYNC_APPLY_SKIPPED_PROJECT', {
      projectId: project?.projectId || '',
      currentProjectId,
      changeCount: changes.length,
      reason: 'wrongProject'
    });
    return { applied: 0, skipped: changes.length, persisted: false, durable: false, finishCachePersisted: false };
  }

  const unsentByKey = new Map(
    listUnsent({ projectId: project.projectId })
      .map((item) => [`${item.recordType}|${item.recordId}`, item])
  );
  const safeChanges = [];
  let skipped = 0;

  syncDiagnosticLog('SYNC_APPLY_START', {
    projectId: project.projectId,
    incoming: changes.map((change) => ({
      recordType: change.recordType,
      changeType: change.changeType,
      id: String(change.id || '')
    })),
    materialIdsBefore: materialRecordStore.exportSnapshot()
      .map((record) => String(record.materialId || ''))
      .filter(Boolean),
    unsentKeys: [...unsentByKey.keys()],
    cursorBefore: getProjectRecordCursors(project.projectId)
  });

  changes.forEach((change) => {
    const key = `${change.recordType}|${change.id}`;
    const unsent = unsentByKey.get(key);
    if (unsent?.operation === 'delete' || (unsent?.operation === 'set' && change.changeType === 'removed')) {
      skipped += 1;
      syncDiagnosticLog('SYNC_APPLY_CHANGE', {
        projectId: project.projectId,
        recordType: change.recordType,
        recordId: String(change.id || ''),
        result: 'skipped',
        reason: unsent.operation === 'delete' ? 'unsent-delete' : 'unsent-set-vs-remove'
      });
      return;
    }
    safeChanges.push({ ...change, unsent });
  });

  let changed = false;
  let applied = 0;
  const viewImpact = createEmptyProjectViewImpact();

  const materialChanges = safeChanges.filter((item) => item.recordType === 'material');
  const identityCorrections = [];
  if (materialChanges.length) {
    let rawMaterials = materialRecordStore.exportSnapshot();
    let materialChanged = false;

    materialChanges.forEach((change) => {
      const id = String(change.id || change.record?.materialId || '');
      if (!id) {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'material',
          recordId: '',
          result: 'skipped',
          reason: 'invalidRecord'
        });
        return;
      }

      const current = materialRecordStore.get(id);
      if (change.changeType !== 'removed' && current && sameProjectFieldEditedAt(current.fieldEditedAt, change.record?.fieldEditedAt)
        && sameMergedBusinessRecord('material', current, hydrateIncomingMaterialRecord(change.record, [])[0] || change.record)) {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'material',
          recordId: id,
          result: 'skipped',
          reason: 'sameFieldEditedAt'
        });
        return;
      }

      let effectiveChange = change;
      if (change.changeType !== 'removed' && current && change.record) {
        const incomingMaterial = hydrateIncomingMaterialRecord(change.record, [])[0] || change.record;
        const merged = mergeRecordByFieldEditedAt('material', current, incomingMaterial, {
          prefer: change.unsent ? 'local' : 'incoming'
        });
        effectiveChange = { ...change, record: merged.record };
        if (change.unsent?.record && !sameMergedBusinessRecord('material', change.unsent.record, merged.record)) {
          putUnsent({
            projectId: change.unsent.projectId,
            environment: change.unsent.environment,
            recordType: 'material',
            recordId: id,
            operation: 'set',
            record: merged.record
          });
        }
        if (!change.unsent && merged.localWins.length) {
          persistMaterialForProject(project, merged.record, 'conflict-merge-material');
        }
      }

      registerMaterialProjectViewImpact(viewImpact, current, effectiveChange);
      rawMaterials = rawMaterials.filter((record) => String(record.materialId) !== id);
      if (effectiveChange.changeType !== 'removed' && effectiveChange.record) rawMaterials.push(effectiveChange.record);
      materialChanged = true;
      changed = true;
      applied += 1;

      syncDiagnosticLog('SYNC_APPLY_CHANGE', {
        projectId: project.projectId,
        recordType: 'material',
        recordId: id,
        result: 'applied',
        changeType: change.changeType
      });
    });

    if (materialChanged) {
      const originals = new Map(rawMaterials.map(record => [String(record.materialId),record]));
      const normalized = hydrateIncomingMaterialRecord(null, rawMaterials);
      const accepted = normalized.map(record => {
        const original=originals.get(String(record.materialId));
        if(!original) return record;
        const originalInput=legacyMaterialInputId(record.materialId)
          || Number(original.inputId || 0);
        const originalNo=Number(original.materialNo || original.sortOrder || 0);
        const adjustedFields=[];
        if(Number(record.inputId)!==originalInput)adjustedFields.push('inputId');
        if(Number(record.materialNo)!==originalNo)adjustedFields.push('materialNo');
        if(String(record.name||'')!==String(original.name||''))adjustedFields.push('name');
        if(!adjustedFields.length)return record;
        const updated={
          ...record,
          fieldEditedAt:touchFieldEditedAt(record.fieldEditedAt,adjustedFields),
          updatedAt:new Date().toISOString()
        };
        identityCorrections.push(updated);
        return updated;
      });
      materialRecordStore.replaceAll(accepted,{notify:false});

      // 仕上表はmaterialIdが永続参照。inputIdは表示専用なので、
      // IDを変えずに現在のmaterialIdから再計算する（Firestoreへ書き戻さない）。
      const newInputs = new Map(identityCorrections.map(
        material=>[String(material.materialId),String(material.inputId)]
      ));
      if(newInputs.size){
        finishRecordStore.batch(()=>{
          finishRecordStore.getAll().forEach(record=>{
            const inputId=newInputs.get(String(record.materialId||''));
            if(inputId && String(record.inputId||'')!==inputId){
              finishRecordStore.set({...record,inputId});
            }
          });
        });
      }
    }
  }

  let finishChanged = false;
  let finishCachePersisted = true;
  safeChanges
    .filter((item) => item.recordType === 'finish')
    .forEach((change) => {
      const id = String(change.id || change.record?.finishId || '');
      if (!id) {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'finish',
          recordId: '',
          result: 'skipped',
          reason: 'invalidRecord'
        });
        return;
      }

      const current = finishRecordStore.get(id);
      if (change.changeType !== 'removed' && current && sameProjectFieldEditedAt(current.fieldEditedAt, change.record?.fieldEditedAt)
        && sameMergedBusinessRecord('finish', current, change.record)) {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'finish',
          recordId: id,
          result: 'skipped',
          reason: 'sameFieldEditedAt'
        });
        return;
      }

      let effectiveChange = change;
      if (change.changeType !== 'removed' && current && change.record) {
        const merged = mergeRecordByFieldEditedAt('finish', current, change.record, {
          prefer: change.unsent ? 'local' : 'incoming'
        });
        effectiveChange = { ...change, record: merged.record };
        if (change.unsent?.record && !sameMergedBusinessRecord('finish', change.unsent.record, merged.record)) {
          putUnsent({
            projectId: change.unsent.projectId,
            environment: change.unsent.environment,
            recordType: 'finish',
            recordId: id,
            operation: 'set',
            record: merged.record
          });
        }
        if (!change.unsent && merged.localWins.length) {
          persistFinishForProject(project, merged.record, 'conflict-merge-finish');
        }
      }

      registerFinishProjectViewImpact(viewImpact, current, effectiveChange);
      if (applyKnownFinishChange(project.projectId, change.unsent ? change : effectiveChange) === false) {
        finishCachePersisted = false;
      }
      finishChanged = true;
      applied += 1;

      syncDiagnosticLog('SYNC_APPLY_CHANGE', {
        projectId: project.projectId,
        recordType: 'finish',
        recordId: id,
        result: 'applied',
        changeType: change.changeType
      });
    });

  if (finishChanged) {
    finishRecordStore.replaceAll(
      restoreKnownFinishRecords(
        project.projectId,
        materialRecordStore.exportSnapshot()
      ),
      { notify: false }
    );
    changed = true;
  }

  safeChanges
    .filter((item) => item.recordType === 'photo')
    .forEach((change) => {
      const id = String(change.id || change.record?.photoId || '');
      if (!id) {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'photo',
          recordId: '',
          result: 'skipped',
          reason: 'invalidRecord'
        });
        return;
      }

      const current = photoRecordStore.get(id);
      if (change.changeType !== 'removed' && current && sameProjectFieldEditedAt(current.fieldEditedAt, change.record?.fieldEditedAt)
        && sameMergedBusinessRecord('photo', current, change.record)) {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'photo',
          recordId: id,
          result: 'skipped',
          reason: 'sameFieldEditedAt'
        });
        return;
      }

      // updatedAt cursor付きListenerでは同一docの更新で一時removedが届くことがある。
      // 写真の正式な削除正本はphotoRecord.deleted=trueなので、query removedだけでは消さない。
      if (change.changeType === 'removed') {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_PHOTO', {
          projectId: project.projectId,
          photoId: id,
          result: 'skipped',
          changeType: 'removed',
          reason: 'listener-query-removed-not-record-delete',
          currentDeleted: Boolean(current?.deleted),
          currentOriginalItemId: Boolean(current?.originalItemId),
          currentCompletedItemId: Boolean(current?.completedItemId)
        });
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'photo',
          recordId: id,
          result: 'skipped',
          reason: 'listener-query-removed-not-record-delete'
        });
        return;
      }

      syncDiagnosticLog('SYNC_APPLY_PHOTO', {
        projectId: project.projectId,
        photoId: id,
        result: 'apply',
        changeType: change.changeType,
        currentOriginalItemId: Boolean(current?.originalItemId),
        currentCompletedItemId: Boolean(current?.completedItemId),
        incomingOriginalItemId: Boolean(change.record?.originalItemId),
        incomingCompletedItemId: Boolean(change.record?.completedItemId)
      });

      let effectiveChange = change;
      if (current && change.record) {
        const merged = mergeRecordByFieldEditedAt('photo', current, change.record, {
          prefer: change.unsent ? 'local' : 'incoming'
        });
        effectiveChange = { ...change, record: merged.record };
        if (change.unsent?.record && !sameMergedBusinessRecord('photo', change.unsent.record, merged.record)) {
          putUnsent({
            projectId: change.unsent.projectId,
            environment: change.unsent.environment,
            recordType: 'photo',
            recordId: id,
            operation: 'set',
            record: merged.record
          });
        }
        if (!change.unsent && merged.localWins.length) {
          persistPhotoForProject(project, merged.record, 'conflict-merge-photo');
        }
      }

      registerPhotoProjectViewImpact(viewImpact, current, effectiveChange);
      const normalized = hydrateIncomingPhotoRecord(effectiveChange.record);

      if (normalized) {
        const resolved = resolveVisualPhotoMetadata(
          normalized,
          finishRecordStore.exportSnapshot()
        );
        const stored = photoRecordStore.set(resolved.record);
        if (resolved.changedFields.length) {
          void persistPhotoForProject(project, stored, 'visual-photo-metadata-backfill-realtime');
        }
        changed = true;
        applied += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'photo',
          recordId: id,
          result: 'applied',
          changeType: change.changeType
        });
      } else {
        skipped += 1;
        syncDiagnosticLog('SYNC_APPLY_CHANGE', {
          projectId: project.projectId,
          recordType: 'photo',
          recordId: id,
          result: 'skipped',
          reason: 'invalidRecord'
        });
      }
    });

  // 仕上表の差分受信後も使用箇所・部位を再計算する。
  // 派生値の再送と更新日時の改変を避け、受信処理ではローカル表示だけ更新する。
  if (finishChanged || materialChanges.length) {
    // フォーカス中の編集履歴へリモート変更が混入することを防止する。
    markRemoteHistoryMutation();
    refreshMaterialUsageDerivedFields('remote-record-recalc', { persist: false });
  }

  syncDiagnosticLog('SYNC_STORE_AFTER', {
    projectId: project.projectId,
    applied,
    skipped,
    changed,
    finishCount: finishRecordStore.exportSnapshot().length,
    materialCount: materialRecordStore.exportSnapshot().length,
    photoCount: photoRecordStore.exportSnapshot().length,
    materialIds: materialRecordStore.exportSnapshot()
      .map((record) => String(record.materialId || ''))
      .filter(Boolean),
    viewImpact: serializeProjectViewImpact(viewImpact)
  });

  if (!changed) {
    // The Store can already have the same value as the server while the
    // persisted Snapshot is older. Save before allowing the cursor to advance.
    const saved = saveProjectSnapshotWithStatus({
      project,
      finishRecords: finishRecordStore.exportSnapshot(),
      materialRecords: materialRecordStore.exportSnapshot(),
      photoRecords: photoRecordStore.exportSnapshot(),
      source: 'listener-confirm-unchanged'
    });
    return {
      applied, skipped,
      persisted: saved.persisted,
      durable: saved.persisted,
      finishCachePersisted
    };
  }

  const saved = saveProjectSnapshotWithStatus({
    project,
    finishRecords: finishRecordStore.exportSnapshot(),
    materialRecords: materialRecordStore.exportSnapshot(),
    photoRecords: photoRecordStore.exportSnapshot(),
    source: 'listener-apply'
  });

  // 受信した全Recordを端末へ保存できたときだけ、重複番号の確定値を送信する。
  // 正本の内部materialIdは一切変更せず、各IDを独立したdocとして更新する。
  if(saved.persisted){
    identityCorrections.forEach(record=>{
      void persistMaterialForProject(project,record,'material-identity-reconcile');
    });
  }

  refreshProjectViewsForChanges(viewImpact);

  return {
    applied,
    skipped,
    persisted: saved.persisted,
    durable: saved.persisted,
    finishCachePersisted,
    impact: serializeProjectViewImpact(viewImpact)
  };
}
