/**
 * 部屋共通情報の参照・確定を担当する。
 */
import * as finishRecordStore from '../store/finish-record-store.js';
import { roomIdFor } from '../records/room-id.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { roomCarrierRecord, sparseFinishEntry } from './finish-table-persistence.js';
import { refreshMaterialUsageDerivedFields } from './material-usage-derived.js';
import * as materialRecordStore from '../store/material-record-store.js';
import { queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { roomLocationKey, roomLocationDisplay } from './room-location.js';
import { getMaterialRoomNameMode } from '../materials/material-room-display-state.js';
import { refreshSamplingLocationsForRoom } from '../photos/sampling-location-change.js';
import { refreshVisualPhotoBoardsForRoom } from '../photos/room-photo-regeneration.js';

export function findRepresentativeByRoomKey(roomKey) {
  if (!roomKey) return null;
  return finishRecordStore.getAll().find((record) =>
    roomIdFor(record.areaCode, record.roomPosition, record.buildingId) === roomKey && record.status === 'active'
  ) || null;
}

export function getRoomRecords(roomKey) {
  return finishRecordStore.getAll()
    .filter((record) => roomIdFor(record.areaCode, record.roomPosition, record.buildingId) === roomKey && record.status === 'active')
    .sort((a, b) => a.position - b.position);
}

export async function commitRoomField(roomKey, field, rawValue) {
  const records = getRoomRecords(roomKey);
  if (!records.length) return;

  const fieldMap = {
    'room-no': 'roomNo',
    'room-name': 'roomName',
    'room-note': 'roomNote'
  };
  const dataField = fieldMap[field];
  if (!dataField) return;

  const value = dataField === 'roomNo' ? String(rawValue ?? '').trim() : String(rawValue ?? '');
  const changed = records.filter((record) => String(record[dataField] ?? '') !== value);
  if (!changed.length) return;

  const beforeAllRecords = finishRecordStore.exportSnapshot();
  const beforeMaterialRecords = materialRecordStore.exportSnapshot();
  const beforeMaterialMap = new Map(beforeMaterialRecords.map((record) => [String(record.materialId || ''), record]));
  const previousCarrier = roomCarrierRecord(records);
  const confirmedAt = Date.now();
  const nextRecords = changed.map((record) => ({
    ...record,
    [dataField]: value,
    fieldEditedAt: touchFieldEditedAt(record.fieldEditedAt, dataField, confirmedAt)
  }));

  try {
    finishRecordStore.batch(() => nextRecords.forEach((record) => finishRecordStore.set(record)));

    if (dataField === 'roomNo' || dataField === 'roomName') {
      // 部屋ラベル変更の影響は、この部屋で使われる建材に限る。
      const materialIds = new Set(records.map(record => record.materialId).filter(Boolean));
      await refreshMaterialUsageDerivedFields('room-common-edit', { persist: false, materialIds });
    }

    const project = getCurrentProject();
    const afterFinish = finishRecordStore.exportSnapshot();
    const currentRoomRecords = getRoomRecords(roomKey);
    const carrier = roomCarrierRecord(currentRoomRecords);
    const finishEntry = carrier
      ? sparseFinishEntry(project, carrier, afterFinish, previousCarrier, beforeAllRecords)
      : null;
    const materialEntries = materialRecordStore.exportSnapshot()
      .filter((record) => {
        const previous = beforeMaterialMap.get(String(record.materialId || ''));
        return !previous || JSON.stringify(previous) !== JSON.stringify(record);
      })
      .map((record) => ({
        recordType:'material',
        recordId:record.materialId,
        operation:'set',
        record
      }));

    await queueRelatedRecordsForProject(
      project,
      [...(finishEntry ? [finishEntry] : []), ...materialEntries],
      'room-common-edit'
    );

    if (dataField === 'roomNo' || dataField === 'roomName') {
      const locationKey = roomLocationKey(carrier || currentRoomRecords[0]);
      const previousRoom = previousCarrier || records[0];
      const currentRoom = carrier || currentRoomRecords[0];
      const preferRoomName = getMaterialRoomNameMode();
      const oldBoardName = roomLocationDisplay(previousRoom, { preferRoomName, context:'photo' });
      const newBoardName = roomLocationDisplay(currentRoom, { preferRoomName, context:'photo' });
      if (oldBoardName !== newBoardName) {
        void refreshSamplingLocationsForRoom(locationKey);
        void refreshVisualPhotoBoardsForRoom(locationKey);
      }
    }
  } catch (error) {
    finishRecordStore.replaceAll(beforeAllRecords);
    materialRecordStore.replaceAll(beforeMaterialRecords);
    throw error;
  }
}
