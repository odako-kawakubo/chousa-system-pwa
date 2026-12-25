/**
 * 建材の部位・使用箇所など、finishRecordから派生する値を担当する。
 */
import * as finishRecordStore from '../store/finish-record-store.js';
import * as materialRecordStore from '../store/material-record-store.js';
import { getCurrentProject } from '../projects/project-store.js';
import { touchFieldEditedAt } from '../sync/field-edit-meta.js';
import { queueRelatedRecordsForProject } from '../sync/project-record-persistence.js';
import { roomLocationKey, roomLocationDisplay, roomLocationFieldLabel, resolveRoomLocation } from './room-location.js';
import { normalizeRoomId } from '../records/room-id.js';

function materialUsageDisplay(record, options = {}) {
  const place = roomLocationDisplay(record, options);
  const buildingId = String(record?.buildingId || '').trim().toUpperCase();
  return buildingId && buildingId !== 'A' && place ? `${buildingId}-${place}` : place;
}

/**
 * 保存前の仕上表候補から建材派生値を計算する純粋処理。
 * Storeへの書込み・通信はここでは行わない。
 */
export function deriveMaterialUsageChanges(finishRecords, materials, { touch = true, materialIds = null } = {}) {
  // nullなら従来の全件再計算。セル単位の変更では関係する建材IDだけを対象にする。
  const selectedIds = materialIds == null ? null : new Set([...materialIds].filter(Boolean));
  const byMaterial = new Map();
  finishRecords.forEach(record => {
    if (record.status !== 'active' || !record.materialId) return;
    if (selectedIds && !selectedIds.has(record.materialId)) return;
    if (!byMaterial.has(record.materialId)) byMaterial.set(record.materialId, { parts: [], places: [] });
    const item = byMaterial.get(record.materialId);
    const part = String(record.part || '').trim();
    const place = materialUsageDisplay(record, { context: 'stored' });
    if (part && !item.parts.includes(part)) item.parts.push(part);
    if (place && !item.places.includes(place)) item.places.push(place);
  });
  return materials.flatMap(material => {
    if (selectedIds && !selectedIds.has(material.materialId)) return [];
    const derived = byMaterial.get(material.materialId) || { parts: [], places: [] };
    const part = derived.parts.join('、');
    const usageLocation = derived.places.join('、');
    if (material.part === part && material.usageLocation === usageLocation) return [];
    return [{
      ...material,
      part,
      usageLocation,
      fieldEditedAt: touch
        ? touchFieldEditedAt(material.fieldEditedAt, ['part', 'usageLocation'])
        : { ...(material.fieldEditedAt || {}) }
    }];
  });
}

export async function refreshMaterialUsageDerivedFields(source = 'usageLocation-recalc', options = {}) {
  const shouldPersist = options.persist !== false;
  const changes = deriveMaterialUsageChanges(
    finishRecordStore.getAll(), materialRecordStore.getAll(),
    { touch: shouldPersist, materialIds: options.materialIds ?? null }
  );
  if (!changes.length) return [];
  if (shouldPersist) {
    const project = getCurrentProject();
    if (!project?.isSample) {
      if (!project?.projectId) throw new Error('案件がありません。');
      const result = await queueRelatedRecordsForProject(project, changes.map(record => ({
        recordType: 'material', recordId: record.materialId, operation: 'set', record
      })), source);
      if (result.queuedCount !== changes.length) throw new Error('関連建材の保存に失敗しました。');
    }
  }
  materialRecordStore.batch(() => changes.forEach(record => materialRecordStore.set(record)));
  return changes;
}

function materialUsageSortKey(record) {
  const areaCode = String(record?.areaCode || '');
  const floor = Number(record?.floor);
  const position = String(record?.roomPosition || '');
  if (areaCode === 'E') return [0, 0, position];
  if (areaCode === 'B') return [1, Number.isFinite(floor) ? floor : 0, position];
  if (areaCode === 'I' && floor === 1) return [2, 1, position];
  if (areaCode === 'S') return [3, 0, position];
  if (areaCode === 'I') return [4, Number.isFinite(floor) ? floor : 9999, position];
  if (areaCode === 'R') return [5, 0, position];
  return [6, Number.isFinite(floor) ? floor : 9999, position];
}

function compareMaterialUsageRecords(a, b) {
  const ak = materialUsageSortKey(a);
  const bk = materialUsageSortKey(b);
  for (let i = 0; i < ak.length; i += 1) {
    if (ak[i] < bk[i]) return -1;
    if (ak[i] > bk[i]) return 1;
  }
  return 0;
}

export function getMaterialUsageRoomOptions(inputId, { preferRoomName = false } = {}) {
  const material = materialRecordStore.findByInputId(inputId);
  if (!material) return [];

  const byRoom = new Map();
  finishRecordStore.getAll().forEach((record) => {
    if (record.status !== 'active' || record.materialId !== material.materialId) return;
    const key = roomLocationKey(record);
    if (!byRoom.has(key)) byRoom.set(key, record);
  });

  return [...byRoom.values()]
    .sort(compareMaterialUsageRecords)
    .map((record) => {
      const roomNo = String(record.roomNo || '').trim();
      const roomName = String(record.roomName || '').trim();
      const value = record.areaCode === 'E' ? (roomName || roomNo) : (roomNo || roomName);
      if (!value) return null;
      return {
        value,
        display: materialUsageDisplay(record, { preferRoomName }),
        rawDisplay: roomLocationDisplay(record, { preferRoomName }),
        selectDisplay: materialUsageDisplay(record, { preferRoomName, context:'photo' }),
        label: roomLocationFieldLabel(record, { preferRoomName }),
        key: roomLocationKey(record),
        areaCode: record.areaCode,
        buildingId: String(record.buildingId || '').trim().toUpperCase(),
        roomPosition: record.roomPosition,
        roomNo,
        roomName
      };
    })
    .filter(Boolean);
}

export function getMaterialUsageRoomLabels(inputId, { preferRoomName = false } = {}) {
  return getMaterialUsageRoomOptions(inputId, { preferRoomName }).map((item) => item.display);
}

export function getMaterialSampleLocationDisplay(inputId, location, { preferRoomName = false, roomKey = '' } = {}) {
  const raw = String(location || '').trim();
  const normalizedKey = normalizeRoomId(roomKey) || normalizeRoomId(raw);
  const resolved = normalizedKey
    ? resolveRoomLocation(normalizedKey, { preferRoomName, context:'photo' })
    : null;
  if (resolved) {
    return {
      value: resolved.display,
      label: roomLocationFieldLabel(resolved, { preferRoomName }),
      roomNo: resolved.roomNo,
      roomName: resolved.roomName,
      areaCode: resolved.areaCode,
      buildingId: resolved.buildingId,
      key: resolved.key
    };
  }

  // The room identity is authoritative: never render a missing ID or
  // guess a replacement from a possibly duplicate display label.
  if (normalizedKey) {
    const safeValue = normalizeRoomId(raw) ? '' : raw;
    return { value:safeValue, label:'部屋No.', roomNo:'', roomName:'', areaCode:'', buildingId:'', key:normalizedKey };
  }
  if (!raw) return { value:'', label:'部屋No.', roomNo:'', roomName:'', areaCode:'', buildingId:'', key:'' };

  const options = getMaterialUsageRoomOptions(inputId, { preferRoomName });
  const matches = options.filter((item) => item.roomNo === raw || item.roomName === raw || item.value === raw);
  if (matches.length === 1) {
    const matched = matches[0];
    const display = matched.selectDisplay;
    return {
      value:display, label:roomLocationFieldLabel(matched, { preferRoomName }),
      roomNo:matched.roomNo, roomName:matched.roomName, areaCode:matched.areaCode, buildingId:matched.buildingId, key:matched.key
    };
  }
  return { value:raw, label:'部屋No.', roomNo:'', roomName:'', areaCode:'', buildingId:'', key:'' };
}

export function getMaterialUsageRoomNos(inputId) {
  return getMaterialUsageRoomLabels(inputId, { preferRoomName: false });
}
