/**
 * 仕上表の構造変更（階・部屋・入力行追加）。
 * 追加前にIDの安全性を検証し、疎構造の一括ローカル保存に成功してからStoreへ反映。
 */
import {
  computeCellPosition, buildFloorRoomPosition, roomIndexFromRoomPosition,
  rowFromPosition, createFinishRecord
} from '../records/finish-record.js';
import * as finishRecordStore from '../store/finish-record-store.js';
import { roomIdFor } from '../records/room-id.js';
import { INITIAL_ROW_COUNT, INTERNAL_PARTS, EXTERNAL_PARTS } from './finish-table-constants.js';
import { getState } from './finish-table-state.js';
import { commitAddedFinishStructure } from './finish-table-persistence.js';

const PART_COUNT = 6;
const MAX_ROOM_INDEX = 99;
const MAX_INPUT_ROW = 99;
function activeBuildingId() { return String(getState()?.activeBuildingId || ''); }
function pad(value, length) { return String(value).padStart(length, '0'); }
function partsForArea(areaCode) { return areaCode === 'E' ? EXTERNAL_PARTS : INTERNAL_PARTS; }

export function defaultPartName(areaCode, partIndex) {
  const raw = partsForArea(areaCode)[partIndex - 1] || '';
  return partIndex >= 5 ? '' : raw;
}
function parseFloorKey(floorKey) {
  const match = /^floor-([IB])-(-?\d+)$/.exec(floorKey || '');
  return match ? { areaCode: match[1], floor: Number(match[2]) } : null;
}
function uniqueRoomAnchors(areaCode, floor = undefined) {
  const byRoom = new Map();
  finishRecordStore.getAll().forEach((record) => {
    if (record.status !== 'active' || record.areaCode !== areaCode || String(record.buildingId || '') !== activeBuildingId()) return;
    if (floor !== undefined && Number(record.floor) !== Number(floor)) return;
    const id = roomIdFor(record.areaCode, record.roomPosition, record.buildingId);
    if (!byRoom.has(id)) byRoom.set(id, record);
  });
  return Array.from(byRoom.values());
}

function createRoomRecords({ buildingId = '', areaCode, roomPosition, floor, roomNo, roomName, roomNote = '', rowCount = INITIAL_ROW_COUNT }) {
  if (!Number.isInteger(rowCount) || rowCount < 1 || rowCount > MAX_INPUT_ROW) {
    throw new Error('同じ部屋の入力行の上限99を超えています。');
  }
  const records = [];
  for (let partIndex = 1; partIndex <= PART_COUNT; partIndex += 1) {
    for (let row = 1; row <= rowCount; row += 1) {
      records.push(createFinishRecord({
        buildingId, areaCode, roomPosition, floor, roomNo, roomName, roomNote,
        position: computeCellPosition(partIndex, row),
        part: defaultPartName(areaCode, partIndex)
      }));
    }
  }
  return records;
}

function assertRoomIndex(index) {
  if (!Number.isInteger(index) || index < 1 || index > MAX_ROOM_INDEX) {
    throw new Error('部屋位置の上限99を超えています。');
  }
}

export function buildFloorRoomSeed(areaCode, floor, index, buildingId = activeBuildingId()) {
  assertRoomIndex(index);
  const roomPosition = buildFloorRoomPosition(floor, index);
  const prefix = areaCode === 'B' ? `B${floor}` : String(floor);
  const label = `${prefix}-${index}`;
  return createRoomRecords({ buildingId, areaCode, roomPosition, floor, roomNo: label, roomName: '', roomNote: '' });
}
export function buildFlatRoomSeed(areaCode, index, customName = '', buildingId = activeBuildingId()) {
  assertRoomIndex(index);
  const roomPosition = pad(index, 3);
  let roomNo = customName;
  let roomName = customName;
  if (!customName && areaCode === 'S') { roomNo = `S-${index}`; roomName = `階段${index}`; }
  if (!customName && areaCode === 'R') { roomNo = `R-${index}`; roomName = index === 1 ? '屋上' : `屋上${index}`; }
  if (areaCode === 'E') { roomNo = `E-${index}`; roomName = customName || ''; }
  return createRoomRecords({ buildingId, areaCode, roomPosition, floor: null, roomNo, roomName, roomNote: '' });
}

function listFloorNumbers(areaCode) {
  return [...new Set(uniqueRoomAnchors(areaCode).map((record) => Number(record.floor)))];
}
/** 欠番・旧フォーマットを検査し、部屋数ではなく最大位置から新IDを採番する。 */
function verifiedRoomIndex(record) {
  const floorType = record.areaCode === 'I' || record.areaCode === 'B';
  const raw = String(record.roomPosition || '');
  const index = floorType ? roomIndexFromRoomPosition(raw) : Number(raw);
  const expected = floorType
    ? buildFloorRoomPosition(Number(record.floor), index)
    : pad(index, 3);
  if (!Number.isInteger(index) || index < 1 || index > MAX_ROOM_INDEX || raw !== expected) {
    throw new Error('仕上表の既存位置IDが上限外または不正です。追加を中止しました。');
  }
  return index;
}
function nextRoomIndex(areaCode, floor = undefined, count = 1) {
  const highest = Math.max(0, ...uniqueRoomAnchors(areaCode, floor).map(verifiedRoomIndex));
  if (highest + count > MAX_ROOM_INDEX) {
    throw new Error('同じ階・区分の部屋位置は99までです。追加できません。');
  }
  return highest + 1;
}
function normalizeRoomCount(roomCount, fallback = 1) {
  const value = Number(roomCount);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(1, Math.min(99, Math.trunc(value)));
}

export function getNextNormalFloorNumber() {
  const floors = listFloorNumbers('I');
  return floors.length ? Math.max(...floors) + 1 : 1;
}
export function getNextBasementFloorNumber() {
  const floors = listFloorNumbers('B');
  return floors.length ? Math.max(...floors) + 1 : 1;
}
export async function addNormalFloor(roomCount = 10) {
  const next = getNextNormalFloorNumber();
  const count = normalizeRoomCount(roomCount, 10);
  const records = [];
  for (let i = 1; i <= count; i += 1) records.push(...buildFloorRoomSeed('I', next, i));
  await commitAddedFinishStructure(records, 'finish-add-normal-floor');
  return `floor-I-${next}`;
}
export async function addBasementFloor(roomCount = 10) {
  const next = getNextBasementFloorNumber();
  const count = normalizeRoomCount(roomCount, 10);
  const records = [];
  for (let i = 1; i <= count; i += 1) records.push(...buildFloorRoomSeed('B', next, i));
  await commitAddedFinishStructure(records, 'finish-add-basement-floor');
  return `floor-B-${next}`;
}
async function addFlatRooms(areaCode, roomCount = 1) {
  const count = normalizeRoomCount(roomCount, 1);
  const start = nextRoomIndex(areaCode, undefined, count);
  const records = [];
  for (let offset = 0; offset < count; offset += 1) {
    records.push(...buildFlatRoomSeed(areaCode, start + offset));
  }
  await commitAddedFinishStructure(records, 'finish-add-' + areaCode);
}
export async function addStairs(roomCount = 1) {
  await addFlatRooms('S', roomCount);
  return 'stairs-group';
}
export async function addRoof(roomCount = 1) {
  await addFlatRooms('R', roomCount);
  return 'roof-group';
}
export async function addExternalRoom() {
  const records = buildFlatRoomSeed('E', nextRoomIndex('E'));
  await commitAddedFinishStructure(records, 'finish-add-external-room');
}
export async function addRoomToFloor(floorKey) {
  const parsed = parseFloorKey(floorKey);
  if (!parsed) return;
  const index = nextRoomIndex(parsed.areaCode, parsed.floor);
  const records = buildFloorRoomSeed(parsed.areaCode, parsed.floor, index);
  await commitAddedFinishStructure(records, 'finish-add-floor-room');
}
export async function addInputRow(roomKey) {
  const roomRecords = finishRecordStore.getAll()
    .filter((record) => roomIdFor(record.areaCode, record.roomPosition, record.buildingId) === roomKey && record.status === 'active')
    .sort((a, b) => a.position - b.position);
  const anchor = roomRecords[0];
  if (!anchor) return;
  const maxRow = Math.max(...roomRecords.map((record) => rowFromPosition(record.position)), 0);
  if (maxRow >= MAX_INPUT_ROW || roomRecords.some((record) => rowFromPosition(record.position) < 1)) {
    throw new Error('入力行の上限99に達しているか既存位置IDが不正です。追加できません。');
  }
  const nextRow = maxRow + 1;
  const records = [];
  for (let partIndex = 1; partIndex <= PART_COUNT; partIndex += 1) {
    records.push(createFinishRecord({
      buildingId: anchor.buildingId || '', areaCode: anchor.areaCode, roomPosition: anchor.roomPosition, floor: anchor.floor,
      roomNo: anchor.roomNo, roomName: anchor.roomName, roomNote: anchor.roomNote,
      position: computeCellPosition(partIndex, nextRow),
      part: defaultPartName(anchor.areaCode, partIndex)
    }));
  }
  await commitAddedFinishStructure(records, 'finish-add-input-row');
}
